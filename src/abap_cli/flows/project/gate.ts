/**
 * `abap project gate` flow — aggregate local content, SAP syntax, optional
 * ATC and ABAP Unit results into one deterministic quality-gate receipt.
 *
 * Verdict rules:
 *   - FAIL            any stage failed/errored (blocking findings include
 *                     severity=error; warnings only when --strict is set)
 *   - PASS_WITH_GAPS  all executed stages passed, but at least one optional
 *                     stage was skipped/unavailable (no --variant, --skip-unit,
 *                     or no ABAP Unit test classes found)
 *   - PASS            content, syntax, ATC and unit tests all ran and passed
 *
 * The receipt pair (`gate-<object>-<stamp>.json` + `.md`) is written under
 * `.abap/reports/` (override with --out) BEFORE the command reports failure,
 * so a FAIL is always backed by an inspectable evidence file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CliError } from '../../output/json.js';
import type { CheckIssue } from '../../output/issues.js';
import { resolveFile, type ResolvedFile } from '../../formats/file-resolver.js';
import { resolveLocalTargets } from '../../core/local-targets.js';
import { toRelativeOutputPath } from '../../core/path-output.js';
import { runCheck } from '../core/check.js';
import { runUnitTest, type UnitTestFailure, type UnitTestSummary } from '../core/unit-test.js';

export type GateVerdict = 'PASS' | 'PASS_WITH_GAPS' | 'FAIL';
export type GateStageId = 'content' | 'syntax' | 'atc' | 'unit';
export type GateStageStatus = 'pass' | 'fail' | 'gap' | 'error';

export interface GateStage {
  id: GateStageId;
  status: GateStageStatus;
  summary: string;
  /** Stable reason for gap/error stages (e.g. no-atc-variant, skipped). */
  reason?: string;
  issues?: CheckIssue[];
  failures?: UnitTestFailure[];
  unitSummary?: UnitTestSummary;
}

export interface GateModel {
  schemaVersion: 1;
  object: string;
  type: string;
  file: string;
  generatedAt: string;
  strict: boolean;
  verdict: GateVerdict;
  blockingFindings: number;
  stages: GateStage[];
}

export interface GateOptions {
  /** TADIR type filter for resolution and ABAP Unit (e.g. CLAS, PROG). */
  type?: string;
  /** ATC check variant; when omitted the ATC stage is a recorded gap. */
  variant?: string;
  /** Skip ABAP Unit (recorded as a gap). */
  skipUnit?: boolean;
  /** Treat warnings as blocking across check/ATC/Unit stages. */
  strict?: boolean;
  /** Explicit local AFF source file (overrides object lookup). */
  file?: string;
  /** Receipt directory (default .abap/reports). */
  out?: string;
}

export interface GateTarget {
  objectName: string;
  objectType: string;
  /** Absolute path of the local main source file. */
  file: string;
  resolved: ResolvedFile;
}

export interface GateDeps {
  cwd?: string;
  now?: () => Date;
  resolveTarget?: (object: string, opts: GateOptions, cwd: string) => Promise<GateTarget>;
  checkStage?: (
    target: GateTarget,
    mode: 'content' | 'syntax' | 'atc',
    opts: { variant?: string; strict?: boolean },
  ) => Promise<GateStage>;
  unitStage?: (target: GateTarget, strict: boolean) => Promise<GateStage>;
}

export interface GateReceipt {
  json: string;
  markdown: string;
}

export interface GateFlowResult {
  model: GateModel;
  receipt: GateReceipt;
  data: GateModel & { receipt: GateReceipt };
  human: string;
}

const SOURCE_EXTENSIONS = ['.abap'];

/** Resolve `<object>` (name or local source path) to a main local AFF file. */
export async function resolveGateTarget(object: string, opts: GateOptions, cwd: string): Promise<GateTarget> {
  const raw = (object ?? '').trim();
  if (raw === '') {
    throw new CliError('USAGE', 'Object or local file is required', {
      nextSteps: ['Pass an object name (abap pull first) or a local source file path.'],
      example: 'abap project gate ZCL_MY_CLASS',
    });
  }
  const explicitFile = opts.file?.trim();
  if (explicitFile) {
    return targetFromFile(path.resolve(cwd, explicitFile), opts, cwd);
  }
  if (raw.includes('/') || raw.includes('\\') || /\.(abap|asddls|acds|abdl)$/i.test(raw)) {
    return targetFromFile(path.resolve(cwd, raw), opts, cwd);
  }
  const name = raw.toUpperCase();
  const local = await resolveLocalTargets({ all: true }, cwd);
  const matches: GateTarget[] = [];
  for (const file of local.files) {
    if (!SOURCE_EXTENSIONS.some((ext) => file.toLowerCase().endsWith(ext))) continue;
    let resolved: ResolvedFile;
    try {
      resolved = resolveFile(file);
    } catch {
      continue;
    }
    if (resolved.objectName.toUpperCase() !== name) continue;
    if (opts.type && !resolved.objectType.toUpperCase().startsWith(opts.type.toUpperCase().split('/')[0]!)) continue;
    matches.push({
      objectName: resolved.objectName,
      objectType: opts.type?.toUpperCase() ?? resolved.objectType,
      file,
      resolved,
    });
  }
  if (matches.length === 0) {
    throw new CliError('NOT_FOUND', `No local .abap source for ${name} under ${toRelativeOutputPath(local.sourceDir)}`, {
      details: { object: name, sourceDir: toRelativeOutputPath(local.sourceDir) },
      nextSteps: ['Pull the object first: abap pull <object>', 'Or pass the local file path / --file <path>.'],
      example: `abap project gate src/${name.toLowerCase()}.clas.abap --json`,
    });
  }
  const mains = matches.filter((m) => m.resolved.subtype === 'main');
  const pool = mains.length > 0 ? mains : matches;
  const types = [...new Set(pool.map((m) => m.resolved.objectType))];
  if (pool.length > 1 && types.length > 1 && !opts.type) {
    throw new CliError('AMBIGUOUS_OBJECT', `Multiple local source types match ${name} (${types.join(', ')}); pass --type`, {
      object: name,
      types,
      nextSteps: ['Re-run with --type CLAS (or one of the listed types).'],
      example: `abap project gate ${name} --type ${types[0]} --json`,
    });
  }
  const chosen = pool[0]!;
  return { ...chosen, objectName: chosen.resolved.objectName, objectType: opts.type?.toUpperCase() ?? chosen.resolved.objectType };
}

function targetFromFile(filePath: string, opts: GateOptions, cwd: string): GateTarget {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new CliError('NOT_FOUND', `Local source file not found: ${toRelativeOutputPath(filePath)}`, {
      details: { file: toRelativeOutputPath(filePath) },
      nextSteps: ['Check the path, or pull the object first: abap pull <object>.'],
      example: 'abap project gate src/zcl_demo.clas.abap --json',
    });
  }
  let resolved: ResolvedFile;
  try {
    resolved = resolveFile(filePath);
  } catch (error: unknown) {
    throw error instanceof CliError
      ? error
      : new CliError('FILE_PARSE_ERROR', `Cannot parse local file name: ${toRelativeOutputPath(filePath)}`, {
          nextSteps: ['Use an AFF file name like zcl_demo.clas.abap.'],
        });
  }
  return {
    objectName: resolved.objectName,
    objectType: opts.type?.toUpperCase() ?? resolved.objectType,
    file: filePath,
    resolved,
  };
}

function errorCodeOf(error: unknown): string | undefined {
  return error instanceof CliError ? error.code : undefined;
}

async function defaultCheckStage(
  target: GateTarget,
  mode: 'content' | 'syntax' | 'atc',
  opts: { variant?: string; strict?: boolean },
): Promise<GateStage> {
  try {
    const runOpts = { strict: opts.strict, ...(mode === 'atc' ? { variant: opts.variant } : {}) };
    const result = await runCheck([target.file], runOpts, mode);
    const issues = ((result.data.issues as CheckIssue[] | undefined) ?? []);
    return {
      id: mode,
      status: 'pass',
      summary: issues.length > 0 ? `no blocking findings (${issues.length} advisory)` : 'no findings',
      ...(issues.length > 0 ? { issues } : {}),
    };
  } catch (error: unknown) {
    const details = error instanceof CliError ? (error.details as { issues?: CheckIssue[] } | undefined) : undefined;
    if (
      error instanceof CliError &&
      (error.code === 'SYNTAX_ERROR' || error.code === 'VALIDATION_ERROR') &&
      Array.isArray(details?.issues)
    ) {
      const issues = details!.issues!;
      return { id: mode, status: 'fail', summary: error.message, issues };
    }
    return {
      id: mode,
      status: 'error',
      summary: error instanceof Error ? error.message : String(error),
      ...(errorCodeOf(error) ? { reason: errorCodeOf(error) } : {}),
    };
  }
}

async function defaultUnitStage(target: GateTarget, strict: boolean): Promise<GateStage> {
  try {
    const result = await runUnitTest(target.objectName, { type: target.objectType, strict });
    const summary = result.data.summary;
    if (summary.classes === 0) {
      return {
        id: 'unit',
        status: 'gap',
        summary: 'no ABAP Unit test classes found',
        reason: 'no-test-classes',
        unitSummary: summary,
      };
    }
    return {
      id: 'unit',
      status: 'pass',
      summary: `${summary.classes} class(es), ${summary.methods} method(s), ${summary.passed} passed`,
      unitSummary: summary,
    };
  } catch (error: unknown) {
    if (error instanceof CliError && error.code === 'TEST_FAILED') {
      const details = error.details as { summary?: UnitTestSummary; failures?: UnitTestFailure[] } | undefined;
      if (details?.summary) {
        return {
          id: 'unit',
          status: 'fail',
          summary: error.message,
          unitSummary: details.summary,
          failures: details.failures ?? [],
        };
      }
    }
    return {
      id: 'unit',
      status: 'error',
      summary: error instanceof Error ? error.message : String(error),
      ...(errorCodeOf(error) ? { reason: errorCodeOf(error) } : {}),
    };
  }
}

/** Build the gate model (verdict + blocking count) from stage outcomes. */
export function buildGateModel(input: {
  target: GateTarget;
  opts: GateOptions;
  stages: GateStage[];
  generatedAt: string;
  cwd: string;
}): GateModel {
  const strict = Boolean(input.opts.strict);
  let blockingFindings = 0;
  for (const stage of input.stages) {
    for (const issue of stage.issues ?? []) {
      if (issue.severity === 'error' || (strict && issue.severity === 'warning')) blockingFindings += 1;
    }
    blockingFindings += stage.failures?.length ?? 0;
  }
  const hardFail = input.stages.some((s) => s.status === 'fail' || s.status === 'error');
  const gaps = input.stages.some((s) => s.status === 'gap');
  const verdict: GateVerdict = hardFail || blockingFindings > 0 ? 'FAIL' : gaps ? 'PASS_WITH_GAPS' : 'PASS';
  return {
    schemaVersion: 1,
    object: input.target.objectName,
    type: input.target.objectType,
    file: toRelativeOutputPath(input.target.file, input.cwd),
    generatedAt: input.generatedAt,
    strict,
    verdict,
    blockingFindings,
    stages: input.stages,
  };
}

function stampFor(generatedAt: string): string {
  return generatedAt.replace(/[:.]/g, '-');
}

/** Render the human Markdown receipt for a gate model. */
export function renderGateMarkdown(model: GateModel): string {
  const lines: string[] = [];
  lines.push(`# Quality gate — ${model.object} (${model.type})`);
  lines.push('');
  lines.push(`- Verdict: **${model.verdict}**`);
  lines.push(`- File: \`${model.file}\``);
  lines.push(`- Generated: ${model.generatedAt}`);
  lines.push(`- Strict: ${model.strict ? 'yes' : 'no'} · Blocking findings: ${model.blockingFindings}`);
  lines.push('');
  lines.push('## Stages');
  lines.push('');
  lines.push('| Stage | Status | Summary |');
  lines.push('|---|---|---|');
  for (const stage of model.stages) {
    lines.push(`| ${stage.id} | ${stage.status} | ${String(stage.summary).replace(/\|/g, '\\|')} |`);
  }
  const withIssues = model.stages.filter((s) => (s.issues?.length ?? 0) > 0);
  if (withIssues.length > 0) {
    lines.push('');
    lines.push('## Findings');
    for (const stage of withIssues) {
      lines.push('');
      lines.push(`### ${stage.id}`);
      lines.push('');
      for (const issue of stage.issues ?? []) {
        const loc = issue.line > 0 ? `\`${issue.file}:${issue.line}\`` : `\`${issue.file}\``;
        lines.push(`- [${issue.severity}] ${issue.code}: ${issue.message} (${loc})`);
      }
    }
  }
  const unitStage = model.stages.find((s) => s.id === 'unit');
  if (unitStage?.failures && unitStage.failures.length > 0) {
    lines.push('');
    lines.push('## Unit test failures');
    for (const failure of unitStage.failures) {
      const where = failure.method ? `${failure.class}~${failure.method}` : failure.class;
      lines.push(`- [${failure.kind}] ${where}: ${failure.title}`);
      for (const detail of failure.details) lines.push(`  - ${detail}`);
    }
  }
  const gaps = model.stages.filter((s) => s.status === 'gap' || s.status === 'error');
  if (gaps.length > 0) {
    lines.push('');
    lines.push('## Gaps / errors');
    for (const stage of gaps) {
      lines.push(`- ${stage.id} (${stage.status}${stage.reason ? `, ${stage.reason}` : ''}): ${stage.summary}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

/** Concise human summary printed by the CLI. */
export function renderGateHuman(model: GateModel, receipt: GateReceipt): string {
  const lines: string[] = [`Quality gate: ${model.object} (${model.type}) → ${model.verdict}`];
  lines.push(`  file: ${model.file}`);
  for (const stage of model.stages) {
    const reason = stage.reason ? ` [${stage.reason}]` : '';
    lines.push(`  ${stage.id}: ${stage.status}${reason} — ${stage.summary}`);
  }
  lines.push(`  receipt: ${receipt.markdown}`);
  lines.push(`           ${receipt.json}`);
  return lines.join('\n');
}

/** Run the quality gate and persist its JSON + Markdown receipt. */
export async function runProjectGate(object: string, opts: GateOptions = {}, deps: GateDeps = {}): Promise<GateFlowResult> {
  if (opts.variant !== undefined && opts.variant.trim() === '') {
    throw new CliError('INVALID_ARGUMENT', '--variant must not be empty', {
      nextSteps: ['Omit --variant to record an ATC gap, or pass an ATC check variant name.'],
    });
  }
  const cwd = deps.cwd ?? process.cwd();
  const now = deps.now?.() ?? new Date();
  const generatedAt = now.toISOString();
  const target = await (deps.resolveTarget ?? resolveGateTarget)(object, opts, cwd);
  const strict = Boolean(opts.strict);
  const checkStage = deps.checkStage ?? defaultCheckStage;
  const unitStage = deps.unitStage ?? defaultUnitStage;
  const stages: GateStage[] = [];
  stages.push(await checkStage(target, 'content', { strict }));
  stages.push(await checkStage(target, 'syntax', { strict }));
  const variant = opts.variant?.trim();
  if (variant) {
    stages.push(await checkStage(target, 'atc', { variant, strict }));
  } else {
    stages.push({
      id: 'atc',
      status: 'gap',
      summary: 'skipped: no ATC variant (--variant) supplied',
      reason: 'no-atc-variant',
    });
  }
  if (opts.skipUnit) {
    stages.push({ id: 'unit', status: 'gap', summary: 'skipped by --skip-unit', reason: 'skipped' });
  } else {
    stages.push(await unitStage(target, strict));
  }
  const model = buildGateModel({ target, opts, stages, generatedAt, cwd });
  const outDir = path.resolve(cwd, opts.out?.trim() || '.abap/reports');
  const safeObject = target.objectName.replace(/[^A-Za-z0-9_.-]/g, '_');
  const base = `gate-${safeObject}-${stampFor(generatedAt)}`;
  fs.mkdirSync(outDir, { recursive: true });
  const jsonAbs = path.join(outDir, `${base}.json`);
  const mdAbs = path.join(outDir, `${base}.md`);
  fs.writeFileSync(jsonAbs, JSON.stringify(model, null, 2) + '\n', 'utf-8');
  fs.writeFileSync(mdAbs, renderGateMarkdown(model), 'utf-8');
  const receipt: GateReceipt = {
    json: toRelativeOutputPath(jsonAbs, cwd),
    markdown: toRelativeOutputPath(mdAbs, cwd),
  };
  const data = { ...model, receipt };
  return { model, receipt, data, human: renderGateHuman(model, receipt) };
}
