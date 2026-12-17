/**
 * textpool capability probe persistence + mixed-mode router.
 *
 * The probe is discovery-based: `/sap/bc/adt/discovery` either advertises the
 * text-elements collection or it does not. The retired probe issued an empty
 * PUT against a throwaway program, which 404s on every system and pinned the
 * cache to read=false/write=false.
 *
 * The probe is profile-targeted: it must never borrow the current workspace's
 * connection (that was the old bug — `profile add` probed the workspace system).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  probeTextpoolCapability,
  recordCapability,
  readCapability,
  ensureTextpoolCapability,
  TEXTPOOL_PROBE_METHOD,
  type TextpoolCapability,
} from '../../src/abap_cli/clients/textpool-capability.js';
import { routeTextpool } from '../../src/abap_cli/clients/textpool-router.js';

// --- seams: raw session + ADT discovery ---
const adtDiscovery = vi.fn();
const withRawAdtSession = vi.fn();
const getSystem = vi.fn();
const upsertSystem = vi.fn();

vi.mock('../../src/abap_cli/clients/raw-adt-session.js', () => ({
  withRawAdtSession: (...args: unknown[]) => withRawAdtSession(...args),
}));

vi.mock('../../src/abap_cli/clients/basic-auth.js', () => ({
  buildBasicAuth: () => ({ password: 'pw', options: {} }),
}));

vi.mock('../../src/abap_cli/config/secrets.js', () => ({
  getPassword: vi.fn(async () => 'pw'),
}));

vi.mock('abap-adt-api/build/api/discovery.js', () => ({
  adtDiscovery: (...args: unknown[]) => adtDiscovery(...args),
}));

vi.mock('../../src/abap_cli/config/user-config.js', () => ({
  getSystem: (...a: unknown[]) => getSystem(...a),
  upsertSystem: (...a: unknown[]) => upsertSystem(...a),
}));

const currentCap: TextpoolCapability = {
  read: true,
  write: true,
  checkedAt: '2026-08-06T00:00:00Z',
  method: TEXTPOOL_PROBE_METHOD,
};
const profile = { url: 'https://sap.example:44300', client: '100', username: 'DEV', language: 'EN' };

/** Let withRawAdtSession run its callback against a fake client. */
function resolveSession(): void {
  withRawAdtSession.mockImplementation(async (_config: unknown, fn: (client: unknown) => Promise<unknown>) =>
    fn({ httpClient: {} }),
  );
}

/** Discovery payload with (or without) the text-elements collections. */
function discovery(hasTextElements: boolean): never {
  const workspaces: Array<{ title: string; collection: Array<{ href: string }> }> = [
    { title: 'Programs', collection: [{ href: '/sap/bc/adt/programs/programs' }] },
  ];
  if (hasTextElements) {
    workspaces.push({
      title: 'Text Elements',
      collection: [
        { href: '/sap/bc/adt/textelements/programs' },
        { href: '/sap/bc/adt/textelements/classes' },
        { href: '/sap/bc/adt/textelements/functiongroups' },
      ],
    });
  }
  return workspaces as never;
}

describe('textpool-capability (discovery probe + persist)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveSession();
    getSystem.mockReturnValue(profile);
  });

  it('records read+write support when discovery advertises the text-elements service', async () => {
    adtDiscovery.mockResolvedValue(discovery(true));
    const cap = await probeTextpoolCapability('DEV');
    expect(cap.reached).toBe(true);
    expect(cap.read).toBe(true);
    expect(cap.write).toBe(true);
    expect(cap.method).toBe(TEXTPOOL_PROBE_METHOD);
  });

  it('records read+write=false on a system without the collection (ECC)', async () => {
    adtDiscovery.mockResolvedValue(discovery(false));
    const cap = await probeTextpoolCapability('DEV');
    expect(cap.reached).toBe(true);
    expect(cap.read).toBe(false);
    expect(cap.write).toBe(false);
  });

  it('never throws on probe failure — reached=false so callers do not persist a false verdict', async () => {
    withRawAdtSession.mockRejectedValue(new Error('network'));
    const cap = await probeTextpoolCapability('DEV');
    expect(cap.reached).toBe(false);
    expect(cap.write).toBe(false);
    expect(cap.read).toBe(false);
  });

  it('treats a discovery failure after login as not-reached (no false cache entry)', async () => {
    adtDiscovery.mockRejectedValue(new Error('403 discovery forbidden'));
    const cap = await probeTextpoolCapability('DEV');
    expect(cap.reached).toBe(false);
    expect(cap.read).toBe(false);
    expect(cap.write).toBe(false);
  });

  it('does not probe an unknown profile', async () => {
    getSystem.mockReturnValue(null);
    const cap = await probeTextpoolCapability('missing');
    expect(cap.reached).toBe(false);
    expect(withRawAdtSession).not.toHaveBeenCalled();
  });

  it('recordCapability persists to SystemProfile (method + systemVersion)', async () => {
    await recordCapability('mock', { ...currentCap, systemVersion: 'ECC 7.40' });
    expect(upsertSystem).toHaveBeenCalledWith(
      'mock',
      expect.objectContaining({
        systemVersion: 'ECC 7.40',
        adtTextpool: expect.objectContaining({ read: true, write: true, method: TEXTPOOL_PROBE_METHOD }),
      }),
    );
  });

  it('readCapability returns the recorded value and undefined when absent', () => {
    getSystem.mockReturnValue({ ...profile, adtTextpool: currentCap });
    expect(readCapability('mock')).toEqual(currentCap);
    getSystem.mockReturnValue({ ...profile });
    expect(readCapability('mock')).toBeUndefined();
  });
});

describe('ensureTextpoolCapability (lazy refresh of missing/legacy records)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveSession();
    getSystem.mockReturnValue(profile);
  });

  it('reuses a current record without probing', async () => {
    getSystem.mockReturnValue({ ...profile, adtTextpool: currentCap });
    const detect = vi.fn(async () => true);
    const cap = await ensureTextpoolCapability('DEV', detect);
    expect(detect).not.toHaveBeenCalled();
    expect(cap?.write).toBe(true);
  });

  it('re-probes a record written by the retired object probe', async () => {
    const legacy = { read: false, write: false, checkedAt: '2026-10-30T00:00:00Z' };
    getSystem.mockReturnValue({ ...profile, adtTextpool: legacy });
    const cap = await ensureTextpoolCapability('DEV', async () => true);
    expect(cap).toMatchObject({ read: true, write: true, method: TEXTPOOL_PROBE_METHOD });
    expect(upsertSystem).toHaveBeenCalled();
  });

  it('returns the probed capability for an env-only connection that has no stored profile', async () => {
    getSystem.mockReturnValue(null);
    const detect = vi.fn(async () => true);
    const cap = await ensureTextpoolCapability('env', detect);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(cap).toMatchObject({ read: true, write: true, method: TEXTPOOL_PROBE_METHOD });
    expect(upsertSystem).not.toHaveBeenCalled();
  });

  it('keeps the cached record when detection fails', async () => {
    const legacy = { read: false, write: true, checkedAt: '2026-10-30T00:00:00Z' };
    getSystem.mockReturnValue({ ...profile, adtTextpool: legacy });
    const cap = await ensureTextpoolCapability('DEV', async () => {
      throw new Error('discovery blocked');
    });
    expect(cap).toEqual(legacy);
    expect(upsertSystem).not.toHaveBeenCalled();
  });
});

describe('textpool-router (route from capability, no runtime fallback)', () => {
  it('routes writes to ADT when capability write=true', () => {
    expect(routeTextpool('mock', 'write', currentCap)).toBe('adt');
  });

  it('routes writes to ICF when capability write=false (ECC)', () => {
    expect(routeTextpool('mock', 'write', { ...currentCap, write: false })).toBe('icf');
  });

  it('routes reads to ADT when capability read=true', () => {
    expect(routeTextpool('mock', 'read', { ...currentCap, write: false })).toBe('adt');
  });

  it('falls back to conservative defaults when capability is absent, no runtime probe', () => {
    expect(routeTextpool('mock', 'read', null)).toBe('adt');
    expect(routeTextpool('mock', 'write', null)).toBe('icf');
    expect(adtDiscovery).not.toHaveBeenCalled();
  });
});
