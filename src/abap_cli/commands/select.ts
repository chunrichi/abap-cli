import { Command } from 'commander';
import { matchSensitiveTable } from '../core/sensitive-tables.js';
import { printError, printResult, printSchema, jsonFromCommand, CliError } from '../output/json.js';
import {
  buildDryRun,
  buildPostProcess,
  runSelect,
  validateLimit,
  validateOffset,
  validateWhere,
  validateFields,
  validateGroupBy,
  validateOrderBy,
  type SelectResult,
} from '../flows/data/select.js';

export const SCHEMA = {
  schemaVersion: 1,
  command: 'select',
  description:
    'Query table data read-only via the bundled ICF /data endpoint (SE16N equivalent): --table ZTAB [--fields ...] [--where ...] [--limit N] [--offset N] [--order-by ...] [--group-by ...] [--mask ...] [--sample N] [--count-only]',
  usage: 'abap select --table <name> [options]',
  scope: 'sap',
  arguments: [],
  options: [
    {
      name: '--table',
      type: 'string',
      required: true,
      valuePlaceholder: '<name>',
      description:
        'Target ABAP table or view name (e.g. ZTAB_FIXTURE). Uppercased and validated against DDIC on SAP side.',
    },
    {
      name: '--fields',
      type: 'string',
      required: false,
      valuePlaceholder: '<csv>',
      description:
        'Comma-separated field names to project. Omit for all fields (large-object fields STRG/RSTR/LCHR/LRAW excluded, listed in data.excludedFields).',
    },
    {
      name: '--where',
      type: 'string',
      required: false,
      valuePlaceholder: '<clause>',
      maxLength: 2000,
      description:
        "Filter clause: FIELD OP VALUE joined by AND. Ops: = <> > >= < <= LIKE. Strings in single quotes ('' for escape), numbers bare, dates 'YYYYMMDD'. MANDT filter rejected (implicit session client).",
    },
    {
      name: '--limit',
      type: 'int',
      required: false,
      valuePlaceholder: '<n>',
      default: 100,
      minimum: 1,
      maximum: 10000,
      description:
        'Maximum rows returned. SAP fetches limit+1 to detect truncation (data.truncated).',
    },
    {
      name: '--offset',
      type: 'int',
      required: false,
      valuePlaceholder: '<n>',
      default: 0,
      minimum: 0,
      maximum: 100000,
      description: 'Row offset for pagination. Deterministic pagination requires --order-by.',
    },
    {
      name: '--order-by',
      type: 'string',
      required: false,
      valuePlaceholder: '<csv>',
      description: 'Comma-separated FIELD:ASC|DESC pairs, e.g. "ID:ASC,AMOUNT:DESC".',
    },
    {
      name: '--group-by',
      type: 'string',
      required: false,
      valuePlaceholder: '<field>',
      description:
        'Aggregate: return one row per distinct value of <field> plus CNT (COUNT(*)), ordered by CNT descending. Mutually exclusive with --fields / --order-by / --offset / --count-only.',
    },
    {
      name: '--count-only',
      type: 'boolean',
      required: false,
      default: false,
      description: 'Return only the matching row count (data.count); rows/fields omitted.',
    },
    {
      name: '--mask',
      type: 'string',
      required: false,
      valuePlaceholder: '<auto|FIELD,...>',
      description:
        'CLI-side masking after SAP returns rows, before output: auto matches PII-like field names (name/address/contact/bank/tax/HR), or list explicit fields (may combine auto,NAME1). Raw values never reach stdout. Not allowed with --count-only.',
    },
    {
      name: '--mask-mode',
      type: 'string',
      required: false,
      valuePlaceholder: '<mode>',
      allowedValues: ['redact', 'hash', 'partial'],
      default: 'redact',
      description: 'Mask replacement: redact (***), hash (h:<12 hex> stable digest), partial (first/last char kept for length ≥ 4). Requires --mask.',
    },
    {
      name: '--sample',
      type: 'int',
      required: false,
      valuePlaceholder: '<n>',
      minimum: 1,
      maximum: 10000,
      description: 'Deterministic CLI-side row sample of n rows from the fetched result (SHA-256 ranked by seed + row), preserving order. Not allowed with --count-only or --group-by.',
    },
    {
      name: '--seed',
      type: 'string',
      required: false,
      valuePlaceholder: '<text>',
      description: 'Seed for deterministic --sample selection (default abap). Requires --sample.',
    },
    {
      name: '--dry-run',
      type: 'boolean',
      required: false,
      default: false,
      description: 'Plan only — print the query envelope without invoking the ICF endpoint.',
    },
    {
      name: '--json',
      type: 'boolean',
      required: false,
      default: false,
      global: true,
      description: 'Emit the unified JSON envelope on stdout; --pretty-json indents.',
    },
    {
      name: '--schema',
      type: 'boolean',
      required: false,
      default: false,
      description: 'Print the command parameter schema as JSON and exit (no SAP call).',
    },
  ],
  exclusiveGroups: [],
  globalOptions: ['--json'],
  examples: [
    {
      description: 'Basic query with filter and limit',
      command: 'abap select --table ZTAB_FIXTURE --where "STATUS = \'X\'" --limit 50',
    },
    {
      description: 'Projection + sort + pagination',
      command: 'abap select --table ZTAB_FIXTURE --fields "ID,AMOUNT" --order-by "ID:ASC" --limit 20 --offset 40',
    },
    {
      description: 'Count matching rows',
      command: 'abap select --table ZTAB_FIXTURE --where "AMOUNT > 100" --count-only',
    },
    {
      description: 'Agent integration: JSON envelope',
      command: 'abap select --table ZTAB_FIXTURE --where "STATUS = \'X\'" --limit 50 --json',
    },
    {
      description: 'Dry-run: zero SAP calls',
      command: 'abap select --table ZTAB_FIXTURE --where "STATUS = \'X\'" --dry-run',
    },
    {
      description: 'Mask PII-like fields before output',
      command: 'abap select --table ZTAB_FIXTURE --fields ID,NAME1,EMAIL --mask auto --json',
    },
    {
      description: 'Deterministic sample with hash masking',
      command: 'abap select --table ZTAB_FIXTURE --limit 200 --sample 20 --seed qa --mask NAME1,EMAIL --mask-mode hash --json',
    },
  ],
  errors: [
    { code: 'TABLE_NOT_FOUND', category: 'NOT_FOUND', exitCode: 8 },
    { code: 'SENSITIVE_TABLE', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'TABLE_TYPE_NOT_SUPPORTED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'INVALID_FIELD', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'INVALID_WHERE', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'LIMIT_EXCEEDED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'OFFSET_EXCEEDED', category: 'VALIDATION_ERROR', exitCode: 7 },
    { code: 'QUERY_FAILED', category: 'SAP_ERROR', exitCode: 6 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
  ],
};

export function registerSelectCommand(program: Command): void {
  program
    .command('select')
    .description(
      'Query table data read-only (SE16N equivalent) via the bundled ICF /data endpoint',
    )
    .option('--table <name>', 'Table or view name (e.g. ZTAB_FIXTURE)')
    .option('--fields <csv>', 'Comma-separated field names')
    .option('--where <clause>', 'Filter clause (FIELD OP VALUE joined by AND)')
    .option('--limit <n>', 'Max rows returned (1–10000, default 100)', '100')
    .option('--offset <n>', 'Row offset for pagination (0–100000, default 0)', '0')
    .option('--order-by <csv>', 'Comma-separated FIELD:ASC|DESC pairs')
    .option('--group-by <field>', 'Aggregate: one row per distinct value of <field> plus CNT (COUNT(*)), ordered by CNT')
    .option('--mask <spec>', 'Mask PII-like fields (auto) or explicit FIELD,... after SAP returns rows')
    .option('--mask-mode <mode>', 'Mask mode: redact (default) | hash | partial')
    .option('--sample <n>', 'Deterministic sample of n rows from the fetched result (CLI-side)')
    .option('--seed <text>', 'Seed for deterministic --sample (default abap)')
    .option('--count-only', 'Return only the matching row count')
    .option('--dry-run', 'Print request envelope without invoking ICF endpoint')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(
      async (
        opts: {
          table?: string;
          fields?: string;
          where?: string;
          limit?: string;
          max?: string;
          offset?: string;
          orderBy?: string;
          countOnly?: boolean;
          dryRun?: boolean;
          groupBy?: string;
          mask?: string;
          maskMode?: string;
          sample?: string;
          seed?: string;
        },
        cmd: Command,
      ) => {
        const mode = jsonFromCommand(cmd);

        // --schema branch — emit machine-readable parameter schema, no SAP call.
        if (cmd.optsWithGlobals().schema) {
          printSchema(SCHEMA, mode);
          return;
        }

        try {
          const table = (opts.table ?? '').trim();
          if (!table) {
            throw new CliError('INVALID_ARGUMENT', '--table is required', {
              nextSteps: ['Specify a table or view name, e.g. --table ZTAB_FIXTURE'],
            });
          }
          // Hard deny tables with credentials / personal / bank data before any SAP call.
          const restricted = matchSensitiveTable(table);
          if (restricted) {
            throw new CliError('SENSITIVE_TABLE', `Refusing to read ${restricted.label}: ${restricted.reason}.`, {
              nextSteps: [
                'abap select never reads credential, HR personal or bank-detail tables; use SAP GUI with proper authorization if truly required.',
                'List the allowed tables for your task first with `abap fields <table>` or pick a non-sensitive table.',
              ],
              details: { table: table.toUpperCase(), rule: restricted.label },
            });
          }
          // Pre-validate cheap CLI fields so that bad inputs surface before any
          // SAP call. The SAP-side handler re-validates authoritatively.
          validateLimit(opts.limit);
          validateOffset(opts.offset);
          validateWhere(opts.where);
          validateFields(opts.fields);
          validateOrderBy(opts.orderBy);
          validateGroupBy(opts.groupBy);
          const post = {
            mask: opts.mask,
            maskMode: opts.maskMode,
            sample: opts.sample,
            seed: opts.seed,
          };
          // Validate --mask/--mask-mode/--sample/--seed before dry-run/SAP.
          buildPostProcess(post);

          if (opts.dryRun) {
            const dry = buildDryRun(table, {
              fields: opts.fields,
              where: opts.where,
              limit: opts.limit,
              offset: opts.offset,
              orderBy: opts.orderBy,
              countOnly: opts.countOnly,
              groupBy: opts.groupBy,
              ...post,
              dryRun: true,
            });
            printResult(mode, dry, formatHuman(dry));
            return;
          }

          const result = await runSelect(table, {
            fields: opts.fields,
            where: opts.where,
            limit: opts.limit,
            offset: opts.offset,
            orderBy: opts.orderBy,
              countOnly: opts.countOnly,
              groupBy: opts.groupBy,
              ...post,
            });
          printResult(mode, result, formatHuman(result));
        } catch (error: unknown) {
          printError(mode, error);
        }
      },
    );
}

/**
 * Render the SelectResult as a human-readable ASCII table. Mirrors the
 * conventions used for the human output of other read-only commands (e.g.
 * `inspect`, `search`): a header row, a separator, one row per data row,
 * and a trailing summary line. Values are native-typed (numbers,
 * YYYY-MM-DD dates, strings) and are stringified via String() — null → ''.
 */
export function formatHuman(result: SelectResult): string {
  const lines: string[] = [];
  if (result.dryRun) {
    lines.push(`(dry-run) would query`);
    lines.push(`  table: ${result.table}`);
    if (result.fields.length > 0) {
      lines.push(`  fields: ${result.fields.join(', ')}`);
    } else {
      lines.push(`  fields: (all — large-object fields excluded)`);
    }
    if (result.orderBy && result.orderBy.length > 0) {
      lines.push(
        `  orderBy: ${result.orderBy.map((o) => `${o.field}:${o.direction}`).join(', ')}`,
      );
    }
    lines.push(`  limit: ${result.limit}`);
    lines.push(`  offset: ${result.offset}`);
    if (result.countOnly) {
      lines.push(`  countOnly: true`);
    }
    if (result.mask) {
      const fields = result.mask.fields.length > 0 ? result.mask.fields.join(', ') : '(auto — resolved after SAP returns fields)';
      lines.push(`  mask: ${fields} (${result.mask.mode})`);
    }
    if (result.sample) {
      lines.push(`  sample: ${result.sample.requested} row(s) (seed=${result.sample.seed})`);
    }
    return lines.join('\n');
  }
  if (result.countOnly) {
    lines.push(`table: ${result.table}`);
    lines.push(`count: ${result.count ?? 0}`);
    lines.push(`time:  ${result.durationMs}ms`);
    return lines.join('\n');
  }

  // Aggregation (`--group-by`): <field> + CNT, already sorted by CNT desc.
  if (result.groupBy) {
    const groupField = result.groupBy;
    const groups = result.groups ?? [];
    const w1 = Math.max(groupField.length, ...groups.map((g) => String(g[groupField] ?? '').length), 1);
    lines.push(`${groupField.padEnd(w1)}  CNT`);
    lines.push(`${'-'.repeat(w1)}  ---`);
    for (const g of groups) {
      lines.push(`${String(g[groupField] ?? '').padEnd(w1)}  ${String(g['CNT'] ?? '')}`);
    }
    lines.push(`${groups.length} group(s)  (${result.durationMs}ms)`);
    lines.push(...postNotes(result));
    return lines.join('\n');
  }

  const headers = result.fields;
  if (headers.length === 0) {
    lines.push(`table: ${result.table}`);
    lines.push(`0 row(s)`);
    return lines.join('\n');
  }

  // Compute column widths from headers + row values.
  const widths: number[] = headers.map((h) => h.length);
  for (const row of result.rows) {
    headers.forEach((h, i) => {
      const v = row[h] ?? '';
      widths[i] = Math.max(widths[i] ?? h.length, String(v).length);
    });
  }

  const headerLine = headers.map((h, i) => h.padEnd(widths[i] ?? h.length)).join('  ');
  const separator = widths.map((w) => '-'.repeat(w)).join('  ');
  lines.push(headerLine);
  lines.push(separator);
  for (const row of result.rows) {
    const cells = headers.map((h, i) => String(row[h] ?? '').padEnd(widths[i] ?? h.length));
    lines.push(cells.join('  '));
  }
  const summary = `${result.rowCount} row(s)`;
  lines.push(separator);
  if (result.truncated) {
    lines.push(
      `${summary} (truncated — pass a larger --limit or use --offset to continue pagination)`,
    );
  } else {
    lines.push(summary);
  }
  if (result.excludedFields.length > 0) {
    lines.push(
      `excluded: ${result.excludedFields.join(', ')} (large-object fields; not projected)`,
    );
  }
  lines.push(...postNotes(result));
  lines.push(`time: ${result.durationMs}ms`);
  return lines.join('\n');
}

/** Human-readable notes for applied CLI-side post-processing. */
function postNotes(result: SelectResult): string[] {
  const notes: string[] = [];
  if (result.sample) {
    notes.push(`sample: ${result.sample.returned} of ${result.sample.from} row(s) (seed=${result.sample.seed})`);
  }
  if (result.mask) {
    const fields = result.mask.fields.length > 0 ? result.mask.fields.join(', ') : '(none matched)';
    notes.push(`masked: ${fields} (${result.mask.mode})`);
  }
  return notes;
}
