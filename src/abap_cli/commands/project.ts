import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, CliError, type CommandSchema } from '../output/json.js';
import { runProjectGate, type GateOptions } from '../flows/project/gate.js';
import { baseSchema, schemaOption } from './schema-helpers.js';
import { failMissingInvocation } from '../output/usage.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema(
    'project',
    'Workspace project quality gates — aggregate local content, SAP syntax, optional ATC and ABAP Unit results into a deterministic receipt under .abap/reports/.',
    'abap project <gate> <object> [options]',
    'sap',
  ),
  arguments: [],
  options: [schemaOption()],
  examples: [
    { description: 'Run the quality gate for a pulled object', command: 'abap project gate ZCL_MY_CLASS' },
    { description: 'Gate with ATC variant and strict warnings', command: 'abap project gate ZCL_MY_CLASS --variant Z_ATC_VAR --strict --json' },
    { description: 'Inspect the subcommand schema', command: 'abap project gate --schema' },
  ],
  errors: [
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    { code: 'GATE_FAILED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'VALIDATION_ERROR', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
  ],
};

const SUBCOMMAND_SCHEMAS: Record<string, CommandSchema> = {
  gate: {
    ...baseSchema(
      'project gate',
      'Run a deterministic quality gate for one local ABAP object: content validation, SAP syntax check, optional ATC (--variant) and ABAP Unit; writes JSON + Markdown receipts and fails with GATE_FAILED (exit 7) when any stage fails.',
      'abap project gate <object> [options]',
      'sap',
    ),
    arguments: [
      {
        name: 'object',
        type: 'string',
        required: true,
        description: 'Object name whose local AFF source is present (run abap pull first), or a local source file path.',
      },
    ],
    options: [
      {
        name: '--type',
        type: 'string',
        valuePlaceholder: '<tadir>',
        description: 'Object type filter/override (e.g. CLAS, PROG) for local resolution and ABAP Unit.',
      },
      {
        name: '--variant',
        type: 'string',
        valuePlaceholder: '<variant>',
        description: 'ATC check variant. Omit to record the ATC stage as a gap (PASS_WITH_GAPS); provide a variant to run ATC and let priority 1 / strict warnings block.',
      },
      {
        name: '--skip-unit',
        type: 'boolean',
        default: false,
        description: 'Skip ABAP Unit (recorded as a gap).',
      },
      {
        name: '--strict',
        type: 'boolean',
        default: false,
        description: 'Treat warnings from content / syntax / ATC / Unit as blocking.',
      },
      {
        name: '--file',
        type: 'string',
        valuePlaceholder: '<path>',
        description: 'Explicit local main source file (overrides object-name lookup).',
      },
      {
        name: '--out',
        type: 'string',
        valuePlaceholder: '<dir>',
        description: 'Receipt directory (default .abap/reports). Files: gate-<object>-<stamp>.{json,md}.',
      },
      schemaOption(),
    ],
    examples: [
      { description: 'Content + syntax + unit (ATC gap)', command: 'abap project gate ZCL_MY_CLASS --json' },
      { description: 'Full gate with ATC variant and strict warnings', command: 'abap project gate ZCL_MY_CLASS --variant Z_ATC_VAR --strict --json' },
      { description: 'Gate an explicit local file', command: 'abap project gate src/zcl_my_class.clas.abap --skip-unit --out .abap/reports' },
    ],
    errors: [
      { code: 'TIER_BLOCKED', category: 'VALIDATION_ERROR', exitCode: 7 },
      { code: 'GATE_FAILED', category: 'VALIDATION_ERROR', exitCode: 7 },
      { code: 'SYNTAX_ERROR', category: 'VALIDATION_ERROR', exitCode: 7 },
      { code: 'TEST_FAILED', category: 'VALIDATION_ERROR', exitCode: 7 },
      { code: 'VALIDATION_ERROR', category: 'VALIDATION_ERROR', exitCode: 7 },
      { code: 'NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
      { code: 'AMBIGUOUS_OBJECT', category: 'NOT_FOUND', exitCode: 8 },
      { code: 'USAGE', category: 'USAGE', exitCode: 2 },
      { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
    ],
  },
};

interface GateCommandOptions extends GateOptions {
  schema?: boolean;
}

function maybePrintSubSchema(cmd: Command, key: keyof typeof SUBCOMMAND_SCHEMAS): boolean {
  if (cmd.optsWithGlobals<{ schema?: boolean }>().schema !== true) return false;
  const schema = SUBCOMMAND_SCHEMAS[key];
  if (!schema) return false;
  printSchema(schema, jsonFromCommand(cmd));
  return true;
}

export function registerProjectCommand(program: Command): void {
  const projectCmd = program
    .command('project')
    .description('Workspace project quality gates (deterministic receipts under .abap/reports/)')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action((_opts, cmd) => {
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, jsonFromCommand(cmd));
        return;
      }
      failMissingInvocation(cmd, "Missing subcommand: use 'project gate <object>'.", 'abap project gate ZCL_MY_CLASS');
    });

  projectCmd
    .command('gate')
    .description('Run the deterministic quality gate for one object')
    .argument('[object]', 'Object name or local source file path')
    .option('--type <tadir>', 'Object type filter/override (e.g. CLAS, PROG)')
    .option('--variant <variant>', 'ATC check variant; omitted → ATC recorded as a gap')
    .option('--skip-unit', 'Skip ABAP Unit (recorded as a gap)', false)
    .option('--strict', 'Treat warnings as blocking', false)
    .option('--file <path>', 'Explicit local main source file')
    .option('--out <dir>', 'Receipt directory (default .abap/reports)')
    .option('--schema', 'Print the subcommand schema as JSON and exit (no SAP call)')
    .action(async (object: string | undefined, opts: GateCommandOptions, cmd: Command) => {
      if (maybePrintSubSchema(cmd, 'gate')) return;
      const mode = jsonFromCommand(cmd);
      try {
        const result = await runProjectGate(object ?? '', {
          type: opts.type,
          variant: opts.variant,
          skipUnit: opts.skipUnit,
          strict: opts.strict,
          file: opts.file,
          out: opts.out,
        });
        if (result.model.verdict === 'FAIL') {
          const failing = result.model.stages
            .filter((stage) => stage.status === 'fail' || stage.status === 'error')
            .map((stage) => `${stage.id}=${stage.status}`);
          const cause = failing.length > 0 ? failing.join(', ') : `${result.model.blockingFindings} blocking finding(s)`;
          const variantFlag = opts.variant ? ` --variant ${opts.variant}` : '';
          throw new CliError('GATE_FAILED', `Quality gate FAIL for ${result.model.object}: ${cause}`, {
            details: {
              verdict: result.model.verdict,
              object: result.model.object,
              type: result.model.type,
              file: result.model.file,
              blockingFindings: result.model.blockingFindings,
              stages: result.model.stages.map((stage) => ({
                id: stage.id,
                status: stage.status,
                ...(stage.reason ? { reason: stage.reason } : {}),
              })),
              receipt: result.data.receipt,
            },
            nextSteps: [
              `Read the receipt: ${result.data.receipt.markdown}`,
              `Fix the findings and re-run: abap project gate ${result.model.object}${variantFlag}`,
              'Warnings are advisory unless --strict is set; ATC is only run when --variant is supplied.',
            ],
            example: `abap project gate ${result.model.object} --json`,
          });
        }
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
