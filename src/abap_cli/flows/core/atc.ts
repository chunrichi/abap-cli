import type { AtcWorkList } from 'abap-adt-api';
import type { AdtClientWrapper } from '../../clients/adt-client.js';
import type { CheckIssue } from '../../output/issues.js';
import { collectWarning } from '../../output/meta.js';

export interface AtcRunOptions {
  variant: string;
  mainUrl: string;
  /** Local file path attached to every issue (file field). */
  file: string;
  /** Attach each finding's documentation page as readable plain text. */
  docs?: boolean;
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

async function loadDocumentation(client: AdtClientWrapper, worklist: AtcWorkList): Promise<Map<string, string>> {
  const byHref = new Map<string, string>();
  const hrefs = new Set<string>();
  for (const object of worklist.objects) {
    for (const finding of object.findings) {
      const href = documentationHref(finding);
      if (href) hrefs.add(href);
    }
  }
  for (const href of hrefs) {
    try {
      const text = atcHtmlToText(await client.atcDocumentation(href));
      if (text) {
        byHref.set(href, text);
      } else {
        collectWarning('ATC_DOC_UNAVAILABLE', 'ATC documentation page is empty: ' + href, { uri: href });
      }
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      collectWarning('ATC_DOC_UNAVAILABLE', 'Cannot load ATC documentation for ' + href + ': ' + reason, {
        uri: href,
        reason,
      });
    }
  }
  return byHref;
}

/**
 * Run an ATC check for one object and map findings to the unified CheckIssue
 * shape. The raw worklist is returned alongside so the caller can persist the
 * full findings when the volume is large. With docs, each finding's ADT
 * documentation page is fetched once per unique URI and attached as text.
 */
export async function runAtcCheck(
  client: AdtClientWrapper,
  opts: AtcRunOptions,
): Promise<AtcCheckResult> {
  await client.atcCheckVariant(opts.variant);
  const run = await client.createAtcRun(opts.variant, opts.mainUrl);
  const worklist = await client.atcWorklists(run.id, run.timestamp, undefined, true);
  const documentation = opts.docs ? await loadDocumentation(client, worklist) : new Map<string, string>();
  const issues: CheckIssue[] = [];
  for (const object of worklist.objects) {
    for (const finding of object.findings) {
      const href = documentationHref(finding);
      const docText = href ? documentation.get(href) : undefined;
      issues.push({
        file: opts.file,
        line: finding.location.range.start.line,
        severity: priorityToSeverity(finding.priority),
        code: finding.checkId,
        message: finding.messageTitle,
        ...(href && docText ? { documentation: { uri: href, text: docText } } : {}),
      });
    }
  }
  return { issues, worklist };
}

function priorityToSeverity(priority: number): 'info' | 'warning' | 'error' {
  if (priority === 1) return 'error';
  if (priority === 2) return 'warning';
  return 'info';
}
