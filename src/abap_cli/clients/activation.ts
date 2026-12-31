import { XMLParser } from 'fast-xml-parser';
import { CliError } from '../output/json.js';
import { collectWarning } from '../output/meta.js';

/**
 * `/sap/bc/adt/activation` request building and response parsing.
 *
 * Why this module exists instead of `abap-adt-api`'s `activate()`:
 *
 * The library's array overload emits `adtcore:type` + `adtcore:parentUri` on
 * every `<adtcore:objectReference>`. On-prem SAP (verified against vhcala4hci)
 * answers that request with HTTP 200 and
 *
 *   <chkl:properties checkExecuted="false" activationExecuted="false"
 *                    generationExecuted="false"/>
 *
 * i.e. a silent no-op — nothing is checked, activated or generated, and no
 * message is returned. Callers then see success while the source stays
 * written-but-inactive and the previously active version keeps running.
 *
 * Sending only `adtcore:uri` + `adtcore:name` (what the library's
 * single-object overload produces) makes SAP run all three steps.
 */

export interface ActivationItem {
  uri: string;
  name: string;
}

export interface ActivationMessage {
  /** SAP message type: 'E' (error), 'A' (abort), 'X' (exit), 'W' (warning), 'I' (info). */
  type: string;
  text: string;
  /**
   * SAP's `line` attribute. For OO classes this is relative to the *generated*
   * include and does not address the local file (feedback F-05: a real line 6
   * came back as `line 1`). Prefer {@link startLine} when present.
   */
  line?: number;
  href?: string;
  /**
   * Line parsed from the message's `href` fragment (`...#start=6,2`). This is
   * the position inside the referenced source URI and is the accurate one.
   */
  startLine?: number;
  /** Column parsed from the `href` fragment, when present. */
  startColumn?: number;
  /** Source URI the message points at (href without the fragment). */
  sourceUri?: string;
}

/** Parse `#start=<line>,<col>` out of an ADT message href. */
function parseHrefPosition(href: string | undefined): {
  startLine?: number;
  startColumn?: number;
  sourceUri?: string;
} {
  if (!href) return {};
  const [sourceUri, fragment] = href.split('#');
  const m = /start=(\d+)(?:,(\d+))?/.exec(fragment ?? '');
  if (!m) return { sourceUri };
  const line = Number(m[1]);
  const column = m[2] !== undefined ? Number(m[2]) : undefined;
  return {
    ...(Number.isFinite(line) && line > 0 ? { startLine: line } : {}),
    ...(column !== undefined && Number.isFinite(column) && column > 0 ? { startColumn: column } : {}),
    ...(sourceUri ? { sourceUri } : {}),
  };
}

export interface ActivationResult {
  messages: ActivationMessage[];
  /** False when SAP reported errors or left items inactive. */
  success: boolean;
  /** URIs SAP reported as still inactive after the run. */
  inactive: string[];
  checkExecuted: boolean;
  activationExecuted: boolean;
  generationExecuted: boolean;
}

/** How strictly the caller wants the execution flags enforced. */
export interface ActivationEnforcementOptions {
  /**
   * Throw when SAP answers HTTP 200, reports no E/A/X message and leaves
   * `activationExecuted=false` — the silent no-op. Enable on paths that just
   * wrote new source, where "there was nothing to activate" cannot be a
   * legitimate answer. Leave off for a standalone `abap activate`, where an
   * already-active object may legitimately produce no-op flags.
   */
  requireExecuted?: boolean;
}

/** Message types that mean the object did not activate. */
const FAILING_TYPES = new Set(['E', 'A', 'X']);

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Build the activation request body for the given items. */
export function buildActivationRequest(items: ActivationItem[]): string {
  const refs = items
    .map((i) => `<adtcore:objectReference adtcore:uri="${escapeXmlAttribute(i.uri)}" adtcore:name="${escapeXmlAttribute(i.name)}"/>`)
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
    refs +
    '</adtcore:objectReferences>'
  );
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** `<shortText><txt>a</txt><txt>b</txt></shortText>` → "a b". */
function shortTextOf(node: unknown): string {
  const shortText = (node as { shortText?: unknown } | undefined)?.shortText;
  if (shortText === undefined) return '';
  const txt = (shortText as { txt?: unknown }).txt;
  return asArray(txt as string | string[] | undefined)
    .map((t) => String(t))
    .join(' ')
    .trim();
}

function boolAttr(value: unknown): boolean {
  return String(value ?? '').toLowerCase() === 'true';
}

/** Parse an activation response body into a structured result. */
export function parseActivationResponse(body: string): ActivationResult {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(body) as Record<string, unknown>;
  } catch {
    // A body we cannot parse is treated as "SAP said nothing" — callers decide.
    return {
      messages: [],
      success: true,
      inactive: [],
      checkExecuted: false,
      activationExecuted: false,
      generationExecuted: false,
    };
  }

  const root = (parsed['chkl:messages'] ?? {}) as Record<string, unknown>;
  const props = (root['chkl:properties'] ?? {}) as Record<string, unknown>;

  const messages: ActivationMessage[] = asArray(root['msg'] as unknown).map((m) => {
    const node = m as Record<string, unknown>;
    const line = node['@_line'];
    const href = node['@_href'] ? String(node['@_href']) : undefined;
    return {
      type: String(node['@_type'] ?? ''),
      text: shortTextOf(node) || 'Activation message',
      ...(line !== undefined && Number.isFinite(Number(line)) ? { line: Number(line) } : {}),
      ...(href ? { href } : {}),
      // The href fragment carries the accurate position; SAP's `line` attribute
      // is include-relative and misleading (F-05).
      ...parseHrefPosition(href),
    };
  });

  const inactiveRoot = (parsed['ioc:inactiveObjects'] ?? {}) as Record<string, unknown>;
  const inactive = asArray(inactiveRoot['ioc:entry'] as unknown)
    .map((e) => {
      const ref = ((e as Record<string, unknown>)['ioc:object'] ?? {}) as Record<string, unknown>;
      const attrs = (ref['ioc:ref'] ?? {}) as Record<string, unknown>;
      const uri = attrs['@_adtcore:uri'];
      return uri === undefined ? undefined : String(uri);
    })
    .filter((u): u is string => u !== undefined);

  const failed = messages.some((m) => FAILING_TYPES.has(m.type));
  return {
    messages,
    success: !failed && inactive.length === 0,
    inactive,
    checkExecuted: boolAttr(props['@_checkExecuted']),
    activationExecuted: boolAttr(props['@_activationExecuted']),
    generationExecuted: boolAttr(props['@_generationExecuted']),
  };
}

/**
 * Turn a failed activation result into a CliError. Returns normally when SAP
 * reported no errors, so callers can inspect warnings/execution flags.
 *
 * Position handling (feedback F-05): SAP's `line` attribute is relative to the
 * *generated* include — a failure on local line 6 came back as `line 1`. The
 * accurate position rides in the message `href` fragment (`#start=6,2`), so we
 * prefer that and record `lineScope` to say which kind of number the message
 * contains. `nextSteps` point at `abap check syntax`, which always reports
 * local-file lines.
 */
export function throwOnActivationFailure(result: ActivationResult, label: string): void {
  const errors = result.messages.filter((m) => FAILING_TYPES.has(m.type));
  if (errors.length === 0 && result.inactive.length === 0) return;
  const positionOf = (m: ActivationMessage): number | undefined => m.startLine ?? m.line;
  const detail = errors
    .map((m) => {
      const position = positionOf(m);
      return `${position !== undefined ? `line ${position}: ` : ''}${m.text}`;
    })
    .join('; ');
  const hasPrecisePosition = errors.some((m) => m.startLine !== undefined);
  throw new CliError(
    'ACTIVATION_FAILED',
    `Activation failed for ${label}: ${detail || 'object left inactive'}`,
    {
      details: {
        messages: result.messages,
        inactive: result.inactive,
        activationExecuted: result.activationExecuted,
        // 'source-uri' → the line addresses the referenced source (use it);
        // 'generated-include' → include-relative, does not address the local file.
        lineScope: hasPrecisePosition ? 'source-uri' : 'generated-include',
        // The source WAS written before activation was attempted (F-08).
        written: true,
        activated: false,
      },
      nextSteps: [
        `${label} was written to SAP but NOT activated — the active version is unchanged.`,
        `Inspect the pending state: abap inspect ${label} --activation`,
        `Get line numbers relative to your local file: abap check syntax <file>`,
      ],
    },
  );
}

/**
 * Throw when SAP answered HTTP 200 with no E/A/X message but did not execute
 * activation (`activationExecuted=false`). That is the silent no-op: the
 * response looks successful, yet nothing was checked, activated or generated
 * and the previously active version keeps running.
 *
 * Callers on a write path (push) must treat this as a failure; a standalone
 * `abap activate` may hit the same flags for an object that is already active,
 * so it records a warning instead (see {@link enforceActivationOutcome}).
 */
export function assertActivationExecuted(result: ActivationResult, label: string): void {
  if (result.activationExecuted) return;
  throw new CliError(
    'ACTIVATION_FAILED',
    `Activation was silently skipped for ${label}: SAP answered HTTP 200 but activationExecuted=false, so the active version is unchanged`,
    {
      details: {
        messages: result.messages,
        inactive: result.inactive,
        checkExecuted: result.checkExecuted,
        activationExecuted: result.activationExecuted,
        generationExecuted: result.generationExecuted,
        silentNoop: true,
        // The source WAS written before activation was attempted (F-08).
        written: true,
        activated: false,
      },
      nextSteps: [
        `${label} was written to SAP but activation did not run — the active version is unchanged.`,
        `Inspect the pending state: abap inspect ${label} --activation`,
        `Re-run activation explicitly: abap activate ${label} --yes`,
      ],
    },
  );
}

/**
 * Probe for a written-but-unactivated version of the activated object(s).
 * `true` — SAP still lists the object as pending (the silent no-op is real);
 * `false` — nothing is pending (SAP skipped activation because there was no
 * change to apply); `undefined` — the endpoint could not tell us.
 */
export type PendingInactiveProbe = () => Promise<boolean | undefined>;

/**
 * Single entry point for the activation outcome: report hard failures first,
 * then handle the execution flags according to the caller's policy.
 *
 * `requireExecuted` (push path) does not fail on `activationExecuted=false`
 * alone: pushing unchanged source leaves every part active and no pending
 * inactive version, and SAP answers the same flags for "nothing to activate"
 * (verified against S/4HANA). The pending-inactive probe separates that
 * legitimate no-op from the real silent failure (source written, activation
 * skipped, object left inactive). Without a probe the push path stays
 * fail-closed, preserving the historical protection for callers that cannot
 * check.
 */
export async function resolveActivationOutcome(
  result: ActivationResult,
  label: string,
  opts: ActivationEnforcementOptions = {},
  probePending?: PendingInactiveProbe,
): Promise<void> {
  throwOnActivationFailure(result, label);
  if (result.activationExecuted) return;
  const details = {
    object: label,
    checkExecuted: result.checkExecuted,
    activationExecuted: result.activationExecuted,
    generationExecuted: result.generationExecuted,
  };
  if (!opts.requireExecuted) {
    collectWarning(
      'ACTIVATION_NOT_EXECUTED',
      `SAP reported activationExecuted=false for ${label}; the activation may not have run`,
      details,
    );
    return;
  }
  const pending = probePending ? await probePending() : true;
  if (pending === true) {
    assertActivationExecuted(result, label);
    return;
  }
  collectWarning(
    'ACTIVATION_NOT_EXECUTED',
    pending === false
      ? `SAP skipped activation for ${label} because no inactive version was pending — the object is already active`
      : `SAP reported activationExecuted=false for ${label}; could not verify whether an inactive version remains — run 'abap inspect ${label} --activation'`,
    { ...details, pendingInactiveVersion: pending },
  );
}

/** Minimal client surface needed to compare latest vs active source. */
export interface ActivationSourceClient {
  getObjectSource(sourceUrl: string): Promise<string>;
  getActiveObjectSource(sourceUrl: string): Promise<string>;
}

/**
 * Verify that activation actually replaced the active version: read the
 * working-area (latest) and active source of every written part and fail with
 * ACTIVATION_FAILED when they diverge. SAP can report a successful activation
 * while the active version still serves the previous source.
 */
export async function verifyActivatedSources(
  client: ActivationSourceClient,
  sourceUrls: readonly string[],
  label: string,
): Promise<void> {
  for (const sourceUrl of sourceUrls) {
    let latest: string;
    let active: string;
    try {
      [latest, active] = await Promise.all([
        client.getObjectSource(sourceUrl),
        client.getActiveObjectSource(sourceUrl),
      ]);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError(
        'ACTIVATION_FAILED',
        `Activation completed but could not be verified for ${label}`,
        {
          details: {
            object: label,
            sourceUrl,
            stage: 'activate',
            written: true,
            activated: false,
            detail: message,
          },
          nextSteps: [
            `${label} was activated but the active version could not be checked.`,
            `Inspect the pending state: abap inspect ${label} --activation`,
          ],
        },
      );
    }
    if (latest !== active) {
      throw new CliError(
        'ACTIVATION_FAILED',
        `Activation completed but active source is stale for ${label}`,
        {
          details: {
            object: label,
            sourceUrl,
            stage: 'activate',
            written: true,
            activated: false,
            detail: 'active source does not match latest source',
          },
          nextSteps: [
            `${label} was written to SAP but the active version is still stale.`,
            `Inspect the pending state: abap inspect ${label} --activation`,
            `Re-run activation explicitly: abap activate ${label} --yes`,
          ],
        },
      );
    }
  }
}
