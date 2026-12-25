/**
 * Pull HTTP service definitions via ICF GET /http/<name> and write
 * the abap-file-format HTTP Service v1 JSON flat under the output directory
 * (`<dir>/<token>.http.json`).
 */
import * as path from 'path';
import { IcfClient } from '../../clients/icf-client.js';
import { buildFilename } from '../../formats/file-resolver.js';
import { fileExists } from '../../formats/abap-source.js';
import { httpArtifact, type HttpWirePayload } from '../../formats/http/json.js';
import { CliError } from '../../output/json.js';
import type { ErrorCode } from '../../output/error-codes.js';
import { toOutputPath, normalizePullData } from '../../core/path-output.js';
import type { PullOptions, PullResult } from './pull-shared.js';

export async function runPullHttp(objectName: string, opts: PullOptions): Promise<PullResult> {
  const icf = await IcfClient.create();
  let resp;
  try {
    resp = await icf.getHttp<HttpWirePayload>(objectName);
  } catch (error: unknown) {
    // A 404 SICF answer surfaces as a CliError from the ICF client; keep the
    // generic not-found contract used by every other pull flow.
    if (error instanceof CliError && error.code === 'HTTP_OBJECT_NOT_FOUND') {
      throw new CliError('OBJECT_NOT_FOUND', `HTTP ${objectName} does not exist`, {
        object: objectName,
        type: 'HTTP',
        nextSteps: [
          'Verify the HTTP service exists in the target system.',
          'Run `abap search <name>` to confirm the object name.',
        ],
      });
    }
    throw error;
  }
  if (resp.status !== 'success' || !resp.data) {
    const rawCode = resp.error?.code ?? 'SAP_ERROR';
    const code: ErrorCode = rawCode === 'HTTP_OBJECT_NOT_FOUND' ? 'OBJECT_NOT_FOUND' : (rawCode as ErrorCode);
    throw new CliError(code, resp.error?.message ?? `Failed to pull HTTP ${objectName}`, {
      object: objectName,
      type: 'HTTP',
      nextSteps: [
        'Verify the HTTP service exists in the target system.',
        'Run `abap search <name>` to confirm the object name.',
      ],
    });
  }

  // GET data is the nested abap-file-format payload; it carries no CLI
  // envelope fields. Keep the local file strictly AFF-shaped (the object name
  // comes from the file name), so `validate:aff` accepts a freshly pulled file.
  const local = httpArtifact.fromWire(resp.data);
  const filename = buildFilename(objectName, 'HTTP', 'main', '.json');
  const relPath = path.join(opts.dir, filename);
  const targetPath = path.resolve(process.cwd(), relPath);

  if (await fileExists(targetPath) && !opts.overwrite && !opts.skipExisting) {
    const outPath = toOutputPath(relPath);
    throw new CliError('OVERWRITE_REQUIRED', `${outPath} already exists; use --overwrite to replace it`, {
      file: outPath,
      nextSteps: ['Re-run with --overwrite to replace the existing file.'],
      example: `abap pull ${objectName} --type HTTP --overwrite`,
    });
  }
  if (await fileExists(targetPath) && opts.skipExisting) {
    const outPath = toOutputPath(relPath);
    return {
      data: normalizePullData({ object: objectName, type: 'HTTP', entries: [{ file: outPath, status: 'skipped' }], written: [], skipped: [outPath], failed: [] }),
      human: `Skipped HTTP ${objectName} (file already exists: ${outPath})`,
    };
  }

  await httpArtifact.write(targetPath, local);
  const outPath = toOutputPath(relPath);

  return {
    data: normalizePullData({
      object: objectName,
      type: 'HTTP',
      entries: [{ file: outPath, status: 'written' }],
      written: [outPath],
      skipped: [],
      failed: [],
    }),
    human: `Pulled HTTP ${objectName} to ${outPath}`,
  };
}
