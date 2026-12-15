import { Command } from 'commander';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CliError,
  jsonFromCommand,
  printError,
  printSchema,
  type CommandSchema,
} from '../output/json.js';
import { serveMcpStdio } from '../mcp/server.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'mcp',
    'Run an MCP (Model Context Protocol) stdio server exposing abap-cli tools to AI agents; read-only by default, --allow-write enables mutating and executing tools.',
    'abap mcp [options]',
    'local',
  ),
  options: [
    {
      name: '--workspace',
      type: 'string',
      valuePlaceholder: '<dir>',
      description:
        'Workspace directory containing .abap.json; every tool call runs the CLI with this working directory (default: current directory).',
    },
    {
      name: '--allow-write',
      type: 'boolean',
      default: false,
      description:
        'Expose write and execute tools (push, create, delete, activate, run, run-report, transport writes). Without it the tool catalog is read-only.',
    },
    schemaOption(),
  ],
  examples: [
    {
      description: 'Start the read-only MCP server over stdio (use this as the MCP client command)',
      command: 'abap mcp',
    },
    {
      description: 'Enable write/execute tools for a specific workspace',
      command: 'abap mcp --workspace /path/to/workspace --allow-write',
    },
  ],
  errors: [
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
  ],
  notes: [
    'Speaks JSON-RPC 2.0 over newline-delimited stdio; stdout carries only MCP protocol messages.',
    'Read-only tools never modify SAP repository objects; abap_pull only writes local AFF files under the workspace.',
  ],
};

interface McpOptions {
  workspace?: string;
  allowWrite?: boolean;
}

/** Locate package.json by walking up from this module (dist/commands or src/abap_cli/commands). */
function packageVersion(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: unknown };
        if (typeof parsed.version === 'string' && parsed.version.length > 0) return parsed.version;
      } catch {
        // Fall through to an older package.json / fallback version.
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '0.0.0';
}

export function registerMcpCommand(program: Command): void {
  program
    .command('mcp')
    .description(
      'Run an MCP (Model Context Protocol) stdio server exposing abap-cli tools to AI agents (read-only by default)',
    )
    .option('--workspace <dir>', 'Workspace directory containing .abap.json (default: current directory)')
    .option('--allow-write', 'Expose write and execute tools (default: read-only)')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (opts: McpOptions, cmd: Command) => {
      const mode = jsonFromCommand(cmd);
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, mode);
        return;
      }
      try {
        const workspace = path.resolve(opts.workspace ?? process.cwd());
        let isDirectory = false;
        try {
          isDirectory = fs.statSync(workspace).isDirectory();
        } catch {
          isDirectory = false;
        }
        if (!isDirectory) {
          throw new CliError('INVALID_ARGUMENT', `Workspace directory not found: ${workspace}`, {
            nextSteps: ['Pass an existing directory with .abap.json, e.g. --workspace /path/to/workspace'],
            example: 'abap mcp --workspace /path/to/workspace',
          });
        }
        await serveMcpStdio({
          version: packageVersion(),
          workspace,
          allowWrite: Boolean(opts.allowWrite),
        });
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
