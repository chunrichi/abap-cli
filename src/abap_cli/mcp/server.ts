/**
 * Minimal MCP (Model Context Protocol) stdio server.
 *
 * Wire format: JSON-RPC 2.0, one message per newline on stdin/stdout (the MCP
 * stdio transport). stdout is reserved for protocol messages; tool output and
 * errors travel inside tool results, never as raw stdout writes.
 *
 * Supported surface:
 *   - initialize (protocol version negotiation + server info)
 *   - ping
 *   - tools/list (curated catalog, write tools filtered by --allow-write)
 *   - tools/call (validates arguments, spawns the CLI in the workspace)
 *   - notifications/initialized, notifications/cancelled
 *
 * Resources / prompts / sampling are not advertised, so unknown methods return
 * JSON-RPC -32601.
 */

import * as readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { CliRunner, formatToolResult, resolveCliEntry, type ToolRunner } from './runner.js';
import {
  MCP_TOOLS,
  ToolInputError,
  toolDescriptor,
  validateInput,
  type McpTool,
} from './tools.js';

/** Protocol revisions this server speaks; the first entry is the newest. */
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
const LATEST_PROTOCOL_VERSION = MCP_PROTOCOL_VERSIONS[0];

export type JsonRpcId = string | number | null;

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export interface McpServerOptions {
  version: string;
  allowWrite: boolean;
  runner: ToolRunner;
  /** Catalog override (tests); defaults to the curated MCP_TOOLS. */
  tools?: readonly McpTool[];
}

const SERVER_INSTRUCTIONS =
  'ABAP development tools backed by the abap-cli CLI, running in the workspace directory. ' +
  'Read-only tools are enabled by default; mutating or executing tools require the server to be started with --allow-write. ' +
  'Tool results are compact text; failures start with "Error [<CODE>]:".';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorEnvelope(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

export class McpServer {
  private readonly allTools: readonly McpTool[];

  constructor(private readonly options: McpServerOptions) {
    this.allTools = options.tools ?? MCP_TOOLS;
  }

  /** Tools exposed in this mode (`read` only unless --allow-write). */
  enabledTools(): readonly McpTool[] {
    return this.options.allowWrite
      ? this.allTools
      : this.allTools.filter((tool) => tool.access === 'read');
  }

  /** Handle one JSON-RPC message (or a JSON-RPC batch array). */
  async handleMessage(message: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    if (Array.isArray(message)) {
      if (message.length === 0) return errorEnvelope(null, -32600, 'Invalid Request');
      const responses: JsonRpcResponse[] = [];
      for (const item of message) {
        const response = await this.handleSingle(item);
        if (response !== null) responses.push(response);
      }
      return responses.length > 0 ? responses : null;
    }
    return this.handleSingle(message);
  }

  private async handleSingle(raw: unknown): Promise<JsonRpcResponse | null> {
    if (!isRecord(raw)) return errorEnvelope(null, -32600, 'Invalid Request');
    const hasId = Object.prototype.hasOwnProperty.call(raw, 'id');
    const rawId = raw.id;
    if (hasId && rawId !== null && typeof rawId !== 'string' && typeof rawId !== 'number') {
      return errorEnvelope(null, -32600, 'Invalid Request');
    }
    const id: JsonRpcId = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
    if (raw.jsonrpc !== '2.0' || typeof raw.method !== 'string') {
      return errorEnvelope(hasId ? id : null, -32600, 'Invalid Request');
    }
    const method = raw.method;
    const params = raw.params;

    // Notifications never receive a response.
    if (!hasId) {
      if (method === 'notifications/cancelled' && isRecord(params)) {
        const requestId = params.requestId;
        if (typeof requestId === 'string' || typeof requestId === 'number') {
          this.options.runner.cancel(requestId);
        }
      }
      return null;
    }

    switch (method) {
      case 'initialize': {
        const requested =
          isRecord(params) && typeof params.protocolVersion === 'string' ? params.protocolVersion : undefined;
        const protocolVersion =
          requested && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : LATEST_PROTOCOL_VERSION;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'abap-cli', version: this.options.version },
            instructions: SERVER_INSTRUCTIONS,
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: this.enabledTools().map(toolDescriptor) },
        };
      case 'tools/call':
        return this.handleToolsCall(id, params);
      default:
        return errorEnvelope(id, -32601, `Method not found: ${method}`);
    }
  }

  private async handleToolsCall(id: JsonRpcId, params: unknown): Promise<JsonRpcResponse> {
    if (!isRecord(params) || typeof params.name !== 'string' || params.name.length === 0) {
      return errorEnvelope(id, -32602, 'Invalid params: tools/call requires params.name');
    }
    const name = params.name;
    const tool = this.allTools.find((candidate) => candidate.name === name);
    if (!tool) return errorEnvelope(id, -32602, `Unknown tool: ${name}`);
    if (tool.access === 'write' && !this.options.allowWrite) {
      return errorEnvelope(
        id,
        -32602,
        `Tool "${name}" is disabled: start "abap mcp" with --allow-write to expose write and execute tools.`,
      );
    }
    const rawArgs = params.arguments === undefined ? {} : params.arguments;
    const validation = validateInput(tool.inputSchema, rawArgs);
    if (!validation.ok) {
      return errorEnvelope(id, -32602, `Invalid arguments for ${name}: ${validation.message}`);
    }
    let argv: string[];
    try {
      argv = tool.toArgs(validation.value);
    } catch (error) {
      const message =
        error instanceof ToolInputError ? error.message : error instanceof Error ? error.message : String(error);
      return errorEnvelope(id, -32602, `Invalid arguments for ${name}: ${message}`);
    }
    try {
      const requestId = id === null ? undefined : id;
      const result = await this.options.runner.run(argv, requestId === undefined ? {} : { requestId });
      const formatted = formatToolResult(result);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: formatted.text }],
          ...(formatted.isError ? { isError: true } : {}),
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error [UNKNOWN]: ${message}` }],
          isError: true,
        },
      };
    }
  }
}

export interface ServeMcpOptions {
  version: string;
  workspace: string;
  allowWrite: boolean;
  cliEntry?: string;
  input?: Readable;
  output?: Writable;
  /** Inject a runner (tests); otherwise a CliRunner is created. */
  runner?: ToolRunner;
}

/**
 * Run the MCP stdio server until stdin closes. Protocol responses are the only
 * thing written to `output`; nothing is logged to stdout.
 */
export async function serveMcpStdio(options: ServeMcpOptions): Promise<void> {
  const ownsRunner = options.runner === undefined;
  const runner: ToolRunner =
    options.runner ??
    new CliRunner({
      cliEntry: options.cliEntry ?? resolveCliEntry(),
      workspace: options.workspace,
    });
  const server = new McpServer({
    version: options.version,
    allowWrite: options.allowWrite,
    runner,
  });
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (message: unknown): void => {
    try {
      output.write(`${JSON.stringify(message)}\n`);
    } catch {
      // Output stream closed while a cancelled tool finished; nothing to do.
    }
  };
  const pending = new Set<Promise<void>>();
  const onProcessExit = (): void => {
    if (ownsRunner && runner instanceof CliRunner) runner.dispose();
  };
  process.once('exit', onProcessExit);

  const handleLine = (line: string): Promise<void> | undefined => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return undefined;
    return (async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        write(errorEnvelope(null, -32700, 'Parse error'));
        return;
      }
      try {
        const response = await server.handleMessage(parsed);
        if (response !== null) write(response);
      } catch (error) {
        write(errorEnvelope(null, -32603, error instanceof Error ? error.message : String(error)));
      }
    })();
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity, terminal: false });
  rl.on('line', (line) => {
    const task = handleLine(line);
    if (!task) return;
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });

  await new Promise<void>((resolve) => {
    rl.once('close', () => resolve());
  });
  // Let every in-flight tool call finish and flush its response before the
  // process exits (piped stdin closes right after the last request line).
  await Promise.allSettled([...pending]);
  process.off('exit', onProcessExit);
}
