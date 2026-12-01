import { describe, expect, it } from 'vitest';
import { CliError, renderResult, renderError, toErrorShape } from '../../src/abap_cli/output/json.js';
import type { OutputMeta } from '../../src/abap_cli/output/meta.js';

const meta: OutputMeta = { warnings: [] };

describe('output renderer', () => {
  it('renderResult("json", data, human, meta) emits compact JSON on stdout and omits meta when there are no warnings', () => {
    const out = renderResult('json', { hello: 'world' }, 'human text', meta);
    expect(out.stdout).toHaveLength(1);
    const parsed = JSON.parse(out.stdout[0]!);
    expect(parsed).toEqual({ status: 'success', data: { hello: 'world' } });
    expect(out.stdout[0]).not.toContain('"meta"');
    expect(out.stdout[0]).not.toContain('\n'); // compact (no indent)
    expect(out.stderr).toEqual([]);
    expect(out.exitCode).toBeUndefined();
  });

  it('renderResult("json", ...) carries warnings as the only meta, after data', () => {
    const withWarnings: OutputMeta = { warnings: [{ code: 'LOCAL_FILE_KEPT', message: 'draft kept' }] };
    const out = renderResult('json', { hello: 'world' }, 'human text', withWarnings);
    const parsed = JSON.parse(out.stdout[0]!);
    expect(parsed).toEqual({
      status: 'success',
      data: { hello: 'world' },
      meta: { warnings: [{ code: 'LOCAL_FILE_KEPT', message: 'draft kept' }] },
    });
    expect(Object.keys(parsed)).toEqual(['status', 'data', 'meta']);
  });

  it('renderResult("pretty-json", ...) emits indented JSON on stdout', () => {
    const out = renderResult('pretty-json', { hello: 'world' }, 'human text', meta);
    expect(out.stdout).toHaveLength(1);
    expect(out.stdout[0]).toContain('\n'); // has newlines from indent
    expect(out.stdout[0]).toMatch(/^\{\s+"status"/); // starts indented
    const parsed = JSON.parse(out.stdout[0]!);
    expect(parsed.status).toBe('success');
    expect(parsed.data).toEqual({ hello: 'world' });
  });

  it('renderResult compact JSON is materially smaller than pretty-json (N )', () => {
    const payload = {
      items: Array.from({ length: 5 }, (_, i) => ({ id: i, name: `item-${i}`, nested: { ok: true } })),
      skipped: [],
      failed: [],
    };
    const compact = renderResult('json', payload, 'h', meta).stdout[0]!;
    const pretty = renderResult('pretty-json', payload, 'h', meta).stdout[0]!;
    expect(compact.length).toBeLessThan(pretty.length);
    expect(compact).not.toContain('"skipped"');
    expect(compact).not.toContain('"failed"');
  });

  it('renderResult("human", ...) emits human text on stdout and warning lines on stderr', () => {
    const withWarnings: OutputMeta = { warnings: [{ code: 'LOCAL_FILE_KEPT', message: 'use --limit' }] };
    const out = renderResult('human', { x: 1 }, 'hello human', withWarnings);
    expect(out.stdout).toEqual(['hello human']);
    expect(out.stderr).toEqual(['Warning: use --limit']);
    expect(out.exitCode).toBeUndefined();
  });

  it('renderError("json", CliError) emits compact JSON on stderr, omits meta without warnings and sets exitCode', () => {
    const err = new CliError('OBJECT_NOT_FOUND', 'ZCL_FOO missing', {
      nextSteps: ['abap search ZCL_FOO'],
      example: 'abap search ZCL_FOO',
    });
    const out = renderError('json', err, meta);
    expect(out.stdout).toEqual([]);
    expect(out.stderr).toHaveLength(1);
    const parsed = JSON.parse(out.stderr[0]!);
    expect(parsed).toEqual({
      status: 'error',
      error: { code: 'OBJECT_NOT_FOUND', category: 'NOT_FOUND', message: 'ZCL_FOO missing', nextSteps: ['abap search ZCL_FOO'] },
    });
    expect(out.exitCode).toBe(8); // NOT_FOUND → 8
  });

  it('renderError("json", ...) keeps category only when it differs from code, and example only when no next step contains it', () => {
    const sameCategory = JSON.parse(renderError('json', new CliError('USAGE', 'bad flag', {
      nextSteps: ['Run with --type CLAS.'],
      example: 'abap pull ZCL_FOO --type CLAS',
    }), meta).stderr[0]!).error;
    expect(sameCategory).toEqual({
      code: 'USAGE',
      message: 'bad flag',
      nextSteps: ['Run with --type CLAS.'],
      example: 'abap pull ZCL_FOO --type CLAS',
    });
    expect(sameCategory).not.toHaveProperty('category');

    const withWarnings = renderError('json', new CliError('LOCK_FAILED', 'locked by another user'), {
      warnings: [{ code: 'UNLOCK_WARNING', message: 'unlock failed' }],
    });
    const parsed = JSON.parse(withWarnings.stderr[0]!);
    expect(parsed.error).toEqual({ code: 'LOCK_FAILED', category: 'LOCKED', message: 'locked by another user' });
    expect(parsed.meta).toEqual({ warnings: [{ code: 'UNLOCK_WARNING', message: 'unlock failed' }] });
    expect(Object.keys(parsed)).toEqual(['status', 'error', 'meta']);
    expect(withWarnings.exitCode).toBe(9);
  });

  it('renderError("pretty-json", CliError) emits indented JSON on stderr', () => {
    const err = new CliError('USAGE', 'bad flag');
    const out = renderError('pretty-json', err, meta);
    expect(out.stdout).toEqual([]);
    expect(out.stderr[0]).toMatch(/^\{\s+"status"/);
    const parsed = JSON.parse(out.stderr[0]!);
    expect(parsed.error.code).toBe('USAGE');
  });

  it('renderError("human", CliError) emits warning lines, then Error [<code>]: and Try: lines', () => {
    const err = new CliError('TLS_ERROR', 'self-signed cert', {
      nextSteps: ['set CA', 'use --insecure'],
    });
    const withWarnings: OutputMeta = { warnings: [{ code: 'KEYCHAIN_WARNING', message: 'keychain failed' }] };
    const out = renderError('human', err, withWarnings);
    expect(out.stderr[0]).toContain('Warning: keychain failed');
    expect(out.stderr[1]).toBe('Error [TLS_ERROR]: self-signed cert');
    expect(out.stderr[2]).toContain('Try: set CA / use --insecure');
    expect(out.exitCode).toBe(4); // TLS_ERROR → 4
  });

  it('stripEmpty recurses into nested data', () => {
    const out = renderResult('json', {
      ok: 1,
      skipped: [],
      failed: [],
      nested: { value: 'x', empty: {}, alsoEmpty: [] },
      nullKept: null,
      zeroKept: 0,
      falseKept: false,
    }, 'h', meta);
    const parsed = JSON.parse(out.stdout[0]!);
    expect(parsed.data).toEqual({
      ok: 1,
      nested: { value: 'x' },
      nullKept: null,
      zeroKept: 0,
      falseKept: false,
    });
  });

  it('toErrorShape surfaces details/nextSteps/example and omits category when it equals code', () => {
    const err = new CliError('CONFIG_ERROR', 'bad config', {
      details: { file: '.abap.json' },
      nextSteps: ['run abap init'],
      example: 'abap init --profile dev',
    });
    const shape = toErrorShape(err);
    expect(shape).toEqual({
      code: 'CONFIG_ERROR',
      message: 'bad config',
      details: { file: '.abap.json' },
      nextSteps: ['run abap init'],
      example: 'abap init --profile dev',
    });
  });

  it('toErrorShape maps an unmapped exception to UNKNOWN with exit code 1', () => {
    const out = renderError('json', new Error('boom'), meta);
    const parsed = JSON.parse(out.stderr[0]!);
    expect(parsed.error).toEqual({ code: 'UNKNOWN', message: 'boom' });
    expect(out.exitCode).toBe(1);
  });

  it('toErrorShape keeps SAP_ERROR + httpStatus for HTTP-shaped errors', () => {
    const out = renderError('json', { statusCode: 500, statusMessage: 'Internal Server Error', message: 'icf failed' }, meta);
    const parsed = JSON.parse(out.stderr[0]!);
    expect(parsed.error).toEqual({ code: 'SAP_ERROR', message: 'icf failed', httpStatus: 500, httpStatusText: 'Internal Server Error' });
    expect(out.exitCode).toBe(6);
  });

  it('toErrorShape surfaces references on CliError instances', () => {
    const err = new CliError('TLS_ERROR', 'self-signed cert', {
      references: 'skills/abap-cli-setup/references/errors.md#tls_error',
    });
    expect(toErrorShape(err).references).toBe('skills/abap-cli-setup/references/errors.md#tls_error');
  });

  it('renderError("human", ...) appends a See: line for error.references', () => {
    const err = new CliError('LOCK_FAILED', 'Cannot lock ZCL_FOO', {
      nextSteps: ['abap inspect ZCL_FOO --locks'],
      references: 'skills/abap-cli-edit/references/errors.md#lock_failed',
    });
    const out = renderError('human', err, meta);
    expect(out.stdout).toEqual([]);
    expect(out.stderr).toContain('Error [LOCK_FAILED]: Cannot lock ZCL_FOO');
    expect(out.stderr).toContain('  Try: abap inspect ZCL_FOO --locks');
    expect(out.stderr).toContain('  See:  skills/abap-cli-edit/references/errors.md#lock_failed');
  });

  it('renderError("json", ...) includes references in the error envelope', () => {
    const err = new CliError('WRAPPER_NOT_DEPLOYED', 'wrapper missing', {
      nextSteps: ['abap deploy'],
      references: 'skills/abap-cli-setup/references/errors.md',
    });
    const out = renderError('json', err, meta);
    const parsed = JSON.parse(out.stderr[0]!);
    expect(parsed.error.references).toBe('skills/abap-cli-setup/references/errors.md');
  });

  it('renderError("human", ...) omits See: when references is absent', () => {
    const err = new CliError('SAP_ERROR', 'plain failure');
    const out = renderError('human', err, meta);
    expect(out.stderr.some((l) => l.startsWith('  See:'))).toBe(false);
  });
});
