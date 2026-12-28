import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { runAtcDoc } from '../flows/core/atc.js';
import { baseSchema, schemaOption } from './schema-helpers.js';
import { failMissingInvocation } from '../output/usage.js';

const ERRORS: CommandSchema['errors'] = [
  { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
  { code: 'USAGE', category: 'USAGE', exitCode: 2 },
  { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
  { code: 'SAP_ERROR', category: 'SAP_ERROR', exitCode: 6 },
  { code: 'CONFIG_ERROR', category: 'CONFIG_ERROR', exitCode: 3 },
  { code: 'AUTH_ERROR', category: 'AUTH_ERROR', exitCode: 5 },
];

export const SCHEMA: CommandSchema = {
  ...baseSchema('atc', 'Read ATC finding documentation (read-only).', 'abap atc doc <documentation-uri>', 'sap'),
  arguments: [],
  options: [schemaOption()],
  examples: [
    {
      description: 'Show ATC finding documentation by the URI from check atc output',
      command: 'abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>',
    },
  ],
  errors: ERRORS,
};

const DOC_SCHEMA: CommandSchema = {
  ...baseSchema(
    'atc doc',
    'Fetch one ATC finding documentation page and print its plain-text content (read-only).',
    'abap atc doc <documentation-uri>',
    'sap',
  ),
  arguments: [
    {
      name: 'documentation-uri',
      type: 'string',
      required: true,
      description: 'documentationUri from an `abap check atc` issue.',
    },
  ],
  options: [schemaOption()],
  examples: [
    {
      description: 'Read one ATC finding documentation page',
      command: 'abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>',
    },
    {
      description: 'Read the same page as JSON (uri + text)',
      command: 'abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n> --json',
    },
  ],
  errors: ERRORS,
};

export function registerAtcCommand(program: Command): void {
  const atc = program
    .command('atc')
    .description('ATC utilities (read-only finding documentation)')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action((_opts, cmd: Command) => {
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, jsonFromCommand(cmd));
        return;
      }
      failMissingInvocation(cmd, "Missing subcommand: use 'atc doc <documentation-uri>'.", 'abap atc doc <documentation-uri>');
    });

  atc
    .command('doc [documentation-uri]')
    .description('Read one ATC finding documentation page by its ADT URI')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action(async (uri: string | undefined, _opts, cmd: Command) => {
      const mode = jsonFromCommand(cmd);
      if (cmd.optsWithGlobals<{ schema?: boolean }>().schema === true) {
        printSchema(DOC_SCHEMA, mode);
        return;
      }
      if (!uri) {
        failMissingInvocation(cmd, 'Missing required argument: documentation-uri.', 'abap atc doc <documentation-uri>');
      }
      try {
        const result = await runAtcDoc(uri);
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
