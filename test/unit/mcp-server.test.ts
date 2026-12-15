import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import {
  McpServer,
  MCP_PROTOCOL_VERSIONS,
  serveMcpStdio,
  type JsonRpcResponse,
} from '../../src/abap_cli/mcp/server.js';
import type { CommandResult, RunOptions, ToolRunner } from '../../src/abap_cli/mcp/runner.js';
import { MCP_TOOLS } from '../../src/abap_cli/mcp/tools.js';

class FakeRunner implements ToolRunner {
  calls: { args: readonly string[]; requestId?: string | number }[] = [];
  cancelled: (string | number)[] = [];
  handler: (args: readonly string[], options: RunOptions) => Promise<CommandResult>;

  constructor(
    handler: (args: readonly string[], options: RunOptions) => Promise<CommandResult> = async () => ({
      stdout: 'ok',
      stderr: '',
      exitCode: 0,
    }),
  ) {
    this.handler = handler;
  }

  run(args: readonly string[], options: RunOptions = {}): Promise<CommandResult> {
    this.calls.push({ args, ...(options.requestId !== undefined ? { requestId: options.requestId } : {}) });
    return this.handler(args, options);
  }

  cancel(requestId: string | number): boolean {
    this.cancelled.push(requestId);
    return true;
  }
}

function makeServer(runner: ToolRunner = new FakeRunner(), allowWrite = false): McpServer {
  return new McpServer({ version: '9.9.9', allowWrite, runner });
}

async function rpc(
  server: McpServer,
  method: string,
  params?: unknown,
  id: string | number = 1,
): Promise<JsonRpcResponse> {
  const response = await server.handleMessage({
    jsonrpc: '2.0',
    id,
    method,
    ...(params !== undefined ? { params } : {}),
  });
  expect(Array.isArray(response)).toBe(false);
  expect(response).not.toBeNull();
  return response as JsonRpcResponse;
}

async function callTool(
  server: McpServer,
  name: string,
  args?: Record<string, unknown>,
  id: string | number = 1,
): Promise<JsonRpcResponse> {
  return rpc(server, 'tools/call', { name, ...(args !== undefined ? { arguments: args } : {}) }, id);
}

describe('MCP protocol — initialize / ping / tools/list', () => {
  it('replies to initialize with server info, tools capability and echoed protocol version', async () => {
    const server = makeServer();
    const res = await rpc(server, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vitest', version: '1' },
    });
    expect(res.error).toBeUndefined();
    expect(res.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'abap-cli', version: '9.9.9' },
    });
    expect((res.result as { instructions?: string }).instructions).toContain('--allow-write');
  });

  it('falls back to the newest supported protocol version for unknown requests', async () => {
    const server = makeServer();
    const res = await rpc(server, 'initialize', { protocolVersion: '2099-01-01' });
    expect((res.result as { protocolVersion: string }).protocolVersion).toBe(MCP_PROTOCOL_VERSIONS[0]);
  });

  it('answers ping with an empty result object', async () => {
    const server = makeServer();
    const res = await rpc(server, 'ping');
    expect(res).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('lists only read-only tools by default', async () => {
    const server = makeServer();
    const res = await rpc(server, 'tools/list', undefined, 'list-1');
    const tools = (res.result as { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] }).tools;
    const names = tools.map((t) => t.name);
    const readTools = MCP_TOOLS.filter((t) => t.access === 'read').map((t) => t.name);
    const writeTools = MCP_TOOLS.filter((t) => t.access === 'write').map((t) => t.name);
    expect(names).toEqual(readTools);
    expect(readTools.length).toBeGreaterThan(0);
    expect(writeTools.length).toBeGreaterThan(0);
    for (const name of writeTools) expect(names).not.toContain(name);
    for (const tool of tools) {
      expect(typeof tool.name).toBe('string');
      expect(tool.annotations).toBeDefined();
    }
    expect(tools.find((t) => t.name === 'abap_select')?.annotations?.readOnlyHint).toBe(true);
  });

  it('exposes write/execute tools when allowWrite is enabled', async () => {
    const server = makeServer(new FakeRunner(), true);
    const res = await rpc(server, 'tools/list');
    const names = (res.result as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toEqual(MCP_TOOLS.map((t) => t.name));
    expect(names).toContain('abap_push');
    expect(names).toContain('abap_delete');
    expect(names).toContain('abap_transport_write');
  });

  it('returns -32601 for unknown methods', async () => {
    const server = makeServer();
    const res = await rpc(server, 'resources/list');
    expect(res.error?.code).toBe(-32601);
    expect(res.error?.message).toContain('resources/list');
  });

  it('returns -32600 for malformed requests and batches', async () => {
    const server = makeServer();
    const invalid = await server.handleMessage({ jsonrpc: '1.0', id: 1, method: 'ping' });
    expect((invalid as JsonRpcResponse).error?.code).toBe(-32600);
    const noMethod = await server.handleMessage({ jsonrpc: '2.0', id: 2 });
    expect((noMethod as JsonRpcResponse).error?.code).toBe(-32600);
    const emptyBatch = await server.handleMessage([]);
    expect((emptyBatch as JsonRpcResponse).error?.code).toBe(-32600);
    const batch = await server.handleMessage([
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 'b', method: 'ping' },
    ]);
    expect(Array.isArray(batch)).toBe(true);
    expect((batch as JsonRpcResponse[]).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('MCP tools/call', () => {
  it('runs the mapped CLI argv and wraps stdout as text content', async () => {
    const runner = new FakeRunner(async () => ({ stdout: 'ID  STATUS\n1   X\n1 row(s)\n', stderr: '', exitCode: 0 }));
    const server = makeServer(runner);
    const res = await callTool(server, 'abap_select', {
      table: 'ZTAB_FIXTURE',
      fields: 'ID,STATUS',
      where: "STATUS = 'X'",
      limit: 3,
      orderBy: 'ID:ASC',
    });
    expect(res.error).toBeUndefined();
    expect(runner.calls[0]?.args).toEqual([
      'select',
      '--table',
      'ZTAB_FIXTURE',
      '--fields',
      'ID,STATUS',
      '--where',
      "STATUS = 'X'",
      '--limit',
      '3',
      '--order-by',
      'ID:ASC',
    ]);
    expect(res.result).toEqual({
      content: [{ type: 'text', text: 'ID  STATUS\n1   X\n1 row(s)' }],
    });
  });

  it('propagates CLI failures as isError text on stderr', async () => {
    const runner = new FakeRunner(async () => ({
      stdout: '',
      stderr: "Error [SYNTAX_ERROR]: 1 syntax error\n  Try: fix line 3",
      exitCode: 7,
    }));
    const server = makeServer(runner);
    const res = await callTool(server, 'abap_check', { mode: 'syntax', files: ['src/a.clas.abap'] });
    expect(res.result).toEqual({
      content: [{ type: 'text', text: "Error [SYNTAX_ERROR]: 1 syntax error\n  Try: fix line 3" }],
      isError: true,
    });
  });

  it('appends stderr warnings to successful output', async () => {
    const runner = new FakeRunner(async () => ({ stdout: 'Pulled 1 object', stderr: 'Warning: outdated cache', exitCode: 0 }));
    const server = makeServer(runner);
    const res = await callTool(server, 'abap_pull', { object: 'ZCL_DEMO' });
    expect(res.result).toEqual({
      content: [{ type: 'text', text: 'Pulled 1 object\nWarning: outdated cache' }],
    });
  });

  it('rejects unknown tools and disabled write tools with -32602', async () => {
    const runner = new FakeRunner();
    const server = makeServer(runner);
    const unknown = await callTool(server, 'abap_does_not_exist', {});
    expect(unknown.error?.code).toBe(-32602);
    expect(unknown.error?.message).toContain('Unknown tool');

    const disabled = await callTool(server, 'abap_push', { files: ['src/a.clas.abap'] });
    expect(disabled.error?.code).toBe(-32602);
    expect(disabled.error?.message).toContain('--allow-write');
    expect(runner.calls).toHaveLength(0);
  });

  it('allows write tools when allowWrite is enabled and auto-adds --yes', async () => {
    const runner = new FakeRunner(async () => ({ stdout: 'Pushed 1 file', stderr: '', exitCode: 0 }));
    const server = makeServer(runner, true);
    const res = await callTool(server, 'abap_push', {
      files: ['src/zcl_demo.clas.abap'],
      tr: 'DEVK900001',
      dryRun: true,
      failFast: true,
    });
    expect(res.error).toBeUndefined();
    expect(runner.calls[0]?.args).toEqual([
      'push',
      'src/zcl_demo.clas.abap',
      '--tr',
      'DEVK900001',
      '--dry-run',
      '--fail-fast',
      '--yes',
    ]);
  });

  it('validates argument shapes and semantic combinations before spawning', async () => {
    const runner = new FakeRunner();
    const server = makeServer(runner, true);
    const cases: [string, Record<string, unknown>, string][] = [
      ['abap_select', {}, 'missing required argument "table"'],
      ['abap_select', { table: 'T', limit: 0 }, '"limit" must be >= 1'],
      ['abap_select', { table: 'T', bogus: true }, 'unknown argument "bogus"'],
      ['abap_select', { table: 'T', limit: '5' }, '"limit" must be an integer'],
      ['abap_check', { mode: 'lint' }, '"mode" must be one of'],
      ['abap_fields', {}, 'provide either "table" or "find"'],
      ['abap_transport', { action: 'show' }, '"request" is required'],
      ['abap_transport_write', { action: 'release' }, '"request" is required'],
    ];
    for (const [tool, args, fragment] of cases) {
      const res = await callTool(server, tool, args);
      expect(res.error?.code, `${tool} ${JSON.stringify(args)}`).toBe(-32602);
      expect(res.error?.message, `${tool} ${JSON.stringify(args)}`).toContain(fragment);
    }
    expect(runner.calls).toHaveLength(0);
  });

  it('rejects malformed tools/call params', async () => {
    const server = makeServer();
    const res = await rpc(server, 'tools/call', { arguments: {} });
    expect(res.error?.code).toBe(-32602);
    expect(res.error?.message).toContain('params.name');
  });

  it('turns an unexpected runner exception into an isError tool result', async () => {
    const runner = new FakeRunner(async () => {
      throw new Error('boom');
    });
    const server = makeServer(runner);
    const res = await callTool(server, 'abap_whoami', {});
    expect(res.result).toMatchObject({ isError: true });
    expect((res.result as { content: { text: string }[] }).content[0]?.text).toContain('boom');
  });
});

describe('MCP notifications and cancellation', () => {
  it('does not respond to notifications and forwards cancellation to the runner', async () => {
    let release!: (result: CommandResult) => void;
    const runner = new FakeRunner(
      () =>
        new Promise<CommandResult>((resolve) => {
          release = resolve;
        }),
    );
    const server = makeServer(runner);
    expect(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await server.handleMessage({ jsonrpc: '2.0', method: 'anything/unknown/notification' })).toBeNull();

    const pending = server.handleMessage({
      jsonrpc: '2.0',
      id: 'call-7',
      method: 'tools/call',
      params: { name: 'abap_select', arguments: { table: 'T' } },
    });
    await Promise.resolve();
    expect(await server.handleMessage({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'call-7' },
    })).toBeNull();
    expect(runner.cancelled).toEqual(['call-7']);
    expect(runner.calls[0]?.requestId).toBe('call-7');
    release({ stdout: '', stderr: 'Cancelled', exitCode: null, cancelled: true });
    const res = (await pending) as JsonRpcResponse;
    expect(res.result).toMatchObject({ isError: true });
    expect((res.result as { content: { text: string }[] }).content[0]?.text).toBe('Cancelled');
  });
});

describe('MCP stdio transport', () => {
  it('reads newline-delimited JSON-RPC and writes only protocol messages to stdout', async () => {
    const runner = new FakeRunner(async () => ({ stdout: 'line one\nline two', stderr: '', exitCode: 0 }));
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
    const finished = serveMcpStdio({
      version: '1.2.3',
      workspace: '/tmp/ws',
      allowWrite: false,
      runner,
      input,
      output,
    });

    input.write('not json at all\n');
    input.write('\n');
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'abap_diff', arguments: { all: true } } })}\n`);
    input.end();
    await finished;

    const messages = chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as JsonRpcResponse);
    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatchObject({ id: null, error: { code: -32700 } });
    expect(messages[1]).toMatchObject({ id: 1, result: { protocolVersion: '2025-03-26', serverInfo: { version: '1.2.3' } } });
    expect(messages[2]).toMatchObject({
      id: 2,
      result: { content: [{ type: 'text', text: 'line one\nline two' }] },
    });
    expect(runner.calls.map((c) => c.args)).toEqual([['diff', '--all']]);
  });
});
