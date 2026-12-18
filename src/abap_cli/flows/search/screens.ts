/**
 * `abap screens <program>` flow — read-only Dynpro screen inventory via the
 * bundled ICF `/data/query` endpoint on standard SAP tables D020S (screen
 * header: number, type, next screen, group) and D020T (screen titles per
 * language). No ADT screen-source endpoint exists on S/4HANA 757, so this
 * intentionally lists screen headers + titles only (fields / flow logic are
 * not exposed by a transparent table).
 */
import type { IcfClient } from '../../clients/icf-client.js';
import { loadConfig } from '../../config/project-config.js';
import { CliError } from '../../output/json.js';
import { runSelect } from '../data/select.js';

export const SCREENS_DEFAULT_LIMIT = 1000;
export const SCREENS_LIMIT_MAX = 10000;

export interface ScreensOptions {
  /** Four-digit screen number filter (e.g. 100 or 0100). */
  number?: string;
  /** SAP language code for titles; defaults to the profile language, then EN. */
  language?: string;
  /** Max screens fetched from D020S (1..10000, default 1000). */
  limit?: number | string;
}

export interface ScreenRow {
  number: string;
  type: string;
  nextScreen: string;
  group: string;
  title: string;
  titleLanguage?: string;
}

export interface ScreensData {
  program: string;
  number?: string;
  language: string;
  screens: ScreenRow[];
  count: number;
  titlesFound: number;
  truncated: boolean;
  titlesTruncated: boolean;
}

export interface ScreensFlowResult {
  data: ScreensData;
  human: string;
}

export function validateProgramName(raw: string | undefined): string {
  const name = (raw ?? '').trim().toUpperCase();
  if (name === '') {
    throw new CliError('USAGE', 'Program name is required', {
      nextSteps: ['Pass a module pool / program name, e.g. abap screens SAPLMGMM.'],
      example: 'abap screens SAPLMGMM --json',
    });
  }
  if (!/^[A-Z0-9_/]{1,40}$/.test(name) || !/^[A-Z/]/.test(name)) {
    throw new CliError('INVALID_ARGUMENT', `Invalid program name '${raw}'`, {
      nextSteps: ['Program names are 1–40 chars: letters, digits, underscore and namespace slashes (e.g. SAPLMGMM, ZSD_REPORT).'],
    });
  }
  return name;
}

export function validateScreenNumber(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const text = String(raw).trim();
  if (!/^\d{1,4}$/.test(text)) {
    throw new CliError('INVALID_ARGUMENT', `--number must be 1–4 digits (e.g. 100 or 0100), got '${String(raw)}'`, {
      nextSteps: ['Use the Dynpro screen number without prefix, e.g. --number 0100.'],
    });
  }
  return text.padStart(4, '0');
}

export function validateScreenLanguage(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const lang = String(raw).trim().toUpperCase();
  if (!/^[A-Z0-9]{1,2}$/.test(lang)) {
    throw new CliError('INVALID_ARGUMENT', `--language must be a 1–2 character SAP language code (got '${String(raw)}')`, {
      nextSteps: ['Examples: EN, DE, ZH, 1 (Chinese traditional logging language).'],
    });
  }
  return lang;
}

export function validateScreensLimit(raw: number | string | undefined): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return SCREENS_DEFAULT_LIMIT;
  const text = String(raw).trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(n) || n < 1 || n > SCREENS_LIMIT_MAX) {
    throw new CliError('INVALID_ARGUMENT', `--limit must be an integer in [1, ${SCREENS_LIMIT_MAX}] (got '${String(raw)}')`, {
      nextSteps: ['Typical module pools have well under 1000 screens; increase only for generated pools.'],
    });
  }
  return n;
}

function normalizeDynnr(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (/^\d+$/.test(text)) return text.padStart(4, '0');
  return text;
}

async function resolveLanguage(explicit: string | undefined): Promise<string> {
  if (explicit) return explicit;
  try {
    const cfg = await loadConfig({ withSecret: false });
    const lang = String(cfg.sap.language ?? '').trim().toUpperCase();
    return lang || 'EN';
  } catch {
    return 'EN';
  }
}

/** Pick a screen title: requested language → E → first non-empty available. */
export function pickScreenTitle(
  candidates: readonly { lang: string; text: string }[],
  preferredLanguage: string,
): { title: string; titleLanguage?: string } {
  const nonEmpty = candidates.filter((c) => c.text !== '');
  if (nonEmpty.length === 0) return { title: '' };
  for (const lang of [preferredLanguage.toUpperCase(), 'E']) {
    const hit = nonEmpty.find((c) => c.lang === lang);
    if (hit) return { title: hit.text, titleLanguage: hit.lang };
  }
  return { title: nonEmpty[0]!.text, titleLanguage: nonEmpty[0]!.lang };
}

export async function runScreens(
  program: string | undefined,
  opts: ScreensOptions = {},
  client?: IcfClient,
): Promise<ScreensFlowResult> {
  const name = validateProgramName(program);
  const number = validateScreenNumber(opts.number);
  const requestedLang = validateScreenLanguage(opts.language);
  const limit = validateScreensLimit(opts.limit);
  const language = await resolveLanguage(requestedLang);
  const where = `PROG = '${name}'`;
  // A single-screen lookup must still see the whole program header list before
  // filtering locally: D020S rejects a server-side DNUM predicate and --limit
  // applies to fetched headers, not to the filtered result.
  const headerLimit = number ? SCREENS_LIMIT_MAX : limit;
  const titleLimit = Math.min(SCREENS_LIMIT_MAX, Math.max(1000, headerLimit * 6));
  const headers = await runSelect(
    'D020S',
    { fields: 'DNUM,TYPE,FNUM,DGRP', where, orderBy: 'DNUM:ASC', limit: headerLimit },
    client,
  );
  const titles = await runSelect(
    'D020T',
    { fields: 'DYNR,LANG,DTXT', where, limit: titleLimit },
    client,
  );
  const titleMap = new Map<string, { lang: string; text: string }[]>();
  for (const row of titles.rows) {
    const dyn = normalizeDynnr(row.DYNR);
    const lang = String(row.LANG ?? '').trim().toUpperCase();
    const text = String(row.DTXT ?? '').trim();
    if (dyn === '') continue;
    const list = titleMap.get(dyn) ?? [];
    list.push({ lang, text });
    titleMap.set(dyn, list);
  }
  const allScreens: ScreenRow[] = headers.rows.map((row) => {
    const dyn = normalizeDynnr(row.DNUM ?? row.DNUM);
    const picked = pickScreenTitle(titleMap.get(dyn) ?? [], language);
    return {
      number: dyn,
      type: String(row.TYPE ?? '').trim(),
      nextScreen: normalizeDynnr(row.FNUM),
      group: String(row.DGRP ?? '').trim(),
      title: picked.title,
      ...(picked.titleLanguage ? { titleLanguage: picked.titleLanguage } : {}),
    };
  });
  const screens = number ? allScreens.filter((s) => s.number === number) : allScreens;
  const data: ScreensData = {
    program: name,
    ...(number ? { number } : {}),
    language,
    screens,
    count: screens.length,
    titlesFound: screens.filter((s) => s.title !== '').length,
    truncated: headers.truncated,
    titlesTruncated: titles.truncated,
  };
  return { data, human: formatScreensHuman(data) };
}

export function formatScreensHuman(data: ScreensData): string {
  if (data.count === 0) {
    const scope = data.number ? `screen ${data.number} of ${data.program}` : data.program;
    return `No Dynpro screens found for ${scope} (language ${data.language}).`;
  }
  const lines: string[] = [`Screens for ${data.program} (language ${data.language}, ${data.count} screen(s)):`];
  const cols = [
    { key: 'number' as const, title: 'NUMBER' },
    { key: 'type' as const, title: 'TYPE' },
    { key: 'nextScreen' as const, title: 'NEXT' },
    { key: 'group' as const, title: 'GROUP' },
    { key: 'title' as const, title: 'TITLE' },
  ];
  const widths = cols.map((c) => Math.max(c.title.length, ...data.screens.map((s) => String(s[c.key] ?? '').length)));
  const render = (vals: string[]): string => vals.map((v, i) => v.padEnd(widths[i] ?? v.length)).join('  ').trimEnd();
  lines.push('  ' + render(cols.map((c) => c.title)));
  lines.push('  ' + render(widths.map((w) => '-'.repeat(w))));
  for (const s of data.screens) {
    lines.push('  ' + render(cols.map((c) => String(s[c.key] ?? ''))));
  }
  if (data.screens.some((s) => s.title !== '' && s.titleLanguage !== data.language)) {
    lines.push(`  (titles fall back to EN/other when ${data.language} is missing)`);
  }
  if (data.truncated) lines.push(`  (truncated at ${data.screens.length} screens — raise --limit to see more)`);
  if (data.titlesTruncated) lines.push('  (title rows truncated by SAP; some titles may be missing)');
  return lines.join('\n');
}
