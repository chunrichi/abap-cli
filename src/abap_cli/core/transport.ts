import type { AdtClientWrapper } from '../clients/adt-client.js';
import { CliError } from '../output/json.js';

/**
 * True for SAP local packages (`$TMP`, `$CRW`, `$ZADT_TEST`, ...).
 *
 * SAP reserves the `$` prefix for LOCAL packages: their objects are never
 * recorded in a transport request, so write flows must not require `--tr` for
 * them. Only `$`-prefixed packages are transport-free — the DEVC naming rule
 * also accepts a `TEST` prefix when *creating* a local package, which is a
 * separate package-creation constraint (see `formats/devc/json.ts`).
 */
export function isLocalPackageName(packageName: string | undefined | null): boolean {
  return (packageName ?? '').trim().startsWith('$');
}

/** Normalize a transport metadata value that may arrive with a non-string type. */
export function asTransportString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** Minimal ADT lock response shape used by the write flows. */
export interface AdtLockLike {
  LOCK_HANDLE?: string;
  CORRNR?: unknown;
  IS_LOCAL?: unknown;
}

/** Minimal ADT transport-info shape used by the lock/transport lookups. */
export interface TransportInfoLike {
  TRANSPORTS?: unknown[];
  [key: string]: unknown;
}

/**
 * Parent function-group URL for a function-module object or source URL.
 *
 * Function modules are addressed through their own child URI
 * (`<group>/fmodules/<fm>[/source/...]`), but SAP stores the edit lock and the
 * transport binding on the enclosing function group. Flows that lock or locate
 * a function module fall back to this parent URL when the child URI has no
 * lock / transport entry.
 */
export function fugrParentUrl(objectUrl: string): string | undefined {
  const match = /^(.+\/functions\/groups\/[^/]+)\/fmodules\/[^/]+/i.exec(objectUrl.trim());
  return match?.[1];
}

/**
 * Lock an object, falling back to its parent function group when the child
 * URI refuses the lock (SAP keeps function-module locks on the group).
 * Returns the lock and the URL that actually owns it so unlock addresses the
 * same resource.
 */
export async function lockWithFugrFallback(
  client: AdtClientWrapper,
  objectUrl: string,
): Promise<{ lock: AdtLockLike & { LOCK_HANDLE: string }; lockUrl: string }> {
  const tryLock = async (url: string): Promise<AdtLockLike & { LOCK_HANDLE: string }> => {
    const lock = (await client.lock(url)) as unknown as AdtLockLike;
    const handle = asTransportString(lock?.LOCK_HANDLE);
    if (!handle) {
      throw new CliError('LOCK_FAILED', `SAP returned no LOCK_HANDLE for ${url}`);
    }
    return { ...lock, LOCK_HANDLE: handle };
  };
  try {
    return { lock: await tryLock(objectUrl), lockUrl: objectUrl };
  } catch (primaryError: unknown) {
    const parentUrl = fugrParentUrl(objectUrl);
    if (!parentUrl || parentUrl === objectUrl) throw primaryError;
    try {
      return { lock: await tryLock(parentUrl), lockUrl: parentUrl };
    } catch {
      throw primaryError;
    }
  }
}

/**
 * The transport request actually used for a write: the edit lock's CORRNR
 * (lock header request) wins over any preselected number; only when the lock
 * reports none does the preselected value apply.
 */
export function transportFromLock(lock: AdtLockLike | undefined, selected: string | undefined): string {
  const fromLock = asTransportString(lock?.CORRNR).trim();
  if (fromLock) return fromLock;
  return (selected ?? '').trim();
}

/**
 * Read transport/lock ownership for an object, falling back to the parent
 * function group when the object is a function module without its own
 * transport entry.
 */
export async function transportInfoWithFugrFallback<T extends TransportInfoLike>(
  client: AdtClientWrapper,
  sourceUrl: string,
): Promise<T> {
  const hasTransports = (info: T | undefined): boolean =>
    Array.isArray(info?.TRANSPORTS) && info.TRANSPORTS.length > 0;
  let own: T | undefined;
  let ownError: unknown;
  try {
    own = (await client.transportInfo(sourceUrl)) as unknown as T;
  } catch (error: unknown) {
    ownError = error;
  }
  if (own && hasTransports(own)) return own;
  const parentUrl = fugrParentUrl(sourceUrl);
  if (parentUrl && parentUrl !== sourceUrl) {
    try {
      const parent = (await client.transportInfo(parentUrl)) as unknown as T;
      if (hasTransports(parent)) return parent;
    } catch {
      // Best effort: report the object's own result/error below.
    }
  }
  if (ownError) throw ownError;
  return own as T;
}

/**
 * Map a transport task number to its enclosing request number. SAP checks the
 * lock header request, so `--tr <task>` must resolve to the request header.
 * Already-request numbers and unknown values are returned unchanged.
 */
export async function mapTransportToRequest(client: AdtClientWrapper, number: string): Promise<string> {
  const input = number.trim();
  if (!input) return input;
  const wanted = input.toUpperCase();
  try {
    const user = client.getConfig?.()?.sap?.username ?? '';
    if (!user || typeof client.userTransports !== 'function') return input;
    const result = await client.userTransports(user);
    type ModifiableRequest = {
      'tm:number'?: unknown;
      tasks?: { 'tm:number'?: unknown }[];
    };
    for (const target of [...(result.workbench ?? []), ...(result.customizing ?? [])]) {
      const modifiable = (target.modifiable ?? []) as unknown as ModifiableRequest[];
      for (const request of modifiable) {
        const requestNumber = asTransportString(request['tm:number']).trim();
        if (!requestNumber) continue;
        if (requestNumber.toUpperCase() === wanted) return requestNumber;
        for (const task of request.tasks ?? []) {
          const taskNumber = asTransportString(task['tm:number']).trim();
          if (taskNumber && taskNumber.toUpperCase() === wanted) return requestNumber;
        }
      }
    }
  } catch {
    // Best-effort mapping continues with the transport-details lookup.
  }
  try {
    if (typeof client.transportDetails === 'function') {
      const details = (await client.transportDetails(input)) as unknown as {
        'tm:number'?: unknown;
      };
      const resolved = asTransportString(details?.['tm:number']).trim();
      if (resolved) return resolved;
    }
  } catch {
    // Best-effort mapping: an unresolvable number passes through verbatim.
  }
  return input;
}

/**
 * The transport request to attach to a write: `$`-prefixed local packages are
 * transport-free, so a stray `--tr` is dropped instead of reaching the wire
 * (SAP would ignore it for a local object, but the CLI must not report it as
 * used). Non-local callers have already validated that a request is present.
 */
export function transportForPackage(
  packageName: string | undefined | null,
  transport: string | undefined,
): string | undefined {
  return isLocalPackageName(packageName) ? undefined : transport;
}

/**
 * Resolve the transport request: --tr > project config > user's first modifiable request.
 * Throws NO_TRANSPORT when nothing is available.
 *
 * When `transportOptional` is true (the caller targets a local package, e.g.
 * `$TMP` / `$CRW`), an empty string is always returned: local objects are
 * never recorded in a transport request, so the explicit `--tr`, the project
 * config default and the user's open requests must not be attached. Callers
 * decide local-ness beforehand ({@link isLocalPackageName}).
 */
export async function resolveTransport(
  client: AdtClientWrapper,
  tr?: string,
  configTransport?: string,
  opts: { transportOptional?: boolean } = {},
): Promise<string> {
  if (opts.transportOptional) return '';
  if (tr) return mapTransportToRequest(client, tr);
  if (configTransport) return mapTransportToRequest(client, configTransport);

  const user = client.getConfig().sap.username;
  const wanted = user.trim().toUpperCase();
  const result = await client.userTransports(user);
  type ModifiableRequest = {
    'tm:number'?: unknown;
    'tm:owner'?: unknown;
    tasks?: { 'tm:number'?: unknown; 'tm:owner'?: unknown }[];
  };
  const upper = (value: unknown): string => asTransportString(value).trim().toUpperCase();
  let fallback: string | undefined;
  let foreignWithOwnTask: string | undefined;
  for (const target of [...result.workbench, ...result.customizing]) {
    const modifiable = (target.modifiable ?? []) as unknown as ModifiableRequest[];
    for (const request of modifiable) {
      const number = asTransportString(request['tm:number']).trim();
      if (!number) continue;
      fallback ??= number;
      const owner = upper(request['tm:owner']);
      // SAP checks the lock header request, not the task number (E071 task).
      // Always select the request header even when a current-user task lives
      // inside a request owned by someone else; --tr task input is mapped by
      // mapTransportToRequest.
      if (owner === wanted) return number;
      const hasOwnTask = (request.tasks ?? []).some(
        (task) => upper(task['tm:owner']) === wanted && asTransportString(task['tm:number']).trim() !== '',
      );
      if (hasOwnTask) foreignWithOwnTask ??= number;
    }
  }
  if (foreignWithOwnTask) return foreignWithOwnTask;
  if (fallback) return fallback;
  throw new CliError('NO_TRANSPORT', 'No transport request available; specify one with --tr', {
    nextSteps: ['Re-run with --tr <request> (e.g. --tr NDK123456).', "Create one with 'abap transport create'."],
    example: 'abap push src/foo.abap --tr NDK123456',
    references: 'skills/abap-cli-setup/references/errors.md#no_transport',
  });
}

/**
 * Pick the transport number for the current user from a `transportInfo`
 * TRANSPORTS list. Entries can include a foreign request header plus the
 * current user's task; prefer the entry owned by the current user and only
 * fall back to the first entry when no owner is reported.
 */
export function pickCurrentUserTransport(
  transports: readonly { TRKORR?: unknown; AS4USER?: unknown }[] | undefined,
  user: string,
): string | undefined {
  const list = (transports ?? [])
    .map((entry) => ({
      number: asTransportString(entry?.TRKORR).trim(),
      owner: asTransportString(entry?.AS4USER).trim().toUpperCase(),
    }))
    .filter((entry) => entry.number !== '');
  const wanted = user.trim().toUpperCase();
  if (wanted) {
    const own = list.find((entry) => entry.owner === wanted);
    if (own) return own.number;
  }
  return list[0]?.number;
}
