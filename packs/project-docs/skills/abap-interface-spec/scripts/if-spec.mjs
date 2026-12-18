#!/usr/bin/env node
/**
 * if-spec — validate + render an interface field-mapping spec (project-docs pack).
 *
 *   node scripts/if-spec.mjs --input if-spec.json --out .abap/docs
 *
 * Validation: required fields, duplicate targets, dangling mappings, length
 * truncation, type-family mismatch for direct mappings.
 * Exit codes: 0 valid · 1 validation errors (report still written) · 2 bad input.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = new Set(['CHAR', 'NUMC', 'DEC', 'CURR', 'QUAN', 'DATS', 'TIMS', 'STRING', 'RAW']);
const FAMILY = { CHAR: 'char', NUMC: 'num', DEC: 'num', CURR: 'num', QUAN: 'num', DATS: 'date', TIMS: 'time', STRING: 'char', RAW: 'raw' };
const DIRECTIONS = new Set(['inbound', 'outbound', 'internal']);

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
      console.log('usage: if-spec.mjs --input if-spec.json [--out .abap/docs]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|');
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function validateSpec(doc) {
  const errors = [];
  const warnings = [];
  if (!doc || typeof doc !== 'object') return { errors: ['document is not an object'], warnings };
  for (const k of ['id', 'name', 'direction', 'fields']) {
    if (!doc[k]) errors.push(`missing required field: ${k}`);
  }
  if (doc.direction && !DIRECTIONS.has(doc.direction)) errors.push(`direction must be inbound|outbound|internal (got ${doc.direction})`);
  const sourceFields = Array.isArray(doc.sourceFields) ? doc.sourceFields.map((s) => String(s).toUpperCase()) : [];
  if (sourceFields.length === 0) warnings.push('sourceFields is missing — dangling-mapping checks are limited');
  const seenTarget = new Set();
  const fields = Array.isArray(doc.fields) ? doc.fields : [];
  if (fields.length === 0) errors.push('fields must be a non-empty array');
  for (const f of fields) {
    const tag = f.target || '(no target)';
    if (!f.target) errors.push('field without target');
    if (!f.source) errors.push(`${tag}: missing source`);
    if (!f.type) errors.push(`${tag}: missing type`);
    if (f.target) {
      const t = String(f.target).toUpperCase();
      if (seenTarget.has(t)) errors.push(`duplicate target field: ${t}`);
      seenTarget.add(t);
    }
    if (f.type && !TYPES.has(String(f.type).toUpperCase())) errors.push(`${tag}: unknown type "${f.type}" (use ${[...TYPES].join('|')})`);
    if (f.required === undefined) warnings.push(`${tag}: "required" not set`);
    const src = String(f.source ?? '').toUpperCase();
    const mapping = String(f.mapping ?? 'direct').toLowerCase();
    if (sourceFields.length > 0 && src && /^[A-Z0-9_]+\s*[-.]\s*[A-Z0-9_]+$/.test(src)) {
      const norm = src.replace(/\s+[-.]\s+/, '-');
      if (!sourceFields.includes(norm)) errors.push(`${tag}: source ${f.source} is not in sourceFields (dangling mapping)`);
    } else if (sourceFields.length > 0 && mapping === 'direct' && !sourceFields.includes(src)) {
      errors.push(`${tag}: direct mapping references unknown source ${f.source}`);
    }
    if (typeof f.sourceLength === 'number' && typeof f.length === 'number' && f.sourceLength > f.length && !mapping.includes('truncate')) {
      errors.push(`${tag}: sourceLength ${f.sourceLength} > target length ${f.length} without an explicit truncate rule`);
    }
    if (mapping === 'direct' && f.type && f.sourceType) {
      const a = FAMILY[String(f.sourceType).toUpperCase()];
      const b = FAMILY[String(f.type).toUpperCase()];
      if (a && b && a !== b) errors.push(`${tag}: type-family mismatch ${f.sourceType} → ${f.type} in a direct mapping (add a conversion rule)`);
    }
  }
  return { errors, warnings };
}

function renderMd(doc, checks) {
  const l = [];
  l.push(`# Interface mapping spec — ${doc.id}: ${doc.name}`);
  l.push('');
  l.push(`- Direction: ${doc.direction ?? ''} · SAP object: ${doc.sapObject ?? 'n/a'} · Counterpart: ${doc.counterpart ?? 'n/a'}`);
  l.push(`- Checks: ${checks.errors.length} error(s), ${checks.warnings.length} warning(s)`);
  l.push('');
  if (checks.errors.length || checks.warnings.length) {
    l.push('## Checks');
    l.push('');
    for (const e of checks.errors) l.push(`- ERROR: ${e}`);
    for (const w of checks.warnings) l.push(`- WARN: ${w}`);
    l.push('');
  }
  l.push('## Field mapping');
  l.push('');
  l.push('| Target | Source | Type | Length | Required | Mapping | Note |');
  l.push('|---|---|---|---|---|---|---|');
  for (const f of doc.fields ?? []) l.push(`| ${mdCell(f.target)} | ${mdCell(f.source)} | ${mdCell(f.type)} | ${f.length ?? ''} | ${f.required ? 'yes' : 'no'} | ${mdCell(f.mapping ?? 'direct')} | ${mdCell(f.note ?? '')} |`);
  l.push('');
  if (Array.isArray(doc.responseFields) && doc.responseFields.length) {
    l.push('## Response fields');
    l.push('');
    l.push('| Target | Source | Type | Length |');
    l.push('|---|---|---|---|');
    for (const f of doc.responseFields) l.push(`| ${mdCell(f.target)} | ${mdCell(f.source)} | ${mdCell(f.type)} | ${f.length ?? ''} |`);
    l.push('');
  }
  if (Array.isArray(doc.rules) && doc.rules.length) {
    l.push('## Conversion rules');
    l.push('');
    for (const r of doc.rules) l.push(`- ${r}`);
    l.push('');
  }
  return l.join('\n');
}

function renderHtml(doc, checks) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(doc.id)} — interface mapping</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}h1{margin:0 0 6px}</style></head>
<body><h1>${esc(doc.id)} — ${esc(doc.name)}</h1><pre>${esc(renderMd(doc, checks))}</pre></body></html>`;
}

function renderCsv(doc) {
  const rows = [['target', 'source', 'type', 'length', 'required', 'mapping', 'note']];
  for (const f of doc.fields ?? []) rows.push([f.target, f.source, f.type, f.length ?? '', f.required ? 'yes' : 'no', f.mapping ?? 'direct', f.note ?? '']);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) fail('--input is required');
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(args.input, 'utf-8'));
  } catch (err) {
    fail(`cannot read ${args.input}: ${err.message}`);
  }
  if (!doc || typeof doc !== 'object') fail('if-spec.json must be an object');
  const checks = validateSpec(doc);
  const id = String(doc.id ?? 'interface').replace(/[^A-Za-z0-9_.-]/g, '_');
  const outDir = path.resolve(args.out ?? '.abap/docs');
  const dir = path.join(outDir, 'interfaces', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.md`), renderMd(doc, checks), 'utf-8');
  fs.writeFileSync(path.join(dir, `${id}.html`), renderHtml(doc, checks), 'utf-8');
  fs.writeFileSync(path.join(dir, `${id}.csv`), renderCsv(doc), 'utf-8');
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ ...doc, checks }, null, 2) + '\n', 'utf-8');
  for (const e of checks.errors) console.error(`Error: ${e}`);
  for (const w of checks.warnings) console.warn(`Warning: ${w}`);
  console.log(`Interface spec ${id}: ${(doc.fields ?? []).length} field(s), ${checks.errors.length} error(s), ${checks.warnings.length} warning(s) → ${path.relative(process.cwd(), path.join(dir, `${id}.html`))}`);
  process.exit(checks.errors.length > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
