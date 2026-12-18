/**
 * End-to-end `SAP_*` environment connection against the mock ADT service:
 *   - env-only mode works with no `.abap.json`, no `systems.json` and no
 *     credential store (backend `none`), reporting the reserved `env` profile;
 *   - env variables override a workspace-bound stored profile (URL/USER/PASSWORD);
 *   - an incomplete environment connection yields CONFIG_ERROR (exit 3) with
 *     the missing variable in nextSteps.
 */
import { describe, expect, it, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import * as net from 'node:net';
import { join, resolve } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';

const ROOT = resolve(__dirname, '../..');
const CLI = resolve(ROOT, 'dist/index.js');
const hasBuiltCli = existsSync(CLI);
const MOCK = resolve(ROOT, 'test/integration/mock-adt/server.js');

const SAP_ENV = [
  'SAP_URL',
  'SAP_USER',
  'SAP_PASSWORD',
  'SAP_CLIENT',
  'SAP_LANGUAGE',
  'SAP_INSECURE',
  'SAP_CA',
  'SAP_TRANSPORT',
  'SAP_PACKAGE',
  'SAP_TIER',
];

const TMP_ROOT = mkdtempSync(join(os.tmpdir(), 'abap-env-conn-'));
const TMP_HOME = join(TMP_ROOT, 'home');
const TMP_ENV_ONLY = join(TMP_ROOT, 'env-only');
const TMP_BOUND_HOME = join(TMP_ROOT, 'bound-home');
const TMP_BOUND = join(TMP_ROOT, 'bound');
for (const dir of [TMP_HOME, TMP_ENV_ONLY, TMP_BOUND_HOME, TMP_BOUND]) {
  mkdirSync(dir, { recursive: true });
}
mkdirSync(join(TMP_BOUND_HOME, '.abap-cli'), { recursive: true });
writeFileSync(
  join(TMP_BOUND_HOME, '.abap-cli', 'systems.json'),
  JSON.stringify({
    formatVersion: 1,
    systems: {
      dev: {
        url: 'http://localhost:1',
        client: '100',
        username: 'STOREDUSER',
        language: 'EN',
      },
    },
  }),
);
writeFileSync(join(TMP_BOUND, '.abap.json'), JSON.stringify({ system: 'dev' }) + '\n');

function getFreePort(): Promise<number> {
  return new Promise((resolveP, rejectP) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port ? resolveP(port) : rejectP(new Error('no free port'))));
    });
    srv.on('error', rejectP);
  });
}

function startMock(port: number): Promise<ChildProcess> {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn('node', [MOCK, String(port)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });
    const onData = (chunk: Buffer) => {
      if (chunk.toString().includes('Mock ADT listening')) {
        proc.stdout?.off('data', onData);
        resolveP(proc);
      }
    };
    proc.stdout?.on('data', onData);
    proc.on('error', rejectP);
    setTimeout(() => rejectP(new Error('mock-adt startup timeout')), 5000);
  });
}

interface RunResult {
  stdout: string;
  stderr: string;
  exit: number;
}

function runCli(
  args: string[],
  cwd: string,
  home: string,
  extraEnv: Record<string, string>,
): Promise<RunResult> {
  return new Promise((resolveP, rejectP) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of SAP_ENV) delete env[name];
    const proc = spawn('node', [CLI, ...args], {
      cwd,
      env: {
        ...env,
        HOME: home,
        USERPROFILE: home,
        ABAP_CLI_KEYCHAIN_BACKEND: 'none',
        ABAP_CLI_SESSION_POLICY: 'always-logout',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => { stdout += c.toString(); });
    proc.stderr.on('data', (c) => { stderr += c.toString(); });
    proc.on('close', (exit) => resolveP({ stdout, stderr, exit: exit ?? -1 }));
    proc.on('error', rejectP);
  });
}

function parseEnvelope(result: RunResult): Record<string, unknown> {
  const text = result.stdout.trim() ? result.stdout : result.stderr;
  return JSON.parse(text.slice(text.indexOf('{'))) as Record<string, unknown>;
}

async function withMock<T>(fn: (port: number) => Promise<T>): Promise<T> {
  const port = await getFreePort();
  const proc = await startMock(port);
  try {
    return await fn(port);
  } finally {
    proc.kill('SIGTERM');
  }
}

afterAll(() => {
  rmSync(TMP_ROOT, { recursive: true, force: true });
});

describe('SAP_* environment connection', () => {
  it.skipIf(!hasBuiltCli)('connects env-only with no workspace config, profile store or credential store', async () => {
    await withMock(async (port) => {
      const res = await runCli(['whoami', '--json'], TMP_ENV_ONLY, TMP_HOME, {
        SAP_URL: `http://localhost:${port}`,
        SAP_USER: 'MOCKUSER',
        SAP_PASSWORD: 'env-secret',
        SAP_CLIENT: '100',
        SAP_LANGUAGE: 'EN',
      });
      expect(res.exit).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      expect(envelope.data).toMatchObject({
        profile: 'env',
        system: 'S4H',
        client: '100',
        user: 'MOCKUSER',
      });
      expect(String((envelope.data as Record<string, unknown>).url)).toContain(`http://localhost:${port}`);
      expect(res.stderr).not.toContain('env-secret');
    });
  });

  it.skipIf(!hasBuiltCli)('overrides a bound stored profile from the environment', async () => {
    await withMock(async (port) => {
      const res = await runCli(['whoami', '--json'], TMP_BOUND, TMP_BOUND_HOME, {
        SAP_URL: `http://localhost:${port}`,
        SAP_USER: 'MOCKUSER',
        SAP_PASSWORD: 'env-secret',
      });
      expect(res.exit).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      expect(envelope.data).toMatchObject({
        profile: 'dev',
        system: 'S4H',
        client: '100',
        user: 'MOCKUSER',
      });
      expect(String((envelope.data as Record<string, unknown>).url)).toContain(`http://localhost:${port}`);
    });
  });

  it.skipIf(!hasBuiltCli)('profile show reports the env password source and env overrides without values', async () => {
    const res = await runCli(['profile', 'show', 'dev', '--json'], TMP_BOUND, TMP_BOUND_HOME, {
      SAP_PASSWORD: 'env-secret',
    });
    expect(res.exit).toBe(0);
    const envelope = parseEnvelope(res);
    expect(envelope.status).toBe('success');
    const system = (envelope.data as { system: Record<string, unknown> }).system;
    expect(system.password).toBe('env');
    expect(system.envOverrides).toEqual(['SAP_PASSWORD']);
    expect(res.stdout).not.toContain('env-secret');
    expect(res.stderr).not.toContain('env-secret');
  });

  it.skipIf(!hasBuiltCli)('profile test env probes the env-only connection and writes no systems.json', async () => {
    await withMock(async (port) => {
      const res = await runCli(['profile', 'test', 'env', '--json'], TMP_ENV_ONLY, TMP_HOME, {
        SAP_URL: `http://localhost:${port}`,
        SAP_USER: 'MOCKUSER',
        SAP_PASSWORD: 'env-secret',
      });
      expect(res.exit).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      expect(envelope.data).toMatchObject({
        tls: { ok: true },
        auth: { ok: true },
        adt: { ok: true },
        icf: { ok: true },
      });
      expect(existsSync(join(TMP_HOME, '.abap-cli', 'systems.json'))).toBe(false);
    });
  });

  it.skipIf(!hasBuiltCli)('reports an incomplete environment connection as CONFIG_ERROR exit 3', async () => {
    const res = await runCli(['whoami', '--json'], TMP_ENV_ONLY, TMP_HOME, {
      SAP_URL: 'https://env.example:44300',
      SAP_PASSWORD: 'env-secret',
    });
    expect(res.exit).toBe(3);
    const envelope = parseEnvelope(res);
    expect(envelope.status).toBe('error');
    const error = envelope.error as Record<string, unknown>;
    expect(error.code).toBe('CONFIG_ERROR');
    expect(String(error.message)).toContain('Incomplete environment connection');
    expect(JSON.stringify(error.nextSteps)).toContain('SAP_USER');
    expect(res.stdout + res.stderr).not.toContain('env-secret');
  });
});
