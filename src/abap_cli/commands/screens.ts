import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { runScreens, SCREENS_DEFAULT_LIMIT, SCREENS_LIMIT_MAX } from '../flows/search/screens.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'screens',
    'List Dynpro screens of an ABAP program (read-only): screen number, type, next screen, group and titles from D020S/D020T via the bundled ICF data endpoint.',
    'abap screens <program> [--number <dynnr>] [--language <lang>] [--limit <n>]',
    'sap',
  ),
  arguments: [
    {
      name: 'program',
      type: 'string',
      required: true,
      description: 'ABAP program / module pool name (e.g. SAPLMGMM or a Z program).',
    },
  ],
  options: [
    {
      name: '--number',
      type: 'string',
      valuePlaceholder: '<dynnr>',
      description: 'Only return this Dynpro screen number (1–4 digits, normalized to 4 digits). Fetches all headers (up to 10000) before filtering, so --limit does not hide the requested screen.',
    },
    {
      name: '--language',
      type: 'string',
      valuePlaceholder: '<lang>',
      description: 'SAP language code for screen titles (default: profile language, then EN fallback).',
    },
    {
      name: '--limit',
      type: 'int',
      default: SCREENS_DEFAULT_LIMIT,
      minimum: 1,
      maximum: SCREENS_LIMIT_MAX,
      description: 'Maximum screens fetched from D020S (default 1000). Titles are fetched in a separate batch.',
    },
    schemaOption(),
  ],
  examples: [
    { description: 'List screens of a module pool', command: 'abap screens SAPLMGMM --json' },
    { description: 'Inspect screen 0100 in English titles', command: 'abap screens SAPLMGMM --number 100 --language EN' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'QUERY_FAILED', category: 'SAP_ERROR', exitCode: 6 },
    { code: 'TABLE_NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
  ],
};

export function registerScreensCommand(program: Command): void {
  program
    .command('screens')
    .description('List Dynpro screens of an ABAP program (read-only D020S/D020T inventory)')
    .argument('[program]', 'ABAP program / module pool name')
    .option('--number <dynnr>', 'Only return this screen number (1–4 digits)')
    .option('--language <lang>', 'SAP language code for screen titles (default: profile language, then EN)')
    .option('--limit <n>', `Max screens fetched (1–${SCREENS_LIMIT_MAX}, default ${SCREENS_DEFAULT_LIMIT})`, String(SCREENS_DEFAULT_LIMIT))
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (programName: string | undefined, opts: { number?: string; language?: string; limit?: string }, cmd: Command) => {
      const mode = jsonFromCommand(cmd);
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, mode);
        return;
      }
      try {
        const result = await runScreens(programName, {
          number: opts.number,
          language: opts.language,
          limit: opts.limit,
        });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
