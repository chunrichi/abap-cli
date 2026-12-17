import type { adtDiscovery } from 'abap-adt-api/build/api/discovery.js';
import { buildBasicAuth } from './basic-auth.js';
import { withRawAdtSession } from './raw-adt-session.js';
import { getPassword } from '../config/secrets.js';
import { getSystem, upsertSystem } from '../config/user-config.js';
import { CliError } from '../output/json.js';

/** Capability record persisted on SystemProfile. */
export interface TextpoolCapability {
  read: boolean;
  write: boolean;
  checkedAt: string;
  /**
   * Probe that produced the record. Records written by the retired empty-PUT
   * probe carry no marker and are treated as stale: that probe addressed a
   * throwaway program that never exists, so its `false` says nothing about
   * whether the endpoint is there.
   */
  method?: string;
}

/** Marker for the discovery-based probe. */
export const TEXTPOOL_PROBE_METHOD = 'discovery-v1';

/**
 * Probe outcome. `reached` separates "logged in but the endpoint is missing"
 * (ECC → read/write=false) from "never reached the system" (bad password,
 * unreachable host): only a reached probe may be persisted, otherwise a
 * transient outage would pin the profile to false/false.
 */
export interface TextpoolProbeResult extends TextpoolCapability {
  reached: boolean;
}

/**
 * Text-elements collection advertised by `/sap/bc/adt/discovery`:
 * `/sap/bc/adt/textelements/{programs|classes|functiongroups}`. The service is
 * absent on releases before SAP_BASIS 7.51 (ECC EHP7/EHP8) — there is no
 * endpoint to probe, so discovery membership IS the capability.
 */
const TEXTPOOL_COLLECTION = /\/sap\/bc\/adt\/textelements(?:\/|$)/i;

/** True when the system advertises the ADT text-elements service. */
export async function detectTextpoolEndpoint(
  httpClient: Parameters<typeof adtDiscovery>[0],
): Promise<boolean> {
  // Loaded on first network use so local commands that merely import this
  // module (`profile` / `init`) do not pay for the ADT client package. The
  // module is CJS: bundled dynamic imports carry its exports on `default`.
  const mod = await import('abap-adt-api/build/api/discovery.js');
  const discovery = mod.adtDiscovery ?? mod.default?.adtDiscovery;
  if (!discovery) throw new CliError('SAP_ERROR', 'ADT discovery module is unavailable');
  const workspaces = await discovery(httpClient);
  return workspaces.some((workspace) =>
    (workspace.collection ?? []).some((collection) => TEXTPOOL_COLLECTION.test(String(collection.href ?? ''))),
  );
}

/**
 * One-shot probe against ONE named profile (record once at connect/init, reuse
 * afterwards). It never borrows the current workspace's connection: `profile
 * add` may run in a directory bound to a different system, and `init` may be
 * creating a brand-new profile.
 *
 * Endpoint presence is read/write capability: the same text-elements resource
 * serves GET and PUT, so a system that advertises the collection can write.
 * Authorization is not probed — a PUT without S_DEVELOP fails at write time
 * with a real SAP error, which is more honest than caching "unsupported".
 *
 * Never throws: any probe failure degrades to read=false/write=false/reached=false
 * rather than blocking the calling command (init / profile add stay non-blocking).
 */
export async function probeTextpoolCapability(systemName: string): Promise<TextpoolProbeResult> {
  const checkedAt = new Date().toISOString();
  const profile = getSystem(systemName);
  if (!profile) {
    return { read: false, write: false, reached: false, checkedAt, method: TEXTPOOL_PROBE_METHOD };
  }

  let read = false;
  let write = false;
  let reached = false;
  try {
    const password = (await getPassword(systemName)) ?? '';
    const auth = buildBasicAuth({
      url: profile.url,
      client: profile.client || '100',
      username: profile.username,
      password,
      language: profile.language || 'EN',
      insecure: profile.insecure ?? process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0',
      caPath: profile.ca || '',
      sourceDir: process.cwd(),
    });
    await withRawAdtSession(
      {
        url: profile.url,
        username: profile.username,
        password: auth.password,
        client: profile.client || '100',
        language: profile.language || 'EN',
        options: auth.options,
      },
      async (client) => {
        const supported = await detectTextpoolEndpoint(client.httpClient);
        // `reached` flips only after discovery answered: a 401/ICM error must
        // not be persisted as "this system cannot write text elements".
        reached = true;
        read = supported;
        write = supported;
      },
    );
  } catch {
    read = false;
    write = false;
  }
  return { read, write, reached, checkedAt, method: TEXTPOOL_PROBE_METHOD };
}

/**
 * Fill the capability cache when it is missing or was produced by the retired
 * probe. Uses the caller's already-open ADT session (no second SAP login) and
 * persists on success only. Any failure returns whatever was cached so the
 * router can still apply its conservative defaults.
 */
export async function ensureTextpoolCapability(
  systemName: string,
  detect: () => Promise<boolean>,
): Promise<TextpoolCapability | undefined> {
  const cached = readCapability(systemName);
  if (cached?.method === TEXTPOOL_PROBE_METHOD) return cached;
  let supported: boolean;
  try {
    supported = await detect();
  } catch {
    // Namespace/authorization restrictions can hide discovery; keep whatever
    // evidence the profile already has instead of pinning a new verdict.
    return cached;
  }
  const capability: TextpoolCapability = {
    read: supported,
    write: supported,
    checkedAt: new Date().toISOString(),
    method: TEXTPOOL_PROBE_METHOD,
  };
  try {
    await recordCapability(systemName, capability);
  } catch {
    // Environment-defined connections (and other profiles without a stored
    // record) cannot persist the verdict; keep it for this call so the router
    // still uses the probe result instead of falling back to conservative
    // defaults.
  }
  return capability;
}

/** Persist the probe result (and optional system release) onto a SystemProfile. */
export async function recordCapability(
  systemName: string,
  cap: TextpoolCapability & { systemVersion?: string },
): Promise<void> {
  const current = getSystem(systemName);
  if (!current) {
    throw new CliError('CONFIG_ERROR', `System profile '${systemName}' not found; cannot record textpool capability`, {
      nextSteps: [`Re-run abap init to create profile '${systemName}'.`],
    });
  }
  upsertSystem(systemName, {
    ...current,
    ...(cap.systemVersion ? { systemVersion: cap.systemVersion } : {}),
    adtTextpool: {
      read: cap.read,
      write: cap.write,
      checkedAt: cap.checkedAt,
      method: cap.method ?? TEXTPOOL_PROBE_METHOD,
    },
  });
}

/**
 * Read the cached capability for a system. Returns undefined when the profile has
 * no adtTextpool record (not probed yet) — callers apply conservative defaults.
 */
export function readCapability(systemName: string): TextpoolCapability | undefined {
  return getSystem(systemName)?.adtTextpool;
}
