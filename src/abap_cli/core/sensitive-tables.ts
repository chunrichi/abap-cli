/**
 * Sensitive-table guard for `abap select` (read-only table queries).
 *
 * Hard-denies tables whose rows carry credentials, personal data or bank
 * details, mirroring the data-extraction policy of the optional skill packs.
 * The guard runs before any SAP call and has no bypass flag: a blocked table
 * means "do not pull those rows into an agent context".
 */

export interface SensitiveTableRule {
  pattern: RegExp;
  label: string;
  reason: string;
}

export const SENSITIVE_TABLE_RULES: readonly SensitiveTableRule[] = [
  { pattern: /^USR/, label: 'USR*', reason: 'user master records (includes password hashes and lock state)' },
  { pattern: /^PA\d/, label: 'PA*', reason: 'HR master data (personal information)' },
  { pattern: /^PCL\d/, label: 'PCL*', reason: 'HR payroll / time cluster data' },
  { pattern: /^HRP\d/, label: 'HRP*', reason: 'HR planning / infotype data' },
  { pattern: /^LFBK$/, label: 'LFBK', reason: 'vendor bank details' },
  { pattern: /^KNBK$/, label: 'KNBK', reason: 'customer bank details' },
  { pattern: /^BUT0BK$/, label: 'BUT0BK', reason: 'business partner bank details' },
  { pattern: /^BUT0ID$/, label: 'BUT0ID', reason: 'business partner identification numbers' },
];

/** Returns the matching rule for a table name, or null when the table is allowed. */
export function matchSensitiveTable(table: string): SensitiveTableRule | null {
  const name = table.trim().toUpperCase();
  if (!name) return null;
  for (const rule of SENSITIVE_TABLE_RULES) {
    if (rule.pattern.test(name)) return rule;
  }
  return null;
}
