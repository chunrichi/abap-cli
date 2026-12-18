#!/usr/bin/env node
/**
 * compare-programs — render a side-by-side comparison of 2-5 ABAP programs (project-docs pack).
 *
 *   node scripts/compare-programs.mjs --input compare.json --out .abap/docs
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
      console.log('usage: compare-programs.mjs --input compare.json [--out .abap/docs]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

export function buildModel(input) {
  if (!input || typeof input !== 'object') fail('compare.json must be an object');
  if (!input.name) fail('"name" is required');
  const programs = Array.isArray(input.programs) ? input.programs : [];
  if (programs.length < 2 || programs.length > 5) fail('programs must contain 2-5 items');
  for (const p of programs) {
    if (!p.name) fail('every program needs a name');
    if (!p.facts || typeof p.facts !== 'object') fail(`program ${p.name}: facts are required`);
  }
  const dimensions = Array.isArray(input.dimensions) && input.dimensions.length
    ? input.dimensions
    : [...new Set(programs.flatMap((p) => Object.keys(p.facts)))];
  const warnings = [];
  for (const p of programs) {
    for (const [dim, fact] of Object.entries(p.facts)) {
      if (!dimensions.includes(dim)) warnings.push(`${p.name}: dimension "${dim}" is not listed in dimensions`);
      if (!fact || fact.value === undefined) warnings.push(`${p.name}.${dim}: missing value`);
      else if (!fact.evidence) warnings.push(`${p.name}.${dim}: missing evidence (claim is unverified)`);
    }
  }
  const differing = [];
  for (const dim of dimensions) {
    const values = programs.map((p) => JSON.stringify(p.facts[dim]?.value ?? null));
    if (new Set(values).size > 1) differing.push(dim);
  }
  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    name: input.name,
    language: input.language ?? 'en',
    dimensions,
    programs,
    differing,
    verdict: input.verdict ?? '',
    recommendation: Array.isArray(input.recommendation) ? input.recommendation : [],
    warnings,
  };
}

function renderMd(m) {
  const l = [];
  l.push(`# ${m.name}`);
  l.push('');
  l.push(`- Generated: ${m.generatedAt} · Programs: ${m.programs.map((p) => p.name).join(', ')}`);
  l.push(`- Differing dimensions: ${m.differing.length ? m.differing.join(', ') : 'none'}`);
  l.push('');
  l.push('## Verdict matrix');
  l.push('');
  l.push('| Dimension | ' + m.programs.map((p) => p.name).join(' | ') + ' | Different |');
  l.push('|---|' + '---|'.repeat(m.programs.length + 1));
  for (const dim of m.dimensions) {
    const cells = m.programs.map((p) => {
      const f = p.facts[dim];
      if (!f) return '—';
      return `${mdCell(f.value)}${f.evidence ? ` _(${mdCell(f.evidence)})_` : ' _(no evidence)_'}`;
    });
    l.push(`| ${dim} | ${cells.join(' | ')} | ${m.differing.includes(dim) ? 'yes' : 'no'} |`);
  }
  l.push('');
  if (m.verdict) {
    l.push('## Verdict');
    l.push('');
    l.push(m.verdict);
    l.push('');
  }
  if (m.recommendation.length) {
    l.push('## Recommendations');
    l.push('');
    l.push('| Action | Program | Reason |');
    l.push('|---|---|---|');
    for (const r of m.recommendation) l.push(`| ${mdCell(r.action)} | ${mdCell(r.program ?? '')} | ${mdCell(r.reason ?? '')} |`);
    l.push('');
  }
  if (m.warnings.length) {
    l.push('## Warnings');
    l.push('');
    for (const w of m.warnings) l.push(`- ${w}`);
    l.push('');
  }
  return l.join('\n');
}

function renderHtml(m) {
  return `<!DOCTYPE html><html lang="${esc(m.language)}"><head><meta charset="utf-8"><title>${esc(m.name)}</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}h1{margin:0 0 6px}</style></head>
<body><h1>${esc(m.name)}</h1><pre>${esc(renderMd(m))}</pre></body></html>`;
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
  const dir = path.join(outDir, 'compare');
  fs.mkdirSync(dir, { recursive: true });
  const base = String(model.name).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'compare';
  fs.writeFileSync(path.join(dir, `${base}.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(dir, `${base}.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Comparison ${model.name}: ${model.programs.length} program(s), ${model.differing.length} differing dimension(s) → ${path.relative(process.cwd(), path.join(dir, `${base}.html`))}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
