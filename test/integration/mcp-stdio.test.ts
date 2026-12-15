/**
 * End-to-end MCP stdio test: drives the real `dist/index.js mcp` process over
 * pipes against mock-adt, proving that:
 *   - stdout carries only newline-delimited JSON-RPC responses;
 *   - the read-only catalog is exposed by default and write tools are blocked;
 *   - a tool call spawns the real CLI in the workspace and returns its human
 *     output as MCP text content (and `isError` for CLI failures);
 *   - `--allow-write` exposes write tools.
 */
import { describe, expect, it, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import * as net from 'node:net';
import { resolve, join } from 'node:path';
import { writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import * as os from 'node:os';

const ROOT = resolve(__dirname, '../..');
const CLI = resolve(ROOT, 'dist/index.js');
const hasBuiltCli = existsSync(CLI);
const MOCK = resolve(ROOT, 'test/integration/mock-adt/server.js');

const TMP_HOME = mkdtempSync(join(os.tmpdir(), 'abap-mcp-home-'));
mkdirSync(join(TMP_HOME, '.abap-cli'), { recursive: true });
const TMP_PROJECT = mkdtempSync(join(os.tmpdir(), 'abap-mcp-project-'));
writeFileSync(
  join(TMP_PROJECT, '.abap.json'),
  JSON.stringify({ system: 'mock', transport: '', package: '$TMP' }, null, 2) + '\n',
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
          sessionPolicy: 'always-logout',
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

function startMock(port: number, env: Record<string, string> = {}): Promise<{ proc: ChildProcess; port: number }> {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn('node', [MOCK, String(port)], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const onData = (chunk: Buffer) => {
      const s = chunk.toString();
      if (s.includes('Mock ADT listening')) {
        proc.stdout?.off('data', onData);
        resolveP({ proc, port });
      }
    };
    proc.stdout?.on('data', onData);
    proc.on('error', rejectP);
    setTimeout(() => rejectP(new Error('mock-adt startup timeout')), 5000);
  });
}

interface McpRunResult {
  messages: Record<string, unknown>[];
  stdoutLines: string[];
  stderr: string;
  exit: number;
}

function runMcp(extraArgs: string[], lines: string[]): Promise<McpRunResult> {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn('node', [CLI, 'mcp', '--workspace', TMP_PROJECT, ...extraArgs], {
      cwd: TMP_PROJECT,
      env: {
        ...process.env,
        HOME: TMP_HOME,
        USERPROFILE: TMP_HOME,
        ABAP_CLI_KEYCHAIN_BACKEND: 'fixture',
        ABAP_CLI_KEYCHAIN_FIXTURE_PASSWORD: 'dummy',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    proc.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    proc.on('error', rejectP);
    proc.on('close', (exit) => {
      const stdoutLines = stdout.split('\n').filter((line) => line.length > 0);
      let messages: Record<string, unknown>[] = [];
      try {
        messages = stdoutLines.map((line) => JSON.parse(line) as Record<string, unknown>);
      } catch (error) {
        rejectP(new Error(`stdout contained non-JSON output: ${String(error)}\n${stdout}`));
        return;
      }
      resolveP({ messages, stdoutLines, stderr, exit: exit ?? -1 });
    });
    for (const line of lines) proc.stdin.write(`${line}\n`);
    proc.stdin.end();
  });
}

function request(id: string | number, method: string, params?: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });
}

async function withMock<T>(env: Record<string, string>, fn: (port: number) => Promise<T>): Promise<T> {
  const port = await getFreePort();
  writeSystemsConfig(port);
  const { proc } = await startMock(port, env);
  try {
    return await fn(port);
  } finally {
    proc.kill('SIGTERM');
  }
}

afterAll(() => {
  rmSync(TMP_HOME, { recursive: true, force: true });
  rmSync(TMP_PROJECT, { recursive: true, force: true });
});

function responseById(result: McpRunResult, id: string | number): Record<string, unknown> {
  const found = result.messages.find((message) => message.id === id);
  expect(found, `response for id ${id}`).toBeDefined();
  return found!;
}

describe.skipIf(!hasBuiltCli)('abap mcp stdio server (mock ADT)', () => {
  it(
    'lists read-only tools and executes a real CLI tool call over stdio',
    async () => {
      await withMock({}, async () => {
        const result = await runMcp([], [
          request(1, 'initialize', {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '0' },
          }),
          JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
          request(2, 'tools/list'),
          request(3, 'tools/call', {
            name: 'abap_select',
            arguments: { table: 'ZTAB_FIXTURE', fields: 'ID,STATUS', limit: 3 },
          }),
          request(4, 'tools/call', { name: 'abap_push', arguments: { files: ['src/a.clas.abap'] } }),
          request(5, 'tools/call', { name: 'abap_fields', arguments: {} }),
        ]);

        expect(result.exit).toBe(0);
        // Every stdout line is valid JSON-RPC; the notification gets no reply.
        expect(result.messages).toHaveLength(5);
        for (const message of result.messages) expect(message.jsonrpc).toBe('2.0');

        const init = responseById(result, 1);
        expect(init.result).toMatchObject({
          protocolVersion: '2025-06-18',
          serverInfo: { name: 'abap-cli' },
          capabilities: { tools: { listChanged: false } },
        });

        const list = responseById(result, 2);
        const tools = (list.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
        expect(tools).toContain('abap_select');
        expect(tools).toContain('abap_whoami');
        expect(tools).not.toContain('abap_push');

        const select = responseById(result, 3);
        expect(select.error).toBeUndefined();
        const selectResult = select.result as { content: { type: string; text: string }[]; isError?: boolean };
        expect(selectResult.isError).toBeUndefined();
        expect(selectResult.content[0]?.type).toBe('text');
        expect(selectResult.content[0]?.text).toContain('ID');
        expect(selectResult.content[0]?.text).toContain('STATUS');
        expect(selectResult.content[0]?.text).toMatch(/row\(s\)/);
        expect(selectResult.content[0]?.text).not.toContain('MANDT');

        const blocked = responseById(result, 4);
        expect((blocked.error as { code: number }).code).toBe(-32602);
        expect((blocked.error as { message: string }).message).toContain('--allow-write');

        const invalid = responseById(result, 5);
        expect((invalid.error as { code: number }).code).toBe(-32602);
        expect((invalid.error as { message: string }).message).toContain('provide either "table" or "find"');
      });
    },
    20000,
  );

  it(
    'surfaces CLI failures as isError tool results and handles malformed JSON',
    async () => {
      await withMock({ MOCK_QUERY_FAIL: '1' }, async () => {
        const result = await runMcp([], [
          'this is not json',
          request(1, 'initialize', { protocolVersion: '2025-11-25' }),
          request(2, 'tools/call', {
            name: 'abap_select',
            arguments: { table: 'ZTAB_FIXTURE', limit: 1 },
          }),
          request(3, 'unknown/method'),
        ]);

        expect(result.exit).toBe(0);
        expect(result.messages).toHaveLength(4);
        expect(responseById(result, null)).toMatchObject({ error: { code: -32700 } });
        expect(responseById(result, 1)).toMatchObject({ result: { protocolVersion: '2025-11-25' } });
        const failed = responseById(result, 2);
        expect(failed.result).toMatchObject({ isError: true });
        const text = (failed.result as { content: { text: string }[] }).content[0]?.text ?? '';
        expect(text).toContain('Error [QUERY_FAILED]');
        expect(responseById(result, 3)).toMatchObject({ error: { code: -32601 } });
      });
    },
    20000,
  );

  it(
    'exposes write tools when started with --allow-write',
    async () => {
      await withMock({}, async () => {
        const result = await runMcp(['--allow-write'], [
          request(1, 'initialize', { protocolVersion: '2025-06-18' }),
          request(2, 'tools/list'),
          request(3, 'tools/call', { name: 'abap_delete', arguments: {} }),
        ]);
        expect(result.exit).toBe(0);
        const tools = (responseById(result, 2).result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
        expect(tools).toContain('abap_push');
        expect(tools).toContain('abap_delete');
        expect(tools).toContain('abap_transport_write');
        // Validation still runs before any SAP call: missing required arguments -> -32602.
        expect(responseById(result, 3)).toMatchObject({ error: { code: -32602 } });
      });
    },
    20000,
  );
});
