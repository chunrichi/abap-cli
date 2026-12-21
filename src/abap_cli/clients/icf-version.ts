import { IcfClient } from './icf-client.js';
import { CliError } from '../output/json.js';
import { probeAdtRuntime, type AdtRuntime } from '../adc/runtime-probe.js';

/**
 * ICF service URL prefix. Historically `/sap/zabap_vibe`; renamed to
 * `/sap/abap_cli` to align the deployed SICF node name with the package
 * name (`abap-cli`) and CLI binary (`abap`).
 *
 * Existing deployments on `/sap/zabap_vibe` keep working because:
 *   - The ABAP handler reads `gc_service` from its own constants and
 *     dispatches regardless of the URL prefix.
 *   - Users upgrading must `abap deploy --yes` once to recreate the SICF
 *     node at the new path; old nodes stay visible until manually removed.
 */
export const ICF_BASE_PATH = '/sap/abap_cli';

/** Bundled expected version of the abap_cli ICF service.
 *  Bumped 0.1.0 → 0.2.0 for DDIC CRUD + textpool support;
 *  bumped 0.2.0 → 0.3.0 for read-only table data query support;
 *  bumped 0.3.0 → 0.4.0 for select rows native-typed values;
 *  bumped 0.4.0 → 0.5.0 for TABL/STRU pull via zcl_abap_vibe_tabl_format,
 *  abap-file-format three-piece layout (main + ddic + settings.json);
 *  bumped 0.5.0 → 0.6.0 for MIME repository create/delete/push in the ICF
 *  handler (dispatch_mime on /mime/folder + /mime/resources);
 *  bumped 0.6.0 → 1.0.0 with the 1.0.0 CLI release (versions are unified:
 *  package.json == ICF service == CHANGELOG).
 *  Root version check stays backward compatible.
 *  2.0.0: ICF handler runs stateless (no SAP user session per request).
 *  2.1.0: NROB create accepts an empty subType (no sub-object number ranges).
 *  2.2.0: no ICF handler change; version stays unified with the CLI release.
 *  2.3.0: GET /whoami reports the session identity from the SAP system.
 *  2.4.0: GET/POST/DELETE /sm59 manage SM59 HTTP destinations (RFCTYPE='G').
 *  2.5.0: GET/POST/DELETE /srfc manage UCON RFC services and /oa2p manage
 *         OAuth 2.0 client profiles.
 *  2.6.0: GET/POST/PUT/DELETE /jobd manage SM36 application job definitions;
 *         GET /aff/<TYPE>/<NAME> serializes AFF objects (ENHO / ENHS).
 *  2.6.1: TABL/STRU create honors the DDL enhancement category and maps
 *         abap.string / abap.rawstring to the DDIC codes STRG / RSTR.
 *  2.7.0: GET/POST/DELETE /ucon_http manage UCON HTTP services
 *         (UCONHTTPSERVHEAD handlers / description / ICF node link).
 *  2.8.0: ICF handler fixes so the merged class activates on S/4HANA
 *         (UCON HTTP API/SQL types, JOBD dynamic SQL escaping).
 *  2.8.1: no ICF handler change; version stays unified with the CLI release. */
export const ICF_SERVICE_VERSION = '2.8.1';

export type IcfDeploymentStatus = 'not_deployed' | 'current' | 'outdated' | 'unreachable';

export interface IcfDeploymentInfo {
  status: IcfDeploymentStatus;
  remoteVersion?: string;
  expectedVersion: string;
  error?: { code: string; message: string };
  /**
   * True when the probe itself failed (timeout, connection refusal, 5xx, stale
   * session) instead of returning a definitive answer. Consumers must not
   * treat `status:'unreachable'` as "not installed": absence is only confirmed
   * by `status:'not_deployed'` (an explicit 404 / not-found).
   */
  probeFailed?: boolean;
  /** detected ADT runtime tier (steampunk → icfSetupBlocked=true). */
  runtime?: AdtRuntime;
  /** true when system blocks cl_icf_tree (Steampunk whitelist). */
  icfSetupBlocked?: boolean;
}

/**
 * Read the deployed service version from the ICF root endpoint.
 * Returns undefined when the response has no usable version field.
 */
export async function readRemoteVersion(): Promise<string | undefined> {
  const client = await IcfClient.create();
  const resp = await client.get<{ service?: unknown; version?: unknown }>('/');
  if (resp.status !== 'success' || !resp.data) return undefined;
  const v = resp.data.version;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export function compareVersions(remote: string, expected: string): 'current' | 'outdated' {
  return remote === expected ? 'current' : 'outdated';
}

/**
 * Probe ICF deployment state (four states).
 * Never throws: not_deployed / unreachable are reported, not raised.
 * `unreachable` means the probe failed — not that the service is absent — and
 * is tagged with `probeFailed: true` so callers can distinguish the two.
 *
 * When `profileName` is provided, also detects ADT runtime tier
 * (steampunk → icfSetupBlocked=true). The runtime probe runs in parallel
 * with the version probe so latency stays at ~1 round-trip.
 */
export async function checkIcfDeployment(profileName?: string): Promise<IcfDeploymentInfo> {
  const runtimeProbe = profileName ? probeAdtRuntime(profileName).catch(() => undefined) : Promise.resolve(undefined);
  let remoteVersion: string | undefined;
  try {
    remoteVersion = await readRemoteVersion();
  } catch (error) {
    // A 404 (or an explicit not-found envelope) positively establishes "not
    // deployed". Everything else — timeout, connection refused, 5xx, stale
    // session — leaves the answer UNKNOWN, so it must not be reported as a
    // confirmed absence (F-19: probe failure used to surface as
    // `installed:false, status:'unreachable'`).
    const httpStatus =
      error instanceof CliError && error.details
        ? (error.details.httpStatus as number | undefined)
        : undefined;
    const code = error instanceof CliError ? error.code : 'SAP_ERROR';
    const message = error instanceof Error ? error.message : String(error);
    const runtime = await runtimeProbe;
    if (httpStatus === 404 || code === 'NOT_FOUND' || code === 'OBJECT_NOT_FOUND') {
      return {
        status: 'not_deployed',
        expectedVersion: ICF_SERVICE_VERSION,
        ...(runtime ? { runtime: runtime.runtime, icfSetupBlocked: runtime.icfSetupBlocked } : {}),
      };
    }
    return {
      status: 'unreachable',
      expectedVersion: ICF_SERVICE_VERSION,
      error: { code, message },
      probeFailed: true,
      ...(runtime ? { runtime: runtime.runtime, icfSetupBlocked: runtime.icfSetupBlocked } : {}),
    };
  }
  // 200 without a version → unknown, prompt overwrite rather than crash (edge case).
  if (remoteVersion === undefined) {
    const runtime = await runtimeProbe;
    return {
      status: 'outdated',
      expectedVersion: ICF_SERVICE_VERSION,
      ...(runtime ? { runtime: runtime.runtime, icfSetupBlocked: runtime.icfSetupBlocked } : {}),
    };
  }
  const runtime = await runtimeProbe;
  return {
    status: compareVersions(remoteVersion, ICF_SERVICE_VERSION),
    remoteVersion,
    expectedVersion: ICF_SERVICE_VERSION,
    ...(runtime ? { runtime: runtime.runtime, icfSetupBlocked: runtime.icfSetupBlocked } : {}),
  };
}
