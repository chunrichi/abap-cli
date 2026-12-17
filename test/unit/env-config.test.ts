/**
 * Environment-provided connection settings: parsing, validation, overlay
 * precedence and password resolution. Pure/in-process — no SAP, no files.
 */
import { describe, expect, it } from 'vitest';
import {
  ENV_SYSTEM_NAME,
  ENV_VARS,
  envConnectionStamp,
  envOverrideNamesForStored,
  envPassword,
  getRuntimePassword,
  incompleteEnvConnectionError,
  readEnvConnection,
  readEnvWorkspace,
  resolveEffectiveProfile,
} from '../../src/abap_cli/config/env-config.js';
import type { SystemProfile } from '../../src/abap_cli/config/user-config.js';

const BASE: SystemProfile = {
  url: 'https://stored.example:44300',
  client: '100',
  username: 'STOREDUSER',
  language: 'EN',
};

function thrown(fn: () => unknown): { code?: string; message?: string; details?: Record<string, unknown> } {
  try {
    fn();
  } catch (error: unknown) {
    return error as { code?: string; message?: string; details?: Record<string, unknown> };
  }
  throw new Error('expected the call to throw');
}

describe('readEnvConnection', () => {
  it('returns nothing when no SAP_* connection variable is set', () => {
    expect(readEnvConnection({})).toEqual({ present: [] });
    expect(envPassword({})).toBeUndefined();
  });

  it('reads and trims values, keeps the password byte-for-byte, and parses booleans', () => {
    const env: NodeJS.ProcessEnv = {
      SAP_URL: ' https://sap.example:44300 ',
      SAP_USER: ' DEV ',
      SAP_PASSWORD: ' p w ',
      SAP_CLIENT: '200',
      SAP_LANGUAGE: 'zh',
      SAP_INSECURE: 'true',
      SAP_CA: ' /etc/sap/ca.pem ',
    };
    expect(readEnvConnection(env)).toEqual({
      url: 'https://sap.example:44300',
      username: 'DEV',
      password: ' p w ',
      client: '200',
      language: 'zh',
      insecure: true,
      ca: '/etc/sap/ca.pem',
      present: ['SAP_URL', 'SAP_USER', 'SAP_PASSWORD', 'SAP_CLIENT', 'SAP_LANGUAGE', 'SAP_INSECURE', 'SAP_CA'],
    });
  });

  it('treats empty and whitespace-only values as unset', () => {
    const env: NodeJS.ProcessEnv = {
      SAP_URL: '   ',
      SAP_USER: '',
      SAP_PASSWORD: '',
      SAP_CLIENT: '',
      SAP_LANGUAGE: ' ',
      SAP_INSECURE: '',
      SAP_CA: '',
    };
    expect(readEnvConnection(env)).toEqual({ present: [] });
    expect(envPassword(env)).toBeUndefined();
  });

  it('accepts the documented boolean spellings for SAP_INSECURE', () => {
    for (const [raw, expected] of [
      ['1', true],
      ['true', true],
      ['YES', true],
      ['on', true],
      ['0', false],
      ['false', false],
      ['NO', false],
      ['off', false],
    ] as const) {
      expect(readEnvConnection({ SAP_INSECURE: raw }).insecure).toBe(expected);
    }
  });

  it('rejects an invalid SAP_INSECURE with CONFIG_ERROR naming the variable', () => {
    const error = thrown(() => readEnvConnection({ SAP_INSECURE: 'maybe' }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.message).toContain('SAP_INSECURE');
    expect(error.details).toEqual({ env: 'SAP_INSECURE' });
  });
});

describe('readEnvWorkspace', () => {
  it('reads SAP_TRANSPORT and SAP_PACKAGE defaults', () => {
    expect(readEnvWorkspace({ SAP_TRANSPORT: ' TRN100 ', SAP_PACKAGE: ' $TMP ' })).toEqual({
      transport: 'TRN100',
      package: '$TMP',
    });
    expect(readEnvWorkspace({})).toEqual({});
  });
});

describe('resolveEffectiveProfile', () => {
  it('returns null when no stored profile and env is incomplete', () => {
    expect(resolveEffectiveProfile(null, { SAP_URL: 'https://sap.example:44300' })).toBeNull();
    expect(resolveEffectiveProfile(null, { SAP_USER: 'DEV' })).toBeNull();
    expect(resolveEffectiveProfile(null, {})).toBeNull();
  });

  it('builds an env-only profile with defaults and a normalized URL', () => {
    const effective = resolveEffectiveProfile(null, {
      SAP_URL: 'https://sap.example:44300/sap/bc/ui2/flp?x=1',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-password',
    })!;
    expect(effective.envOnly).toBe(true);
    expect(effective.envVars).toEqual(['SAP_URL', 'SAP_USER', 'SAP_PASSWORD']);
    expect(effective.profile).toEqual({
      url: 'https://sap.example:44300',
      client: '100',
      username: 'ENVUSER',
      language: 'EN',
    });
    expect('password' in effective.profile).toBe(false);
  });

  it('honors client, language, insecure and CA in env-only mode', () => {
    const effective = resolveEffectiveProfile(null, {
      SAP_URL: 'http://localhost:8080',
      SAP_USER: 'DEV',
      SAP_CLIENT: '001',
      SAP_LANGUAGE: 'DE',
      SAP_INSECURE: 'yes',
      SAP_CA: '/etc/sap/ca.pem',
    })!;
    expect(effective.profile).toEqual({
      url: 'http://localhost:8080',
      client: '001',
      username: 'DEV',
      language: 'DE',
      insecure: true,
      ca: '/etc/sap/ca.pem',
    });
  });

  it('validates env-provided URL, client and language', () => {
    const urlError = thrown(() =>
      resolveEffectiveProfile(null, { SAP_URL: 'not-a-url', SAP_USER: 'DEV' }),
    );
    expect(urlError.code).toBe('CONFIG_ERROR');
    expect(urlError.details).toEqual({ env: 'SAP_URL' });
    expect(urlError.message).toContain('SAP_URL');

    const clientError = thrown(() =>
      resolveEffectiveProfile(null, { SAP_URL: 'https://sap.example', SAP_USER: 'DEV', SAP_CLIENT: '12' }),
    );
    expect(clientError.details).toEqual({ env: 'SAP_CLIENT' });

    const languageError = thrown(() =>
      resolveEffectiveProfile(null, { SAP_URL: 'https://sap.example', SAP_USER: 'DEV', SAP_LANGUAGE: 'ENG' }),
    );
    expect(languageError.details).toEqual({ env: 'SAP_LANGUAGE' });
  });

  it('keeps the stored profile untouched when no connection env is set', () => {
    const effective = resolveEffectiveProfile(BASE, {})!;
    expect(effective).toEqual({ profile: BASE, envVars: [], envOnly: false });
  });

  it('overlays only the fields that are present in the environment', () => {
    const effective = resolveEffectiveProfile(BASE, {
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-password',
    })!;
    expect(effective.envOnly).toBe(false);
    expect(effective.envVars).toEqual(['SAP_USER', 'SAP_PASSWORD']);
    expect(effective.profile).toEqual({ ...BASE, username: 'ENVUSER' });
  });

  it('lets env fields override stored URL, client, language, insecure and CA', () => {
    const effective = resolveEffectiveProfile(
      { ...BASE, insecure: true, ca: '/old/ca.pem', sessionPolicy: 'always-logout', systemType: 'on-prem' },
      {
        SAP_URL: 'https://env.example:44300/sap/bc/adt',
        SAP_USER: 'ENVUSER',
        SAP_CLIENT: '300',
        SAP_LANGUAGE: 'FR',
        SAP_INSECURE: '0',
        SAP_CA: '/new/ca.pem',
      },
    )!;
    expect(effective.envVars).toEqual(['SAP_URL', 'SAP_USER', 'SAP_CLIENT', 'SAP_LANGUAGE', 'SAP_INSECURE', 'SAP_CA']);
    expect(effective.profile).toMatchObject({
      url: 'https://env.example:44300',
      username: 'ENVUSER',
      client: '300',
      language: 'FR',
      insecure: false,
      ca: '/new/ca.pem',
      sessionPolicy: 'always-logout',
      systemType: 'on-prem',
    });
  });

  it('rejects an invalid env override even when the stored profile is valid', () => {
    const error = thrown(() => resolveEffectiveProfile(BASE, { SAP_URL: '::::' }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.details).toEqual({ env: 'SAP_URL' });
  });
});

describe('getRuntimePassword', () => {
  it('prefers SAP_PASSWORD and returns it untouched', async () => {
    await expect(getRuntimePassword('dev', { SAP_PASSWORD: 'from-env' })).resolves.toBe('from-env');
  });

  it('falls back to the credential store when SAP_PASSWORD is unset', async () => {
    // test/setup.ts pins the fixture backend with password "dummy".
    await expect(getRuntimePassword('dev', {})).resolves.toBe('dummy');
  });
});

describe('diagnostics helpers', () => {
  it('lists env override names in a stable order without values', () => {
    expect(
      envOverrideNamesForStored({
        SAP_PASSWORD: 'secret-value',
        SAP_URL: 'https://sap.example',
        SAP_INSECURE: '1',
      }),
    ).toEqual(['SAP_URL', 'SAP_PASSWORD', 'SAP_INSECURE']);
  });

  it('builds a stable stamp that changes when any connection env changes', () => {
    const a = envConnectionStamp({ SAP_URL: 'https://a.example', SAP_USER: 'U', SAP_PASSWORD: 'p1' });
    const same = envConnectionStamp({ SAP_URL: 'https://a.example', SAP_USER: 'U', SAP_PASSWORD: 'p1' });
    const changedPassword = envConnectionStamp({ SAP_URL: 'https://a.example', SAP_USER: 'U', SAP_PASSWORD: 'p2' });
    const changedPackage = envConnectionStamp({ SAP_URL: 'https://a.example', SAP_USER: 'U', SAP_PASSWORD: 'p1', SAP_PACKAGE: 'Z' });
    expect(a).toBe(same);
    expect(a).not.toBe(changedPassword);
    expect(a).not.toBe(changedPackage);
    expect(a).not.toContain('p1');
  });

  it('names the reserved env system and reports missing env fields with recovery', () => {
    expect(ENV_SYSTEM_NAME).toBe('env');
    const error = incompleteEnvConnectionError(readEnvConnection({ SAP_URL: 'https://sap.example' }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.details).toEqual({ missing: ['SAP_USER'], env: true });
    expect(error.nextSteps?.join(' ')).toContain('SAP_USER');
    expect(error.example).toContain('SAP_URL=');
    expect(ENV_VARS.password).toBe('SAP_PASSWORD');
  });
});
