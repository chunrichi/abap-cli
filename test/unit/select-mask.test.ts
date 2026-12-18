/** CLI-side masking and deterministic sampling for `abap select`. */
import { describe, expect, it } from 'vitest';
import {
  applyPostProcess,
  buildDataQueryRequest,
  buildDryRun,
  buildPostProcess,
  buildSelectRequest,
  validateMask,
  validateMaskMode,
  validateSample,
  validateSampleSeed,
  type SelectResult,
} from '../../src/abap_cli/flows/data/select.js';
import { autoMaskFields, maskRows, maskValue, sampleRows } from '../../src/abap_cli/core/row-mask.js';
import { formatHuman } from '../../src/abap_cli/commands/select.js';
import { CliError } from '../../src/abap_cli/output/json.js';

function result(rows: Record<string, unknown>[], fields = Object.keys(rows[0] ?? {})): SelectResult {
  return {
    table: 'ZTAB',
    objectType: 'TABL',
    fields,
    rows,
    rowCount: rows.length,
    truncated: false,
    excludedFields: [],
    offset: 0,
    limit: 100,
    countOnly: false,
    dryRun: false,
    durationMs: 1,
  };
}

describe('select --mask validation', () => {
  it('parses auto, explicit fields, mixes and uppercase names', () => {
    expect(validateMask(undefined)).toBeUndefined();
    expect(validateMask('auto')).toEqual({ auto: true, fields: [] });
    expect(validateMask('name1, email ,name1')).toEqual({ auto: false, fields: ['NAME1', 'EMAIL'] });
    expect(validateMask('auto, KUNNR')).toEqual({ auto: true, fields: ['KUNNR'] });
  });

  it('rejects empty or invalid field names', () => {
    expect(() => validateMask('')).toThrowError(CliError);
    expect(() => validateMask('NAME1;DROP')).toThrowError(/invalid field name/);
    expect(() => validateMask('1BAD')).toThrowError(/invalid field name/);
  });

  it('validates mask mode, sample size and seed', () => {
    expect(validateMaskMode(undefined)).toBe('redact');
    expect(validateMaskMode('HASH')).toBe('hash');
    expect(validateMaskMode('partial')).toBe('partial');
    expect(() => validateMaskMode('rot13')).toThrowError(/mask-mode must be one of/);
    expect(validateSample(undefined)).toBeUndefined();
    expect(validateSample('25')).toBe(25);
    expect(validateSample(1)).toBe(1);
    expect(() => validateSample('0')).toThrowError(/sample must be an integer/);
    expect(() => validateSample('10001')).toThrowError(/sample must be an integer/);
    expect(() => validateSample('2.5')).toThrowError(/sample must be an integer/);
    expect(validateSampleSeed(undefined)).toBe('abap');
    expect(validateSampleSeed(' qa ')).toBe('qa');
    expect(() => validateSampleSeed('  ')).toThrowError(/must not be empty/);
    expect(() => validateSampleSeed('x'.repeat(129))).toThrowError(/at most 128/);
  });

  it('requires mask before mask-mode and sample before seed', () => {
    expect(buildPostProcess({ mask: 'auto', maskMode: 'hash' })).toEqual({
      mask: { auto: true, fields: [], mode: 'hash' },
    });
    expect(() => buildPostProcess({ maskMode: 'hash' })).toThrowError(/--mask-mode requires --mask/);
    expect(() => buildPostProcess({ seed: 'qa' })).toThrowError(/--seed requires --sample/);
    expect(buildPostProcess({ sample: '5' })).toEqual({ sample: { size: 5, seed: 'abap' } });
    expect(() => buildSelectRequest({ countOnly: true, mask: 'auto' })).toThrowError(/--count-only/);
    expect(() => buildSelectRequest({ countOnly: true, sample: '2' })).toThrowError(/--count-only/);
    expect(() => buildSelectRequest({ groupBy: 'NAME1', sample: '2' })).toThrowError(/--sample cannot be combined with --group-by/);
    // --mask is allowed with --group-by (masks the grouped values).
    expect(buildSelectRequest({ groupBy: 'NAME1', mask: 'auto' }).groupBy).toBe('NAME1');
  });

  it('never sends mask/sample options in the SAP request payload', () => {
    const req = buildSelectRequest({ mask: 'auto', maskMode: 'hash', sample: '3', seed: 'qa' });
    const wire = buildDataQueryRequest(req);
    expect(Object.keys(wire).sort()).toEqual(['limit', 'offset', 'table']);
  });
});

describe('masking primitives', () => {
  it('auto-detects PII-like fields without catching metadata columns', () => {
    const fields = ['MANDT', 'KUNNR', 'NAME1', 'ORT01', 'SMTP_ADDR', 'TELF1', 'BANKN', 'STCD1', 'GBDAT', 'VBELN', 'OBJ_NAME', 'TABNAME', 'UNAME', 'DMBTR'];
    expect(autoMaskFields(fields)).toEqual(['NAME1', 'ORT01', 'SMTP_ADDR', 'TELF1', 'BANKN', 'STCD1', 'GBDAT']);
    expect(autoMaskFields(['OBJ_NAME', 'TABNAME', 'FIELDNAME', 'UNAME'])).toEqual([]);
  });

  it('redact, hash and partial never keep the raw value', () => {
    const raw = 'Max Mustermann';
    expect(maskValue(raw, 'redact')).toBe('***');
    const h1 = maskValue(raw, 'hash');
    const h2 = maskValue(raw, 'hash');
    expect(h1).toBe(h2);
    expect(String(h1)).toMatch(/^h:[0-9a-f]{12}$/);
    expect(String(h1)).not.toContain('Max');
    expect(maskValue('Max Mustermann', 'partial')).toBe('M***n');
    expect(maskValue('abc', 'partial')).toBe('a*c');
    expect(maskValue('ab', 'partial')).toBe('a*');
    expect(maskValue('a', 'partial')).toBe('*');
    // Empty / null stay distinguishable; numeric values are masked too.
    expect(maskValue('', 'redact')).toBe('');
    expect(maskValue(null, 'redact')).toBeNull();
    expect(maskValue(12345, 'hash')).toMatch(/^h:/);
    expect(maskRows([{ ID: '1', NAME1: 'Ada', AMT: 5 }], ['NAME1'], 'redact')).toEqual([
      { ID: '1', NAME1: '***', AMT: 5 },
    ]);
  });
});

describe('deterministic sampling', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ ID: i, NAME1: `Name ${i}`, EMAIL: `u${i}@example.com`, KUNNR: `C${i}` }));

  it('returns the same rows for the same seed regardless of row order in keys', () => {
    const a = sampleRows(rows, 5, 'qa');
    const b = sampleRows(rows.map((r) => ({ KUNNR: r.KUNNR, ID: r.ID, EMAIL: r.EMAIL, NAME1: r.NAME1 })), 5, 'qa');
    expect(a.map((r) => r.ID)).toEqual(b.map((r) => r.ID));
    expect(a).toHaveLength(5);
    expect(new Set(a.map((r) => r.ID)).size).toBe(5);
    // Original data order is preserved in the sampled output.
    const ids = a.map((r) => Number(r.ID));
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
  });

  it('changes selection when seed changes and clamps when sample >= rows', () => {
    const a = sampleRows(rows, 5, 'seed-a').map((r) => r.ID);
    const b = sampleRows(rows, 5, 'seed-b').map((r) => r.ID);
    expect(a).not.toEqual(b);
    expect(sampleRows(rows, 20, 'qa')).toHaveLength(20);
    expect(sampleRows(rows, 99, 'qa')).toHaveLength(20);
  });
});

describe('applyPostProcess', () => {
  const base = result([
    { ID: '1', NAME1: 'Ada Lovelace', EMAIL: 'ada@example.com' },
    { ID: '2', NAME1: 'Grace Hopper', EMAIL: 'grace@example.com' },
    { ID: '3', NAME1: 'Alan Turing', EMAIL: 'alan@example.com' },
  ]);

  it('masks auto fields and records the policy; raw values are gone from serialized output', () => {
    const out = applyPostProcess(base, buildPostProcess({ mask: 'auto' }));
    expect(out.mask).toEqual({ mode: 'redact', fields: ['NAME1', 'EMAIL'], auto: true });
    expect(out.rows.map((r) => r.NAME1)).toEqual(['***', '***', '***']);
    expect(out.rows.map((r) => r.ID)).toEqual(['1', '2', '3']);
    expect(JSON.stringify(out)).not.toContain('Ada');
    expect(JSON.stringify(out)).not.toContain('example.com');
  });

  it('applies sample before mask and reports counts', () => {
    const out = applyPostProcess(base, buildPostProcess({ mask: 'auto,ID', maskMode: 'hash', sample: '2', seed: 's' }));
    expect(out.rowCount).toBe(2);
    expect(out.sample).toEqual({ requested: 2, returned: 2, seed: 's', from: 3 });
    expect(out.mask?.mode).toBe('hash');
    expect(out.mask?.fields).toEqual(['ID', 'NAME1', 'EMAIL']);
    expect(out.rows.every((r) => String(r.ID).startsWith('h:'))).toBe(true);
  });

  it('masks group-by rows in both rows and groups', () => {
    const grouped = { ...result([{ NAME1: 'Ada', CNT: 2 }, { NAME1: 'Grace', CNT: 1 }], ['NAME1', 'CNT']), groupBy: 'NAME1' };
    grouped.groups = grouped.rows;
    const out = applyPostProcess(grouped, buildPostProcess({ mask: 'auto' }));
    expect(out.rows).toEqual([{ NAME1: '***', CNT: 2 }, { NAME1: '***', CNT: 1 }]);
    expect(out.groups).toEqual(out.rows);
    expect(JSON.stringify(out)).not.toContain('Ada');
  });

  it('rejects explicit fields that are not in the result with available fields in details', () => {
    try {
      applyPostProcess(base, buildPostProcess({ mask: 'BANKN' }));
      throw new Error('expected error');
    } catch (error) {
      expect(error).toBeInstanceOf(CliError);
      const cli = error as CliError;
      expect(cli.code).toBe('INVALID_ARGUMENT');
      expect(cli.details?.available).toEqual(['ID', 'NAME1', 'EMAIL']);
    }
  });

  it('leaves results untouched without post-processing', () => {
    expect(applyPostProcess(base, buildPostProcess({}))).toBe(base);
  });

  it('dry-run echoes policies without rows and never contains raw data', () => {
    const dry = buildDryRun('ZTAB', { mask: 'auto', maskMode: 'hash', sample: '5', seed: 'qa', dryRun: true });
    expect(dry.rows).toEqual([]);
    expect(dry.mask).toEqual({ mode: 'hash', fields: [], auto: true });
    expect(dry.sample).toEqual({ requested: 5, returned: 0, seed: 'qa', from: 0 });
    const human = formatHuman(dry);
    expect(human).toContain('mask:');
    expect(human).toContain('sample: 5 row(s) (seed=qa)');
  });

  it('human table output uses masked values and prints post-processing notes', () => {
    const out = applyPostProcess(base, buildPostProcess({ mask: 'NAME1', sample: '3', seed: 'qa' }));
    const human = formatHuman(out);
    expect(human).not.toContain('Ada Lovelace');
    expect(human).toContain('***');
    expect(human).toContain('sample: 3 of 3 row(s) (seed=qa)');
    expect(human).toContain('masked: NAME1 (redact)');
  });
});
