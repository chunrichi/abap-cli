#!/usr/bin/env node
/**
 * incident-facts — offline facts page for a single incident (project-ops pack).
 *
 *   node scripts/incident-facts.mjs --input incident.json --out .abap/reports
 *
 * Exit codes: 0 ok · 2 bad input. No SAP calls.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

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
      console.log('usage: incident-facts.mjs --input incident.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const KINDS = new Set(['dump', 'job', 'idoc', 'message', 'perf']);

export function buildModel(input) {
  if (!input || typeof input !== 'object') fail('incident.json must be an object');
  if (!input.id || typeof input.id !== 'string') fail('"id" is required');
  if (!KINDS.has(input.kind)) fail(`"kind" must be one of: ${[...KINDS].join(', ')}`);
  if (!input.symptom || typeof input.symptom !== 'string') fail('"symptom" is required');
  const facts = Array.isArray(input.facts) ? input.facts : [];
  const hypotheses = Array.isArray(input.hypotheses) ? input.hypotheses : [];
  if (hypotheses.length === 0) fail('at least one hypothesis is required (2-3 recommended)');
  for (const h of hypotheses) {
    if (!h.statement) fail('every hypothesis needs a "statement"');
    if (!h.confirm) fail(`hypothesis ${h.id ?? '?'} needs a "confirm" path`);
  }
  return {
    generatedAt: new Date().toISOString(),
    id: input.id,
    kind: input.kind,
    symptom: input.symptom,
    clues: input.clues ?? {},
    facts,
    hypotheses,
    noteKeywords: input.noteKeywords ?? [],
    notReadable: input.notReadable ?? [],
  };
}

function renderMd(m) {
  const l = [];
  l.push(`# Incident facts — ${m.id}`);
  l.push('');
  l.push(`- Kind: ${m.kind}`);
  l.push(`- Symptom: ${m.symptom}`);
  l.push(`- Generated: ${m.generatedAt}`);
  l.push('');
  l.push('## Clues');
  l.push('');
  const clueEntries = Object.entries(m.clues);
  if (clueEntries.length === 0) l.push('_none provided_');
  else for (const [k, v] of clueEntries) l.push(`- ${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
  l.push('');
  l.push('## Facts');
  l.push('');
  if (m.facts.length === 0) l.push('_no facts recorded_');
  else {
    l.push('| Source | Statement | Value |');
    l.push('|---|---|---|');
    for (const f of m.facts) l.push(`| ${String(f.source ?? '').replace(/\|/g, '\\|')} | ${String(f.statement ?? '').replace(/\|/g, '\\|')} | ${String(f.value ?? '').replace(/\|/g, '\\|')} |`);
  }
  l.push('');
  l.push('## Hypotheses');
  l.push('');
  for (const h of m.hypotheses) {
    l.push(`### ${h.id ?? 'H?'} — ${h.statement}`);
    l.push('');
    l.push(`- Confidence: ${h.confidence ?? 'medium'} · Status: ${h.status ?? 'open'}`);
    l.push(`- Confirm: \`${h.confirm}\``);
    if (Array.isArray(h.evidence) && h.evidence.length) l.push(`- Evidence: ${h.evidence.join('; ')}`);
    if (h.refute) l.push(`- Would refute if: ${h.refute}`);
    l.push('');
  }
  l.push('## SAP Note keywords');
  l.push('');
  l.push(m.noteKeywords.length ? m.noteKeywords.map((k) => `- ${k}`).join('\n') : '_none_');
  l.push('');
  l.push('## Not read / out of scope');
  l.push('');
  l.push(m.notReadable.length ? m.notReadable.map((n) => `- ${n.what}: ${n.reason}`).join('\n') : '_none_');
  l.push('');
  return l.join('\n');
}

function renderHtml(m) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Incident — ${esc(m.id)}</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}</style></head>
<body><h1>Incident facts — ${esc(m.id)}</h1><pre>${esc(renderMd(m))}</pre></body></html>`;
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
  const outDir = path.resolve(args.out ?? '.abap/reports');
  fs.mkdirSync(outDir, { recursive: true });
  const base = `incident-${model.id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
  fs.writeFileSync(path.join(outDir, `${base}.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Incident facts ${model.id} → ${path.relative(process.cwd(), path.join(outDir, `${base}.html`))}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
