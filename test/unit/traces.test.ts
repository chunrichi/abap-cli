/** ABAP Profiler (SAT) trace normalisers, validation and flow wiring. */
import { describe, expect, it } from 'vitest';
import {
  formatTraceShowHuman,
  normalizeTraceDbAccess,
  normalizeTraceHitList,
  normalizeTraceStatements,
  normalizeTracesList,
  runTraceShow,
  runTracesList,
  validateTraceId,
  validateTraceLimit,
  validateTraceView,
} from '../../src/abap_cli/flows/search/traces.js';
import type { AdtClientWrapper } from '../../src/abap_cli/clients/adt-client.js';

describe('traces validation', () => {
  it('validates view, limit and id', () => {
    expect(validateTraceView(undefined)).toBe('statements');
    expect(validateTraceView('DB')).toBe('db');
    expect(validateTraceView('hitlist')).toBe('hitlist');
    expect(() => validateTraceView('calltree')).toThrowError(/--view must be one of/);
    expect(validateTraceLimit(undefined)).toBe(20);
    expect(validateTraceLimit('100')).toBe(100);
    expect(() => validateTraceLimit('0')).toThrowError(/--limit must be an integer/);
    expect(() => validateTraceLimit('1001')).toThrowError(/--limit must be an integer/);
    expect(() => validateTraceLimit('1.5')).toThrowError(/--limit must be an integer/);
    expect(validateTraceId('  /sap/bc/adt/runtime/traces/abaptraces/ABC  ')).toBe('/sap/bc/adt/runtime/traces/abaptraces/ABC');
    expect(() => validateTraceId('  ')).toThrowError(/Trace id is required/);
    expect(() => validateTraceId('x'.repeat(1025))).toThrowError(/too long/);
  });
});

describe('trace normalisers', () => {
  it('normalises the trace feed into compact runs with ISO dates', () => {
    const raw = {
      author: 'SAP AG',
      contributor: 'S4H',
      title: 'ABAP traces',
      updated: new Date('2026-12-18T10:00:00.000Z'),
      runs: [
        {
          id: '/sap/bc/adt/runtime/traces/abaptraces/ABC',
          author: 'DEV',
          title: 'Trace 1',
          published: new Date('2026-12-18T09:00:00.000Z'),
          updated: new Date('2026-12-18T09:05:00.000Z'),
          authorUri: '/x',
          type: 'application/vnd.sap.adt.runtime.traces.abaptraces+xml',
          src: '/src',
          lang: 'EN',
          extendedData: {
            host: 'vhcalhdbdb', size: 1234, runtime: 50, runtimeABAP: 40, runtimeSystem: 5, runtimeDatabase: 5,
            expiration: new Date('2026-12-19T09:00:00.000Z'), system: 'S4H', client: 100, isAggregated: true,
            aggregationKind: 'total', objectName: 'ZCL_DEMO', state: { value: 'A', text: 'Active', extra: 1 },
          },
          links: [{ href: '/x', rel: 'self', type: 't', title: 'self' }],
        },
      ],
    } as unknown as Parameters<typeof normalizeTracesList>[0];
    const out = normalizeTracesList(raw, 'sap103');
    expect(out.user).toBe('SAP103');
    expect(out.count).toBe(1);
    expect(out.updated).toBe('2026-12-18T10:00:00.000Z');
    const run = (out.runs as Record<string, unknown>[])[0]!;
    expect(run.published).toBe('2026-12-18T09:00:00.000Z');
    expect(run.id).toBe('/sap/bc/adt/runtime/traces/abaptraces/ABC');
    const ext = run.extendedData as Record<string, unknown>;
    expect(ext.objectName).toBe('ZCL_DEMO');
    expect(ext.state).toEqual({ value: 'A', text: 'Active' });
    expect(ext.expiration).toBe('2026-12-19T09:00:00.000Z');
    expect(JSON.stringify(out)).not.toContain('"links"');
  });

  it('normalises statements with limit, total and compact evidence', () => {
    const res = {
      withDetails: false, withSysEvents: false, count: 3, parentLink: '/trace',
      statements: [
        { index: 1, id: 11, description: 'ZCL_DEMO~MAIN', hitCount: 4, hasDetailSubnodes: false, hasProcedureLikeSubnodes: false, callerId: 0, callLevel: 1, subnodeCount: 0, directSubnodeCount: 0, directSubnodeCountProcedureLike: 0, hitlistAnchor: 0, callingProgram: { context: 'ZCL_DEMO~MAIN', byteCodeOffset: 1, name: 'ZCL_DEMO', type: 'CLAS/OC' }, grossTime: { time: 10, percentage: 65.5 }, proceduralNetTime: { time: 8, percentage: 50.2 }, traceEventNetTime: { time: 7, percentage: 40.1 } },
        { index: 2, id: 12, description: 'SELECT', hitCount: 2, hasDetailSubnodes: false, hasProcedureLikeSubnodes: false, callerId: 1, callLevel: 2, subnodeCount: 0, directSubnodeCount: 0, directSubnodeCountProcedureLike: 0, hitlistAnchor: 0, callingProgram: { context: 'X', byteCodeOffset: 2 }, grossTime: { time: 5, percentage: 20 }, proceduralNetTime: { time: 3, percentage: 10 }, traceEventNetTime: { time: 2, percentage: 5 } },
        { index: 3, id: 13, description: 'THIRD', hitCount: 1, hasDetailSubnodes: false, hasProcedureLikeSubnodes: false, callerId: 1, callLevel: 1, subnodeCount: 0, directSubnodeCount: 0, directSubnodeCountProcedureLike: 0, hitlistAnchor: 0, callingProgram: { context: 'ZCL_DEMO~MAIN', byteCodeOffset: 3, name: 'ZCL_DEMO' }, grossTime: { time: 1, percentage: 1 }, proceduralNetTime: { time: 1, percentage: 1 }, traceEventNetTime: { time: 1, percentage: 1 } },
      ],
    } as unknown as Parameters<typeof normalizeTraceStatements>[0];
    const out = normalizeTraceStatements(res, 2);
    expect(out.total).toBe(3);
    expect(out.returned).toBe(2);
    expect(out.truncated).toBe(true);
    const stmts = out.statements as Record<string, unknown>[];
    expect(stmts[0]).toMatchObject({ index: 1, hitCount: 4, callingProgram: { name: 'ZCL_DEMO', type: 'CLAS/OC' }, grossTime: { percentage: 65.5 } });
    expect(formatTraceShowHuman({ id: '/trace', view: 'statements', ...out })).toContain('gross=65.5%');
  });

  it('normalises DB accesses and tables with truncation flags', () => {
    const res = {
      parentLink: '/trace',
      dbaccesses: [
        { index: 1, tableName: 'TSTC', statement: 'SELECT * FROM TSTC', type: 'OpenSQL', totalCount: 520, bufferedCount: 100, accessTime: { total: 12, applicationServer: 3, database: 9, ratioOfTraceTotal: 11 }, callingProgram: { context: 'X', byteCodeOffset: 1, name: 'ZCL_DEMO' } },
        { index: 2, tableName: 'T100', statement: 'SELECT FROM T100', type: 'OpenSQL', totalCount: 2, bufferedCount: 0, accessTime: { total: 1, applicationServer: 1, database: 0, ratioOfTraceTotal: 1 } },
      ],
      tables: [
        { name: 'TSTC', type: 'TRANSP', description: 'Transaction codes', bufferMode: 'X', storageType: 'ROW', package: 'STSTC' },
        { name: 'T100', type: 'TRANSP', description: 'Messages', bufferMode: 'X', storageType: 'ROW', package: 'SMOD' },
      ],
    } as unknown as Parameters<typeof normalizeTraceDbAccess>[0];
    const out = normalizeTraceDbAccess(res, 1);
    expect(out.total).toBe(2);
    expect(out.returned).toBe(1);
    expect(out.truncated).toBe(true);
    expect(out.totalTables).toBe(2);
    expect(out.tablesTruncated).toBe(true);
    const a = (out.dbAccesses as Record<string, unknown>[])[0]!;
    expect(a.tableName).toBe('TSTC');
    expect((a.accessTime as Record<string, number>).ratioOfTraceTotal).toBe(11);
    expect(formatTraceShowHuman({ id: '/trace', view: 'db', ...out })).toContain('TSTC OpenSQL count=520');
  });

  it('normalises hit list entries with truncation', () => {
    const res = {
      parentLink: '/trace',
      entries: [
        { topDownIndex: 0, index: 1, hitCount: 10, recursionDepth: 0, description: 'ZCL_DEMO~MAIN', calledProgram: 'ZCL_DEMO', callingProgram: { context: 'MAIN', byteCodeOffset: 1 }, grossTime: { time: 9, percentage: 90 }, traceEventNetTime: { time: 8, percentage: 80 }, proceduralNetTime: { time: 7, percentage: 70 } },
        { topDownIndex: 1, index: 2, hitCount: 1, recursionDepth: 1, description: 'SELECT', calledProgram: 'ZCL_DEMO', grossTime: { time: 1, percentage: 10 }, traceEventNetTime: { time: 1, percentage: 10 }, proceduralNetTime: { time: 1, percentage: 10 } },
      ],
    } as unknown as Parameters<typeof normalizeTraceHitList>[0];
    const out = normalizeTraceHitList(res, 1);
    expect(out.total).toBe(2);
    expect(out.returned).toBe(1);
    expect(out.truncated).toBe(true);
    expect(formatTraceShowHuman({ id: '/trace', view: 'hitlist', ...out })).toContain('gross=90.0%');
  });
});

describe('traces flows', () => {
  function fakeClient(over: Record<string, unknown> = {}) {
    const calls: unknown[][] = [];
    const client = {
      getConfig: () => ({ sap: { username: 'sap103' } }),
      tracesList: async (...args: unknown[]) => { calls.push(['list', ...args]); return { author: 'SAP', contributor: 'S4H', title: 'Traces', updated: new Date('2026-12-18T00:00:00Z'), runs: [] }; },
      tracesStatements: async (...args: unknown[]) => { calls.push(['statements', ...args]); return { withDetails: false, withSysEvents: false, count: 0, parentLink: '/p', statements: [] }; },
      tracesDbAccess: async (...args: unknown[]) => { calls.push(['db', ...args]); return { parentLink: '/p', dbaccesses: [], tables: [] }; },
      tracesHitList: async (...args: unknown[]) => { calls.push(['hitlist', ...args]); return { parentLink: '/p', entries: [] }; },
      ...over,
    } as unknown as AdtClientWrapper;
    return { client, calls };
  }

  it('lists runs for the configured user and renders an empty-state human line', async () => {
    const { client, calls } = fakeClient();
    const out = await runTracesList({}, client);
    expect(calls[0]).toEqual(['list', 'sap103']);
    expect(out.data.user).toBe('SAP103');
    expect(out.data.count).toBe(0);
    expect(out.human).toContain('ABAP Profiler traces for SAP103: 0 run(s)');
    expect(out.human).toContain('(no trace runs)');
    await runTracesList({ user: ' other ' }, client);
    expect(calls[1]).toEqual(['list', 'other']);
  });

  it('routes show views and passes withSystemEvents', async () => {
    const { client, calls } = fakeClient();
    const stmts = await runTraceShow('abc', { view: 'statements', limit: '5', withSystemEvents: true }, client);
    expect(calls[0]).toEqual(['statements', 'abc', { withSystemEvents: true }]);
    expect(stmts.data).toMatchObject({ id: 'abc', view: 'statements', limit: 5, withSystemEvents: true, total: 0 });
    const db = await runTraceShow('/sap/bc/adt/runtime/traces/abaptraces/abc', { view: 'db' }, client);
    expect(calls[1]).toEqual(['db', '/sap/bc/adt/runtime/traces/abaptraces/abc', false]);
    expect(db.data.view).toBe('db');
    const hit = await runTraceShow('abc', { view: 'hitlist' }, client);
    expect(calls[2]).toEqual(['hitlist', 'abc', false]);
    expect(hit.human).toContain('hit list');
    await expect(runTraceShow('', {}, client)).rejects.toMatchObject({ code: 'USAGE' });
    await expect(runTraceShow('abc', { view: 'bad' }, client)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
