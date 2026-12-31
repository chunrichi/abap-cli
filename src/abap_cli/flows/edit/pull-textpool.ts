/**
 * Pull textpool `.properties` files (texts / selections / headings) for an object
 * via the mixed-mode route (ADT or ICF, decided by the recorded profile).
 *
 * Textpool is part of the default pull for text-capable object types; callers
 * run {@link pullTextpoolForObject} after the main object files. Push stays
 * file-driven: `.properties` files are pushed explicitly and are never implied
 * by pushing source files.
 */
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import type { AdtClientWrapper } from '../../clients/adt-client.js';
import { IcfClient } from '../../clients/icf-client.js';
import { fileExists, writeAbapFile } from '../../formats/abap-source.js';
import { affObjectToken } from '../../formats/file-resolver.js';
import { serializeTextpoolProperties, type TextElementCategory } from '../../formats/textpool/properties.js';
import { routeTextpool, type TextpoolRoute } from '../../clients/textpool-router.js';
import { ensureTextpoolCapability, type TextpoolCapability } from '../../clients/textpool-capability.js';
import { CliError } from '../../output/json.js';
import type { ErrorCode } from '../../output/error-codes.js';
import { collectWarning } from '../../output/meta.js';
import { toOutputPath } from '../../core/path-output.js';
import type { PullEntry, PullOptions, PullResult } from './pull-shared.js';
import { asSearchString } from '../../core/search-result.js';

export interface TextpoolPullOutcome {
  route: TextpoolRoute;
  writable: boolean;
  entries: PullEntry[];
  written: string[];
  skipped: string[];
  failed: string[];
}

export function textpoolHumanNote(outcome: TextpoolPullOutcome): string {
  return `Textpool: route=${outcome.route}, writable=${outcome.writable}`;
}

/** Merge textpool files and route metadata into a PullResult envelope. */
export function mergeTextpoolResult(result: PullResult, outcome: TextpoolPullOutcome): PullResult {
  const data: Record<string, unknown> = { ...result.data };
  const currentEntries = Array.isArray(data.entries) ? (data.entries as unknown[]) : [];
  data.entries = [...currentEntries, ...outcome.entries];
  data.written = appendPaths(data.written, outcome.written);
  data.skipped = appendPaths(data.skipped, outcome.skipped);
  data.failed = appendPaths(data.failed, outcome.failed);
  data.textpool = { route: outcome.route, writable: outcome.writable };
  return { data, human: `${result.human}\n${textpoolHumanNote(outcome)}` };
}

function appendPaths(current: unknown, extra: string[]): unknown {
  if (Array.isArray(current)) return [...current, ...extra];
  if (typeof current === 'number') return current + extra.length;
  if (extra.length === 0) return current;
  return extra;
}


type TextpoolPullElement = {
  id: string;
  text: string;
  maxLength?: number;
  ddicReference?: string;
};

interface TextpoolElementLike {
  id?: unknown;
  text?: unknown;
  maxLength?: unknown;
  ddicReference?: unknown;
}

function normalizeTextpoolElements(raw: readonly TextpoolElementLike[] | undefined): TextpoolPullElement[] {
  const out: TextpoolPullElement[] = [];
  for (const element of raw ?? []) {
    const id = asSearchString(element?.id);
    const text = asSearchString(element?.text);
    if (!id) continue;
    const ddicReference = asSearchString(element.ddicReference);
    out.push({
      id,
      text,
      ...(typeof element.maxLength === 'number' ? { maxLength: element.maxLength } : {}),
      ...(ddicReference ? { ddicReference } : {}),
    });
  }
  return out;
}

type IcfTextpoolRead =
  | { kind: 'ok'; elements: TextpoolPullElement[] }
  | { kind: 'missing' }
  | { kind: 'unavailable' }
  | { kind: 'error'; code: string; message: string };

async function readIcfTextpool(
  icf: IcfClient | undefined,
  category: string,
  objectName: string,
  objType: string,
): Promise<IcfTextpoolRead> {
  if (!icf || typeof icf.getTextpool !== 'function') return { kind: 'unavailable' };
  try {
    const resp = await icf.getTextpool<{ elements?: TextpoolElementLike[] }>(category, objectName, objType);
    if (resp.status !== 'success' || !resp.data) {
      const code = resp.error?.code;
      if (code === 'TEXTPOOL_OBJECT_NOT_FOUND') return { kind: 'missing' };
      return { kind: 'error', code: (code as string | undefined) ?? 'SAP_ERROR', message: resp.error?.message ?? 'textpool read failed' };
    }
    return { kind: 'ok', elements: normalizeTextpoolElements(resp.data.elements) };
  } catch (error: unknown) {
    return { kind: 'error', code: errorCodeOf(error), message: errorMessage(error) };
  }
}

/**
 * Pull textpool text elements for one object. Never throws for SAP/endpoint
 * failures (they become failed entries); local overwrite conflicts still raise
 * OVERWRITE_REQUIRED like the main pull writer.
 */
export async function pullTextpoolForObject(args: {
  client: AdtClientWrapper;
  objectName: string;
  objectType: string;
  opts: PullOptions;
  icf?: IcfClient;
}): Promise<TextpoolPullOutcome> {
  const { client, objectName, objectType, opts } = args;
  const objType = objectType.toUpperCase().split('/')[0]!;
  const config = (client.getConfig?.() ?? {}) as {
    systemName?: string;
    sap?: { language?: string };
  };
  const systemName = typeof config.systemName === 'string' ? config.systemName : '';
  const language = (config.sap?.language || 'en').toLowerCase();
  let capability: TextpoolCapability | undefined;
  if (systemName) {
    capability = await ensureTextpoolCapability(systemName, () => {
      if (typeof client.textElementsSupported !== 'function') {
        return Promise.reject(new Error('text elements discovery unavailable'));
      }
      return client.textElementsSupported();
    });
  }
  const route = routeTextpool(systemName, 'read', capability ?? null);
  const outcome: TextpoolPullOutcome = {
    route,
    writable: capability?.write ?? false,
    entries: [],
    written: [],
    skipped: [],
    failed: [],
  };
  const categories: Array<{ adt: TextElementCategory; file: 'texts' | 'selections' | 'headings' }> = [
    { adt: 'symbols', file: 'texts' },
    { adt: 'selections', file: 'selections' },
    { adt: 'headings', file: 'headings' },
  ];
  let icf = args.icf;
  let icfTried = Boolean(icf);
  const ensureIcf = async (): Promise<IcfClient | undefined> => {
    if (!icfTried) {
      icfTried = true;
      try {
        icf = await IcfClient.create();
      } catch {
        icf = undefined;
      }
    }
    return icf && typeof icf.getTextpool === 'function' ? icf : undefined;
  };
  if (route === 'icf') {
    if (!(await ensureIcf())) return outcome;
  } else if (typeof client.getTextElements !== 'function') {
    return outcome;
  }

  for (const { adt: adtCat, file: fileCat } of categories) {
    const filename = `${affObjectToken(objectName)}.${objType.toLowerCase()}.${fileCat}.${language}.properties`;
    const relPath = path.join(opts.dir, filename);
    const targetPath = path.resolve(process.cwd(), relPath);
    const outPath = toOutputPath(relPath);

    if (await fileExists(targetPath) && opts.skipExisting) {
      outcome.entries.push({ object: objectName, type: objType, status: 'skipped', detail: 'local file exists; --skip-existing', files: [outPath] });
      outcome.skipped.push(outPath);
      continue;
    }

    let elements: TextpoolPullElement[];
    if (route === 'adt') {
      try {
        const res = await client.getTextElements(objType, objectName, adtCat);
        elements = normalizeTextpoolElements(res.textElements as TextpoolElementLike[] | undefined);
      } catch (error: unknown) {
        if (isNotFoundTextpoolError(error)) {
          // The ADT text-elements resource can answer 404 even when the
          // capability probe saw it; fall back to the bundled ICF endpoint.
          const fallback = await readIcfTextpool(await ensureIcf(), fileCat, objectName, objType);
          if (fallback.kind === 'ok') {
            elements = fallback.elements;
            outcome.route = 'icf';
            outcome.writable = false;
          } else if (fallback.kind === 'error') {
            markCategoryFailed(outcome, objectName, objType, outPath, fallback.code as ErrorCode, fallback.message);
            continue;
          } else {
            markCategoryMissing(outcome, objectName, objType, fileCat, outPath);
            continue;
          }
        } else {
          markCategoryFailed(outcome, objectName, objType, outPath, errorCodeOf(error), errorMessage(error));
          continue;
        }
      }
    } else {
      const read = await readIcfTextpool(await ensureIcf(), fileCat, objectName, objType);
      if (read.kind === 'ok') {
        elements = read.elements;
      } else if (read.kind === 'error') {
        markCategoryFailed(outcome, objectName, objType, outPath, read.code as ErrorCode, read.message);
        continue;
      } else {
        markCategoryMissing(outcome, objectName, objType, fileCat, outPath);
        continue;
      }
    }

    // An empty category is the normal case for many object types; skip it
    // instead of writing an empty .properties file.
    if (elements.length === 0) {
      markCategoryMissing(outcome, objectName, objType, fileCat, outPath);
      continue;
    }
    const content = serializeTextpoolProperties(fileCat, elements);
    if (await fileExists(targetPath)) {
      const existing = await fs.readFile(targetPath, 'utf-8');
      if (existing === content) {
        outcome.entries.push({ object: objectName, type: objType, status: 'skipped', detail: 'already matches', files: [outPath] });
        outcome.skipped.push(outPath);
        continue;
      }
      if (opts.skipExisting) {
        outcome.entries.push({ object: objectName, type: objType, status: 'skipped', detail: 'local file differs; --skip-existing', files: [outPath] });
        outcome.skipped.push(outPath);
        continue;
      }
      if (!opts.overwrite) {
        throw new CliError('OVERWRITE_REQUIRED', `Local file ${outPath} differs from SAP; refusing to overwrite.`, {
          details: { file: outPath, object: objectName },
          nextSteps: [
            'Re-run with --overwrite to replace the local file.',
            'Or re-run with --skip-existing to keep the local file unchanged.',
          ],
          example: `abap pull ${objectName} --overwrite`,
        });
      }
    }
    await writeAbapFile(targetPath, content);
    outcome.entries.push({ object: objectName, type: objType, status: 'written', files: [outPath] });
    outcome.written.push(outPath);
  }
  return outcome;
}

function markCategoryMissing(
  outcome: TextpoolPullOutcome,
  objectName: string,
  objType: string,
  fileCat: string,
  outPath: string,
): void {
  outcome.skipped.push(outPath);
  collectWarning(
    'TEXTPOOL_CATEGORY_MISSING',
    `${objType} ${objectName} has no ${fileCat} text elements on the system (skipped ${outPath})`,
    { type: objType, object: objectName, category: fileCat },
  );
}

function markCategoryFailed(
  outcome: TextpoolPullOutcome,
  objectName: string,
  objType: string,
  outPath: string,
  code: string,
  detail: string,
): void {
  outcome.entries.push({ object: objectName, type: objType, status: 'failed', code, detail, files: [outPath] });
  outcome.failed.push(outPath);
}

function isNotFoundTextpoolError(error: unknown): boolean {
  const err = error as { details?: { httpStatus?: unknown }; status?: unknown };
  return err?.details?.httpStatus === 404 || err?.status === 404;
}

function errorCodeOf(error: unknown): string {
  return (error as { code?: string })?.code ?? 'SAP_ERROR';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
