#!/usr/bin/env node
/**
 * uat — UAT/SIT scenario-set tool (project-quality pack).
 *
 *   node scripts/uat.mjs init   --out uat.json --id SD-UAT-001 --module SD [--title "..."] [--cycles 1st,2nd]
 *   node scripts/uat.mjs check  --input uat.json
 *   node scripts/uat.mjs export --input uat.json [--out .abap/reports]
 *
 * `check` exit codes: 0 ok (warnings allowed) · 1 validation errors · 2 bad input.
 * No SAP calls; purely local data validation and rendering.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function fail(msg) {
  console.error(`Error [INPUT]: ${msg}`);
  process.exit(2);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) args[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else args._.push(a);
  }
  return args;
}

const STATUSES = new Set(['pass', 'fail', 'blocked', 'not-run']);
const KINDS = new Set(['uat', 'sit']);

export function validateUat(doc) {
  const errors = [];
  const warnings = [];
  if (!doc || typeof doc !== 'object') return { errors: ['document is not an object'], warnings, summary: null };
  for (const key of ['id', 'title', 'kind', 'module', 'cycles', 'scenarios']) {
    if (doc[key] === undefined || doc[key] === null || doc[key] === '') errors.push(`missing top-level field: ${key}`);
  }
  if (doc.kind && !KINDS.has(doc.kind)) errors.push(`kind must be uat|sit (got ${doc.kind})`);
  const cycles = Array.isArray(doc.cycles) ? doc.cycles : [];
  if (!Array.isArray(doc.cycles) || cycles.length === 0) errors.push('cycles must be a non-empty array');
  if (new Set(cycles).size !== cycles.length) errors.push('cycles contains duplicates');
  const scenarios = Array.isArray(doc.scenarios) ? doc.scenarios : [];
  const seenScenario = new Set();
  const missing = [];
  const stats = { total: 0, pass: 0, fail: 0, blocked: 0, 'not-run': 0 };
  for (const sc of scenarios) {
    if (!sc.id) errors.push('scenario without id');
    if (sc.id && seenScenario.has(sc.id)) errors.push(`duplicate scenario id: ${sc.id}`);
    seenScenario.add(sc.id);
    if (!sc.name) errors.push(`scenario ${sc.id ?? '?'}: missing name`);
    const steps = Array.isArray(sc.steps) ? sc.steps : [];
    if (steps.length === 0) errors.push(`scenario ${sc.id ?? '?'}: no steps`);
    const seenNo = new Set();
    for (const st of steps) {
      const tag = `${sc.id ?? '?'}.${st.no ?? '?'}`;
      if (st.no === undefined) errors.push(`${tag}: missing step number`);
      if (seenNo.has(st.no)) errors.push(`${tag}: duplicate step number in scenario`);
      seenNo.add(st.no);
      if (!st.action) errors.push(`${tag}: missing action`);
      if (!st.expected) errors.push(`${tag}: missing expected`);
      if (st.tcode !== undefined && !/^[A-Z0-9_]{2,20}$/.test(String(st.tcode))) errors.push(`${tag}: tcode "${st.tcode}" must be uppercase letters/digits/underscore (2-20)`);
      const results = Array.isArray(st.results) ? st.results : [];
      const seenCycles = new Set();
      for (const r of results) {
        if (!cycles.includes(r.cycle)) errors.push(`${tag}: result cycle "${r.cycle}" is not in cycles`);
        if (seenCycles.has(r.cycle)) errors.push(`${tag}: duplicate result for cycle ${r.cycle}`);
        seenCycles.add(r.cycle);
        if (!STATUSES.has(r.status)) errors.push(`${tag}: invalid result status "${r.status}"`);
        if (r.status === 'fail' && !r.note && !r.defect) warnings.push(`${tag} (${r.cycle}): fail without note or defect`);
      }
      for (const cyc of cycles) {
        if (!seenCycles.has(cyc)) missing.push({ scenario: sc.id, step: st.no, cycle: cyc });
      }
      for (const r of results) {
        if (STATUSES.has(r.status) && typeof stats[r.status] === 'number') stats[r.status]++;
      }
      stats.total++;
    }
  }
  return { errors, warnings, missing, summary: stats };
}

function renderMd(doc, report) {
  const l = [];
  l.push(`# ${doc.title}`);
  l.push('');
  l.push(`- ID: ${doc.id} · Kind: ${doc.kind} · Module: ${doc.module} · Cycles: ${doc.cycles.join(', ')}`);
  l.push(`- Progress: ${report.summary.pass} pass / ${report.summary.fail} fail / ${report.summary.blocked} blocked / ${report.summary['not-run']} not-run (of ${report.summary.total} step-cycles)`);
  l.push(`- Missing results: ${report.missing.length}${report.errors.length ? ` · Validation errors: ${report.errors.length}` : ''}`);
  l.push('');
  for (const sc of doc.scenarios) {
    l.push(`## ${sc.id} — ${sc.name}${sc.owner ? ` (${sc.owner})` : ''}`);
    l.push('');
    l.push('| # | TCode | Action | Expected | Checkpoint | ' + doc.cycles.map((c) => `Result ${c}`).join(' | ') + ' |');
    l.push('|---|' + '---|'.repeat(4 + doc.cycles.length));
    for (const st of sc.steps) {
      const cells = doc.cycles.map((cyc) => {
        const r = (st.results ?? []).find((x) => x.cycle === cyc);
        if (!r) return '—';
        return `${r.status}${r.defect ? ` (${r.defect})` : ''}${r.note ? `: ${r.note}` : ''}`;
      });
      l.push(`| ${st.no} | ${st.tcode ?? ''} | ${String(st.action).replace(/\|/g, '\\|')} | ${String(st.expected).replace(/\|/g, '\\|')} | ${String(st.checkpoint ?? '').replace(/\|/g, '\\|')} | ${cells.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`);
    }
    l.push('');
  }
  if (report.errors.length) {
    l.push('## Validation errors'); l.push('');
    for (const e of report.errors) l.push(`- ${e}`);
    l.push('');
  }
  if (report.warnings.length) {
    l.push('## Warnings'); l.push('');
    for (const w of report.warnings) l.push(`- ${w}`);
    l.push('');
  }
  if (report.missing.length) {
    l.push('## Missing results'); l.push('');
    for (const m of report.missing) l.push(`- ${m.scenario}.${m.step} @ ${m.cycle}`);
    l.push('');
  }
  return l.join('\n');
}

function renderHtml(doc, report) {
  return `<!DOCTYPE html><html lang="${esc(doc.language ?? 'en')}"><head><meta charset="utf-8"><title>${esc(doc.id)} — ${esc(doc.title)}</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}</style></head>
<body><h1>${esc(doc.id)} — ${esc(doc.title)}</h1><pre>${esc(renderMd(doc, report))}</pre></body></html>`;
}

function renderCsv(doc) {
  const rows = [['scenario', 'scenario_name', 'step', 'tcode', 'action', 'expected', 'checkpoint', 'cycle', 'status', 'note', 'defect']];
  for (const sc of doc.scenarios) {
    for (const st of sc.steps) {
      const results = st.results && st.results.length ? st.results : [{ cycle: '', status: '', note: '', defect: '' }];
      for (const r of results) {
        rows.push([sc.id, sc.name, st.no, st.tcode ?? '', st.action, st.expected, st.checkpoint ?? '', r.cycle ?? '', r.status ?? '', r.note ?? '', r.defect ?? '']);
      }
    }
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

function cmdInit(args) {
  if (!args.out) fail('init requires --out <file>');
  const cycles = typeof args.cycles === 'string' && args.cycles ? args.cycles.split(',').map((s) => s.trim()).filter(Boolean) : ['1st', '2nd'];
  const doc = {
    id: args.id ?? 'UAT-001',
    title: args.title ?? 'UAT scenarios',
    kind: args.kind ?? 'uat',
    module: args.module ?? 'SD',
    language: 'en',
    cycles,
    scenarios: [
      {
        id: 'S01',
        name: 'Replace with the first business scenario',
        owner: '',
        steps: [
          { no: 1, tcode: 'VA03', action: 'Enter document number and open', expected: 'Document header and items are displayed', checkpoint: 'Document number matches input', testUser: 'UAT_USER', results: [{ cycle: cycles[0], status: 'not-run', note: '' }] },
        ],
      },
    ],
  };
  const verdict = validateUat(doc);
  if (verdict.errors.length) fail(`template invalid: ${verdict.errors.join('; ')}`);
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(path.resolve(args.out), JSON.stringify(doc, null, 2) + '\n', 'utf-8');
  console.log(`UAT scenario set created: ${path.relative(process.cwd(), path.resolve(args.out))}`);
}

function loadDoc(args) {
  if (!args.input) fail('--input <uat.json> is required');
  try {
    return JSON.parse(fs.readFileSync(path.resolve(args.input), 'utf-8'));
  } catch (err) {
    fail(`cannot read ${args.input}: ${err.message}`);
  }
}

function cmdCheck(args) {
  const doc = loadDoc(args);
  const report = validateUat(doc);
  if (report.errors.length) {
    for (const e of report.errors) console.error(`Error: ${e}`);
  }
  if (report.warnings.length) for (const w of report.warnings) console.warn(`Warning: ${w}`);
  console.log(`UAT ${doc.id ?? '?'}: ${report.errors.length} error(s), ${report.warnings.length} warning(s), ${report.missing.length} missing result(s); ${report.summary.pass} pass / ${report.summary.fail} fail / ${report.summary.blocked} blocked of ${report.summary.total}`);
  process.exit(report.errors.length > 0 ? 1 : 0);
}

function cmdExport(args) {
  const doc = loadDoc(args);
  const report = validateUat(doc);
  if (report.errors.length) {
    for (const e of report.errors) console.error(`Error: ${e}`);
    process.exit(1);
  }
  const outDir = path.resolve(typeof args.out === 'string' ? args.out : '.abap/reports');
  fs.mkdirSync(outDir, { recursive: true });
  const id = String(doc.id).replace(/[^A-Za-z0-9_.-]/g, '_');
  fs.writeFileSync(path.join(outDir, `uat-${id}.md`), renderMd(doc, report) + '\n', 'utf-8');
  fs.writeFileSync(path.join(outDir, `uat-${id}.html`), renderHtml(doc, report), 'utf-8');
  fs.writeFileSync(path.join(outDir, `uat-${id}.csv`), renderCsv(doc), 'utf-8');
  console.log(`UAT exported: ${path.relative(process.cwd(), path.join(outDir, `uat-${id}.html`))} (+ .md/.csv)`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] ?? (args.help || args.h ? 'help' : '');
  if (cmd === 'init') return cmdInit(args);
  if (cmd === 'check') return cmdCheck(args);
  if (cmd === 'export') return cmdExport(args);
  console.log('usage: uat.mjs init --out uat.json [--id ... --module ... --title ...] | check --input uat.json | export --input uat.json [--out .abap/reports]');
  process.exit(cmd === 'help' ? 0 : 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
