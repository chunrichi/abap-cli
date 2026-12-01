/**
 * Unified output helpers.
 *
 * Public API:
 *  - CliError: the in-process error type (extended with nextSteps/example).
 *  - toErrorShape: normalises any thrown value into the error contract shape
 *    (with an explicit `category`).
 *  - renderResult / renderError: pure functions returning a RenderedOutput
 *    (stdout lines, stderr lines, exitCode). No stream writes, no process.exit.
 *  - printResult / printError: thin shims that call the renderers, write to
 *    the streams, and (in printError's case) throw a `CliExit` so the
 *    top-level runner can release SAP sessions before exiting. The `meta`
 *    argument is optional — it defaults to buildMeta().
 *
 * Output envelope contract (the only metadata is warnings, and `meta` is
 * omitted when there are none):
 *   success: { status: 'success', data, meta? }
 *   failure: { status: 'error', error: { code, category?, message,
 *     details?, nextSteps?, example?, references? }, meta? }
 * `category` is present only when it differs from `code` (the exit code always
 * carries the category); `example` is dropped when a next step already
 * contains it verbatim.
 */

import type { Command } from 'commander';
import { categoryOf, type ErrorCode, type ErrorCategory } from './error-codes.js';
import { exitCodeFor, EXIT_GENERIC_FALLBACK } from './exit-codes.js';
import { CliExit } from './exit.js';
import { buildMeta, type OutputMeta } from './meta.js';
/** Three-state output mode. */
export type OutputMode = 'human' | 'json' | 'pretty-json';

/** True when `mode` emits a JSON envelope rather than human text. */
export function isJsonMode(mode: OutputMode): boolean {
  return mode !== 'human';
}

/** Resolve the top-level output flags from any nested subcommand.
 *  `--pretty-json` wins over `--json` when both are set. */
export function jsonFromCommand(cmd: Command): OutputMode {
  const opts = cmd.optsWithGlobals<{ json?: boolean; prettyJson?: boolean }>();
  if (opts.prettyJson) return 'pretty-json';
  if (opts.json) return 'json';
  return 'human';
}

export interface CliErrorOptions {
  details?: Record<string, unknown>;
  /** Concrete actions the agent should try next. */
  nextSteps?: string[];
  /** A single canonical invocation that would succeed. */
  example?: string;
  /** Repo-relative path to a skill reference doc that lists this error's
*   meaning, category and recovery steps (e.g. 'skills/abap-cli-edit/references/errors.md#lock_failed'). */
  references?: string;
}

export class CliError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly nextSteps?: string[];
  readonly example?: string;
  readonly references?: string;

  constructor(code: ErrorCode, message: string, options?: CliErrorOptions | Record<string, unknown>) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    if (!options || typeof options !== 'object') {
      return;
    }
    // Detect legacy `details` object: it has no recognised options-bag keys.
    const looksLikeOptionsBag =
      'details' in options || 'nextSteps' in options || 'example' in options || 'references' in options;
    if (looksLikeOptionsBag) {
      const opts = options as CliErrorOptions;
      this.details = opts.details;
      this.nextSteps = opts.nextSteps;
      this.example = opts.example;
      this.references = opts.references;
    } else {
      // Legacy callers passed a raw details object as the third argument.
      this.details = options as Record<string, unknown>;
    }
  }
}

/** Error shape carried in the envelope. `category` is only present when it
 *  differs from `code`. */
export type ErrorShape = { code: ErrorCode; category?: ErrorCategory; message: string; [key: string]: unknown };

/**
 * Normalize any thrown value into the contract error shape.
 * Includes details/nextSteps/example from CliError instances. `category` is
 * derived from the error code and only emitted when it differs from `code`
 * (the exit code already carries it). An `example` that one of the next steps
 * contains verbatim is dropped — it would only repeat information.
 */
export function toErrorShape(error: unknown): ErrorShape {
  if (error instanceof CliError) {
    const category = categoryOf(error.code);
    const out: Record<string, unknown> = { code: error.code };
    if (category !== error.code) out.category = category;
    out.message = error.message;
    if (error.details) out.details = error.details;
    if (error.nextSteps) out.nextSteps = error.nextSteps;
    if (error.example && !error.nextSteps?.some((step) => step.includes(error.example!))) {
      out.example = error.example;
    }
    if (error.references) out.references = error.references;
    return out as ErrorShape;
  }
  const err = error as { statusCode?: number; statusMessage?: string; message?: string };
  const status = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
  const message = err?.message || String(error);
  if (status !== undefined) {
    return {
      code: 'SAP_ERROR',
      message,
      httpStatus: status,
      ...(err.statusMessage ? { httpStatusText: err.statusMessage } : {}),
    };
  }
  // Unmapped exception — generic fallback (exit 1), not a fake SAP error.
  return { code: 'UNKNOWN', message };
}

/** Pure output payload — never writes to streams, never exits. */
export interface RenderedOutput {
  stdout: string[];
  stderr: string[];
  /** undefined ⇒ exit 0. */
  exitCode?: number;
}

/** Rendering knobs for contract-fixed payload shapes. */
export interface RenderOptions {
  /** Top-level `data` keys whose empty `[]` / `{}` must survive `stripEmpty`.
   *  Only for fields whose *presence* is part of the machine contract (e.g.
   *  `doctor --fix` always reports `fixesApplied[]`). Omit for ordinary data:
   *  agents do not consume empty collections. */
  preserveEmpty?: string[];
}

/** Serialize one envelope line. `meta` comes last and only when there are
 *  warnings; `--pretty-json` indents, `--json` stays compact. */
function envelope(
  status: 'success' | 'error',
  body: Record<string, unknown>,
  meta: OutputMeta,
  mode: OutputMode,
): string {
  const out: Record<string, unknown> = { status, ...body };
  if (meta.warnings.length > 0) out.meta = { warnings: meta.warnings };
  return JSON.stringify(out, null, mode === 'pretty-json' ? 2 : undefined);
}

/** Render a success payload. JSON (with warnings, if any) goes to stdout;
 *  human text goes to stdout with any warnings as `Warning:` lines on stderr.
 *
 *  Token-efficient design:
 *   - Compact JSON (`null`) by default for `json` mode; indent 2 only for `pretty-json`.
 *   - Recursively strip empty `{}`/`[]` from `data` to save LM agent tokens.
 *   - Top-level `data` object is always preserved, even if it becomes `{}`.
 *   - Contract-fixed keys listed in `options.preserveEmpty` are exempt. */
export function renderResult(
  mode: OutputMode,
  data: unknown,
  human: string,
  meta: OutputMeta,
  options?: RenderOptions,
): RenderedOutput {
  if (isJsonMode(mode)) {
    const cleaned = stripEmpty(data) as Record<string, unknown>;
    if (options?.preserveEmpty?.length && data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const source = data as Record<string, unknown>;
      for (const key of options.preserveEmpty) {
        if (key in source) cleaned[key] = source[key];
      }
    }
    return {
      stdout: [envelope('success', { data: cleaned }, meta, mode)],
      stderr: [],
      exitCode: undefined,
    };
  }
  const warningLines = meta.warnings.map((w) => `Warning: ${w.message}`);
  return { stdout: [human], stderr: warningLines, exitCode: undefined };
}

/** Render a failure payload. JSON (with warnings, if any) goes to stderr; human
 *  text goes to stderr with `Warning:` lines first, then `Error [<code>]:` so
 *  an agent can branch on the error code without `--json`, then `Try:` / `See:`. */
export function renderError(mode: OutputMode, error: unknown, meta: OutputMeta): RenderedOutput {
  const err = toErrorShape(error);
  const exitCode =
    'code' in err && typeof err.code === 'string'
      ? exitCodeFor(categoryOf(err.code as ErrorCode))
      : EXIT_GENERIC_FALLBACK;
  if (isJsonMode(mode)) {
    return {
      stdout: [],
      stderr: [envelope('error', { error: err }, meta, mode)],
      exitCode,
    };
  }
  const lines = [...meta.warnings.map((w) => `Warning: ${w.message}`), `Error [${err.code}]: ${err.message}`];
  if (Array.isArray(err.nextSteps) && err.nextSteps.length > 0) {
    lines.push(`  Try: ${err.nextSteps.join(' / ')}`);
    if (typeof err.references === 'string' && err.references.length > 0) {
      lines.push(`  See:  ${err.references}`);
    }
  }
  return { stdout: [], stderr: lines, exitCode };
}

/** Shim — writes to stdout/stderr and returns. `meta` defaults to buildMeta(). */
export function printResult(
  mode: OutputMode,
  data: unknown,
  human: string,
  meta?: OutputMeta,
  options?: RenderOptions,
): void {
  const out = renderResult(mode, data, human, meta ?? buildMeta(), options);
  for (const line of out.stdout) console.log(line);
  for (const line of out.stderr) console.error(line);
}

/** Shim — writes to stderr and requests a process exit with the category's
 *  exit code. The throw (instead of `process.exit`) lets the top-level runner
 *  release live SAP sessions first; see `output/exit.ts`. */
export function printError(mode: OutputMode, error: unknown, meta?: OutputMeta): never {
  const out = renderError(mode, error, meta ?? buildMeta());
  for (const line of out.stderr) console.error(line);
  throw new CliExit(out.exitCode ?? EXIT_GENERIC_FALLBACK);
}

// --- Command parameter schema ---
// Machine-readable description of a command's arguments/options so an agent
// can discover the exact invocation contract before calling it.

/** A schema field can be string-typed (covers int/number/json as well).
 *  The type union stays narrow for readability; richer shapes (--args as
 *  JSON, --timeout as number) surface through dedicated fields below. */
export interface CommandSchemaArgument {
  name: string;
  /** Argument value type. Defaults to 'string' when omitted. */
  type?: 'string' | 'int' | 'number' | 'json';
  required: boolean;
  description: string;
  /** Restrict to a fixed enum, e.g. object type (CLAS/INTF/PROG/FUGR). */
  allowedValues?: string[];
  /** Regex pattern for string values; rejected by Agent before calling. */
  pattern?: string;
  /** Maximum string length (chars). */
  maxLength?: number;
}

export interface CommandSchemaOption {
  name: string;
  type: 'string' | 'int' | 'number' | 'boolean' | 'json';
  /** Placeholder text shown in usage, e.g. `<n>` for --limit <n>. */
  valuePlaceholder?: string;
  description: string;
  required?: boolean;
  default?: string | number | boolean;
  deprecated?: boolean;
  allowedValues?: string[];
  /** Regex pattern for string values. */
  pattern?: string;
  /** Numeric lower bound (int/number only). */
  minimum?: number;
  /** Numeric upper bound (int/number only). */
  maximum?: number;
  /** True if the option is a global flag inherited from the root program. */
  global?: boolean;
}

/** Per-example block for richer command docs (run/select/tcode/where-used). */
export interface CommandSchemaExample {
  description?: string;
  command: string;
}

export interface CommandSchemaError {
  code: string;
  category: string;
  exitCode: number;
}

export interface CommandSchema {
  schemaVersion: 1;
  command: string;
  description: string;
  usage?: string;
  /** Optional command scope tag (sap / local) used for grouping in docs. */
  scope?: 'sap' | 'local' | string;
  arguments: CommandSchemaArgument[];
  options: CommandSchemaOption[];
  /** Option sets that must not be combined, e.g. [['--exact', '--fuzzy']].
   *  An empty array `[]` means "no explicit mutex groups" — render nothing. */
  exclusiveGroups?: string[][];
  /** Global options inherited from the root program (always `--json`). */
  globalOptions?: string[];
  examples?: (string | CommandSchemaExample)[];
  /** Command-scoped error codes (subset of the global ErrorCode enum). */
  errors?: CommandSchemaError[];
  /** Free-form notes (design, contract, runtime hints) for the docs page. */
  notes?: string[];
}

/** Print a command schema. Always a JSON envelope — it is a machine-readable
 *  contract. Emitted without `meta` so schema introspection stays
 *  deterministic across runs; `--pretty-json` indents, human mode still emits
 *  compact JSON (a schema is JSON by nature). The payload may be the base
 *  `CommandSchema` or a richer command-specific shape (scope/errors/examples)
 *  — it is never read, only wrapped. */
export function printSchema(schema: object, mode: OutputMode = 'json'): void {
  const jsonMode = mode === 'pretty-json' ? 'pretty-json' : 'json';
  printResult(jsonMode, schema, '', { warnings: [] });
}

// --- Token-efficient output helpers ---

/** Recursively strip empty arrays and empty objects from `value` to save LM-agent
 *  tokens. Agent consumers rarely need `"skipped": []` or `"warnings": []` when
 *  there are none. `null` is preserved (not the same as empty). */
function stripEmpty(value: unknown): unknown {
  if (value === null || value === undefined) return value;

  if (Array.isArray(value)) {
    return value.map(stripEmpty);
  }

  if (typeof value !== 'object') return value;

  const obj = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const cleaned = stripEmpty(v);
    if (cleaned !== null && typeof cleaned === 'object') {
      if (Array.isArray(cleaned)) {
        if (cleaned.length === 0) continue; // skip empty array
        result[k] = cleaned;
      } else if (Object.keys(cleaned).length === 0) {
        continue; // skip empty object
      } else {
        result[k] = cleaned;
      }
    } else {
      result[k] = cleaned;
    }
  }
  return result;
}