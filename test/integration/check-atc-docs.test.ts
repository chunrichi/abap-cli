/**
 * End-to-end ATC finding documentation contract against the mock ADT server.
 *
 * check atc issues carry only the documentationUri from the finding's worklist
 * link (no doc fetch). abap atc doc <uri> fetches one page on demand and prints
 * its plain-text conversion; invalid URIs are rejected, and a missing page
 * maps to NOT_FOUND.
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
const ATC_DOC_URI = '/sap/bc/adt/documentation/atc/documents/itemid/MOCK/index/1';
const ATC_DOC_TEXT = '## Mock rule\n\nUse ORDER BY & retry.\n- one\n- two';

const TMP_HOME = mkdtempSync(join(os.tmpdir(), 'abap-atc-docs-home-'));
mkdirSync(join(TMP_HOME, '.abap-cli'), { recursive: true });
const TMP_PROJECT = mkdtempSync(join(os.tmpdir(), 'abap-atc-docs-project-'));
mkdirSync(join(TMP_PROJECT, 'src'), { recursive: true });
writeFileSync(join(TMP_PROJECT, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');
writeFileSync(
  join(TMP_PROJECT, 'src', 'zcl_demo.clas.abap'),
  'CLASS zcl_demo DEFINITION PUBLIC.\nENDCLASS.\n',
);

function writeSystemsConfig(port: number): void {
  writeFileSync(
    join(TMP_HOME, '.abap-cli', 'systems.json'),
    JSON.stringify({
      systems: {
        mock: {
          url: 'http://localhost:' + port,
          client: '100',
          username: 'MOCKUSER',
          language: 'EN',
          auth: { method: 'basic' },
        },
      },
    }),
  );
}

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
    const proc = spawn('node', [MOCK, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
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

function runCli(args: string[]): Promise<{ stdout: string; stderr: string; exit: number }> {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn('node', [CLI, ...args], {
      cwd: TMP_PROJECT,
      env: {
        ...process.env,
        HOME: TMP_HOME,
        USERPROFILE: TMP_HOME,
        ABAP_CLI_KEYCHAIN_BACKEND: 'fixture',
        ABAP_CLI_KEYCHAIN_FIXTURE_PASSWORD: 'dummy',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => {
      stdout += c.toString();
    });
    proc.stderr.on('data', (c) => {
      stderr += c.toString();
    });
    proc.on('close', (exit) => resolveP({ stdout, stderr, exit: exit ?? -1 }));
    proc.on('error', rejectP);
  });
}

async function withMock<T>(fn: () => Promise<T>): Promise<T> {
  const port = await getFreePort();
  writeSystemsConfig(port);
  const proc = await startMock(port);
  try {
    return await fn();
  } finally {
    proc.kill('SIGTERM');
  }
}

function parseEnvelope(result: { stdout: string; stderr: string }): Record<string, any> {
  const text = result.stdout.trim() ? result.stdout : result.stderr;
  return JSON.parse(text.slice(text.indexOf('{'))) as Record<string, any>;
}

afterAll(() => {
  for (const dir of [TMP_HOME, TMP_PROJECT]) rmSync(dir, { recursive: true, force: true });
});

describe('ATC finding documentation flow (mock ADT)', () => {
  it.skipIf(!hasBuiltCli)('check atc attaches only documentationUri, without inline documentation text', async () => {
    await withMock(async () => {
      const res = await runCli(['check', 'atc', 'src/zcl_demo.clas.abap', '--variant', 'Z_ATC_VAR', '--json']);
      expect(res.exit, res.stdout + res.stderr).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      const issues = envelope.data.issues as Array<Record<string, unknown>>;
      expect(issues[0]).toMatchObject({ code: 'check_style', documentationUri: ATC_DOC_URI });
      expect(issues[0]).not.toHaveProperty('documentation');
    });
  });

  it.skipIf(!hasBuiltCli)('atc doc fetches one finding page and prints converted text', async () => {
    await withMock(async () => {
      const res = await runCli(['atc', 'doc', ATC_DOC_URI, '--json']);
      expect(res.exit, res.stdout + res.stderr).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      expect(envelope.data).toEqual({ uri: ATC_DOC_URI, text: ATC_DOC_TEXT });
    });
  });

  it.skipIf(!hasBuiltCli)('atc doc maps a missing page to NOT_FOUND (exit 8)', async () => {
    await withMock(async () => {
      const res = await runCli([
        'atc', 'doc', '/sap/bc/adt/documentation/atc/documents/itemid/MISSING/index/1', '--json',
      ]);
      expect(res.exit).toBe(8);
      const envelope = parseEnvelope(res);
      expect(envelope.error.code).toBe('NOT_FOUND');
      expect(envelope.error.details.httpStatus).toBe(404);
    });
  });
});
