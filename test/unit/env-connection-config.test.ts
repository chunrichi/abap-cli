/**
 * `loadConfig` with environment-provided connection settings: env-only mode,
 * overlays over stored profiles, credential-store bypass for SAP_PASSWORD and
 * the CONFIG_ERROR shapes for incomplete/invalid environments.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const home = vi.hoisted(() => ({ dir: '' }));
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => home.dir };
});

const getPasswordMock = vi.hoisted(() =>
  vi.fn(async (_account: string): Promise<string | null> => 'stored-pw'),
);
vi.mock('../../src/abap_cli/config/secrets.js', () => ({
  getPassword: (...args: unknown[]) => getPasswordMock(...args),
}));

const ENV_NAMES = [
  'SAP_URL',
  'SAP_USER',
  'SAP_PASSWORD',
  'SAP_CLIENT',
  'SAP_LANGUAGE',
  'SAP_INSECURE',
  'SAP_CA',
  'SAP_TRANSPORT',
  'SAP_PACKAGE',
];

interface ErrorLike {
  code?: string;
  message?: string;
  details?: { missing?: string[]; profile?: string; env?: string };
  nextSteps?: string[];
  example?: string;
}

let root: string;
let workspace: string;

function clearEnv(): void {
  for (const name of ENV_NAMES) delete process.env[name];
}

function setEnv(values: Record<string, string>): void {
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
}

function systemsPath(): string {
  return path.join(home.dir, '.abap-cli', 'systems.json');
}

function writeSystems(systems: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(systemsPath()), { recursive: true });
  fs.writeFileSync(systemsPath(), JSON.stringify({ formatVersion: 1, systems }, null, 2) + '\n', 'utf-8');
}

function writeWorkspace(config: Record<string, unknown>): void {
  fs.writeFileSync(path.join(workspace, '.abap.json'), JSON.stringify(config, null, 2) + '\n', 'utf-8');
}

async function loadProjectConfigModule() {
  vi.resetModules();
  return import('../../src/abap_cli/config/project-config.js');
}

async function captureError(fn: () => Promise<unknown>): Promise<ErrorLike> {
  try {
    await fn();
  } catch (error: unknown) {
    return error as ErrorLike;
  }
  throw new Error('expected the call to reject');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'env-config-load-'));
  fs.mkdirSync(path.join(root, '.git'));
  workspace = path.join(root, 'ws');
  fs.mkdirSync(workspace);
  home.dir = path.join(root, 'home');
  fs.mkdirSync(home.dir);
  clearEnv();
  getPasswordMock.mockClear().mockResolvedValue('stored-pw');
});

afterEach(() => {
  clearEnv();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('loadConfig with SAP_* environment connection', () => {
  it('runs env-only without .abap.json or systems.json and skips the credential store', async () => {
    setEnv({
      SAP_URL: 'https://env.example:44300/sap/bc/ui2/flp',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-secret',
      SAP_CLIENT: '200',
      SAP_LANGUAGE: 'ZH',
      SAP_INSECURE: '1',
      SAP_CA: '/etc/sap/ca.pem',
      SAP_TRANSPORT: 'TRN100',
      SAP_PACKAGE: 'ZENVPKG',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });

    expect(cfg.systemName).toBe('env');
    expect(cfg.configPath).toBeNull();
    expect(cfg.workspaceRoot).toBeNull();
    expect(cfg.transport).toBe('TRN100');
    expect(cfg.package).toBe('ZENVPKG');
    expect(cfg.sap).toMatchObject({
      url: 'https://env.example:44300',
      client: '200',
      username: 'ENVUSER',
      password: 'env-secret',
      language: 'ZH',
      insecure: true,
      caPath: '/etc/sap/ca.pem',
    });
    expect(getPasswordMock).not.toHaveBeenCalled();

    const metaOnly = await loadConfig({ cwd: workspace, withSecret: false });
    expect(metaOnly.sap.password).toBe('');
    expect(getPasswordMock).not.toHaveBeenCalled();
  });

  it('uses SAP_PASSWORD over the credential store for a bound profile', async () => {
    writeSystems({
      dev: {
        url: 'https://stored.example:44300',
        client: '100',
        username: 'STOREDUSER',
        language: 'EN',
      },
    });
    writeWorkspace({ system: 'dev', transport: 'TRDEV', package: 'ZDEV' });
    setEnv({ SAP_PASSWORD: 'env-secret' });

    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });

    expect(cfg.systemName).toBe('dev');
    expect(cfg.transport).toBe('TRDEV');
    expect(cfg.package).toBe('ZDEV');
    expect(cfg.sap).toMatchObject({
      url: 'https://stored.example:44300',
      client: '100',
      username: 'STOREDUSER',
      password: 'env-secret',
      language: 'EN',
    });
    expect(getPasswordMock).not.toHaveBeenCalled();
  });

  it('reads the stored password when SAP_PASSWORD is unset', async () => {
    writeSystems({
      dev: {
        url: 'https://stored.example:44300',
        client: '100',
        username: 'STOREDUSER',
        language: 'EN',
      },
    });
    writeWorkspace({ system: 'dev' });

    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });
    expect(cfg.sap.password).toBe('stored-pw');
    expect(getPasswordMock).toHaveBeenCalledWith('dev');
  });

  it('overrides stored connection fields while preserving workspace defaults', async () => {
    writeSystems({
      dev: {
        url: 'https://stored.example:44300',
        client: '100',
        username: 'STOREDUSER',
        language: 'EN',
        insecure: true,
        ca: '/old/ca.pem',
      },
    });
    writeWorkspace({ system: 'dev', transport: 'TRDEV', package: 'ZDEV', sourceDir: 'src' });
    setEnv({
      SAP_URL: 'https://env.example:44300/sap/bc/adt/',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-secret',
      SAP_CLIENT: '300',
      SAP_LANGUAGE: 'DE',
      SAP_INSECURE: '0',
      SAP_CA: '/new/ca.pem',
      SAP_TRANSPORT: 'TRENV',
      SAP_PACKAGE: 'ZENV',
    });

    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });
    expect(cfg.systemName).toBe('dev');
    expect(cfg.configPath).toBe(path.join(workspace, '.abap.json'));
    expect(cfg.workspaceRoot).toBe(workspace);
    expect(cfg.transport).toBe('TRDEV');
    expect(cfg.package).toBe('ZDEV');
    expect(cfg.sap).toMatchObject({
      url: 'https://env.example:44300',
      username: 'ENVUSER',
      password: 'env-secret',
      client: '300',
      language: 'DE',
      insecure: false,
      caPath: '/new/ca.pem',
      sourceDir: 'src',
    });
    expect(getPasswordMock).not.toHaveBeenCalled();
  });

  it('allows the reserved "env" system binding in .abap.json', async () => {
    writeWorkspace({ system: 'env', transport: 'TRW', package: 'ZW' });
    setEnv({
      SAP_URL: 'https://env.example:44300',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-secret',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });
    expect(cfg.systemName).toBe('env');
    expect(cfg.transport).toBe('TRW');
    expect(cfg.package).toBe('ZW');
    expect(cfg.sap.url).toBe('https://env.example:44300');
  });

  it('accepts .abap.json without a system when env defines the connection', async () => {
    writeWorkspace({ transport: 'TRW', package: 'ZW' });
    setEnv({
      SAP_URL: 'https://env.example:44300',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-secret',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });
    expect(cfg.systemName).toBe('env');
    expect(cfg.transport).toBe('TRW');
    expect(cfg.package).toBe('ZW');
    expect(cfg.configPath).toBe(path.join(workspace, '.abap.json'));
  });

  it('prefers workspace transport/package over env defaults', async () => {
    writeWorkspace({ transport: 'TRW', package: 'ZW' });
    setEnv({
      SAP_URL: 'https://env.example:44300',
      SAP_USER: 'ENVUSER',
      SAP_TRANSPORT: 'TRENV',
      SAP_PACKAGE: 'ZENV',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const cfg = await loadConfig({ cwd: workspace });
    expect(cfg.transport).toBe('TRW');
    expect(cfg.package).toBe('ZW');
  });

  it('keeps rejecting a workspace bound to a missing profile even when env is complete', async () => {
    writeWorkspace({ system: 'ghost' });
    setEnv({
      SAP_URL: 'https://env.example:44300',
      SAP_USER: 'ENVUSER',
      SAP_PASSWORD: 'env-secret',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const error = await captureError(() => loadConfig({ cwd: workspace }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.details?.missing).toEqual(['system profile']);
    expect(error.details?.profile).toBe('ghost');
  });

  it('reports an incomplete environment connection instead of a missing system', async () => {
    setEnv({ SAP_URL: 'https://env.example:44300' });
    const { loadConfig } = await loadProjectConfigModule();
    const error = await captureError(() => loadConfig({ cwd: workspace }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.message).toContain('Incomplete environment connection');
    expect(error.details).toEqual({ missing: ['SAP_USER'], env: true });
    expect(error.nextSteps?.join(' ')).toContain('SAP_USER');
  });

  it('keeps the original missing-system error when no env connection is present', async () => {
    const { loadConfig } = await loadProjectConfigModule();
    const error = await captureError(() => loadConfig({ cwd: workspace }));
    expect(error.code).toBe('CONFIG_ERROR');
    expect(error.details?.missing).toEqual(['system']);
  });

  it('maps invalid env values to CONFIG_ERROR naming the variable', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ SAP_URL: 'not-a-url', SAP_USER: 'U' }, 'SAP_URL'],
      [{ SAP_URL: 'https://sap.example', SAP_USER: 'U', SAP_CLIENT: '12' }, 'SAP_CLIENT'],
      [{ SAP_URL: 'https://sap.example', SAP_USER: 'U', SAP_LANGUAGE: 'ENG' }, 'SAP_LANGUAGE'],
      [{ SAP_URL: 'https://sap.example', SAP_USER: 'U', SAP_INSECURE: 'maybe' }, 'SAP_INSECURE'],
    ];
    for (const [env, variable] of cases) {
      clearEnv();
      setEnv(env);
      const { loadConfig } = await loadProjectConfigModule();
      const error = await captureError(() => loadConfig({ cwd: workspace }));
      expect(error.code).toBe('CONFIG_ERROR');
      expect(error.details?.env).toBe(variable);
      expect(error.message).toContain(variable);
      expect(error.nextSteps?.join(' ')).toContain(variable);
    }
  });

  it('invalidates the config cache when environment values change', async () => {
    setEnv({
      SAP_URL: 'https://a.example:44300',
      SAP_USER: 'USER1',
      SAP_PASSWORD: 'pw1',
    });
    const { loadConfig } = await loadProjectConfigModule();
    const first = await loadConfig({ cwd: workspace });
    expect(first.sap.url).toBe('https://a.example:44300');
    expect(first.sap.password).toBe('pw1');

    setEnv({ SAP_URL: 'https://b.example:44300', SAP_USER: 'USER2', SAP_PASSWORD: 'pw2' });
    const second = await loadConfig({ cwd: workspace });
    expect(second.sap.url).toBe('https://b.example:44300');
    expect(second.sap.username).toBe('USER2');
    expect(second.sap.password).toBe('pw2');
  });
});
