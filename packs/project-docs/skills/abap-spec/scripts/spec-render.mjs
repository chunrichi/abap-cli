#!/usr/bin/env node
/**
 * spec-render — render a source-level functional/technical spec (project-docs pack).
 *
 *   node scripts/spec-render.mjs --input spec.json --out .abap/docs
 *
 * Exit codes: 0 ok · 2 invalid input. No SAP calls.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');

function fail(msg) {
  console.error(`Error [INPUT]: ${msg}`);
  process.exit(2);
}
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input' || a === '--out') out[a.slice(2)] = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log('usage: spec-render.mjs --input spec.json [--out .abap/docs]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

export function buildModel(input) {
  if (!input || typeof input !== 'object') fail('spec.json must be an object');
  for (const k of ['object', 'type', 'scope', 'purpose']) if (!input[k]) fail(`"${k}" is required`);
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  const flow = Array.isArray(input.flow) ? input.flow : [];
  const warnings = [];
  const uncoveredFlow = flow.filter((f) => !f.evidence).length;
  if (uncoveredFlow > 0) warnings.push(`${uncoveredFlow}/${flow.length || 0} flow step(s) have no evidence`);
  if (evidence.length === 0) warnings.push('no evidence entries — claims are unverified');
  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    object: input.object,
    type: input.type,
    language: input.language ?? 'en',
    reader: input.reader ?? 'mixed',
    level: input.level ?? 'L2',
    scope: input.scope,
    purpose: input.purpose,
    overview: input.overview ?? '',
    selection: Array.isArray(input.selection) ? input.selection : [],
    tables: Array.isArray(input.tables) ? input.tables : [],
    flow,
    outputs: Array.isArray(input.outputs) ? input.outputs : [],
    messages: Array.isArray(input.messages) ? input.messages : [],
    evidence,
    assumptions: Array.isArray(input.assumptions) ? input.assumptions : [],
    openQuestions: Array.isArray(input.openQuestions) ? input.openQuestions : [],
    warnings,
  };
}

function renderMd(m) {
  const l = [];
  l.push(`# Specification — ${m.object} (${m.type})`);
  l.push('');
  l.push(`- Level: ${m.level} · Reader: ${m.reader} · Language: ${m.language} · Generated: ${m.generatedAt}`);
  l.push(`- Source: \`${m.evidence[0]?.source ? String(m.evidence[0].source).split(':')[0] : 'n/a'}\``);
  l.push('');
  l.push('## Scope');
  l.push('');
  l.push(m.scope);
  l.push('');
  l.push('## Purpose');
  l.push('');
  l.push(m.purpose);
  if (m.overview) { l.push(''); l.push(m.overview); }
  l.push('');
  if (m.selection.length) {
    l.push('## Selection / inputs');
    l.push('');
    l.push('| Parameter | Type | Required | Description |');
    l.push('|---|---|---|---|');
    for (const s of m.selection) l.push(`| ${mdCell(s.name)} | ${s.type ?? ''} | ${s.required ? 'yes' : 'no'} | ${mdCell(s.description ?? '')} |`);
    l.push('');
  }
  if (m.tables.length) {
    l.push('## Tables');
    l.push('');
    l.push('| Table | Operation | Purpose | Evidence |');
    l.push('|---|---|---|---|');
    for (const t of m.tables) l.push(`| ${mdCell(t.name)} | ${t.operation ?? ''} | ${mdCell(t.purpose ?? '')} | ${mdCell(t.evidence ?? '')} |`);
    l.push('');
  }
  if (m.flow.length) {
    l.push('## Flow');
    l.push('');
    for (const f of m.flow) l.push(`${f.step}. ${f.description}${f.evidence ? ` _(${f.evidence})_` : ' _(no evidence)_'}`);
    l.push('');
  }
  if (m.outputs.length) {
    l.push('## Outputs');
    l.push('');
    l.push('| Output | Description | Evidence |');
    l.push('|---|---|---|');
    for (const o of m.outputs) l.push(`| ${mdCell(o.name)} | ${mdCell(o.description ?? '')} | ${mdCell(o.evidence ?? '')} |`);
    l.push('');
  }
  if (m.messages.length) {
    l.push('## Messages');
    l.push('');
    l.push('| Code | Text | Evidence |');
    l.push('|---|---|---|');
    for (const x of m.messages) l.push(`| ${mdCell(x.code)} | ${mdCell(x.text ?? '')} | ${mdCell(x.evidence ?? '')} |`);
    l.push('');
  }
  l.push('## Evidence');
  l.push('');
  if (m.evidence.length === 0) l.push('_none recorded_');
  else {
    l.push('| Claim | Source |');
    l.push('|---|---|');
    for (const e of m.evidence) l.push(`| ${mdCell(e.claim)} | ${mdCell(e.source)} |`);
  }
  l.push('');
  if (m.assumptions.length) {
    l.push('## Assumptions [inferred]');
    l.push('');
    for (const a of m.assumptions) l.push(`- ${a}`);
    l.push('');
  }
  if (m.openQuestions.length) {
    l.push('## Open questions');
    l.push('');
    for (const q of m.openQuestions) l.push(`- ${q}`);
    l.push('');
  }
  if (m.warnings.length) {
    l.push('## Document warnings');
    l.push('');
    for (const w of m.warnings) l.push(`- ${w}`);
    l.push('');
  }
  return l.join('\n');
}

function renderHtml(m) {
  return `<!DOCTYPE html><html lang="${esc(m.language)}"><head><meta charset="utf-8"><title>${esc(m.object)} — spec</title>
<style>body{font:15px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:36px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:20px;font:13px/1.55 ui-monospace,Menlo,monospace}h1{margin:0 0 6px}</style></head>
<body><h1>${esc(m.object)} (${esc(m.type)})</h1><pre>${esc(renderMd(m))}</pre></body></html>`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) fail('--input is required');
  let input;
  try {
    input = JSON.parse(fs.readFileSync(args.input, 'utf-8'));
  } catch (err) {
    fail(`cannot read ${args.input}: ${err.message}`);
  }
  const model = buildModel(input);
  const outDir = path.resolve(args.out ?? '.abap/docs');
  const objDir = path.join(outDir, String(model.object).replace(/[^A-Za-z0-9_.-]/g, '_'));
  fs.mkdirSync(objDir, { recursive: true });
  const base = `${String(model.object).replace(/[^A-Za-z0-9_.-]/g, '_')}-spec`;
  fs.writeFileSync(path.join(objDir, `${base}.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(objDir, `${base}.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(objDir, `${base}.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Spec ${model.object}: ${model.tables.length} table(s), ${model.flow.length} flow step(s), ${model.warnings.length} warning(s) → ${path.relative(process.cwd(), path.join(objDir, `${base}.html`))}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
