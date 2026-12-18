#!/usr/bin/env node
/**
 * ops-report — offline operations health report generator (project-ops pack).
 *
 *   node scripts/ops-report.mjs --input collect.json --out .abap/reports
 *
 * Rules: a section marked { readable: false } renders "not readable", never 0.
 * Exit codes: 0 ok · 2 bad input / period invalid. No SAP calls.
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
      console.log('usage: ops-report.mjs --input collect.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function section(state) {
  if (!state || state.readable !== true) {
    return { readable: false, reason: (state && state.reason) || 'not collected' };
  }
  return state;
}

export function buildModel(input) {
  if (!input || typeof input !== 'object') fail('collect.json must be an object');
  const from = input.period?.from;
  const to = input.period?.to;
  if (!from || !to) fail('period.from and period.to are required (YYYY-MM-DD)');
  const dFrom = new Date(`${from}T00:00:00Z`);
  const dTo = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(dFrom.getTime()) || Number.isNaN(dTo.getTime())) fail('period dates must be YYYY-MM-DD');
  if (dTo < dFrom) fail('period.to is earlier than period.from');
  const days = Math.round((dTo - dFrom) / 86400000) + 1;
  if (days > 31) fail(`period spans ${days} days; max 31 days — narrow the window first`);

  const dumps = section(input.dumps);
  const jobs = section(input.jobs);
  const updateErrors = section(input.updateErrors);
  const idocs = section(input.idocs);
  const dumpGroups = dumps.readable ? dumps.groups ?? [] : [];
  const jobItems = jobs.readable ? jobs.items ?? [] : [];
  const updateItems = updateErrors.readable ? updateErrors.items ?? [] : [];
  const idocItems = idocs.readable ? idocs.items ?? [] : [];

  const totals = {
    dumps: dumps.readable ? dumpGroups.reduce((s, g) => s + (g.count ?? 0), 0) : null,
    jobs: jobs.readable ? jobItems.reduce((s, g) => s + (g.count ?? 0), 0) : null,
    updateErrors: updateErrors.readable ? updateItems.reduce((s, g) => s + (g.count ?? 0), 0) : null,
    idocs: idocs.readable ? idocItems.reduce((s, g) => s + (g.count ?? 0), 0) : null,
  };
  const prev = input.previous ?? {};
  const delta = (key) => {
    const cur = totals[key];
    if (cur === null || typeof prev[key] !== 'number') return 'n/a';
    const d = cur - prev[key];
    return d > 0 ? `+${d}` : String(d);
  };
  const focus = new Set(input.focusPrograms ?? []);
  const escalations = [];
  if (dumps.readable) for (const g of dumpGroups) if (focus.has(g.program) || (g.count ?? 0) >= 3) escalations.push(`dump ${g.runtimeError} in ${g.program} (x${g.count})`);
  if (jobs.readable) for (const j of jobItems) escalations.push(`job ${j.name} ${j.status ?? 'abnormal'} (x${j.count ?? 1})`);
  if (idocs.readable) for (const i of idocItems) escalations.push(`IDoc ${i.messageType} status ${i.status} (x${i.count ?? 1})`);

  return {
    generatedAt: new Date().toISOString(),
    system: input.system ?? 'unknown system',
    period: { from, to, days },
    totals,
    delta: Object.fromEntries(Object.keys(totals).map((k) => [k, delta(k)])),
    sections: { dumps, jobs, updateErrors, idocs },
    dumpGroups,
    jobItems,
    updateItems,
    idocItems,
    transports: input.transports ?? [],
    escalations,
  };
}

function verdict(item) {
  return item.readable ? '' : 'NOT READABLE';
}

function renderMd(model) {
  const l = [];
  const s = model.sections;
  l.push('# SAP operations health report');
  l.push('');
  l.push(`- System: ${model.system}`);
  l.push(`- Period: ${model.period.from} → ${model.period.to} (${model.period.days} days)`);
  l.push(`- Generated: ${model.generatedAt}`);
  l.push('');
  l.push('## Executive summary');
  l.push('');
  l.push('| Area | Count | vs previous | Status |');
  l.push('|---|---|---|---|');
  const row = (name, key, state) => {
    if (!state.readable) return `| ${name} | not readable | n/a | ${state.reason} |`;
    return `| ${name} | ${model.totals[key]} | ${model.delta[key]} | ok |`;
  };
  l.push(row('ABAP dumps', 'dumps', s.dumps));
  l.push(row('Abnormal jobs', 'jobs', s.jobs));
  l.push(row('Update errors', 'updateErrors', s.updateErrors));
  l.push(row('IDoc errors', 'idocs', s.idocs));
  l.push('');
  l.push('## Dumps by runtime error / program');
  l.push('');
  if (!s.dumps.readable) l.push(`NOT READABLE — ${s.dumps.reason}`);
  else if (model.dumpGroups.length === 0) l.push('No dumps in period.');
  else {
    l.push('| Runtime error | Program | Count | Last seen |');
    l.push('|---|---|---|---|');
    for (const g of model.dumpGroups) l.push(`| ${g.runtimeError} | ${g.program} | ${g.count} | ${g.lastSeen ?? ''} |`);
  }
  l.push('');
  l.push('## Abnormal background jobs');
  l.push('');
  if (!s.jobs.readable) l.push(`NOT READABLE — ${s.jobs.reason}`);
  else if (model.jobItems.length === 0) l.push('No abnormal jobs in period.');
  else {
    l.push('| Job | Status | Count | Last run |');
    l.push('|---|---|---|---|');
    for (const j of model.jobItems) l.push(`| ${j.name} | ${j.status ?? ''} | ${j.count ?? 1} | ${j.lastRun ?? ''} |`);
  }
  l.push('');
  l.push('## Update errors');
  l.push('');
  if (!s.updateErrors.readable) l.push(`NOT READABLE — ${s.updateErrors.reason}`);
  else if (model.updateItems.length === 0) l.push('No update errors in period.');
  else {
    l.push('| Table | Count | Note |');
    l.push('|---|---|---|');
    for (const u of model.updateItems) l.push(`| ${u.table} | ${u.count ?? ''} | ${u.note ?? ''} |`);
  }
  l.push('');
  l.push('## IDoc errors');
  l.push('');
  if (!s.idocs.readable) l.push(`NOT READABLE — ${s.idocs.reason}`);
  else if (model.idocItems.length === 0) l.push('No IDoc errors in period.');
  else {
    l.push('| Message type | Status | Count |');
    l.push('|---|---|---|');
    for (const i of model.idocItems) l.push(`| ${i.messageType} | ${i.status} | ${i.count ?? 1} |`);
  }
  l.push('');
  l.push('## Related transports');
  l.push('');
  if (model.transports.length === 0) l.push('None recorded.');
  else {
    l.push('| Request | Owner | Date | Description |');
    l.push('|---|---|---|---|');
    for (const t of model.transports) l.push(`| ${t.number} | ${t.owner ?? ''} | ${t.date ?? ''} | ${(t.description ?? '').replace(/\|/g, '\\|')} |`);
  }
  l.push('');
  l.push('## Suggested escalations (inferred)');
  l.push('');
  if (model.escalations.length === 0) l.push('None.');
  else for (const e of model.escalations) l.push(`- ${e}`);
  l.push('');
  l.push('_Unreadable areas are shown as NOT READABLE, never as zero._');
  l.push('');
  return l.join('\n');
}

function renderHtml(model) {
  const md = renderMd(model);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Ops report — ${esc(model.system)} — ${esc(model.period.to)}</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:36px;color:#1f2328;background:#f6f8fa}h1{margin:0 0 6px}.meta{color:#57606a;margin-bottom:20px}.grid{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.kpi{min-width:150px;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:12px 16px}.kpi b{display:block;font-size:22px}.kpi .nr{color:#cf222e;font-size:14px}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}</style></head>
<body><h1>SAP operations health report</h1><div class="meta">${esc(model.system)} · ${esc(model.period.from)} → ${esc(model.period.to)} (${model.period.days} days) · generated ${esc(model.generatedAt)}</div>
<div class="grid">${['dumps', 'jobs', 'updateErrors', 'idocs'].map((k) => {
    const st = model.sections[k];
    const label = { dumps: 'ABAP dumps', jobs: 'Abnormal jobs', updateErrors: 'Update errors', idocs: 'IDoc errors' }[k];
    if (!st.readable) return `<div class="kpi"><span>${label}</span><span class="nr">NOT READABLE</span><small>${esc(st.reason)}</small></div>`;
    return `<div class="kpi"><span>${label}</span><b>${model.totals[k]}</b><small>vs previous ${esc(model.delta[k])}</small></div>`;
  }).join('')}</div>
<pre>${esc(md)}</pre></body></html>`;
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
  const base = `ops-report-${model.period.to}`;
  fs.writeFileSync(path.join(outDir, `${base}.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Ops report ${model.period.from} → ${model.period.to}: ${path.relative(process.cwd(), path.join(outDir, `${base}.html`))}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
