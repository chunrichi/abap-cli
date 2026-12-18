import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { TRACE_VIEWS, runTraceShow, runTracesList } from '../flows/search/traces.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'traces',
    'Inspect ABAP Profiler (SAT) trace runs (read-only): list runs for a user, or show one trace as aggregated statements, DB accesses or hit list.',
    'abap traces [list] [--user <name>] | abap traces show <id> [--view statements|db|hitlist] [--limit <n>]',
    'sap',
  ),
  arguments: [],
  options: [
    { name: '--user', type: 'string', valuePlaceholder: '<name>', description: 'List trace runs for this SAP user (default: the configured connection user).' },
    schemaOption(),
  ],
  examples: [
    { description: 'List your ABAP Profiler traces', command: 'abap traces --json' },
    { description: 'Show aggregated statements of one trace', command: 'abap traces show <id> --view statements --limit 30 --json' },
    { description: 'Inspect DB accesses of one trace', command: 'abap traces show <id> --view db --json' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'SAP_ERROR', category: 'SAP_ERROR', exitCode: 6 },
  ],
};

const SUBCOMMAND_SCHEMAS: Record<string, CommandSchema> = {
  list: {
    ...baseSchema(
      'traces list',
      'List ABAP Profiler (SAT) trace runs visible to the configured user (read-only ADT abaptraces feed).',
      'abap traces list [--user <name>]',
      'sap',
    ),
    options: [
      { name: '--user', type: 'string', valuePlaceholder: '<name>', description: 'SAP user whose trace runs to list (default: configured connection user).' },
      schemaOption(),
    ],
    examples: [{ description: 'List trace runs', command: 'abap traces list --json' }],
  },
  show: {
    ...baseSchema(
      'traces show',
      'Show one ABAP Profiler trace (read-only): aggregated statements, database accesses, or hit list, capped by --limit.',
      'abap traces show <id> [--view statements|db|hitlist] [--limit <n>] [--with-system-events]',
      'sap',
    ),
    arguments: [
      {
        name: 'id',
        type: 'string',
        required: true,
        description: 'Trace id from `traces list` (runs[].id) or a full /sap/bc/adt/runtime/traces/abaptraces/... ADT path.',
      },
    ],
    options: [
      {
        name: '--view',
        type: 'string',
        valuePlaceholder: '<view>',
        allowedValues: [...TRACE_VIEWS],
        default: 'statements',
        description: 'Trace view: statements (aggregated statement profile), db (DB accesses + tables), hitlist (aggregated call tree).',
      },
      {
        name: '--limit',
        type: 'int',
        valuePlaceholder: '<n>',
        default: 20,
        minimum: 1,
        maximum: 1000,
        description: 'Maximum rows printed; total/truncated still report the full count from SAP.',
      },
      {
        name: '--with-system-events',
        type: 'boolean',
        default: false,
        description: 'Include system kernel events in the trace view.',
      },
      schemaOption(),
    ],
    examples: [
      { description: 'Aggregated statements', command: 'abap traces show <id> --view statements --json' },
      { description: 'Database accesses', command: 'abap traces show <id> --view db --limit 50 --json' },
      { description: 'Hit list', command: 'abap traces show <id> --view hitlist --json' },
    ],
    errors: [
      { code: 'USAGE', category: 'USAGE', exitCode: 2 },
      { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
      { code: 'SAP_ERROR', category: 'SAP_ERROR', exitCode: 6 },
    ],
  },
};

function maybePrintSubSchema(cmd: Command, key: keyof typeof SUBCOMMAND_SCHEMAS): boolean {
  if (cmd.optsWithGlobals<{ schema?: boolean }>().schema !== true) return false;
  const schema = SUBCOMMAND_SCHEMAS[key];
  if (!schema) return false;
  printSchema(schema, jsonFromCommand(cmd));
  return true;
}

export function registerTracesCommand(program: Command): void {
  const tracesCmd = program
    .command('traces')
    .description('Inspect ABAP Profiler (SAT) traces (read-only)')
    .option('--user <name>', 'SAP user whose trace runs to list (default: configured user)')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (opts: { user?: string }, cmd: Command) => {
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, jsonFromCommand(cmd));
        return;
      }
      const mode = jsonFromCommand(cmd);
      try {
        const result = await runTracesList({ user: opts.user });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });

  tracesCmd
    .command('list')
    .description('List ABAP Profiler trace runs for a user')
    .option('--user <name>', 'SAP user whose trace runs to list (default: configured user)')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action(async (opts: { user?: string }, cmd: Command) => {
      if (maybePrintSubSchema(cmd, 'list')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = await runTracesList({ user: opts.user });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });

  tracesCmd
    .command('show')
    .description('Show one ABAP Profiler trace (statements / db / hitlist)')
    .argument('[id]', 'Trace id or ADT trace path')
    .option('--view <view>', `Trace view: ${TRACE_VIEWS.join(' | ')}`, 'statements')
    .option('--limit <n>', 'Max rows printed (1–1000, default 20)', '20')
    .option('--with-system-events', 'Include system kernel events', false)
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action(async (id: string | undefined, opts: { view?: string; limit?: string; withSystemEvents?: boolean }, cmd: Command) => {
      if (maybePrintSubSchema(cmd, 'show')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = await runTraceShow(id, {
          view: opts.view,
          limit: opts.limit,
          withSystemEvents: opts.withSystemEvents,
        });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
