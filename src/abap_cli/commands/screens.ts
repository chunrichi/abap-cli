import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { runScreens, SCREENS_DEFAULT_LIMIT, SCREENS_LIMIT_MAX } from '../flows/search/screens.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'screens',
    'List Dynpro screens of an ABAP program (read-only): screen number, type, next screen, group and titles from D020S/D020T via the bundled ICF data endpoint. With --detail --number <dynnr>, also read D021S fields and D022S flow logic via the ICF /screen route.',
    'abap screens <program> [--number <dynnr>] [--language <lang>] [--limit <n>] [--detail]',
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
    {
      name: '--detail',
      type: 'boolean',
      default: false,
      description: 'With --number, also return D021S fields and D022S flow logic from GET /screen (requires the current ICF service; deploy with abap deploy --yes if outdated).',
    },
    schemaOption(),
  ],
  examples: [
    { description: 'List screens of a module pool', command: 'abap screens SAPLMGMM --json' },
    { description: 'Inspect screen 0100 in English titles', command: 'abap screens SAPLMGMM --number 100 --language EN' },
    { description: 'Read one screen header + fields + flow logic', command: 'abap screens SAPLMGMM --number 60 --language EN --detail --json' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'QUERY_FAILED', category: 'SAP_ERROR', exitCode: 6 },
    { code: 'SAP_ERROR', category: 'SAP_ERROR', exitCode: 6 },
    { code: 'AUTH_ERROR', category: 'AUTH_ERROR', exitCode: 5 },
    { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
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
    .option('--detail', 'Read D021S fields + D022S flow logic for the screen selected by --number', false)
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (programName: string | undefined, opts: { number?: string; language?: string; limit?: string; detail?: boolean }, cmd: Command) => {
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
          detail: opts.detail,
        });
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
