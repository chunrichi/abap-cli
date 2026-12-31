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
  if (tr) return tr;
  if (configTransport) return configTransport;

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
  for (const target of [...result.workbench, ...result.customizing]) {
    const modifiable = (target.modifiable ?? []) as unknown as ModifiableRequest[];
    for (const request of modifiable) {
      const number = asTransportString(request['tm:number']).trim();
      if (!number) continue;
      fallback ??= number;
      const owner = upper(request['tm:owner']);
      // Prefer the current user's own modifiable task inside the request: the
      // transport task — not the enclosing request header — is the corrNr SAP
      // expects for writes, including requests owned by another user.
      for (const task of request.tasks ?? []) {
        const taskNumber = asTransportString(task['tm:number']).trim();
        if (taskNumber && upper(task['tm:owner']) === wanted) {
          return taskNumber;
        }
      }
      if (owner === wanted) return number;
    }
  }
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
