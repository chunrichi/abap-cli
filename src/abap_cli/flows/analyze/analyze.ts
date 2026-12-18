/**
 * `abap analyze <target>` flow — read a local ABAP source file and emit
 * deterministic source facts (structure, table access, calls, messages,
 * authority checks, includes, parameters) with 1-based evidence lines.
 * Pure local/offline: no SAP call is made; object names are resolved against
 * the workspace's local AFF sources.
 */
import * as fs from 'node:fs';
import { CliError } from '../../output/json.js';
import { toRelativeOutputPath } from '../../core/path-output.js';
import { resolveGateTarget } from '../project/gate.js';
import {
  ANALYZE_SECTIONS,
  analyzeAbapSource,
  type AnalyzeSection,
  type SourceFacts,
  type SourceStats,
} from './abap-analyzer.js';
import type { GateTarget } from '../project/gate.js';

export interface AnalyzeOptions {
  /** TADIR type filter/override when resolving an object name. */
  type?: string;
  /** Explicit local source file (overrides object lookup). */
  file?: string;
  /** Comma-separated subset of ANALYZE_SECTIONS; omitted → all sections. */
  only?: string;
}

export type AnalyzeResultData = {
  object: string;
  type: string;
  file: string;
  stats: SourceStats;
  analyzer: SourceFacts['analyzer'];
} & Partial<Pick<SourceFacts, AnalyzeSection>>;

export interface AnalyzeFlowResult {
  data: AnalyzeResultData;
  facts: SourceFacts;
  human: string;
}

export interface AnalyzeDeps {
  cwd?: string;
  resolveTarget?: (target: string, opts: { type?: string; file?: string }, cwd: string) => Promise<GateTarget>;
}

export function validateOnly(raw: string | undefined): AnalyzeSection[] | undefined {
  if (raw === undefined) return undefined;
  const parts = String(raw).split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new CliError('INVALID_ARGUMENT', '--only requires at least one section name', {
      nextSteps: [`Allowed sections: ${ANALYZE_SECTIONS.join(', ')}`],
    });
  }
  const out: AnalyzeSection[] = [];
  for (const part of parts) {
    const hit = ANALYZE_SECTIONS.find((s) => s.toLowerCase() === part.toLowerCase());
    if (!hit) {
      throw new CliError('INVALID_ARGUMENT', `--only: unknown section '${part}'`, {
        nextSteps: [`Allowed sections: ${ANALYZE_SECTIONS.join(', ')}`],
      });
    }
    if (!out.includes(hit)) out.push(hit);
  }
  return out;
}

/** Run the local source analyzer for a local file path or object name. */
export async function runAnalyze(
  target: string | undefined,
  opts: AnalyzeOptions = {},
  deps: AnalyzeDeps = {},
): Promise<AnalyzeFlowResult> {
  const only = validateOnly(opts.only);
  const cwd = deps.cwd ?? process.cwd();
  const resolved = await (deps.resolveTarget ?? resolveGateTarget)(target ?? '', { type: opts.type, file: opts.file }, cwd);
  let source: string;
  try {
    source = fs.readFileSync(resolved.file, 'utf-8');
  } catch (error: unknown) {
    throw new CliError('NOT_FOUND', `Cannot read local source file: ${toRelativeOutputPath(resolved.file, cwd)}`, {
      details: { file: toRelativeOutputPath(resolved.file, cwd) },
      nextSteps: ['Check the path, or pull the object first: abap pull <object>.'],
      ...(error instanceof Error ? { cause: error.message } : {}),
    });
  }
  const facts = analyzeAbapSource(source);
  const selected = only ?? [...ANALYZE_SECTIONS];
  const data: AnalyzeResultData = {
    object: resolved.objectName,
    type: resolved.objectType,
    file: toRelativeOutputPath(resolved.file, cwd),
    stats: facts.stats,
    analyzer: facts.analyzer,
  };
  for (const section of selected) {
    (data as Record<string, unknown>)[section] = facts[section];
  }
  return { data, facts, human: formatAnalyzeHuman(data) };
}

export function formatAnalyzeHuman(data: AnalyzeResultData): string {
  const lines: string[] = [`Source analysis: ${data.object} (${data.type}) · ${data.file}`];
  const s = data.stats;
  lines.push(`  lines: ${s.totalLines} total · ${s.codeLines} code · ${s.commentLines} comment · ${s.blankLines} blank`);
  if (data.structure) {
    const items = data.structure.map((x) => {
      const state = x.state ? ` ${x.state}` : '';
      const parent = x.parent ? ` [parent ${x.parent}]` : '';
      return `${x.kind} ${x.name}${state} L${x.line}-${x.endLine}${parent}`;
    });
    lines.push(`  structure (${data.structure.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.tables) {
    const items = data.tables.map((x) => `${x.operation} ${x.table} @L${x.line}`);
    lines.push(`  tables (${data.tables.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.calls) {
    const items = data.calls.map((x) => `${x.kind} ${x.name} @L${x.line}`);
    lines.push(`  calls (${data.calls.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.messages) {
    const items = data.messages.map((m) => {
      const code = [m.type, m.number].filter(Boolean).join('');
      const cls = m.messageClass ? `(${m.messageClass})` : '';
      const txt = m.text ? ` "${m.text}"` : '';
      return `${code || 'text'}${cls}${txt} @L${m.line}`;
    });
    lines.push(`  messages (${data.messages.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.authorityChecks) {
    const items = data.authorityChecks.map((a) => `${a.object}${a.fields.length ? ` fields=[${a.fields.join(',')}]` : ''} @L${a.line}`);
    lines.push(`  authority (${data.authorityChecks.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.includes) {
    const items = data.includes.map((x) => `${x.name} @L${x.line}`);
    lines.push(`  includes (${data.includes.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  if (data.parameters) {
    const items = data.parameters.map((p) => {
      const ty = p.type ? ` ${p.typeKind ?? ''} ${p.type}`.replace(/\s+/g, ' ') : '';
      const fr = p.for ? ` FOR ${p.for}` : '';
      return `${p.name}${ty}${fr} @L${p.line}`;
    });
    lines.push(`  parameters (${data.parameters.length}): ${items.length ? items.join('; ') : 'none'}`);
  }
  lines.push('  note: source-level token facts, not the SAP compiler AST (see data.analyzer.note).');
  return lines.join('\n');
}
