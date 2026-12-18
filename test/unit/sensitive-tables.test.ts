import { describe, expect, it } from 'vitest';
import { SENSITIVE_TABLE_RULES, matchSensitiveTable } from '../../src/abap_cli/core/sensitive-tables.js';
import { categoryOf } from '../../src/abap_cli/output/error-codes.js';
import { exitCodeFor } from '../../src/abap_cli/output/exit-codes.js';

describe('sensitive-table guard', () => {
  it('denies every guarded family and reports the matching label', () => {
    const cases: Array<[string, string]> = [
      ['USR02', 'USR*'],
      ['USR02', 'USR*'],
      ['USR41', 'USR*'],
      ['PA0001', 'PA*'],
      ['PCL1', 'PCL*'],
      ['HRP1000', 'HRP*'],
      ['LFBK', 'LFBK'],
      ['KNBK', 'KNBK'],
      ['BUT0BK', 'BUT0BK'],
      ['BUT0ID', 'BUT0ID'],
    ];
    for (const [table, label] of cases) {
      expect(matchSensitiveTable(table)?.label, table).toBe(label);
    }
    expect(SENSITIVE_TABLE_RULES).toHaveLength(8);
  });

  it('is case-insensitive, trims input and never matches ordinary SD tables', () => {
    expect(matchSensitiveTable('  usr02  ')?.label).toBe('USR*');
    expect(matchSensitiveTable('lfbk')?.label).toBe('LFBK');
    for (const allowed of ['VBRK', 'VBRP', 'VBAK', 'VBAP', 'KNA1', 'TCURR', 'T001', '', '  ']) {
      expect(matchSensitiveTable(allowed), allowed).toBeNull();
    }
    // Prefix-only rules must not swallow similarly named business tables.
    expect(matchSensitiveTable('PAINT')).toBeNull();
    expect(matchSensitiveTable('USR_DEV_LOG')).not.toBeNull(); // USR* is intentionally broad
  });

  it('wires the error code to VALIDATION_ERROR / exit 7', () => {
    expect(categoryOf('SENSITIVE_TABLE')).toBe('VALIDATION_ERROR');
    expect(exitCodeFor('VALIDATION_ERROR')).toBe(7);
  });
});
