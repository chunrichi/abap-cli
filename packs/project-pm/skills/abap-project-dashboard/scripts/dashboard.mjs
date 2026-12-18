#!/usr/bin/env node
/**
 * dashboard — offline project dashboard / weekly status renderer (project-pm pack).
 *
 *   node scripts/dashboard.mjs --input project.json --out .abap/reports
 *
 * Exit codes: 0 ok · 2 invalid input. No SAP calls.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const STAGES = ['req', 'fs', 'ts', 'build', 'unit-test', 'fut', 'sit', 'done'];
const MILESTONES = new Set(['planned', 'done', 'at-risk', 'late']);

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
      console.log('usage: dashboard.mjs --input project.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');

export function buildModel(input, today = new Date()) {
  if (!input || typeof input !== 'object') fail('project.json must be an object');
  for (const key of ['code', 'name', 'startDate', 'endDate']) {
    if (!input[key]) fail(`"${key}" is required`);
  }
  const milestones = Array.isArray(input.milestones) ? input.milestones : [];
  for (const m of milestones) {
    if (!m.id || !m.name) fail('every milestone needs id and name');
    if (!MILESTONES.has(m.status)) fail(`milestone ${m.id}: status must be planned|done|at-risk|late (got ${m.status})`);
  }
  const wricef = Array.isArray(input.wricef) ? input.wricef : [];
  for (const w of wricef) {
    if (!w.id || !w.title) fail('every WRICEF item needs id and title');
    if (!STAGES.includes(w.stage)) fail(`WRICEF ${w.id}: stage must be one of ${STAGES.join('|')} (got ${w.stage})`);
  }
  const team = Array.isArray(input.team) ? input.team : [];
  const risks = Array.isArray(input.risks) ? input.risks : [];
  const actuals = input.actuals ?? null;
  const asOf = actuals?.asOf ? new Date(`${actuals.asOf}T00:00:00Z`) : null;
  const refDate = asOf && !Number.isNaN(asOf.getTime()) ? asOf : today;

  const done = wricef.filter((w) => w.stage === 'done').length;
  const progress = wricef.length ? Math.round((done / wricef.length) * 100) : 0;
  const unassigned = wricef.filter((w) => w.stage !== 'done' && (!w.ownerDev || !w.ownerFn)).map((w) => w.id);
  const redMilestones = milestones.filter((m) => m.status === 'at-risk' || m.status === 'late');
  const overdueDone = milestones.filter((m) => m.status === 'planned' && m.date && new Date(`${m.date}T00:00:00Z`) < refDate).map((m) => m.id);
  const handoverQueue = team
    .filter((t) => t.to && new Date(`${t.to}T00:00:00Z`) < refDate && wricef.some((w) => w.stage !== 'done'))
    .map((t) => `${t.name} (ended ${t.to})`);
  const openRisks = risks.filter((r) => r.status === 'open');
  const staleDays = asOf && !Number.isNaN(asOf.getTime()) ? Math.round((today - asOf) / 86400000) : null;

  const alerts = [];
  for (const m of redMilestones) alerts.push(`milestone ${m.id} ${m.name} is ${m.status}`);
  for (const id of overdueDone) alerts.push(`milestone ${id} is planned but its date has passed`);
  for (const id of unassigned) alerts.push(`WRICEF ${id} misses a functional or development owner`);
  for (const h of handoverQueue) alerts.push(`team member handed over past their end date: ${h}`);
  if (actuals) {
    if ((actuals.transports?.open ?? 0) > 0) alerts.push(`open transports: ${actuals.transports.open}`);
    if ((actuals.inactiveObjects ?? 0) > 0) alerts.push(`inactive objects: ${actuals.inactiveObjects}`);
    if ((actuals.dumps?.count ?? 0) > 0) alerts.push(`dumps in period: ${actuals.dumps.count}${actuals.dumps.top ? ` (top: ${actuals.dumps.top})` : ''}`);
    if (staleDays !== null && staleDays > 7) alerts.push(`actuals are stale (${staleDays} days old)`);
  } else {
    alerts.push('system actuals not collected');
  }
  for (const r of openRisks.filter((r) => r.severity === 'high')) alerts.push(`open high risk: ${r.id} ${r.title}`);

  return {
    generatedAt: today.toISOString(),
    code: input.code,
    name: input.name,
    type: input.type ?? 'implementation',
    startDate: input.startDate,
    endDate: input.endDate,
    modules: input.modules ?? [],
    team,
    milestones,
    wricef,
    risks,
    actuals,
    asOf: input.actuals?.asOf ?? null,
    staleDays,
    progress: { percent: progress, done, total: wricef.length },
    stageCounts: Object.fromEntries(STAGES.map((s) => [s, wricef.filter((w) => w.stage === s).length])),
    alerts,
  };
}

function renderMd(m) {
  const l = [];
  l.push(`# ${m.name} (${m.code})`);
  l.push('');
  l.push(`- Type: ${m.type} · Period: ${m.startDate} → ${m.endDate} · Modules: ${m.modules.join(', ') || 'n/a'}`);
  l.push(`- Progress: ${m.progress.done}/${m.progress.total} WRICEF done (${m.progress.percent}%)`);
  l.push(`- Actuals as of: ${m.asOf ?? 'not collected'}${m.staleDays !== null && m.staleDays > 7 ? ` (STALE ${m.staleDays}d)` : ''}`);
  l.push('');
  l.push('## Attention needed');
  l.push('');
  if (m.alerts.length) for (const a of m.alerts) l.push(`- ${a}`);
  else l.push('No blocking items.');
  l.push('');
  l.push('## Milestones');
  l.push('');
  l.push('| ID | Milestone | Date | Status | Owner |');
  l.push('|---|---|---|---|---|');
  for (const x of m.milestones) l.push(`| ${x.id} | ${mdCell(x.name)} | ${x.date} | ${x.status} | ${mdCell(x.owner)} |`);
  l.push('');
  l.push('## WRICEF');
  l.push('');
  l.push('| ID | Module | Title | Stage | Fn owner | Dev owner | Transport |');
  l.push('|---|---|---|---|---|---|---|');
  for (const w of m.wricef) l.push(`| ${w.id} | ${w.module ?? ''} | ${mdCell(w.title)} | ${w.stage} | ${mdCell(w.ownerFn ?? '')} | ${mdCell(w.ownerDev ?? '')} | ${w.transport ?? ''} |`);
  l.push('');
  l.push('## Risks');
  l.push('');
  if (m.risks.length === 0) l.push('None recorded.');
  else {
    l.push('| ID | Risk | Severity | Owner | Status |');
    l.push('|---|---|---|---|---|');
    for (const r of m.risks) l.push(`| ${r.id} | ${mdCell(r.title)} | ${r.severity} | ${mdCell(r.owner ?? '')} | ${r.status} |`);
  }
  l.push('');
  l.push('## System actuals (read-only)');
  l.push('');
  if (!m.actuals) l.push('not collected');
  else {
    l.push(`- Transports: ${m.actuals.transports?.released ?? 0} released, ${m.actuals.transports?.open ?? 0} open`);
    l.push(`- Package objects: ${m.actuals.packageObjects ?? 'n/a'} · Inactive objects: ${m.actuals.inactiveObjects ?? 'n/a'}`);
    l.push(`- Dumps: ${m.actuals.dumps?.count ?? 0}${m.actuals.dumps?.top ? ` (top: ${m.actuals.dumps.top})` : ''}`);
    l.push('');
    l.push('_Actuals are facts read from SAP; plan values are PM-maintained and take precedence when they differ._');
  }
  l.push('');
  return l.join('\n');
}

function renderStatus(m) {
  const l = [];
  l.push(`# Weekly status — ${m.code} (as of ${m.asOf ?? new Date().toISOString().slice(0, 10)})`);
  l.push('');
  l.push(`Progress: ${m.progress.done}/${m.progress.total} WRICEF done (${m.progress.percent}%).`);
  l.push('');
  l.push('Needs attention:');
  if (m.alerts.length === 0) l.push('- none');
  else for (const a of m.alerts) l.push(`- ${a}`);
  l.push('');
  l.push('Next:');
  const open = m.wricef.filter((w) => w.stage !== 'done');
  if (open.length === 0) l.push('- all WRICEF items done; move to release readiness');
  else for (const w of open.slice(0, 8)) l.push(`- ${w.id} ${w.title}: ${w.stage} (dev ${w.ownerDev || 'unassigned'})`);
  l.push('');
  return l.join('\n');
}

function renderHtml(m) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.code)} — ${esc(m.name)}</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}h1{margin:0 0 6px}</style></head>
<body><h1>${esc(m.code)} — ${esc(m.name)}</h1><pre>${esc(renderMd(m))}</pre></body></html>`;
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
  const code = String(model.code).replace(/[^A-Za-z0-9_.-]/g, '_');
  fs.writeFileSync(path.join(outDir, `${code}-dashboard.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-dashboard.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-status-${model.asOf ?? 'na'}.md`), renderStatus(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-dashboard.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Dashboard ${model.code}: ${model.progress.done}/${model.progress.total} done, ${model.alerts.length} alert(s) → ${path.relative(process.cwd(), path.join(outDir, `${code}-dashboard.html`))}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
