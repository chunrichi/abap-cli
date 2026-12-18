/**
 * `abap screens <program>` flow — read-only Dynpro screen inventory via the
 * bundled ICF `/data/query` endpoint on standard SAP tables D020S (screen
 * header: number, type, next screen, group) and D020T (screen titles per
 * language). No ADT screen-source endpoint exists on S/4HANA 757.
 *
 * With `--detail --number <dynnr>` the selected screen is additionally read
 * through the bundled ICF `/screen` endpoint (RPY_DYNPRO_READ) to return the
 * D021S field list and D022S flow logic. Headers keep working on older ICF
 * deployments; only `--detail` requires the 2.9.0 service route.
 */
import { IcfClient } from '../../clients/icf-client.js';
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
  /** Read D021S fields + D022S flow logic for the screen selected by --number. */
  detail?: boolean;
}

export interface ScreenRow {
  number: string;
  type: string;
  nextScreen: string;
  group: string;
  title: string;
  titleLanguage?: string;
}

export interface ScreenDetailHeader {
  type: string;
  nextScreen: string;
  description: string;
  screenGroup: string;
  lines: number;
  columns: number;
}

export interface ScreenDetailField {
  name: string;
  line: number;
  column: number;
  length: number;
  dataType: string;
  typeCode: string;
  color: string;
  label: string;
}

export interface ScreenDetail {
  program: string;
  screen: string;
  header: ScreenDetailHeader;
  fields: ScreenDetailField[];
  flowLogic: string[];
}

interface ScreenDetailWire {
  program?: string;
  screen?: string;
  header?: Partial<Record<keyof ScreenDetailHeader, unknown>>;
  fields?: Partial<Record<keyof ScreenDetailField, unknown>>[];
  flowLogic?: unknown[];
}

export interface ScreenDetailResponse {
  status: 'success' | 'error';
  data?: ScreenDetailWire | null;
  error?: { code?: string; message?: string; details?: unknown } | null;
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
  /** Present only with `--detail --number` (ICF /screen response). */
  detail?: ScreenDetail;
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

function wireText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
}

function wireInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = wireText(value);
  if (/^-?\d+$/.test(text)) return Number(text);
  return 0;
}

/** Map a /screen server error code to the CLI error contract. */
function throwScreenRemoteError(
  remote: string | undefined,
  fallbackMessage: string,
  requestedProgram: string,
  requestedScreen: string,
): never {
  const message = fallbackMessage || `Failed to read screen detail for ${requestedProgram} screen ${requestedScreen}`;
  if (remote === 'SCREEN_NOT_FOUND') {
    throw new CliError('NOT_FOUND', message, {
      details: { program: requestedProgram, screen: requestedScreen },
      nextSteps: [`List the available screens first: abap screens ${requestedProgram}`, 'Check the --number value (1–4 digits).'],
      example: `abap screens ${requestedProgram} --json`,
    });
  }
  if (remote === 'SCREEN_PERMISSION_ERROR') {
    throw new CliError('AUTH_ERROR', message, {
      details: { program: requestedProgram, screen: requestedScreen, remoteCode: remote },
      nextSteps: ['Check the user authorization to read this Dynpro screen.', 'Verify the profile with: abap profile test <name>'],
    });
  }
  if (remote === 'INVALID_ARGUMENT') {
    throw new CliError('INVALID_ARGUMENT', message, {
      details: { program: requestedProgram, screen: requestedScreen, remoteCode: remote },
    });
  }
  throw new CliError('SAP_ERROR', message, {
    details: { program: requestedProgram, screen: requestedScreen, ...(remote ? { remoteCode: remote } : {}) },
    nextSteps: ['Deploy the current ICF service if /screen is missing: abap deploy --yes', 'Re-run with --json and inspect the server error code.'],
  });
}

/** Interpret the ICF `/screen` response into the CLI detail shape. */
export function interpretScreenDetail(
  requestedProgram: string,
  requestedScreen: string,
  wire: ScreenDetailResponse,
): ScreenDetail {
  if (wire.status !== 'success' || !wire.data) {
    throwScreenRemoteError(wire.error?.code, wire.error?.message ?? '', requestedProgram, requestedScreen);
  }
  const data = wire.data;
  const rawHeader = data.header ?? {};
  const header: ScreenDetailHeader = {
    type: wireText(rawHeader.type),
    nextScreen: normalizeDynnr(rawHeader.nextScreen ?? ''),
    description: wireText(rawHeader.description),
    screenGroup: wireText(rawHeader.screenGroup),
    lines: wireInt(rawHeader.lines),
    columns: wireInt(rawHeader.columns),
  };
  const fields: ScreenDetailField[] = (Array.isArray(data.fields) ? data.fields : []).map((field) => ({
    name: wireText(field.name),
    line: wireInt(field.line),
    column: wireInt(field.column),
    length: wireInt(field.length),
    dataType: wireText(field.dataType),
    typeCode: wireText(field.typeCode),
    color: wireText(field.color),
    label: wireText(field.label),
  }));
  const flowLogic = (Array.isArray(data.flowLogic) ? data.flowLogic : []).map((line) => String(line ?? '').trimEnd());
  return {
    program: wireText(data.program).toUpperCase() || requestedProgram,
    screen: normalizeDynnr(data.screen ?? requestedScreen),
    header,
    fields,
    flowLogic,
  };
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
  const detailRequested = opts.detail === true;
  if (detailRequested && !number) {
    throw new CliError('INVALID_ARGUMENT', '--detail requires --number <dynnr> to select one screen', {
      nextSteps: ['Pick one screen from the list and re-run with --number, e.g. abap screens SAPLMGMM --number 60 --detail --json'],
      example: `abap screens ${name} --number 60 --detail --json`,
    });
  }
  const language = await resolveLanguage(requestedLang);
  const icf = detailRequested ? (client ?? (await IcfClient.create())) : client;
  const where = `PROG = '${name}'`;
  // A single-screen lookup must still see the whole program header list before
  // filtering locally: D020S rejects a server-side DNUM predicate and --limit
  // applies to fetched headers, not to the filtered result.
  const headerLimit = number ? SCREENS_LIMIT_MAX : limit;
  const titleLimit = Math.min(SCREENS_LIMIT_MAX, Math.max(1000, headerLimit * 6));
  const headers = await runSelect(
    'D020S',
    { fields: 'DNUM,TYPE,FNUM,DGRP', where, orderBy: 'DNUM:ASC', limit: headerLimit },
    icf,
  );
  const titles = await runSelect(
    'D020T',
    { fields: 'DYNR,LANG,DTXT', where, limit: titleLimit },
    icf,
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
  let detail: ScreenDetail | undefined;
  if (detailRequested) {
    try {
      const response = await (icf ?? (await IcfClient.create())).getScreenDetail<ScreenDetailWire>(name, number!);
      detail = interpretScreenDetail(name, number!, response);
    } catch (error: unknown) {
      // IcfClient throws on non-2xx responses before returning the wire
      // envelope, preserving the server's raw code (e.g. SCREEN_NOT_FOUND).
      if (error instanceof CliError) {
        const remoteCode = String(error.code);
        if (['SCREEN_NOT_FOUND', 'SCREEN_PERMISSION_ERROR', 'SCREEN_READ_FAILED', 'METHOD_NOT_ALLOWED'].includes(remoteCode)) {
          throwScreenRemoteError(remoteCode, error.message, name, number!);
        }
      }
      throw error;
    }
  }
  const data: ScreensData = {
    program: name,
    ...(number ? { number } : {}),
    language,
    screens,
    count: screens.length,
    titlesFound: screens.filter((s) => s.title !== '').length,
    truncated: headers.truncated,
    titlesTruncated: titles.truncated,
    ...(detail ? { detail } : {}),
  };
  return { data, human: formatScreensHuman(data) };
}

export function formatScreenDetailHuman(detail: ScreenDetail): string {
  const h = detail.header;
  const lines: string[] = [`Screen detail — ${detail.program} / ${detail.screen}:`];
  lines.push(
    `  header: type=${h.type || '-'} next=${h.nextScreen || '-'} group=${h.screenGroup || '-'} size=${h.lines}x${h.columns} description=${h.description || '-'}`,
  );
  lines.push(`  fields (${detail.fields.length}):`);
  if (detail.fields.length === 0) {
    lines.push('    (no fields)');
  } else {
    for (const field of detail.fields) {
      const parts = [`name=${field.name || '-'}`, `line=${field.line}`, `col=${field.column}`, `len=${field.length}`];
      if (field.dataType) parts.push(`datatype=${field.dataType}`);
      if (field.typeCode) parts.push(`typecode=${field.typeCode}`);
      if (field.color) parts.push(`color=${field.color}`);
      if (field.label) parts.push(`label=${field.label}`);
      lines.push('    ' + parts.join(' '));
    }
  }
  lines.push(`  flow logic (${detail.flowLogic.length} lines):`);
  if (detail.flowLogic.length === 0) {
    lines.push('    (no flow logic)');
  } else {
    for (let i = 0; i < detail.flowLogic.length; i += 1) {
      lines.push(`    ${String(i + 1).padStart(3, ' ')}  ${detail.flowLogic[i]}`.trimEnd());
    }
  }
  return lines.join('\n');
}

export function formatScreensHuman(data: ScreensData): string {
  const lines: string[] = [];
  if (data.count === 0) {
    const scope = data.number ? `screen ${data.number} of ${data.program}` : data.program;
    lines.push(`No Dynpro screens found for ${scope} (language ${data.language}).`);
  } else {
    lines.push(`Screens for ${data.program} (language ${data.language}, ${data.count} screen(s)):`);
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
    if (data.screens.some((s) => s.title !== '' && s.titleLanguage !== data.language && s.titleLanguage !== data.language.charAt(0))) {
      lines.push(`  (titles fall back to EN/other when ${data.language} is missing)`);
    }
    if (data.truncated) lines.push(`  (truncated at ${data.screens.length} screens — raise --limit to see more)`);
    if (data.titlesTruncated) lines.push('  (title rows truncated by SAP; some titles may be missing)');
  }
  if (data.detail) lines.push(formatScreenDetailHuman(data.detail));
  return lines.join('\n');
}
