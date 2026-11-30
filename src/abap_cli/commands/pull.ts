import { Command } from 'commander';
import { runPull, type PullOptions } from '../flows/edit/pull.js';
import { CliError, printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { SEARCH_RESULT_LIMIT } from '../core/limits.js';
import { normalizeTypeInput } from '../cli/type-alias.js';
import { baseSchema, schemaOption } from './schema-helpers.js';
import { failMissingInvocation } from '../output/usage.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema('pull', 'Download ABAP objects from SAP to local files.', 'abap pull [options] [object-name]', 'sap'),
  arguments: [{ name: 'object-name', type: 'string', required: false, description: 'Object name (e.g. ZCL_MY_CLASS).' }],
  options: [
    { name: '--type', type: 'string', valuePlaceholder: '<type>', description: 'Object type (CLAS, PROG, INTF, etc.).' },
    { name: '--package', type: 'string', valuePlaceholder: '<package>', description: 'Download all objects in a package (bounded by --limit).' },
    { name: '--limit', type: 'int', valuePlaceholder: '<n>', default: SEARCH_RESULT_LIMIT, description: 'Batch page size for --package.' },
    { name: '--page', type: 'int', valuePlaceholder: '<n>', default: 1, description: 'Batch page number for --package (1-based).' },
    { name: '--dir', type: 'string', valuePlaceholder: '<path>', default: 'src/', description: 'Output directory.' },
    { name: '--overwrite', type: 'boolean', description: 'Replace local file with different content.' },
    { name: '--skip-existing', type: 'boolean', description: 'Skip files that already exist.' },
    { name: '--include-tests', type: 'boolean', description: 'Include testclasses source part.' },
    { name: '--include-all-parts', type: 'boolean', description: 'Include every source-code part.' },
    { name: '--textpool', type: 'boolean', description: 'Also pull textpool files (.texts/.selections/.headings.<lang>.properties).' },
    { name: '--active', type: 'boolean', description: 'Pull the active (activated) version — the source `abap run` executes. Default: the working-area/latest version.' },
    { name: '--remote', type: 'string', valuePlaceholder: '<remoteid>', description: 'Pull the object\'s active version source from a remote system (Version Management).' },
    { name: '--tr', type: 'string', valuePlaceholder: '<request>', description: 'Pull all objects bound to a transport request (mutually exclusive with object name and --package).' },
    { name: '--user', type: 'string', valuePlaceholder: '<sap-user>', description: 'Filter --tr lookups by transport task owner (case-insensitive). Only valid with --tr.' },
    schemaOption(),
  ],
  exclusiveGroups: [['--tr', '<object-name>'], ['--tr', '--package']],
  examples: [
    { description: 'Pull a single class', command: 'abap pull ZCL_MY_CLASS --type CLAS' },
    { description: 'Pull a whole package', command: 'abap pull --package ZPKG --limit 50' },
    { description: 'Pull all objects bound to a transport', command: 'abap pull --tr DEVK900001' },
    { description: 'Pull textpool files alongside the source', command: 'abap pull ZCL_MY_CLASS --type CLAS --textpool' },
  ],
  errors: [
    { code: 'OBJECT_NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
    { code: 'TYPE_NOT_SUPPORTED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'DDIC_NOT_SUPPORTED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'OVERWRITE_REQUIRED', category: 'USAGE', exitCode: 2 },
    { code: 'TRANSPORT_NOT_FOUND', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'PULL_PARTIAL_FAILURE', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'XSLT_OBJECT_NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
  ],
};

export function registerPullCommand(program: Command): void {
  program
    .command('pull')
    .description('Download ABAP objects from SAP to local files')
    .argument('[object-name]', 'Object name (e.g., ZCL_MY_CLASS)')
    .option('--type <type>', 'Object type (CLAS, PROG, INTF, etc.)')
    .option('--package <package>', 'Download all objects in a package')
    .option('--limit <n>', `Batch page size for --package (default ${SEARCH_RESULT_LIMIT})`)
    .option('--page <n>', 'Batch page number for --package (1-based)', '1')
    .option('--dir <path>', 'Output directory', 'src/')
    .option('--overwrite', 'Replace local file with different content')
    .option('--skip-existing', 'Skip files that already exist')
    .option('--include-tests', 'Include testclasses source part')
    .option('--include-all-parts', 'Include every source-code part')
    .option('--textpool', 'Also pull textpool files (.texts/.selections/.headings.<lang>.properties)')
    .option(
      '--active',
      'Pull the active (activated) version — the source `abap run` executes. Default: the working-area/latest version.',
    )
    .option('--remote <remoteid>', 'Pull the object\'s active version source from a remote system (Version Management)')
    .option('--tr <request>', 'Pull all objects bound to a transport request (mutually exclusive with object name and --package)')
    .option('--user <sap-user>', 'Filter --tr lookups by transport task owner (case-insensitive). Only valid with --tr.')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (objectName: string, opts: PullOptions & { active?: boolean }, cmd) => {
      // --schema branch — emit machine-readable parameter schema (no SAP call).
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, jsonFromCommand(cmd));
        return;
      }
      // --user only makes sense with --tr — reject before the bare-help short-circuit.
      if (opts.user && !opts.tr) {
        const mode = jsonFromCommand(cmd);
        try {
          throw new CliError('INVALID_ARGUMENT', '--user can only be used with --tr', {
            nextSteps: ['Pass --tr <request> together with --user <sap-user>.'],
            example: 'abap pull --tr NDK123456 --user SAPUSER',
          });
        } catch (error: unknown) {
          printError(mode, error);
        }
      }
      // Bare `abap pull` (no object, no --package, no --tr) is a USAGE failure:
      // a missing argument must never look like success, and human help is
      // only printed by `abap pull --help`.
      if (!objectName && !opts.package && !opts.tr) {
        failMissingInvocation(
          cmd,
          'Missing required argument: provide an object name, --package, or --tr.',
          'abap pull ZCL_MY_CLASS --json',
        );
      }
      const mode = jsonFromCommand(cmd);
      try {
        if (opts.type) opts.type = normalizeTypeInput(opts.type).type;
        if (opts.active) {
          // --active selects the version SAP executes; only ADT source objects
          // have two versions to choose from.
          const sourceTypes = new Set(['CLAS', 'INTF', 'PROG', 'FUGR']);
          if (opts.package || opts.tr || opts.textpool || opts.remote) {
            throw new CliError(
              'INVALID_ARGUMENT',
              '--active cannot be combined with --package, --tr, --textpool or --remote',
              {
                nextSteps: ['Use --active with a single ADT source object.'],
                example: 'abap pull ZCL_MY_CLASS --type CLAS --active',
              },
            );
          }
          if (!objectName) {
            throw new CliError('USAGE', '--active requires an object name', {
              example: 'abap pull ZCL_MY_CLASS --type CLAS --active',
            });
          }
          if (opts.type && !sourceTypes.has(opts.type.toUpperCase())) {
            throw new CliError(
              'INVALID_ARGUMENT',
              `--active is not supported for type ${opts.type}: only CLAS / INTF / PROG / FUGR have an active vs working-area source`,
              { nextSteps: ['Drop --active, or pull a source object.'] },
            );
          }
          opts.versionKind = 'active';
        }
        const result = await runPull(objectName, opts);
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}




