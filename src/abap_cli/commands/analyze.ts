import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { runAnalyze } from '../flows/analyze/analyze.js';
import { ANALYZE_SECTIONS } from '../flows/analyze/abap-analyzer.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'analyze',
    'Analyse local ABAP source offline (no SAP call): structure (class/interface/method/FORM/FUNCTION/MODULE), table reads/writes, calls, messages, AUTHORITY-CHECK, includes and selection parameters, each with evidence line numbers.',
    'abap analyze <file-or-object> [--file <path>] [--type <tadir>] [--only <sections>]',
    'local',
  ),
  arguments: [
    {
      name: 'target',
      type: 'string',
      required: true,
      description: 'Local ABAP source file path (e.g. src/zcl_demo.clas.abap) or object name found under the local source tree.',
    },
  ],
  options: [
    { name: '--file', type: 'string', valuePlaceholder: '<path>', description: 'Explicit local source file (overrides object-name lookup).' },
    { name: '--type', type: 'string', valuePlaceholder: '<tadir>', description: 'Object type filter/override (e.g. CLAS, PROG) when resolving an object name.' },
    {
      name: '--only',
      type: 'string',
      valuePlaceholder: '<sections>',
      description: `Comma-separated subset of sections to include: ${ANALYZE_SECTIONS.join('|')}. Omit for all.`,
    },
    schemaOption(),
  ],
  examples: [
    { description: 'Analyse a pulled class file', command: 'abap analyze src/zcl_demo.clas.abap --json' },
    { description: 'Only tables and authority checks', command: 'abap analyze src/zcl_demo.clas.abap --only tables,authorityChecks' },
    { description: 'Resolve an object name in the workspace', command: 'abap analyze ZCL_DEMO --json' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
    { code: 'AMBIGUOUS_OBJECT', category: 'NOT_FOUND', exitCode: 8 },
    { code: 'FILE_PARSE_ERROR', category: 'USAGE', exitCode: 2 },
  ],
};

export function registerAnalyzeCommand(program: Command): void {
  program
    .command('analyze')
    .description('Analyse local ABAP source offline (structure, tables, calls, messages, authority, includes, parameters)')
    .argument('[target]', 'Local source file path or object name')
    .option('--file <path>', 'Explicit local source file')
    .option('--type <tadir>', 'Object type filter/override (e.g. CLAS, PROG)')
    .option('--only <sections>', 'Comma-separated sections to include')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (target: string | undefined, opts: { file?: string; type?: string; only?: string }, cmd: Command) => {
      const mode = jsonFromCommand(cmd);
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, mode);
        return;
      }
      try {
        const result = await runAnalyze(target, { file: opts.file, type: opts.type, only: opts.only });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
