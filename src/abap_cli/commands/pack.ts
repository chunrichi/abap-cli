import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, CliError, type CommandSchema } from '../output/json.js';
import { packAdd, packList, packRemove, packStatus, PACK_MANIFEST_REL } from '../flows/setup/pack.js';
import { AGENT_TARGETS } from '../flows/setup/init-agents.js';
import { baseSchema, schemaOption } from './schema-helpers.js';
import { failMissingInvocation } from '../output/usage.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'pack',
    'Manage optional skill packs — install non-development skills/agents (project-ops, project-quality, project-pm, project-docs, project-consulting) into the workspace agent target. Local and offline.',
    'abap pack <list|add|remove|status> [options]',
    'local',
  ),
  arguments: [],
  options: [schemaOption()],
  examples: [
    { description: 'List available packs', command: 'abap pack list' },
    { description: 'Install packs into the Claude Code tree', command: 'abap pack add project-ops project-quality --agent claude' },
    { description: 'Check installed packs', command: 'abap pack status' },
    { description: 'Remove a pack', command: 'abap pack remove project-ops' },
    { description: 'Inspect a subcommand schema', command: 'abap pack add --schema' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'CONFIG_ERROR', category: 'CONFIG_ERROR', exitCode: 3 },
    { code: 'VALIDATION_ERROR', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
  ],
};

const SUBCOMMAND_SCHEMAS: Record<string, CommandSchema> = {
  list: {
    ...baseSchema(
      'pack list',
      'List the skill packs shipped with this build and whether each is installed in the workspace.',
      'abap pack list',
      'local',
    ),
    options: [schemaOption()],
    examples: [{ description: 'List available packs', command: 'abap pack list' }],
  },
  add: {
    ...baseSchema(
      'pack add',
      'Install one or more skill packs (skills + agents + optional rules templates) into the workspace agent target.',
      'abap pack add <packs...> [--agent <target>] [--force]',
      'local',
    ),
    arguments: [
      {
        name: 'packs',
        type: 'string',
        required: true,
        description: 'Pack id(s) from `abap pack list`, e.g. project-ops project-quality.',
      },
    ],
    options: [
      {
        name: '--agent',
        type: 'string',
        valuePlaceholder: '<target>',
        allowedValues: [...AGENT_TARGETS],
        description: 'Agent target directory set (agents | copilot | claude | cursor | generic). Remembered in .abap/packs.json. Optional after the first install or `abap init --agent`.',
      },
      { name: '--force', type: 'boolean', default: false, description: 'Overwrite existing files (and rule templates) instead of skipping them.' },
      schemaOption(),
    ],
    examples: [
      { description: 'Install the ops pack for Claude Code', command: 'abap pack add project-ops --agent claude' },
      { description: 'Install several packs, overwriting older copies', command: 'abap pack add project-quality project-pm --agent cursor --force' },
    ],
  },
  remove: {
    ...baseSchema(
      'pack remove',
      'Remove installed skill packs (only files recorded in .abap/packs.json are deleted).',
      'abap pack remove <packs...>',
      'local',
    ),
    arguments: [
      { name: 'packs', type: 'string', required: true, description: 'Installed pack id(s) to remove.' },
    ],
    options: [schemaOption()],
    examples: [{ description: 'Remove the ops pack', command: 'abap pack remove project-ops' }],
  },
  status: {
    ...baseSchema(
      'pack status',
      'Report installed skill packs: versions, file integrity, SKILL.md line budgets, and required CLI commands.',
      'abap pack status',
      'local',
    ),
    options: [schemaOption()],
    examples: [{ description: 'Show installed packs', command: 'abap pack status' }],
  },
};

function maybePrintSubSchema(cmd: Command, key: keyof typeof SUBCOMMAND_SCHEMAS): boolean {
  if (cmd.optsWithGlobals<{ schema?: boolean }>().schema !== true) return false;
  const schema = SUBCOMMAND_SCHEMAS[key];
  if (!schema) return false;
  printSchema(schema, jsonFromCommand(cmd));
  return true;
}

export function registerPackCommand(program: Command): void {
  const packCmd = program
    .command('pack')
    .description('Manage optional skill packs (local; no SAP call)')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action((_opts, cmd) => {
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, jsonFromCommand(cmd));
        return;
      }
      failMissingInvocation(
        cmd,
        "Missing subcommand: use 'pack list', 'add', 'remove', or 'status'.",
        'abap pack list',
      );
    });

  packCmd
    .command('list')
    .description('List available skill packs and installation state')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action((_opts, cmd) => {
      if (maybePrintSubSchema(cmd, 'list')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = packList(process.cwd());
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });

  packCmd
    .command('add')
    .description('Install one or more skill packs into the workspace agent target')
    .argument('[packs...]', 'Pack id(s) to install')
    .option('--agent <target>', `Agent target (${AGENT_TARGETS.join(' | ')})`)
    .option('--force', 'Overwrite existing files instead of skipping', false)
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action((packs: string[], opts: { agent?: string; force?: boolean }, cmd) => {
      if (maybePrintSubSchema(cmd, 'add')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = packAdd(packs, { agent: opts.agent, force: opts.force, cwd: process.cwd() });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });

  packCmd
    .command('remove')
    .description('Remove installed skill packs')
    .argument('[packs...]', 'Installed pack id(s) to remove')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action((packs: string[], _opts, cmd) => {
      if (maybePrintSubSchema(cmd, 'remove')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = packRemove(packs, { cwd: process.cwd() });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });

  packCmd
    .command('status')
    .description('Show installed skill packs and integrity')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action((_opts, cmd) => {
      if (maybePrintSubSchema(cmd, 'status')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = packStatus(process.cwd());
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}

/** Re-exported for tests that assert the manifest location. */
export { PACK_MANIFEST_REL };
