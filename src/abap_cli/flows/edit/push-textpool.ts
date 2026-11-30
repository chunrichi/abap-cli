import { AdtClientWrapper } from '../../clients/adt-client.js';
import { IcfClient } from '../../clients/icf-client.js';
import { CliError } from '../../output/json.js';
import type { ErrorCode } from '../../output/error-codes.js';
import { readAbapFile } from '../../formats/abap-source.js';
import { parseTextpoolProperties, textpoolCategoryFromExtension } from '../../formats/textpool/properties.js';
import { routeTextpool } from '../../clients/textpool-router.js';
import { ensureTextpoolCapability, readCapability } from '../../clients/textpool-capability.js';
import type { PushStage } from './push-object.js';
import { toRelativeOutputPath } from '../../core/path-output.js';

interface TextpoolResolved {
  objectName: string;
  objectType: string;
  subtype: string;
}

/**
 * Text elements are the PROG/PX sub-object of these repository objects. Their
 * activation URI is the text-elements resource itself; activating the program
 * or class URI does not reach the text pool.
 */
const TEXTPOOL_ACTIVATABLE = ['PROG', 'CLAS', 'FUGR'];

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
  let content: string;
  try {
    content = await readAbapFile(file);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const outFile = toRelativeOutputPath(file);
    throw new CliError('FILE_PARSE_ERROR', `Cannot read ${outFile}: ${message}`, { details: { file: outFile } });
  }

  // subtype looks like "texts.en" → file category = first segment.
  // Validate it via textpoolCategoryFromExtension (throws on unknown) then keep
  // both the file name ('texts') and the ADT name ('symbols').
  const rawFileCat = resolved.subtype.split('.')[0] ?? '';
  const adtCat = textpoolCategoryFromExtension(rawFileCat);
  const fileCat = rawFileCat as 'texts' | 'selections' | 'headings';

  // Mixed-mode route: refresh a missing/legacy capability record first, then
  // pick ADT/ICF directly. A dry run must stay offline (no discovery, no cache
  // write), so it falls back to whatever the profile already recorded.
  const { loadConfig } = await import('../../config/project-config.js');
  const cfg = await loadConfig();
  const capability = opts.dryRun
    ? readCapability(cfg.systemName)
    : await ensureTextpoolCapability(cfg.systemName, () => client.textElementsSupported());
  const route = routeTextpool(cfg.systemName, 'write', capability);
  onStage(route === 'adt' ? 'textpool-adt' : 'textpool-icf');

  if (opts.dryRun) return; // plan only — no mutating call

  if (route === 'adt') {
    const elements = parseTextpoolProperties(fileCat, content);
    // Lock, write and activate all address the text-elements resource; a
    // class/function group does not live under /programs.
    const url = client.textElementsUrl(resolved.objectType, resolved.objectName);
    const lock = await client.lock(url);
    const lockHandle = lock.LOCK_HANDLE ?? '';
    try {
      await client.setTextElements(
        resolved.objectType,
        resolved.objectName,
        adtCat,
        elements,
        lockHandle,
        cfg.transport || undefined,
      );
    } finally {
      try {
        await client.unLock(url, lockHandle);
      } catch {
        // best-effort unlock; warning surfaces separately
      }
    }
    // The PUT leaves an inactive text pool; without activating the resource
    // itself the runtime keeps serving the previous texts. `requireExecuted`
    // stays fail-closed, but a pool that is already active degrades to a
    // warning instead of failing the push.
    if (TEXTPOOL_ACTIVATABLE.some((t) => resolved.objectType.toUpperCase().startsWith(t))) {
      await client.activate(url, 'REPT', resolved.objectName, { requireExecuted: true });
    }
    return;
  }

  // ICF route: POST /textpool/<category>?object=<name>&type=<type>
  // (the endpoint uses the .properties file category name: texts|selections|headings)
  const elements = parseTextpoolProperties(fileCat, content);
  const icf = await IcfClient.create();
  const resp = await icf.postTextpool<{ written?: number }>(fileCat, resolved.objectName, resolved.objectType, { elements });
  if (resp.status !== 'success') {
    throw new CliError((resp.error?.code as ErrorCode | undefined) ?? 'SAP_ERROR', resp.error?.message ?? 'textpool write failed');
  }
}
