/**
 * `abap select` flow — read-only table data query.
 *
 * Consumes the `IcfClient.postDataQuery` HTTP method (which targets the
 * `/sap/abap_cli/data/query` endpoint on the deployed ICF service) and
 * shapes the response into a structured `SelectResult`. The SAP-side handler
 * owns query validation, where-clause parsing, and dynamic SQL execution; this
 * flow is responsible only for transport, error mapping, and CLI-friendly
 * shaping.
 *
 * Design conventions follow the established `run-flow.ts` pattern
 *   - `parseArgs`-style normalisers for option strings (with `CliError` on bad input)
 *   - `runSelect` is the main entry; pure `interpret` is exported for tests
 *   - Errors are mapped via a single table to `ErrorCode`
 *   - All side-effect-free paths (dry-run, build) are exported for the command layer
 */

import { CliError } from '../../output/json.js';
import type { ErrorCode } from '../../output/error-codes.js';
import { IcfClient } from '../../clients/icf-client.js';
import {
  autoMaskFields,
  maskRows,
  sampleRows,
  DEFAULT_SAMPLE_SEED,
  MASK_MODES,
  type MaskMode,
} from '../../core/row-mask.js';

export { MASK_MODES };

/** SAP-side default for the wire protocol; capped at 10000 by the server. */
export const DEFAULT_LIMIT = 100;
/** SAP-side hard cap on row count; upper bound enforced by both CLI and server. */
export const LIMIT_MAX = 10000;
/** Maximum number of rows that can be skipped via --offset. */
export const OFFSET_MAX = 100000;
/** Maximum character length for the raw --where clause (server-side re-validated). */
export const WHERE_MAX_LENGTH = 2000;

/** Field-name regex reused by validateFields and validateOrderBy. */
const FIELD_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** ASC/DESC detector for order-by pairs. */
const DIRECTION_REGEX = /^(ASC|DESC)$/;

/**
 * Command-line request — what the user asked for on the CLI.
 * Used by both `runSelect` (when the response is unwrapped) and `buildDryRun`.
 */
export interface SelectRequest {
  table: string;
  fields?: string[];
  where?: string;
  limit: number;
  offset: number;
  orderBy?: { field: string; direction: 'ASC' | 'DESC' }[];
  countOnly: boolean;
  dryRun: boolean;
  /** Field to aggregate by (COUNT(*) per distinct value). */
  groupBy?: string;
}

/**
 * Mid-flow options bag — what the commander layer hands to `runSelect`.
 * Bound by the CLI action before any SAP call is made.
 */
export interface SelectOptions {
  fields?: string;
  where?: string;
  limit?: number | string;
  offset?: number | string;
  orderBy?: string;
  countOnly?: boolean;
  dryRun?: boolean;
  /** Field to aggregate by (COUNT(*) per distinct value). */
  groupBy?: string;
  /** `auto`, comma-separated field names, or a mix (see `--mask`). */
  mask?: string;
  /** redact | hash | partial (default redact, only with --mask). */
  maskMode?: string;
  /** Deterministic row sample size, applied after SAP returns rows. */
  sample?: number | string;
  /** Sampling seed (default "abap", only with --sample). */
  seed?: string;
}

/** Resolved CLI-side masking policy. */
export interface MaskPolicy {
  auto: boolean;
  fields: string[];
  mode: MaskMode;
}

/** Validated post-processing options (never sent to SAP). */
export interface SelectPostProcess {
  mask?: MaskPolicy;
  sample?: { size: number; seed: string };
}

export interface MaskInfo {
  mode: MaskMode;
  /** Result field names whose values were replaced. */
  fields: string[];
  /** True when `auto` contributed (fields includes auto matches). */
  auto?: boolean;
}

export interface SampleInfo {
  requested: number;
  returned: number;
  seed: string;
  /** Number of rows available before sampling. */
  from: number;
}

/** Rounded outcome from the SAP ICF `/data/query` endpoint. */
export interface SelectResult {
  table: string;
  objectType: 'TABL' | 'VIEW';
  fields: string[];
  /** Native typed cell values (string | number | boolean | null). */
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  count?: number;
  excludedFields: string[];
  orderBy?: { field: string; direction: 'ASC' | 'DESC' }[];
  offset: number;
  limit: number;
  countOnly: boolean;
  dryRun: boolean;
  durationMs: number;
  wouldRun?: boolean;
  /** Set when the request was an aggregation (`--group-by`). */
  groupBy?: string;
  /**
   * One entry per distinct value of `groupBy`: the field's value under its DDIC
   * name plus `CNT` (COUNT(*) for that value), ordered by count descending.
   */
  groups?: Record<string, unknown>[];
  /** Present when --mask was applied (fields actually masked). */
  mask?: MaskInfo;
  /** Present when --sample was applied. */
  sample?: SampleInfo;
}

/** Wire shape that the ICF endpoint returns on success. */
interface DataQuerySuccess {
  table: string;
  objectType: 'TABL' | 'VIEW';
  fields?: string[];
  rows?: Record<string, unknown>[];
  rowCount?: number;
  truncated?: boolean;
  count?: number;
  excludedFields?: string[];
  durationMs?: number;
  /** Set on an aggregation response: the grouped field. */
  groupBy?: string;
  /** Aggregation rows: `{ <FIELD>: value, CNT: count }`, CNT descending. */
  groups?: Record<string, unknown>[];
}

/** Wire shape that the ICF endpoint returns on failure. */
interface DataQueryError {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Parse the `--limit` commander value, applying the SAP-side cap. Used by
 * the commander layer for fail-fast validation; the SAP endpoint re-validates
 * and reports `LIMIT_EXCEEDED` if the CLI ever bypasses this check.
 */
export function validateLimit(raw: number | string | undefined): number {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_LIMIT;
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > LIMIT_MAX) {
    throw new CliError(
      'INVALID_ARGUMENT',
      `--limit must be an integer in [1, ${LIMIT_MAX}] (got '${String(raw)}')`,
      {
        nextSteps: [
          `Provide a value between 1 and ${LIMIT_MAX}`,
          `Default is ${DEFAULT_LIMIT} when --limit is omitted`,
        ],
      },
    );
  }
  return n;
}

/**
 * Parse the `--offset` commander value. Server-side cap is 100000.
 */
export function validateOffset(raw: number | string | undefined): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > OFFSET_MAX) {
    throw new CliError(
      'INVALID_ARGUMENT',
      `--offset must be an integer in [0, ${OFFSET_MAX}] (got '${String(raw)}')`,
      {
        nextSteps: [
          `Provide a value between 0 and ${OFFSET_MAX}`,
          'Default is 0 when --offset is omitted',
        ],
      },
    );
  }
  return n;
}

/**
 * Cheap length pre-check on the raw where clause so the CLI can fail fast
 * before any SAP call. The SAP endpoint re-validates syntax/field/types.
 */
export function validateWhere(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (raw.length > WHERE_MAX_LENGTH) {
    throw new CliError(
      'INVALID_ARGUMENT',
      `--where is too long (${raw.length} chars, max ${WHERE_MAX_LENGTH})`,
      {
        nextSteps: [`Shorten the where clause to ${WHERE_MAX_LENGTH} chars or less`],
      },
    );
  }
  return raw;
}

/**
 * Parse the `--fields` CSV. Each entry must match `^[A-Za-z_][A-Za-z0-9_]*$`.
 * Empty entries are rejected. Duplicates are dropped (preserving first occurrence).
 * The handler-side re-validates against the table's DDIC field list.
 */
export function validateFields(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    if (!FIELD_NAME_REGEX.test(p)) {
      throw new CliError(
        'INVALID_ARGUMENT',
        `--fields entry '${p}' is invalid (must match ${FIELD_NAME_REGEX})`,
        {
          nextSteps: [
            'Field names start with a letter or underscore, then letters/digits/underscores',
            'Use `--fields "ID,AMOUNT"` for multiple fields',
          ],
        },
      );
    }
    const upper = p.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      out.push(upper);
    }
  }
  return out;
}

/**
 * Parse `--order-by` CSV of `FIELD:DIRECTION` pairs. Direction is normalised
 * to uppercase; anything other than ASC/DESC is rejected with INVALID_ARGUMENT.
 */
export function validateOrderBy(
  raw: string | undefined,
): { field: string; direction: 'ASC' | 'DESC' }[] | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0) return undefined;
  const out: { field: string; direction: 'ASC' | 'DESC' }[] = [];
  for (const p of parts) {
    const ix = p.indexOf(':');
    if (ix === -1) {
      throw new CliError(
        'INVALID_ARGUMENT',
        `--order-by pair '${p}' is missing ':' (expected FIELD:ASC or FIELD:DESC)`,
        { nextSteps: ['Use --order-by "ID:ASC,AMOUNT:DESC"'] },
      );
    }
    const field = p.slice(0, ix).trim();
    const direction = p.slice(ix + 1).trim().toUpperCase();
    if (!FIELD_NAME_REGEX.test(field)) {
      throw new CliError(
        'INVALID_ARGUMENT',
        `--order-by field '${field}' is invalid (must match ${FIELD_NAME_REGEX})`,
        { nextSteps: ['Field names start with a letter or underscore, then letters/digits/underscores'] },
      );
    }
    if (!DIRECTION_REGEX.test(direction)) {
      throw new CliError(
        'INVALID_ARGUMENT',
        `--order-by direction '${direction}' is invalid (expected ASC or DESC)`,
        { nextSteps: ['Use --order-by "FIELD:ASC" or "FIELD:DESC"'] },
      );
    }
    out.push({ field: field.toUpperCase(), direction: direction as 'ASC' | 'DESC' });
  }
  return out;
}

/** Compose a SelectRequest from the CLI options. Pure (no IO). */
export function buildSelectRequest(opts: SelectOptions): SelectRequest {
  const request: SelectRequest = {
    table: '', // filled by commander layer
    limit: validateLimit(opts.limit),
    offset: validateOffset(opts.offset),
    countOnly: opts.countOnly ?? false,
    dryRun: opts.dryRun ?? false,
  };
  const fields = validateFields(opts.fields);
  if (fields) request.fields = fields;
  const where = validateWhere(opts.where);
  if (where) request.where = where;
  const orderBy = validateOrderBy(opts.orderBy);
  if (orderBy) request.orderBy = orderBy;
  const groupBy = validateGroupBy(opts.groupBy);
  if (groupBy) {
    // Aggregation changes the shape of the result: the projection, the sort and
    // paging no longer apply, so reject them instead of silently ignoring them.
    const conflicts: string[] = [];
    if (opts.fields) conflicts.push('--fields');
    if (opts.orderBy) conflicts.push('--order-by');
    if (opts.offset !== undefined && String(opts.offset).trim() !== '' && String(opts.offset) !== '0') {
      conflicts.push('--offset');
    }
    if (opts.countOnly) conflicts.push('--count-only');
    if (opts.sample !== undefined && String(opts.sample).trim() !== '') conflicts.push('--sample');
    if (conflicts.length > 0) {
      throw new CliError('INVALID_ARGUMENT', `${conflicts.join(', ')} cannot be combined with --group-by`, {
        nextSteps: ['Use --group-by with --where and --limit (top N groups) only.'],
        example: 'abap select --table VRSD --group-by OBJTYPE --limit 20',
      });
    }
    request.groupBy = groupBy;
  }
  if (
    opts.countOnly &&
    ((opts.mask !== undefined && String(opts.mask).trim() !== '') || (opts.sample !== undefined && String(opts.sample).trim() !== ''))
  ) {
    throw new CliError('INVALID_ARGUMENT', '--count-only returns no rows and cannot be combined with --mask or --sample', {
      nextSteps: ['Drop --count-only to inspect rows, or drop --mask/--sample for a count query.'],
    });
  }
  // Validate post-processing options fail-fast (pure, no SAP call).
  buildPostProcess(opts);
  return request;
}

/** Validate `--group-by`: a single DDIC field name. */
export function validateGroupBy(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text === '') return undefined;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) {
    throw new CliError('INVALID_ARGUMENT', `--group-by must be a single field name, got '${value}'`, {
      nextSteps: ['Pass exactly one field, e.g. --group-by OBJTYPE.'],
      example: 'abap select --table VRSD --group-by OBJTYPE',
    });
  }
  return text.toUpperCase();
}

/** Validate `--mask-mode` (default `redact`). */
export function validateMaskMode(raw: string | undefined): MaskMode {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 'redact';
  const mode = String(raw).trim().toLowerCase();
  if ((MASK_MODES as readonly string[]).includes(mode)) return mode as MaskMode;
  throw new CliError('INVALID_ARGUMENT', `--mask-mode must be one of ${MASK_MODES.join('|')} (got '${String(raw)}')`, {
    nextSteps: ['redact → *** (default)', 'hash → h:<12 hex> stable digest; preserves equality across rows', 'partial → keep first/last char for strings of length ≥ 4'],
  });
}

/** Validate `--mask <auto|FIELD,...>`; returns undefined when the option is absent. */
export function validateMask(raw: string | undefined): { auto: boolean; fields: string[] } | undefined {
  if (raw === undefined) return undefined;
  if (String(raw).trim() === '') {
    throw new CliError('INVALID_ARGUMENT', "--mask requires 'auto' or comma-separated field names", {
      nextSteps: ['Use --mask auto for PII-like field names, or --mask NAME1,EMAIL for explicit fields.'],
      example: 'abap select --table KNA1 --fields KUNNR,NAME1,ORT01 --mask auto --json',
    });
  }
  let auto = false;
  const fields: string[] = [];
  for (const token of String(raw).split(',').map((part) => part.trim()).filter(Boolean)) {
    if (token.toLowerCase() === 'auto') {
      auto = true;
      continue;
    }
    if (!FIELD_NAME_REGEX.test(token)) {
      throw new CliError('INVALID_ARGUMENT', `--mask: invalid field name '${token}'`, {
        nextSteps: ['Field names use letters, digits and underscore (e.g. KUNNR, NAME1).'],
      });
    }
    fields.push(token.toUpperCase());
  }
  return { auto, fields: [...new Set(fields)] };
}

/** Validate `--sample <n>` (1..LIMIT_MAX); undefined when omitted. */
export function validateSample(raw: number | string | undefined): number | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const text = String(raw).trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(n) || n < 1 || n > LIMIT_MAX) {
    throw new CliError('INVALID_ARGUMENT', `--sample must be an integer in [1, ${LIMIT_MAX}] (got '${String(raw)}')`, {
      nextSteps: ['Sampling runs CLI-side over the rows fetched from SAP; keep --limit ≥ --sample for a full sample.'],
    });
  }
  return n;
}

/** Validate `--seed` (default `abap`). */
export function validateSampleSeed(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_SAMPLE_SEED;
  const text = String(raw).trim();
  if (text === '') throw new CliError('INVALID_ARGUMENT', '--seed must not be empty', { nextSteps: ['Pass a short non-empty seed or omit --seed.'] });
  if (text.length > 128) throw new CliError('INVALID_ARGUMENT', '--seed must be at most 128 characters', { nextSteps: ['Use a short seed string.'] });
  return text;
}

/** Resolve and validate all CLI-side post-processing options. */
export function buildPostProcess(opts: SelectOptions): SelectPostProcess {
  const maskSpec = validateMask(opts.mask);
  const maskMode = validateMaskMode(opts.maskMode);
  const sampleSize = validateSample(opts.sample);
  const seed = validateSampleSeed(opts.seed);
  if (maskSpec === undefined && opts.maskMode !== undefined) {
    throw new CliError('INVALID_ARGUMENT', '--mask-mode requires --mask', {
      nextSteps: ['Add --mask auto or --mask FIELD,... together with --mask-mode.'],
    });
  }
  if (sampleSize === undefined && opts.seed !== undefined) {
    throw new CliError('INVALID_ARGUMENT', '--seed requires --sample', {
      nextSteps: ['Add --sample <n> together with --seed.'],
    });
  }
  const post: SelectPostProcess = {};
  if (maskSpec) post.mask = { ...maskSpec, mode: maskMode };
  if (sampleSize !== undefined) post.sample = { size: sampleSize, seed };
  return post;
}

/** Translate the SelectRequest into the wire payload (camelCase). */
export function buildDataQueryRequest(req: SelectRequest): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    table: req.table,
  };
  if (req.fields && req.fields.length > 0) payload.fields = req.fields;
  if (req.where) payload.where = req.where;
  if (req.orderBy && req.orderBy.length > 0) payload.orderBy = req.orderBy;
  if (req.countOnly) payload.countOnly = true;
  if (req.groupBy) payload.groupBy = req.groupBy;
  // limit and offset are always sent so the server doesn't have to default.
  payload.limit = req.limit;
  payload.offset = req.offset;
  return payload;
}

/** Compose the dry-run envelope (pure — no SAP call). */
export function buildDryRun(table: string, opts: SelectOptions): SelectResult {
  const req = buildSelectRequest(opts);
  req.table = table;
  const post = buildPostProcess(opts);
  return {
    table: req.table,
    objectType: 'TABL',
    fields: req.groupBy ? [req.groupBy, 'CNT'] : (req.fields ?? []),
    rows: [],
    rowCount: 0,
    truncated: false,
    excludedFields: [],
    orderBy: req.orderBy,
    offset: req.offset,
    limit: req.limit,
    countOnly: req.countOnly,
    ...(req.groupBy ? { groupBy: req.groupBy, groups: [] } : {}),
    ...(post.mask
      ? { mask: { mode: post.mask.mode, fields: post.mask.fields, ...(post.mask.auto ? { auto: true } : {}) } }
      : {}),
    ...(post.sample
      ? { sample: { requested: post.sample.size, returned: 0, seed: post.sample.seed, from: 0 } }
      : {}),
    dryRun: true,
    durationMs: 0,
    wouldRun: true,
  };
}

/** Apply CLI-side sampling and masking to a result (pure; exported for tests). */
export function applyPostProcess(result: SelectResult, post: SelectPostProcess): SelectResult {
  if (!post.mask && !post.sample) return result;
  const available = (result.fields ?? []).map((field) => field.toUpperCase());
  let maskInfo: MaskInfo | undefined;
  let maskFields: string[] = [];
  if (post.mask) {
    const auto = post.mask.auto ? autoMaskFields(result.fields ?? []) : [];
    const missing = post.mask.fields.filter((field) => !available.includes(field.toUpperCase()));
    if (missing.length > 0) {
      throw new CliError('INVALID_ARGUMENT', `--mask field(s) not in result fields: ${missing.join(', ')}`, {
        details: { missing, available: result.fields },
        nextSteps: ['Pick fields from the table/result projection; use --fields to request them explicitly.'],
        example: `abap select --table ${result.table} --fields ... --mask ...`,
      });
    }
    const selected = new Set([...auto, ...post.mask.fields].map((field) => field.toUpperCase()));
    const merged = (result.fields ?? []).filter((field) => selected.has(field.toUpperCase()));
    maskFields = merged;
    maskInfo = { mode: post.mask.mode, fields: merged, ...(post.mask.auto ? { auto: true } : {}) };
  }
  const from = result.rows.length;
  const sampled = post.sample ? sampleRows(result.rows, post.sample.size, post.sample.seed) : result.rows;
  const masked = maskRows(sampled, maskFields, post.mask?.mode ?? 'redact');
  const out: SelectResult = { ...result, rows: masked, rowCount: masked.length };
  // Aggregation results expose the same rows through `groups`; mask both.
  if (result.groups) out.groups = masked;
  if (post.mask) out.mask = maskInfo;
  if (post.sample) out.sample = { requested: post.sample.size, returned: masked.length, seed: post.sample.seed, from };
  return out;
}

/**
 * Map a wire error code to the CLI `ErrorCode` category. Unknown codes fall
 * back to `SAP_ERROR` per the spec.
 *
 * The endpoint's codes are the canonical ones (TABLE_NOT_FOUND, etc.).
 * Additional codes (INVALID_WHERE, LIMIT_EXCEEDED, OFFSET_EXCEEDED,
 * QUERY_FAILED) use the same mapping.
 */
function mapDataQueryCode(code: string | undefined): ErrorCode {
  switch (code) {
    case 'TABLE_NOT_FOUND':
      return 'TABLE_NOT_FOUND';
    case 'TABLE_TYPE_NOT_SUPPORTED':
    case 'INVALID_FIELD':
    case 'INVALID_WHERE':
    case 'LIMIT_EXCEEDED':
    case 'OFFSET_EXCEEDED':
      return code;
    case 'QUERY_FAILED':
      return 'QUERY_FAILED';
    case 'AUTH_ERROR':
      return 'AUTH_ERROR';
    case 'INVALID_ARGUMENT':
      return 'INVALID_ARGUMENT';
    default:
      return 'SAP_ERROR';
  }
}

/**
 * Format a nextSteps helper for the given error code. Centralised so the
 * command layer can keep its help text aligned with the wire contract.
 */
function nextStepsFor(code: ErrorCode): string[] {
  switch (code) {
    case 'TABLE_NOT_FOUND':
      return [
        'abap search <table> to verify the name exists',
        'abap pull <table> --type TABL to inspect the object',
      ];
    case 'TABLE_TYPE_NOT_SUPPORTED':
      return ['abap select only supports TABL (transparent) and VIEW (DDIC view)'];
    case 'INVALID_FIELD':
      return [
        'Use one of the fields listed in error.details.validFields',
        'Large-object fields (STRG/RSTR/LCHR/LRAW) are not supported for projection in v1',
      ];
    case 'INVALID_WHERE':
      return [
        'Where grammar: FIELD OP VALUE joined by AND',
        'Operators: = <> > >= < <= LIKE',
        'Numeric values for numeric fields; string literals in single quotes; dates as YYYYMMDD',
      ];
    case 'LIMIT_EXCEEDED':
      return [`--limit must be in [1, ${LIMIT_MAX}]`];
    case 'OFFSET_EXCEEDED':
      return [`--offset must be in [0, ${OFFSET_MAX}]`];
    case 'QUERY_FAILED':
      return [
        'The SAP side rejected the query at runtime',
        'Check the table is active: abap activate <table>',
      ];
    case 'AUTH_ERROR':
      return ['abap profile set <name> --password <new>'];
    default:
      return ['abap select --help for usage'];
  }
}

/**
 * Pure interpreter — translates a wire response into a SelectResult or
 * throws a CliError. Exported for unit testing.
 */
export function interpret(
  table: string,
  req: SelectRequest,
  wire: { status: 'success' | 'error'; data?: DataQuerySuccess | null; error?: DataQueryError | null },
  durationMs: number,
): SelectResult {
  if (wire.status === 'error' || !wire.data) {
    const err = wire.error ?? { code: 'UNKNOWN', message: 'ICF response missing data' };
    const code = mapDataQueryCode(err.code);
    const details: Record<string, unknown> = {
      table,
      ...(err.details && typeof err.details === 'object' && !Array.isArray(err.details)
        ? (err.details as Record<string, unknown>)
        : {}),
    };
    throw new CliError(code, err.message || `ICF ${code} response`, {
      details,
      nextSteps: nextStepsFor(code),
    });
  }
  const data = wire.data;
  if (req.groupBy) {
    // Aggregation response: one entry per distinct value of the grouped field.
    // `groups` is a partial-JSON piece on the wire, so it arrives already parsed
    // as an array (same mechanism as `rows`).
    const groups = (data.groups ?? []) as Record<string, unknown>[];
    return {
      table,
      objectType: data.objectType ?? 'TABL',
      fields: [req.groupBy, 'CNT'],
      rows: groups,
      rowCount: groups.length,
      truncated: false,
      excludedFields: [],
      groupBy: data.groupBy ?? req.groupBy,
      groups,
      offset: 0,
      limit: req.limit,
      countOnly: false,
      dryRun: false,
      durationMs: Math.max(0, Math.round(durationMs)),
    } as SelectResult;
  }
  if (req.countOnly) {
    // Count-only responses carry only the count (plus
    // table echo) — no rows / fields / truncated.
    return {
      table,
      objectType: data.objectType ?? 'TABL',
      count: data.count ?? 0,
      countOnly: true,
      dryRun: false,
      durationMs: Math.max(0, Math.round(durationMs)),
    } as SelectResult;
  }
  return {
    table,
    objectType: data.objectType ?? 'TABL',
    fields: data.fields ?? [],
    rows: data.rows ?? [],
    rowCount: data.rowCount ?? (data.rows ?? []).length,
    truncated: data.truncated ?? false,
    excludedFields: data.excludedFields ?? [],
    orderBy: req.orderBy,
    offset: req.offset,
    limit: req.limit,
    countOnly: false,
    dryRun: false,
    durationMs: Math.max(0, Math.round(durationMs)),
  };
}

/**
 * Main entry — invoke the ICF `/data/query` endpoint and shape the result.
 * Throws `INVALID_ARGUMENT` for CLI-side validation failures (limit/offset
 * bounds, where length, CSV structure).
 */
export async function runSelect(
  table: string,
  opts: SelectOptions,
  client?: IcfClient,
): Promise<SelectResult> {
  if (!table || table.trim() === '') {
    throw new CliError('INVALID_ARGUMENT', '--table is required', {
      nextSteps: ['Specify a table or view name, e.g. --table ZTAB_FIXTURE'],
    });
  }
  const req = buildSelectRequest(opts);
  req.table = table.toUpperCase();
  const post = buildPostProcess(opts);
  const wire = buildDataQueryRequest(req);
  const icf = client ?? (await IcfClient.create());


  const t0 = performance.now();
  const resp = await icf.postDataQuery<{
    table: string;
    objectType: 'TABL' | 'VIEW';
    fields?: string[];
    rows?: Record<string, string>[];
    rowCount?: number;
    truncated?: boolean;
    count?: number;
    excludedFields?: string[];
    durationMs?: number;
    groupBy?: string;
    groups?: Record<string, unknown>[];
  }>(wire);
  const t1 = performance.now();
  return applyPostProcess(interpret(req.table, req, resp, t1 - t0), post);
}
