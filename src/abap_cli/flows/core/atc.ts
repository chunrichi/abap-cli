import type { AtcWorkList } from 'abap-adt-api';
import { AdtClientWrapper } from '../../clients/adt-client.js';
import { CliError } from '../../output/json.js';
import type { CheckIssue } from '../../output/issues.js';

export interface AtcRunOptions {
  variant: string;
  mainUrl: string;
  /** Local file path attached to every issue (file field). */
  file: string;
}

export interface AtcCheckResult {
  issues: CheckIssue[];
  /** Raw SAP worklist, persisted verbatim by check --out. */
  worklist: AtcWorkList;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/**
 * Convert an ATC documentation HTML fragment (ADT returns tag fragments, not a
 * full page) into compact plain text with Markdown-style headings and bullets.
 * Keeps the readable structure while dropping markup so agents do not pay for
 * tags and attributes.
 */
export function atcHtmlToText(html: string): string {
  if (!html) return '';
  let text = html.replace(/\r\n?/g, '\n');
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<h([1-6])\b[^>]*>/gi, (_match, level: string) => '\n\n' + '#'.repeat(Number(level)) + ' ');
  text = text.replace(/<\/h[1-6]\s*>/gi, '\n\n');
  text = text.replace(/<li\b[^>]*>/gi, '\n- ');
  text = text.replace(/<\/li\s*>/gi, '\n');
  text = text.replace(/<\/?(?:ul|ol)\b[^>]*>/gi, '\n');
  text = text.replace(/<tr\b[^>]*>/gi, '\n');
  text = text.replace(/<\/t[dh]\s*>/gi, ' | ');
  text = text.replace(/<\/?(?:table|thead|tbody|tfoot)\b[^>]*>/gi, '\n');
  text = text.replace(/<\/?(?:p|div|section|article)\b[^>]*>/gi, '\n\n');
  // Any remaining tag (including the stray anchors SAP nests across headings).
  text = text.replace(/<\/?[a-z][^>]*>/gi, '');
  text = decodeHtmlEntities(text);

  const lines: string[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/[ \t\f\v\u00a0]+/g, ' ').trim();
    if (line === '') {
      if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
    } else {
      lines.push(line);
    }
  }
  // Keep the blank line between a heading and its first bullet, but tighten
  // list items and the paragraph that introduces them.
  const compact: string[] = [];
  for (const line of lines) {
    if (line.startsWith('- ') && compact[compact.length - 1] === '' && compact.length >= 2) {
      const previous = compact[compact.length - 2]!;
      if (!previous.startsWith('#')) compact.pop();
    }
    compact.push(line);
  }
  return compact.join('\n').trim();
}

function documentationHref(finding: { link?: { href?: string } }): string | undefined {
  const href = finding.link?.href?.trim();
  return href ? href : undefined;
}

/**
 * Run an ATC check for one object and map findings to the unified CheckIssue
 * shape. The raw worklist is returned alongside so the caller can persist the
 * full findings when the volume is large. Each issue keeps only the finding's
 * documentation URI; fetching the documentation itself is a separate,
 * opt-in command (abap atc doc <uri>).
 */
export async function runAtcCheck(
  client: AdtClientWrapper,
  opts: AtcRunOptions,
): Promise<AtcCheckResult> {
  await client.atcCheckVariant(opts.variant);
  const run = await client.createAtcRun(opts.variant, opts.mainUrl);
  const worklist = await client.atcWorklists(run.id, run.timestamp, undefined, true);
  const issues: CheckIssue[] = [];
  for (const object of worklist.objects) {
    for (const finding of object.findings) {
      const href = documentationHref(finding);
      const sapUri = finding.location?.uri || finding.uri || object.uri || undefined;
      issues.push({
        file: opts.file,
        line: finding.location.range.start.line,
        severity: priorityToSeverity(finding.priority),
        code: finding.checkId,
        message: finding.messageTitle,
        ...(href ? { documentationUri: href } : {}),
        ...(sapUri ? { sapUri } : {}),
      });
    }
  }
  return { issues, worklist };
}

const ATC_DOC_URI_PREFIX = '/sap/bc/adt/documentation/atc/';

function validateAtcDocUri(raw: string): string {
  const uri = raw.trim();
  if (
    !uri ||
    !uri.startsWith(ATC_DOC_URI_PREFIX) ||
    /[\\\s]/.test(uri) ||
    uri.includes('..') ||
    uri.slice(1).includes('//')
  ) {
    throw new CliError('INVALID_ARGUMENT', 'Not an ATC finding documentation URI', {
      details: { uri: raw },
      nextSteps: ['Pass the documentationUri value from abap check atc output.'],
      example: 'abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>',
    });
  }
  return uri;
}

export interface AtcDocResult {
  data: { uri: string; text: string };
  human: string;
}

function atcDocNotFound(uri: string, extra: Record<string, unknown> = {}): CliError {
  return new CliError('NOT_FOUND', 'ATC documentation not found', {
    details: { uri, ...extra },
    nextSteps: ['Re-run abap check atc to get a current documentationUri; ATC result pages can expire.'],
    example: 'abap check atc <file> --variant <variant>',
  });
}

/**
 * Fetch one ATC finding's documentation page and return it as plain text.
 * The URI comes from CheckIssue.documentationUri (worklist finding link).
 */
export async function runAtcDoc(docUri: string): Promise<AtcDocResult> {
  const uri = validateAtcDocUri(docUri);
  const client = await AdtClientWrapper.create();
  try {
    const raw = await client.atcDocumentation(uri);
    const text = atcHtmlToText(raw);
    // ADT answers an unknown/expired itemid with HTTP 200 and this sentinel
    // (<p>No documentation available.</p>) rather than a 404, so map it to the
    // same NOT_FOUND outcome.
    if (/^no documentation available\.?$/i.test(text)) {
      throw atcDocNotFound(uri, { reason: 'no-documentation' });
    }
    if (!text) {
      throw new CliError('SAP_ERROR', 'ATC documentation page is empty', {
        details: { uri },
        nextSteps: ['Re-run abap check atc to get a fresh documentationUri; the ATC result page may have expired.'],
      });
    }
    return { data: { uri, text }, human: text };
  } catch (error: unknown) {
    if (error instanceof CliError && error.details?.httpStatus === 404) {
      throw atcDocNotFound(uri, { httpStatus: 404 });
    }
    throw error;
  }
}

function priorityToSeverity(priority: number): 'info' | 'warning' | 'error' {
  if (priority === 1) return 'error';
  if (priority === 2) return 'warning';
  return 'info';
}
