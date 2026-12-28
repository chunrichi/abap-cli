/** Profile tier parsing, env overrides, and command access policy. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE_TIER,
  PROFILE_TIERS,
  parseProfileTier,
  resolveStoredProfileTier,
  validateProfileTier,
} from '../../src/abap_cli/config/profile-tier.js';
import {
  ENV_VARS,
  envConnectionStamp,
  envOverrideNamesForStored,
  readEnvConnection,
  resolveEffectiveProfile,
} from '../../src/abap_cli/config/env-config.js';
import {
  TIER_POLICY,
  allowedTiersFor,
  assertTierAllows,
  commandPath,
  requiredAccess,
  tierAllows,
} from '../../src/abap_cli/core/tier-policy.js';
import { COMMAND_SPECS } from '../../src/abap_cli/registry/commands.js';
import type { SystemProfile } from '../../src/abap_cli/config/user-config.js';

describe('profile tier values', () => {
  it('parses and validates dev/qa/prod (case-insensitive)', () => {
    expect(DEFAULT_PROFILE_TIER).toBe('dev');
    expect(PROFILE_TIERS).toEqual(['dev', 'qa', 'prod']);
    expect(parseProfileTier(' PROD ')).toBe('prod');
    expect(parseProfileTier('Qa')).toBe('qa');
    expect(parseProfileTier('staging')).toBeUndefined();
    expect(validateProfileTier('dev')).toBe('dev');
    expect(() => validateProfileTier('staging')).toThrowError(/Invalid tier/);
    expect(resolveStoredProfileTier(undefined)).toBe('dev');
    expect(resolveStoredProfileTier('')).toBe('dev');
    expect(resolveStoredProfileTier('qa', 'qa-box')).toBe('qa');
    expect(() => resolveStoredProfileTier('bogus', 'broken')).toThrowError(/Invalid tier 'bogus' in profile 'broken'/);
  });
});

describe('SAP_TIER environment support', () => {
  const BASE: SystemProfile = {
    url: 'https://stored.example:44300',
    client: '100',
    username: 'DEV',
    language: 'EN',
  };
  it('reads SAP_TIER and validates invalid values with CONFIG_ERROR', () => {
    expect(ENV_VARS.tier).toBe('SAP_TIER');
    const env = readEnvConnection({ SAP_TIER: ' Prod ' });
    expect(env.tier).toBe('prod');
    expect(env.present).toEqual(['SAP_TIER']);
    try {
      readEnvConnection({ SAP_TIER: 'staging' });
      throw new Error('expected throw');
    } catch (error: unknown) {
      expect(error).toMatchObject({ code: 'CONFIG_ERROR', details: { env: 'SAP_TIER' } });
    }
  });
  it('overrides / supplies tier and appears in stamp + env overrides', () => {
    const overridden = resolveEffectiveProfile(BASE, { SAP_TIER: 'qa' })!;
    expect(overridden.profile.tier).toBe('qa');
    expect(overridden.envVars).toEqual(['SAP_TIER']);
    expect(envOverrideNamesForStored({ SAP_TIER: 'prod' })).toEqual(['SAP_TIER']);
    const envOnly = resolveEffectiveProfile(null, { SAP_URL: 'https://sap.example:44300', SAP_USER: 'U', SAP_TIER: 'PROD' })!;
    expect(envOnly.profile.tier).toBe('prod');
    const a = envConnectionStamp({ SAP_TIER: 'prod' });
    const b = envConnectionStamp({ SAP_TIER: 'dev' });
    expect(a).not.toBe(b);
    expect(envConnectionStamp({ SAP_TIER: 'prod' })).toBe(a);
  });
  it('rejects an invalid stored tier even without env overrides', () => {
    expect(() => resolveEffectiveProfile({ ...BASE, tier: 'bogus' as never }, {})).toThrowError(/Invalid tier 'bogus'/);
    expect(resolveEffectiveProfile({ ...BASE, tier: 'prod' }, {})!.profile.tier).toBe('prod');
  });
});

describe('tier access policy', () => {
  it('classifies every registered command and all policy keys', () => {
    const names = new Set(COMMAND_SPECS.map((s) => s.name));
    for (const name of names) {
      const covered = Object.keys(TIER_POLICY).some((key) => key === name || key.startsWith(`${name} `));
      expect(covered, `no tier policy for command ${name}`).toBe(true);
    }
    for (const key of Object.keys(TIER_POLICY)) {
      expect(names.has(key.split(' ')[0]!), `stale tier policy key ${key}`).toBe(true);
    }
  });

  it('maps local / read / execute / write commands and preview options', () => {
    expect(requiredAccess(['profile', 'set'])).toBe('local');
    expect(requiredAccess(['analyze'])).toBe('local');
    expect(requiredAccess(['create', 'local'])).toBe('local');
    expect(requiredAccess(['pull'])).toBe('read');
    expect(requiredAccess(['select'])).toBe('read');
    expect(requiredAccess(['screens'])).toBe('read');
    expect(requiredAccess(['traces', 'show'])).toBe('read');
    expect(requiredAccess(['check', 'atc'])).toBe('read');
    expect(requiredAccess(['atc'])).toBe('read');
    expect(requiredAccess(['atc', 'doc'])).toBe('read');
    expect(requiredAccess(['transport', 'list'])).toBe('read');
    expect(requiredAccess(['deploy', 'status'])).toBe('read');
    expect(requiredAccess(['project', 'gate'])).toBe('execute');
    expect(requiredAccess(['run'])).toBe('execute');
    expect(requiredAccess(['test'])).toBe('execute');
    expect(requiredAccess(['run-report'])).toBe('execute');
    expect(requiredAccess(['push'])).toBe('write');
    expect(requiredAccess(['create'])).toBe('write');
    expect(requiredAccess(['delete'])).toBe('write');
    expect(requiredAccess(['activate'])).toBe('write');
    expect(requiredAccess(['deploy'])).toBe('write');
    expect(requiredAccess(['transport', 'create'])).toBe('write');
    expect(requiredAccess(['mime', 'push'])).toBe('write');
    expect(requiredAccess(['push'], { dryRun: true })).toBe('read');
    expect(requiredAccess(['deploy'], { dryRun: true })).toBe('read');
    expect(requiredAccess(['deploy'], { diff: true })).toBe('read');
    expect(requiredAccess(['run'], { dryRun: true })).toBe('read');
    expect(requiredAccess(['transport', 'release'], { dryRun: true })).toBe('read');
    expect(requiredAccess(['push'], { schema: true })).toBe('local');
    expect(requiredAccess(['future-command'])).toBe('write');
  });

  it('enforces the tier matrix', () => {
    for (const access of ['local', 'read'] as const) {
      for (const tier of PROFILE_TIERS) expect(tierAllows(tier, access)).toBe(true);
    }
    expect(tierAllows('dev', 'execute')).toBe(true);
    expect(tierAllows('qa', 'execute')).toBe(true);
    expect(tierAllows('prod', 'execute')).toBe(false);
    expect(tierAllows('dev', 'write')).toBe(true);
    expect(tierAllows('qa', 'write')).toBe(false);
    expect(tierAllows('prod', 'write')).toBe(false);
    expect(allowedTiersFor('write')).toEqual(['dev']);
    expect(allowedTiersFor('execute')).toEqual(['dev', 'qa']);
    expect(allowedTiersFor('read')).toEqual(['dev', 'qa', 'prod']);
  });

  it('throws TIER_BLOCKED with actionable details and allows dev/qa/read', () => {
    expect(() => assertTierAllows('prod', 'prodbox', ['search'])).not.toThrow();
    expect(() => assertTierAllows('prod', 'prodbox', ['push'], { dryRun: true })).not.toThrow();
    expect(() => assertTierAllows('qa', 'qabox', ['run'])).not.toThrow();
    expect(() => assertTierAllows('dev', 'devbox', ['push'])).not.toThrow();
    for (const [tier, profile, path, opts, expected] of [
      ['prod', 'prodbox', ['push'], {}, { requiredAccess: 'write', allowedTiers: ['dev'] }],
      ['qa', 'qabox', ['push'], {}, { requiredAccess: 'write', allowedTiers: ['dev'] }],
      ['prod', 'prodbox', ['run'], {}, { requiredAccess: 'execute', allowedTiers: ['dev', 'qa'] }],
      ['prod', 'prodbox', ['project', 'gate'], {}, { requiredAccess: 'execute', allowedTiers: ['dev', 'qa'] }],
    ] as const) {
      try {
        assertTierAllows(tier, profile, path, opts);
        throw new Error('expected TIER_BLOCKED');
      } catch (error: unknown) {
        expect(error).toMatchObject({
          code: 'TIER_BLOCKED',
          details: { tier, profile, command: path.join(' '), ...expected },
        });
        expect((error as { message: string }).message).toContain(profile);
        expect((error as { nextSteps?: string[] }).nextSteps?.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('builds command paths without the root program name', () => {
    const fake = (name: string, parent: unknown) => ({ name: () => name, parent });
    const root = fake('abap', null);
    const group = fake('project', root);
    const gate = fake('gate', group);
    expect(commandPath(gate as never)).toEqual(['project', 'gate']);
    expect(commandPath(fake('push', root) as never)).toEqual(['push']);
  });
});
