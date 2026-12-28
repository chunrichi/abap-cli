/**
 * End-to-end abap check atc --docs contract against the mock ADT server.
 *
 * The mock worklist links each finding to an ATC documentation page. Without
 * --docs, check atc never fetches it; with --docs the CLI fetches the page
 * once and attaches the converted text to the issue.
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
          url: `http://localhost:${port}`,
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

function parseEnvelope(result: { stdout: string; stderr: string }): Record<string, unknown> {
  const text = result.stdout.trim() ? result.stdout : result.stderr;
  return JSON.parse(text.slice(text.indexOf('{'))) as Record<string, unknown>;
}

afterAll(() => {
  for (const dir of [TMP_HOME, TMP_PROJECT]) rmSync(dir, { recursive: true, force: true });
});

describe('abap check atc --docs (mock ADT)', () => {
  it.skipIf(!hasBuiltCli)('does not fetch documentation unless --docs is passed', async () => {
    await withMock(async () => {
      const res = await runCli(['check', 'atc', 'src/zcl_demo.clas.abap', '--variant', 'Z_ATC_VAR', '--json']);
      expect(res.exit, res.stdout + res.stderr).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      const issues = (envelope.data as { issues: Array<Record<string, unknown>> }).issues;
      expect(issues[0]).toMatchObject({ code: 'check_style', message: 'Method is too long' });
      expect(issues[0]).not.toHaveProperty('documentation');
    });
  });

  it.skipIf(!hasBuiltCli)('attaches converted finding documentation with --docs', async () => {
    await withMock(async () => {
      const res = await runCli([
        'check', 'atc', 'src/zcl_demo.clas.abap', '--variant', 'Z_ATC_VAR', '--docs', '--json',
      ]);
      expect(res.exit, res.stdout + res.stderr).toBe(0);
      const envelope = parseEnvelope(res);
      expect(envelope.status).toBe('success');
      const issues = (envelope.data as { issues: Array<Record<string, unknown>> }).issues;
      expect(issues[0]).toMatchObject({
        code: 'check_style',
        severity: 'warning',
        message: 'Method is too long',
        documentation: { uri: ATC_DOC_URI, text: ATC_DOC_TEXT },
      });
    });
  });
});
