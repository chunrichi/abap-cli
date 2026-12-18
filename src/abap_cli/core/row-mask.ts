/**
 * CLI-side row masking and deterministic sampling for `abap select`.
 *
 * Masking runs in the CLI process *after* the ICF response and *before* the
 * result is printed, so raw values never enter stdout/stderr (or a downstream
 * agent context). `--mask auto` detects common personal / contact / bank /
 * tax / HR field names; explicit field lists override/append to auto. Sampling
 * is deterministic via SHA-256 keys so repeated runs over the same response
 * and seed return the same rows.
 */
import { createHash } from 'node:crypto';

export const MASK_MODES = ['redact', 'hash', 'partial'] as const;
export type MaskMode = (typeof MASK_MODES)[number];
export const DEFAULT_SAMPLE_SEED = 'abap';

/** Field-name patterns masked by `--mask auto` (case-insensitive, DDIC names). */
export const AUTO_MASK_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /^(NAME[1-4]?|NACHN|VORNA|NACHNAME|VORNAME|FULLNAME|FIRSTNAME|LASTNAME)$/, label: 'person name' },
  { pattern: /^(STRAS|STRASSE|ORT01|ORT02|PSTLZ|PFORT|ADDRSTR|ADDRCITY|ADDR_POSTAL|POSTAL_CODE)$/, label: 'address' },
  {
    pattern:
      /^(TELF[0-9]?|TELFX|TELNR|TELX1|TEL_NUMBER|FAXNR|FAX|SMTP_ADDR|AD_SMTPADR|EMAIL|E_MAIL|MAIL_ADDR|PHONE|PHONE_NUMBER|MOBILE|MOBNO|MOB_NUMBER)$/,
    label: 'contact',
  },
  {
    pattern:
      /^(BANKN|BANKL|BKONT|IBAN|IBAN_NUMBER|SWIFT|SWIFTCODE|BIC|KTONR|ACC_NUM|ACCOUNT|BANK_ACC|BANK_ACCOUNT)$/,
    label: 'bank',
  },
  { pattern: /^(STCD[1-5]|STEUC|NATID|IDNUMBER|ID_NUMBER|IDCARD|PASSPORT)$/, label: 'tax/national id' },
  {
    pattern: /^(GBDAT|GEBUR.*|GEBDAT|BIRTHDAY|BIRTHDATE|FAMST|ANRED|GESCH|SALARY.*|ANSAL.*)$/,
    label: 'personal/HR',
  },
];

/** Return the subset of `fields` matched by the auto-mask patterns, in order. */
export function autoMaskFields(fields: readonly string[]): string[] {
  const out: string[] = [];
  for (const field of fields) {
    const upper = field.toUpperCase();
    if (AUTO_MASK_PATTERNS.some((rule) => rule.pattern.test(upper))) out.push(field);
  }
  return out;
}

/** Mask a single cell value; null/undefined/empty values are preserved. */
export function maskValue(value: unknown, mode: MaskMode): unknown {
  if (value === null || value === undefined) return value;
  const text = typeof value === 'string' ? value : String(value);
  if (text === '') return value;
  switch (mode) {
    case 'hash':
      return `h:${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)}`;
    case 'partial': {
      if (text.length <= 1) return '*';
      if (text.length === 2) return `${text[0]}*`;
      if (text.length === 3) return `${text[0]}*${text[2]}`;
      return `${text[0]}***${text[text.length - 1]}`;
    }
    case 'redact':
    default:
      return '***';
  }
}

/** Mask the named fields in every row, returning new row objects. */
export function maskRows(
  rows: readonly Record<string, unknown>[],
  fields: readonly string[],
  mode: MaskMode,
): Record<string, unknown>[] {
  if (fields.length === 0) return rows.map((row) => ({ ...row }));
  const targets = new Set(fields.map((f) => f.toUpperCase()));
  return rows.map((row) => {
    const out: Record<string, unknown> = { ...row };
    for (const key of Object.keys(out)) {
      if (targets.has(key.toUpperCase())) out[key] = maskValue(out[key], mode);
    }
    return out;
  });
}

function stableRowKey(row: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(row).sort().map((key) => [key, row[key]]));
}

/**
 * Deterministic row sample: rank rows by SHA-256(seed, original index, row)
 * and keep the `size` lowest ranks, preserving original row order. When
 * `size` is at least the row count, all rows are returned unchanged.
 */
export function sampleRows(
  rows: readonly Record<string, unknown>[],
  size: number,
  seed: string = DEFAULT_SAMPLE_SEED,
): Record<string, unknown>[] {
  if (size >= rows.length) return [...rows];
  const ranked = rows.map((row, index) => ({
    index,
    key: createHash('sha256').update(`${seed}\0${index}\0${stableRowKey(row)}`, 'utf8').digest('hex'),
  }));
  ranked.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index));
  const picked = new Set(ranked.slice(0, size).map((entry) => entry.index));
  return rows.filter((_, index) => picked.has(index));
}
