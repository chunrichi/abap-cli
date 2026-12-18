/**
 * `abap traces` flow — read-only ABAP Profiler (SAT) trace runs via ADT
 * `/sap/bc/adt/runtime/traces/abaptraces` (list / show statements|db|hitlist).
 *
 * Raw ADT responses are large XML-derived trees; these normalisers keep the
 * fields an agent acts on (aggregated statement time, DB access totals, hit
 * list entries) and cap rows with --limit so output stays token-bounded.
 */
import type {
  TraceResults,
  TraceHitList,
  TraceDBAccessResponse,
  TraceStatementResponse,
  TraceStatementOptions,
} from 'abap-adt-api';
import { AdtClientWrapper } from '../../clients/adt-client.js';
import { CliError } from '../../output/json.js';

export const TRACE_VIEWS = ['statements', 'db', 'hitlist'] as const;
export type TraceView = (typeof TRACE_VIEWS)[number];
export const TRACE_DEFAULT_LIMIT = 20;
export const TRACE_LIMIT_MAX = 1000;

export interface TracesListOptions {
  /** List another user's traces (defaults to the configured SAP user). */
  user?: string;
}

export interface TraceShowOptions {
  view?: string;
  limit?: number | string;
  withSystemEvents?: boolean;
}

export interface FlowOutput<T = unknown> {
  data: T;
  human: string;
}

export function validateTraceView(raw: string | undefined): TraceView {
  if (raw === undefined || raw.trim() === '') return 'statements';
  const view = raw.trim().toLowerCase();
  if ((TRACE_VIEWS as readonly string[]).includes(view)) return view as TraceView;
  throw new CliError('INVALID_ARGUMENT', `--view must be one of ${TRACE_VIEWS.join('|')} (got '${raw}')`, {
    nextSteps: ['statements → aggregated statement profile (default)', 'db → database accesses', 'hitlist → aggregated call hit list'],
  });
}

export function validateTraceLimit(raw: number | string | undefined): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return TRACE_DEFAULT_LIMIT;
  const text = String(raw).trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(n) || n < 1 || n > TRACE_LIMIT_MAX) {
    throw new CliError('INVALID_ARGUMENT', `--limit must be an integer in [1, ${TRACE_LIMIT_MAX}] (got '${String(raw)}')`, {
      nextSteps: ['The full trace is still collected by SAP; --limit only caps the rows printed.'],
    });
  }
  return n;
}

export function validateTraceId(raw: string | undefined): string {
  const id = (raw ?? '').trim();
  if (id === '') {
    throw new CliError('USAGE', 'Trace id is required for `traces show`', {
      nextSteps: ['Run `abap traces list --json` and pass a runs[].id, or the /sap/bc/adt/runtime/traces/abaptraces/... href.'],
      example: 'abap traces show <trace-id> --json',
    });
  }
  if (id.length > 1024) {
    throw new CliError('INVALID_ARGUMENT', 'Trace id is too long (max 1024 characters)', {
      nextSteps: ['Pass a trace id or ADT path from `abap traces list --json`.'],
    });
  }
  return id;
}

function iso(value: unknown): string | undefined {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && value !== '') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toISOString();
  }
  return undefined;
}

function compactProgram(p: unknown): Record<string, unknown> | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const src = p as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ['name', 'type', 'context', 'uri', 'packageName']) {
    if (src[key] !== undefined && src[key] !== '') out[key] = src[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function compactTime(t: unknown): Record<string, number> | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const src = t as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const key of ['time', 'percentage']) {
    if (typeof src[key] === 'number') out[key] = src[key] as number;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function oneOf<T extends Record<string, unknown>>(obj: T, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

/** Normalise the ADT trace-results feed into a compact list. */
export function normalizeTracesList(res: TraceResults, user?: string): Record<string, unknown> {
  const runs = (res.runs ?? []).map((run) => {
    const ext = (run.extendedData ?? {}) as unknown as Record<string, unknown>;
    const state = (ext.state ?? {}) as Record<string, unknown>;
    return {
      id: run.id,
      title: run.title,
      type: run.type,
      lang: run.lang,
      published: iso(run.published),
      updated: iso(run.updated),
      extendedData: {
        ...oneOf(ext, ['host', 'size', 'runtime', 'runtimeABAP', 'runtimeSystem', 'runtimeDatabase', 'system', 'client', 'isAggregated', 'aggregationKind', 'objectName']),
        ...(Object.keys(state).length > 0 ? { state: { value: state.value, text: state.text } } : {}),
        ...(iso(ext.expiration) ? { expiration: iso(ext.expiration) } : {}),
      },
    };
  });
  return {
    ...(user ? { user: user.toUpperCase() } : {}),
    title: res.title,
    author: res.author,
    contributor: res.contributor,
    updated: iso(res.updated),
    count: runs.length,
    runs,
  };
}

/** Normalise the aggregated statement profile, capped by `limit`. */
export function normalizeTraceStatements(res: TraceStatementResponse, limit: number): Record<string, unknown> {
  const all = res.statements ?? [];
  const total = Math.max(typeof res.count === 'number' ? res.count : 0, all.length);
  const sliced = all.slice(0, limit);
  const statements = sliced.map((s) => ({
    index: s.index,
    id: s.id,
    description: s.description,
    hitCount: s.hitCount,
    callLevel: s.callLevel,
    ...(compactProgram(s.callingProgram) ? { callingProgram: compactProgram(s.callingProgram) } : {}),
    ...(compactTime(s.grossTime) ? { grossTime: compactTime(s.grossTime) } : {}),
    ...(compactTime(s.proceduralNetTime) ? { proceduralNetTime: compactTime(s.proceduralNetTime) } : {}),
    ...(compactTime(s.traceEventNetTime) ? { traceEventNetTime: compactTime(s.traceEventNetTime) } : {}),
  }));
  return {
    parentLink: res.parentLink,
    total,
    returned: statements.length,
    truncated: total > statements.length,
    statements,
  };
}

/** Normalise database access totals and the involved tables, capped by `limit`. */
export function normalizeTraceDbAccess(res: TraceDBAccessResponse, limit: number): Record<string, unknown> {
  const all = res.dbaccesses ?? [];
  const allTables = res.tables ?? [];
  const sliced = all.slice(0, limit);
  const dbAccesses = sliced.map((a) => ({
    index: a.index,
    tableName: a.tableName,
    type: a.type,
    statement: a.statement,
    totalCount: a.totalCount,
    bufferedCount: a.bufferedCount,
    ...(a.accessTime ? { accessTime: oneOf(a.accessTime as unknown as Record<string, unknown>, ['total', 'applicationServer', 'database', 'ratioOfTraceTotal']) } : {}),
    ...(compactProgram(a.callingProgram) ? { callingProgram: compactProgram(a.callingProgram) } : {}),
  }));
  const tables = allTables.slice(0, limit).map((t) => oneOf(t as unknown as Record<string, unknown>, ['name', 'type', 'description', 'bufferMode', 'storageType', 'package']));
  return {
    parentLink: res.parentLink,
    total: all.length,
    returned: dbAccesses.length,
    truncated: all.length > dbAccesses.length,
    totalTables: allTables.length,
    tablesTruncated: allTables.length > tables.length,
    tables,
    dbAccesses,
  };
}

/** Normalise the aggregated hit list, capped by `limit`. */
export function normalizeTraceHitList(res: TraceHitList, limit: number): Record<string, unknown> {
  const all = res.entries ?? [];
  const sliced = all.slice(0, limit);
  const entries = sliced.map((e) => ({
    index: e.index,
    topDownIndex: e.topDownIndex,
    hitCount: e.hitCount,
    description: e.description,
    recursionDepth: e.recursionDepth,
    calledProgram: e.calledProgram,
    ...(compactProgram(e.callingProgram) ? { callingProgram: compactProgram(e.callingProgram) } : {}),
    ...(compactTime(e.grossTime) ? { grossTime: compactTime(e.grossTime) } : {}),
    ...(compactTime(e.proceduralNetTime) ? { proceduralNetTime: compactTime(e.proceduralNetTime) } : {}),
    ...(compactTime(e.traceEventNetTime) ? { traceEventNetTime: compactTime(e.traceEventNetTime) } : {}),
  }));
  return {
    parentLink: res.parentLink,
    total: all.length,
    returned: entries.length,
    truncated: all.length > entries.length,
    entries,
  };
}

/** List trace runs for the configured user (or --user). */
export async function runTracesList(opts: TracesListOptions = {}, client?: AdtClientWrapper): Promise<FlowOutput<Record<string, unknown>>> {
  const adt = client ?? (await AdtClientWrapper.create());
  const user = opts.user?.trim() || adt.getConfig().sap.username;
  const res = await adt.tracesList(user);
  const data = normalizeTracesList(res, user);
  return { data, human: formatTracesListHuman(data as unknown as TracesListData) };
}

/** Show one trace view (statements | db | hitlist). */
export async function runTraceShow(
  id: string | undefined,
  opts: TraceShowOptions = {},
  client?: AdtClientWrapper,
): Promise<FlowOutput<Record<string, unknown>>> {
  const traceId = validateTraceId(id);
  const view = validateTraceView(opts.view);
  const limit = validateTraceLimit(opts.limit);
  const withSystemEvents = Boolean(opts.withSystemEvents);
  const adt = client ?? (await AdtClientWrapper.create());
  let body: Record<string, unknown>;
  if (view === 'statements') {
    const options: TraceStatementOptions = { withSystemEvents };
    body = normalizeTraceStatements(await adt.tracesStatements(traceId, options), limit);
  } else if (view === 'db') {
    body = normalizeTraceDbAccess(await adt.tracesDbAccess(traceId, withSystemEvents), limit);
  } else {
    body = normalizeTraceHitList(await adt.tracesHitList(traceId, withSystemEvents), limit);
  }
  const data = { id: traceId, view, withSystemEvents, limit, ...body };
  const human = formatTraceShowHuman(data);
  return { data, human };
}

export interface TracesListData {
  user?: string;
  title?: string;
  count: number;
  runs: {
    id: string;
    title?: string;
    type?: string;
    published?: string;
    extendedData?: Record<string, unknown>;
  }[];
}

export function formatTracesListHuman(data: TracesListData): string {
  const head = data.user ? `ABAP Profiler traces for ${data.user}: ${data.count} run(s)` : `ABAP Profiler traces: ${data.count} run(s)`;
  const lines = [head];
  if (data.runs.length === 0) {
    lines.push('  (no trace runs)' );
    return lines.join('\n');
  }
  for (const run of data.runs) {
    const ext = run.extendedData ?? {};
    const state = ext.state && typeof ext.state === 'object' ? String((ext.state as Record<string, unknown>).value ?? '') : '';
    const obj = ext.objectName ? String(ext.objectName) : '';
    const published = run.published ?? '';
    lines.push(`  ${run.id}  ${state || '-'}  ${obj || '-'}  ${published}  ${run.title ?? ''}`.trimEnd());
  }
  return lines.join('\n');
}

export function formatTraceShowHuman(data: Record<string, unknown>): string {
  const id = String(data.id ?? '');
  const view = String(data.view ?? '');
  const total = Number(data.total ?? 0);
  const returned = Number(data.returned ?? 0);
  if (view === 'statements') {
    const lines = [`Trace ${id} — statements (total ${total}, showing ${returned})`];
    for (const raw of (data.statements as Record<string, unknown>[] | undefined) ?? []) {
      const s = raw as Record<string, unknown>;
      const gross = (s.grossTime as Record<string, number> | undefined)?.percentage;
      const net = (s.proceduralNetTime as Record<string, number> | undefined)?.percentage;
      const caller = (s.callingProgram as Record<string, unknown> | undefined)?.name;
      const pct = (v: unknown): string => (typeof v === 'number' ? `${v.toFixed(1)}%` : '-');
      lines.push(`  #${s.index} hits=${s.hitCount} gross=${pct(gross)} net=${pct(net)}${caller ? ` caller=${caller}` : ''} — ${s.description}`);
    }
    if (returned === 0) lines.push('  (no statements)');
    return lines.join('\n');
  }
  if (view === 'db') {
    const lines = [`Trace ${id} — DB accesses (total ${total}, showing ${returned}; tables ${data.totalTables ?? 0})`];
    for (const raw of (data.dbAccesses as Record<string, unknown>[] | undefined) ?? []) {
      const a = raw as Record<string, unknown>;
      const at = a.accessTime as Record<string, number> | undefined;
      lines.push(`  #${a.index} ${a.tableName} ${a.type || ''} count=${a.totalCount} time=${at?.total ?? '-'} ratio=${at?.ratioOfTraceTotal ?? '-'} — ${a.statement}`);
    }
    if (returned === 0) lines.push('  (no DB accesses)');
    return lines.join('\n');
  }
  const lines = [`Trace ${id} — hit list (total ${total}, showing ${returned})`];
  for (const raw of (data.entries as Record<string, unknown>[] | undefined) ?? []) {
    const e = raw as Record<string, unknown>;
    const gross = (e.grossTime as Record<string, number> | undefined)?.percentage;
    lines.push(`  top#${e.topDownIndex} #${e.index} hits=${e.hitCount} gross=${typeof gross === 'number' ? `${gross.toFixed(1)}%` : '-'} called=${e.calledProgram ?? ''} — ${e.description}`);
  }
  if (returned === 0) lines.push('  (no hit list entries)');
  return lines.join('\n');
}
