import { AdtClientWrapper } from '../../clients/adt-client.js';
import { IcfClient } from '../../clients/icf-client.js';
import { CliError } from '../../output/json.js';
import type { ErrorCode } from '../../output/error-codes.js';
import { readAbapFile } from '../../formats/abap-source.js';
import { parseTextpoolProperties, supportsTextpool, textpoolCategoryFromExtension, validateTextElements } from '../../formats/textpool/properties.js';
import { routeTextpool } from '../../clients/textpool-router.js';
import { ensureTextpoolCapability, readCapability } from '../../clients/textpool-capability.js';
import type { PushStage } from './push-object.js';
import { toRelativeOutputPath } from '../../core/path-output.js';
import { lockWithFugrFallback, transportFromLock } from '../../core/transport.js';

interface TextpoolResolved {
  objectName: string;
  objectType: string;
  subtype: string;
}

/**
 * Push a single textpool .properties file via the mixed-mode route
 * (ADT text-elements API when the cached capability allows, otherwise the
 * self-built ICF /textpool endpoint). Route is decided from the recorded
 * profile — no runtime fallback.
 */
export async function pushTextpoolFile(
  client: AdtClientWrapper,
  resolved: TextpoolResolved,
  file: string,
  opts: { checkOnly?: boolean; activate?: boolean; dryRun?: boolean },
  onStage: (s: PushStage) => void,
): Promise<void> {
  if (opts.checkOnly) {
    throw new CliError('VALIDATION_ERROR', '--check-only is not supported for textpool files', {
      nextSteps: ['Textpool files are validated during push; drop --check-only.'],
    });
  }
  onStage('read');
  const outFile = toRelativeOutputPath(file);
  let content: string;
  try {
    content = await readAbapFile(file);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError('FILE_PARSE_ERROR', `Cannot read ${outFile}: ${message}`, { details: { file: outFile } });
  }

  if (!supportsTextpool(resolved.objectType)) {
    throw new CliError(
      'TYPE_NOT_SUPPORTED',
      `Textpool files are only supported for CLAS / PROG / FUGR (got ${resolved.objectType})`,
      {
        file: outFile,
        object: resolved.objectName,
        type: resolved.objectType,
        nextSteps: ['Rename or remove this file; only CLAS / PROG / FUGR carry textpool files.'],
      },
    );
  }

  // subtype is "<category>.<lang>" (e.g. texts.en); both segments are required.
  const subtypeParts = resolved.subtype.split('.');
  const rawFileCat = subtypeParts[0] ?? '';
  const fileLanguage = (subtypeParts[1] ?? '').trim().toLowerCase();
  if (subtypeParts.length !== 2 || !fileLanguage) {
    throw new CliError(
      'FILE_PARSE_ERROR',
      `Textpool file ${outFile} must be named <name>.<type>.<category>.<lang>.properties`,
      {
        file: outFile,
        nextSteps: ['Add the SAP language suffix, for example zcl_demo.clas.texts.en.properties.'],
      },
    );
  }
  const adtCat = textpoolCategoryFromExtension(rawFileCat);
  const fileCat = rawFileCat as 'texts' | 'selections' | 'headings';

  // Mixed-mode route: refresh a missing/legacy capability record first, then
  // pick ADT/ICF directly. A dry run must stay offline (no discovery, no cache
  // write), so it falls back to whatever the profile already recorded.
  const { loadConfig } = await import('../../config/project-config.js');
  const cfg = await loadConfig();
  const sessionLanguage = (cfg.sap.language || 'en').toLowerCase();
  if (fileLanguage !== sessionLanguage) {
    throw new CliError(
      'INVALID_ARGUMENT',
      `Textpool file ${outFile} is for language '${fileLanguage}', but the current SAP session language is '${sessionLanguage}'`,
      {
        file: outFile,
        object: resolved.objectName,
        type: resolved.objectType,
        language: fileLanguage,
        sessionLanguage,
        nextSteps: [
          `Use a file whose language matches '${sessionLanguage}', or switch the profile / SAP_LANGUAGE to '${fileLanguage.toUpperCase()}' before pushing.`,
        ],
        example: `SAP_LANGUAGE=${fileLanguage.toUpperCase()} abap push ${outFile}`,
      },
    );
  }
  const capability = opts.dryRun
    ? readCapability(cfg.systemName)
    : await ensureTextpoolCapability(cfg.systemName, () => client.textElementsSupported());
  const route = routeTextpool(cfg.systemName, 'write', capability);
  onStage(route === 'adt' ? 'textpool-adt' : 'textpool-icf');

  if (opts.dryRun) return; // plan only — no mutating call

  const elements = parseTextpoolProperties(fileCat, content);
  validateTextElements(elements, adtCat);

  if (route === 'adt') {
    // Lock, write and activate all address the text-elements resource; a
    // class/function group does not live under /programs.
    const url = client.textElementsUrl(resolved.objectType, resolved.objectName);
    const { lock, lockUrl } = await lockWithFugrFallback(client, url);
    const lockHandle = lock.LOCK_HANDLE ?? '';
    const effectiveTransport = transportFromLock(lock, cfg.transport || undefined);
    try {
      await client.setTextElements(
        resolved.objectType,
        resolved.objectName,
        adtCat,
        elements,
        lockHandle,
        effectiveTransport || undefined,
      );
    } finally {
      try {
        await client.unLock(lockUrl, lockHandle);
      } catch {
        // best-effort unlock; warning surfaces separately
      }
    }
    // The PUT leaves an inactive text pool; without activating the resource
    // itself the runtime keeps serving the previous texts. `requireExecuted`
    // stays fail-closed, but a pool that is already active degrades to a
    // warning instead of failing the push.
    await client.activate(url, 'REPT', resolved.objectName, { requireExecuted: true });
    return;
  }

  // ICF route: POST /textpool/<category>?object=<name>&type=<type>
  // (the endpoint uses the .properties file category name: texts|selections|headings)
  const icf = await IcfClient.create();
  const resp = await icf.postTextpool<{ written?: number }>(fileCat, resolved.objectName, resolved.objectType, { elements });
  if (resp.status !== 'success') {
    throw new CliError((resp.error?.code as ErrorCode | undefined) ?? 'SAP_ERROR', resp.error?.message ?? 'textpool write failed');
  }
}
