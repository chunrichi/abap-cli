import { describe, expect, it } from 'vitest';
import {
  MCP_TOOLS,
  ToolInputError,
  findTool,
  toolDescriptor,
  toolsForMode,
  validateInput,
} from '../../src/abap_cli/mcp/tools.js';
import { formatToolResult } from '../../src/abap_cli/mcp/runner.js';

function argsFor(name: string, input: Record<string, unknown> = {}): string[] {
  const tool = findTool(name);
  expect(tool, `tool ${name}`).toBeDefined();
  const validation = validateInput(tool!.inputSchema, input);
  expect(validation.ok, validation.ok ? '' : validation.message).toBe(true);
  if (!validation.ok) throw new Error('unreachable');
  return tool!.toArgs(validation.value);
}

describe('MCP tool catalog — structure', () => {
  it('has unique snake_case abap_ names and the expected read/write split', () => {
    const names = MCP_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^abap_[a-z0-9_]+$/);
    expect(MCP_TOOLS.filter((tool) => tool.access === 'read').map((tool) => tool.name)).toEqual([
      'abap_whoami',
      'abap_search',
      'abap_inspect',
      'abap_pull',
      'abap_status',
      'abap_diff',
      'abap_select',
      'abap_fields',
      'abap_check',
      'abap_test',
      'abap_where_used',
      'abap_transport',
    ]);
    expect(MCP_TOOLS.filter((tool) => tool.access === 'write').map((tool) => tool.name)).toEqual([
      'abap_push',
      'abap_create',
      'abap_delete',
      'abap_activate',
      'abap_run',
      'abap_run_report',
      'abap_transport_write',
    ]);
  });

  it('toolsForMode filters write tools unless allowWrite is set', () => {
    expect(toolsForMode(false).every((tool) => tool.access === 'read')).toBe(true);
    expect(toolsForMode(true)).toHaveLength(MCP_TOOLS.length);
  });

  it('every descriptor has name, description, object inputSchema and annotations', () => {
    for (const tool of MCP_TOOLS) {
      const descriptor = toolDescriptor(tool);
      expect(descriptor.name).toBe(tool.name);
      expect(typeof descriptor.description).toBe('string');
      expect((descriptor.description as string).length).toBeGreaterThan(30);
      expect(descriptor.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(tool.annotations?.openWorldHint).toBe(true);
      if (tool.access === 'write') expect(tool.annotations?.readOnlyHint).toBe(false);
      if (tool.access === 'read' && tool.name !== 'abap_pull') expect(tool.annotations?.readOnlyHint).toBe(true);
    }
  });

  it('marks destructive operations with destructiveHint', () => {
    expect(findTool('abap_delete')?.annotations?.destructiveHint).toBe(true);
    expect(findTool('abap_push')?.annotations?.destructiveHint).toBe(true);
    expect(findTool('abap_transport_write')?.annotations?.destructiveHint).toBe(true);
    expect(findTool('abap_search')?.annotations?.destructiveHint).toBeUndefined();
  });
});

describe('MCP tool catalog — argv mapping', () => {
  it('maps read tools to CLI arguments', () => {
    expect(argsFor('abap_whoami')).toEqual(['whoami']);
    expect(argsFor('abap_search', { query: 'ZCL_*', type: 'CLAS', package: '$TMP', exact: true, limit: 10 })).toEqual([
      'search',
      'ZCL_*',
      '--type',
      'CLAS',
      '--package',
      '$TMP',
      '--exact',
      '--limit',
      '10',
    ]);
    expect(
      argsFor('abap_inspect', {
        object: 'ZCL_DEMO',
        structure: true,
        includes: true,
        locks: true,
        package: true,
        activation: true,
        versions: true,
        include: 'main',
        limit: 5,
        symbols: true,
      }),
    ).toEqual([
      'inspect',
      'ZCL_DEMO',
      '--structure',
      '--includes',
      '--locks',
      '--package',
      '--activation',
      '--versions',
      '--include',
      'main',
      '--limit',
      '5',
      '--symbols',
    ]);
    expect(
      argsFor('abap_pull', {
        object: 'ZCL_DEMO',
        type: 'CLAS',
        overwrite: true,
        textpool: true,
        includeTests: true,
        includeAllParts: true,
        active: true,
      }),
    ).toEqual([
      'pull',
      'ZCL_DEMO',
      '--type',
      'CLAS',
      '--overwrite',
      '--textpool',
      '--include-tests',
      '--include-all-parts',
      '--active',
    ]);
    expect(argsFor('abap_pull', { package: 'ZDEV', dir: 'out/', tr: undefined })).toEqual([
      'pull',
      '--package',
      'ZDEV',
      '--dir',
      'out/',
    ]);
    expect(argsFor('abap_status', { remoteOnly: true, localOnly: true, all: true, since: '2026-12-01', limit: 50 })).toEqual([
      'status',
      '--remote-only',
      '--local-only',
      '--all',
      '--since',
      '2026-12-01',
      '--limit',
      '50',
    ]);
    expect(argsFor('abap_diff', { file: 'src/a.clas.abap', remote: true, localOnly: true, limit: 20 })).toEqual([
      'diff',
      'src/a.clas.abap',
      '--remote',
      '--local-only',
      '--limit',
      '20',
    ]);
    expect(
      argsFor('abap_select', {
        table: 'ZTAB',
        fields: 'ID,STATUS',
        where: "STATUS = 'X'",
        limit: 10,
        offset: 5,
        orderBy: 'ID:ASC',
        groupBy: undefined,
        countOnly: true,
      }),
    ).toEqual([
      'select',
      '--table',
      'ZTAB',
      '--fields',
      'ID,STATUS',
      '--where',
      "STATUS = 'X'",
      '--limit',
      '10',
      '--offset',
      '5',
      '--order-by',
      'ID:ASC',
      '--count-only',
    ]);
    expect(argsFor('abap_fields', { table: 'VRSD', withText: true })).toEqual(['fields', 'VRSD', '--with-text']);
    expect(
      argsFor('abap_fields', { find: 'MANDT,BUKRS', any: true, tabclass: 'TRANSP', limit: 10 }),
    ).toEqual(['fields', '--find', 'MANDT,BUKRS', '--any', '--tabclass', 'TRANSP', '--limit', '10']);
    expect(
      argsFor('abap_check', {
        mode: 'atc',
        files: ['src/a.clas.abap', 'src/b.prog.abap'],
        changed: true,
        strict: true,
        variant: 'Z_ATC',
        out: '.abap/atc.json',
        docs: true,
      }),
    ).toEqual([
      'check',
      'atc',
      'src/a.clas.abap',
      'src/b.prog.abap',
      '--changed',
      '--strict',
      '--variant',
      'Z_ATC',
      '--out',
      '.abap/atc.json',
      '--docs',
    ]);
    expect(argsFor('abap_check', {})).toEqual(['check', 'syntax']);
    expect(argsFor('abap_test', { object: 'ZCL_DEMO', risk: 'harmless,dangerous', duration: 'short', all: true, strict: true })).toEqual([
      'test',
      'ZCL_DEMO',
      '--risk',
      'harmless,dangerous',
      '--duration',
      'short',
      '--all',
      '--strict',
    ]);
    expect(argsFor('abap_where_used', { object: 'ZCL_DEMO', refType: 'CLAS', package: '$TMP', limit: 25 })).toEqual([
      'where-used',
      'ZCL_DEMO',
      '--ref-type',
      'CLAS',
      '--package',
      '$TMP',
      '--limit',
      '25',
    ]);
    expect(argsFor('abap_transport', { action: 'list', open: true })).toEqual(['transport', 'list', '--open']);
    expect(argsFor('abap_transport', { action: 'show', request: 'DEVK900001' })).toEqual([
      'transport',
      'show',
      'DEVK900001',
    ]);
    expect(argsFor('abap_transport', { action: 'resolve', object: 'ZCL_DEMO' })).toEqual([
      'transport',
      'resolve',
      'ZCL_DEMO',
    ]);
    expect(argsFor('abap_transport', { action: 'check', object: 'ZCL_DEMO', package: 'ZDEV' })).toEqual([
      'transport',
      'check',
      'ZCL_DEMO',
      '--package',
      'ZDEV',
    ]);
  });

  it('maps write/execute tools to CLI arguments with --yes', () => {
    expect(
      argsFor('abap_push', {
        files: ['src/a.clas.abap', 'src/b.prog.abap'],
        tr: 'DEVK900001',
        checkOnly: true,
        noActivate: false,
        atomic: true,
      }),
    ).toEqual([
      'push',
      'src/a.clas.abap',
      'src/b.prog.abap',
      '--tr',
      'DEVK900001',
      '--check-only',
      '--atomic',
      '--yes',
    ]);
    expect(argsFor('abap_push', { all: true, dryRun: true, failFast: true })).toEqual([
      'push',
      '--all',
      '--dry-run',
      '--fail-fast',
      '--yes',
    ]);
    expect(
      argsFor('abap_create', {
        type: 'CLAS',
        name: 'ZCL_DEMO',
        package: '$TMP',
        description: 'Demo',
        tr: 'DEVK1',
        file: 'src/zcl_demo.clas.json',
        template: 'minimal',
        checkOnly: true,
        noActivate: true,
      }),
    ).toEqual([
      'create',
      'CLAS',
      'ZCL_DEMO',
      '--package',
      '$TMP',
      '--description',
      'Demo',
      '--tr',
      'DEVK1',
      '--file',
      'src/zcl_demo.clas.json',
      '--template',
      'minimal',
      '--check-only',
      '--no-activate',
      '--yes',
    ]);
    expect(argsFor('abap_delete', { object: 'ZCL_DEMO', type: 'CLAS', tr: 'DEVK1', regenerateProfiles: true })).toEqual([
      'delete',
      'ZCL_DEMO',
      '--type',
      'CLAS',
      '--tr',
      'DEVK1',
      '--regenerate-profiles',
      '--yes',
    ]);
    expect(argsFor('abap_activate', { object: 'ZCL_DEMO', type: 'CLAS' })).toEqual([
      'activate',
      'ZCL_DEMO',
      '--type',
      'CLAS',
      '--yes',
    ]);
    expect(
      argsFor('abap_run', {
        className: 'ZCL_DEMO',
        method: 'RUN',
        args: { iv_id: '1' },
        timeoutMs: 5000,
        dryRun: true,
      }),
    ).toEqual([
      'run',
      'ZCL_DEMO',
      '--method',
      'RUN',
      '--args',
      JSON.stringify({ iv_id: '1' }),
      '--timeout',
      '5000',
      '--dry-run',
    ]);
    expect(argsFor('abap_run', { className: 'ZCL_DEMO' })).toEqual(['run', 'ZCL_DEMO']);
    expect(
      argsFor('abap_run_report', {
        report: 'ZR_DEMO',
        variant: 'V1',
        params: { P_DATE: '20261215', P_USER: 'DEV' },
        format: 'tsv',
      }),
    ).toEqual([
      'run-report',
      'ZR_DEMO',
      '--variant',
      'V1',
      '--param',
      'P_DATE=20261215',
      '--param',
      'P_USER=DEV',
      '--format',
      'tsv',
    ]);
    expect(argsFor('abap_transport_write', { action: 'create', description: 'Feature work', package: 'ZDEV', dryRun: true })).toEqual([
      'transport',
      'create',
      'Feature work',
      '--package',
      'ZDEV',
      '--dry-run',
      '--yes',
    ]);
    expect(argsFor('abap_transport_write', { action: 'assign', object: 'ZCL_DEMO', request: 'DEVK1' })).toEqual([
      'transport',
      'assign',
      'ZCL_DEMO',
      '--tr',
      'DEVK1',
      '--yes',
    ]);
    expect(
      argsFor('abap_transport_write', {
        action: 'release',
        request: 'DEVK1',
        ignoreLocks: true,
        ignoreAtc: true,
        dryRun: true,
      }),
    ).toEqual([
      'transport',
      'release',
      'DEVK1',
      '--ignore-locks',
      '--ignore-atc',
      '--dry-run',
      '--yes',
    ]);
  });
});

describe('MCP input validation', () => {
  const select = findTool('abap_select')!;

  it('accepts an empty arguments object when nothing is required', () => {
    const result = validateInput(findTool('abap_whoami')!.inputSchema, undefined);
    expect(result).toEqual({ ok: true, value: {} });
  });

  it('rejects non-object arguments and unknown keys', () => {
    expect(validateInput(select.inputSchema, [])).toEqual({ ok: false, message: 'arguments must be a JSON object' });
    expect(validateInput(select.inputSchema, { table: 'T', extra: 1 })).toEqual({
      ok: false,
      message: 'unknown argument "extra"',
    });
  });

  it('validates types, bounds, enums, arrays and objects', () => {
    expect(validateInput(select.inputSchema, { table: 'T', offset: 100001 })).toEqual({
      ok: false,
      message: '"offset" must be <= 100000',
    });
    expect(validateInput(findTool('abap_check')!.inputSchema, { files: [] })).toEqual({
      ok: false,
      message: '"files" must not be empty',
    });
    expect(validateInput(findTool('abap_check')!.inputSchema, { files: [1] })).toEqual({
      ok: false,
      message: '"files" must be an array of strings',
    });
    expect(validateInput(findTool('abap_run_report')!.inputSchema, { report: 'R', params: { A: 1 } })).toEqual({
      ok: false,
      message: '"params.A" must be a string',
    });
    expect(validateInput(findTool('abap_run_report')!.inputSchema, { report: 'R', params: [] })).toEqual({
      ok: false,
      message: '"params" must be an object',
    });
    expect(validateInput(findTool('abap_run')!.inputSchema, { className: 'C', args: null })).toEqual({
      ok: false,
      message: '"args" must be an object',
    });
  });

  it('throws ToolInputError for semantic action-specific requirements', () => {
    for (const [name, input] of [
      ['abap_transport', { action: 'show' }],
      ['abap_transport_write', { action: 'create' }],
      ['abap_transport_write', { action: 'assign', object: 'ZCL_DEMO' }],
    ] as [string, Record<string, unknown>][]) {
      const tool = findTool(name)!;
      const validation = validateInput(tool.inputSchema, input);
      expect(validation.ok).toBe(true);
      if (!validation.ok) continue;
      expect(() => tool.toArgs(validation.value)).toThrow(ToolInputError);
    }
  });
});

describe('MCP tool result formatting', () => {
  it('returns stdout on success and "(no output)" for empty success', () => {
    expect(formatToolResult({ stdout: 'ok\n', stderr: '', exitCode: 0 })).toEqual({ text: 'ok', isError: false });
    expect(formatToolResult({ stdout: '', stderr: '', exitCode: 0 })).toEqual({ text: '(no output)', isError: false });
    expect(formatToolResult({ stdout: 'ok', stderr: 'Warning: x', exitCode: 0 })).toEqual({
      text: 'ok\nWarning: x',
      isError: false,
    });
  });

  it('prefers stderr for failed commands and falls back to exit code', () => {
    expect(formatToolResult({ stdout: 'partial', stderr: 'Error [SAP_ERROR]: boom', exitCode: 6 })).toEqual({
      text: 'Error [SAP_ERROR]: boom',
      isError: true,
    });
    expect(formatToolResult({ stdout: 'partial', stderr: '', exitCode: 7 })).toEqual({
      text: 'partial',
      isError: true,
    });
    expect(formatToolResult({ stdout: '', stderr: '', exitCode: null, signal: 'SIGTERM' })).toEqual({
      text: 'abap CLI exited with code unknown (signal SIGTERM)',
      isError: true,
    });
  });

  it('reports spawn errors and cancellation as tool errors', () => {
    expect(formatToolResult({ stdout: '', stderr: '', exitCode: null, spawnError: 'ENOENT' })).toEqual({
      text: 'Error [UNKNOWN]: failed to run abap CLI: ENOENT',
      isError: true,
    });
    expect(formatToolResult({ stdout: '', stderr: '', exitCode: null, cancelled: true })).toEqual({
      text: 'Cancelled',
      isError: true,
    });
  });
});
