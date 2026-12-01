import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliError, renderError, renderResult } from '../../src/abap_cli/output/json.js';
import {
  buildMeta,
  collectWarning,
  getOriginalArgv,
  getWarnings,
  resetWarnings,
} from '../../src/abap_cli/output/meta.js';

describe('output meta (, U )', () => {
  afterEach(() => {
    resetWarnings();
    vi.restoreAllMocks();
  });

  it('buildMeta carries only the collected warnings', () => {
    expect(buildMeta()).toEqual({ warnings: [] });
    collectWarning('LOCAL_FILE_KEPT', 'kept', { file: 'src/a.abap' });
    expect(buildMeta()).toEqual({
      warnings: [{ code: 'LOCAL_FILE_KEPT', message: 'kept', details: { file: 'src/a.abap' } }],
    });
  });

  it('collectWarning appends in order and getWarnings returns a copy', () => {
    collectWarning('LOCAL_FILE_KEPT', 'first');
    collectWarning('FORCE_BYPASSED', 'second', { opt: true });
    const snap = getWarnings();
    expect(snap).toHaveLength(2);
    expect(snap[0]).toEqual({ code: 'LOCAL_FILE_KEPT', message: 'first' });
    expect(snap[1]).toEqual({ code: 'FORCE_BYPASSED', message: 'second', details: { opt: true } });
    snap.push({ code: 'UNLOCK_WARNING', message: 'x' });
    expect(getWarnings()).toHaveLength(2);
    expect(buildMeta().warnings).toHaveLength(2);
  });

  it('resetWarnings clears the store', () => {
    collectWarning('UNLOCK_WARNING', 'x');
    resetWarnings();
    expect(getWarnings()).toEqual([]);
    expect(buildMeta().warnings).toEqual([]);
  });

  it('envelope top-level keys are identical across heterogeneous commands', () => {
    const payloads = [
      { object: 'ZCL_DEMO', type: 'CLAS', entries: [] }, // pull
      { results: [{ name: 'ZCL_FOO' }], total: 1 }, // search
      { objectName: 'ZCL_NEW', type: 'CLAS', file: 'src/zcl_new.clas.abap' }, // create
      { environment: [], config: [], connection: [], nextSteps: [] }, // doctor
      { status: 'in-sync', changedParts: [] }, // sync
    ];
    for (const payload of payloads) {
      const out = renderResult('json', payload, '', buildMeta());
      expect(Object.keys(JSON.parse(out.stdout[0]!)).sort()).toEqual(['data', 'status']);
    }
    const failOut = renderError('json', new CliError('USAGE', 'bad'), buildMeta());
    expect(Object.keys(JSON.parse(failOut.stderr[0]!)).sort()).toEqual(['error', 'status']);
  });

  it('warnings live only in meta.warnings and never affect exit codes', () => {
    collectWarning('LOCAL_FILE_KEPT', 'local draft kept');
    const success = renderResult('json', { ok: 1 }, '', buildMeta());
    const successJson = JSON.parse(success.stdout[0]!);
    expect(successJson.meta.warnings).toHaveLength(1);
    expect(successJson.meta.warnings[0]!.code).toBe('LOCAL_FILE_KEPT');
    expect(Object.keys(successJson).sort()).toEqual(['data', 'meta', 'status']);
    expect(success.exitCode).toBeUndefined(); // exit 0

    const fail = renderError('json', new CliError('USAGE', 'bad flag'), buildMeta());
    const failJson = JSON.parse(fail.stderr[0]!);
    expect(failJson.meta.warnings).toHaveLength(1);
    expect(failJson.error).not.toHaveProperty('warnings');
    expect(failJson.error).not.toHaveProperty('UNLOCK_WARNING');
    expect(fail.exitCode).toBe(2); // USAGE → 2, unaffected by the warning
  });

  it('every WarningCode is collectable and surfaces in meta.warnings', () => {
    const codes = [
      'UNLOCK_WARNING',
      'LOCAL_FILE_KEPT',
      'PASSWORD_EXPORT',
      'KEYCHAIN_WARNING',
      'FORCE_BYPASSED',
      'PROFILE_MISMATCH',
      'PAGINATION_LIMITED',
    ] as const;
    for (const code of codes) {
      collectWarning(code, `msg for ${code}`);
    }
    const warnings = buildMeta().warnings;
    expect(warnings).toHaveLength(codes.length);
    for (const code of codes) {
      expect(warnings).toContainEqual({ code, message: `msg for ${code}` });
    }
  });

  it('getOriginalArgv returns process.argv slice lazily', () => {
    const initial = process.argv;
    const slice = getOriginalArgv();
    expect(Array.isArray(slice)).toBe(true);
    // Subsequent calls return the same cached snapshot (mutation of argv later is invisible).
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'mutated'] as never);
    expect(getOriginalArgv()).toBe(slice);
    vi.restoreAllMocks();
    expect(process.argv).toBe(initial);
  });
});
