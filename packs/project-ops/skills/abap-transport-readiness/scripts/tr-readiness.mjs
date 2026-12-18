#!/usr/bin/env node
/**
 * tr-readiness — offline transport readiness report generator (project-ops pack).
 *
 *   node scripts/tr-readiness.mjs --input collect.json --out .abap/reports
 *
 * Exit codes: 0 all ready · 1 at least one check/blocked · 2 bad input.
 * No SAP calls, no network.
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
      console.log('usage: tr-readiness.mjs --input collect.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mdCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');

export function evaluateRequest(req) {
  const reasons = [];
  let verdict = 'ready';
  const bump = (level, reason) => {
    reasons.push({ level, reason });
    if (level === 'blocked') verdict = 'blocked';
    else if (level === 'check' && verdict !== 'blocked') verdict = 'check';
  };
  const ownerSet = new Set([req.owner, ...(req.tasks ?? []).map((t) => t.owner)].filter(Boolean));
  const objects = req.objects ?? [];
  for (const obj of objects) {
    const label = `${obj.type ?? '?'} ${obj.name ?? '?'}`;
    if (obj.inactive === true) bump('blocked', `${label} is inactive`);
    if (obj.lockedBy) {
      if (ownerSet.has(obj.lockedBy)) bump('check', `${label} locked by request owner ${obj.lockedBy} — confirm release will unlock`);
      else bump('blocked', `${label} is locked by ${obj.lockedBy}`);
    }
    if (obj.hasUnreleasedDependency === true) bump('blocked', `${label} depends on an unreleased object${obj.dependency ? ` (${obj.dependency})` : ''}`);
    if (obj.inOtherOpenRequest) bump('check', `${label} is also recorded in open request ${obj.inOtherOpenRequest} (import order risk)`);
    if (typeof obj.package === 'string' && obj.package.startsWith('$')) bump('check', `${label} lives in local package ${obj.package} (no transport needed?)`);
  }
  const target = req.target ?? {};
  if (target.checked === true) {
    for (const objName of target.diverged ?? []) bump('check', `target already modified: ${objName}`);
    for (const objName of target.missingInTarget ?? []) bump('check', `missing in target: ${objName}`);
    for (const objName of target.olderThanTarget ?? []) bump('check', `target has a newer version: ${objName}`);
  } else {
    reasons.push({ level: 'note', reason: 'target compare: not checked' });
  }
  if (verdict === 'ready' && reasons.some((r) => r.level === 'check')) verdict = 'check';
  const risk = verdict === 'blocked' ? 'H' : verdict === 'check' ? 'M' : 'L';
  return { number: req.number, description: req.description ?? '', owner: req.owner ?? '', verdict, risk, reasons, objects, openTasks: (req.tasks ?? []).filter((t) => t.status === 'D').map((t) => t.number) };
}

export function buildModel(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.requests) || input.requests.length === 0) {
    fail('collect.json must contain a non-empty "requests" array');
  }
  for (const req of input.requests) {
    if (!req || typeof req.number !== 'string' || !req.number) fail('every request needs a "number"');
  }
  const results = input.requests.map(evaluateRequest);
  const summary = {
    total: results.length,
    ready: results.filter((r) => r.verdict === 'ready').length,
    check: results.filter((r) => r.verdict === 'check').length,
    blocked: results.filter((r) => r.verdict === 'blocked').length,
  };
  return { generatedAt: input.generatedAt ?? new Date().toISOString(), system: input.system ?? 'unknown system', summary, results };
}

function renderMd(model) {
  const l = [];
  l.push('# Transport readiness (source side)');
  l.push('');
  l.push(`- System: ${model.system}`);
  l.push(`- Generated: ${model.generatedAt}`);
  l.push(`- Verdicts: ${model.summary.ready} ready / ${model.summary.check} check / ${model.summary.blocked} blocked (of ${model.summary.total})`);
  l.push('');
  l.push('## Summary');
  l.push('');
  l.push('| Request | Owner | Verdict | CAB risk | Description |');
  l.push('|---|---|---|---|---|');
  for (const r of model.results) l.push(`| ${mdCell(r.number)} | ${mdCell(r.owner)} | ${r.verdict} | ${r.risk} | ${mdCell(r.description)} |`);
  l.push('');
  for (const r of model.results) {
    l.push(`## ${r.number} — ${r.verdict.toUpperCase()} (risk ${r.risk})`);
    l.push('');
    if (r.description) l.push(`- Description: ${r.description}`);
    l.push(`- Open tasks: ${r.openTasks.length ? r.openTasks.join(', ') : 'none'}`);
    l.push('');
    l.push('Findings:');
    for (const reason of r.reasons) l.push(`- [${reason.level}] ${reason.reason}`);
    if (r.objects.length) {
      l.push('');
      l.push('| Type | Object | Package | Inactive | LockedBy | OtherOpenRequest |');
      l.push('|---|---|---|---|---|---|');
      for (const o of r.objects) l.push(`| ${mdCell(o.type)} | ${mdCell(o.name)} | ${mdCell(o.package)} | ${o.inactive === true} | ${mdCell(o.lockedBy ?? '')} | ${mdCell(o.inOtherOpenRequest ?? '')} |`);
    }
    l.push('');
  }
  l.push('## CAB change note (facts only)');
  l.push('');
  l.push('| Request | Objects | Risk | Rollback fact |');
  l.push('|---|---|---|---|');
  for (const r of model.results) {
    l.push(`| ${mdCell(r.number)} | ${mdCell(r.objects.map((o) => `${o.type} ${o.name}`).join(', '))} | ${r.risk} | ${r.risk === 'L' ? 'source objects only; import order not restricted' : 'verify findings before import; rollback = revert from source system / previous transport'} |`);
  }
  l.push('');
  return l.join('\n');
}

function renderHtml(model) {
  const md = renderMd(model);
  const rows = model.results
    .map((r) => {
      const cls = r.verdict;
      const findings = r.reasons.map((x) => `<li class="${esc(x.level)}">[${esc(x.level)}] ${esc(x.reason)}</li>`).join('');
      return `<section class="card ${cls}"><h2>${esc(r.number)} <span class="badge ${cls}">${esc(r.verdict)}</span><small>risk ${esc(r.risk)}</small></h2><p>${esc(r.description)}</p><ul>${findings}</ul><p class="muted">Open tasks: ${esc(r.openTasks.join(', ') || 'none')}</p></section>`;
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Transport readiness — ${esc(model.system)}</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;color:#1f2328;background:#f6f8fa}h1{margin:0 0 8px}.meta{color:#57606a;margin-bottom:24px}.summary{display:flex;gap:12px;margin:16px 0}.stat{padding:12px 18px;border-radius:8px;background:#fff;border:1px solid #d0d7de}.stat b{font-size:22px;display:block}.card{background:#fff;border:1px solid #d0d7de;border-left:5px solid #9a6700;border-radius:8px;padding:16px 20px;margin:14px 0}.card.ready{border-left-color:#1a7f37}.card.blocked{border-left-color:#cf222e}.badge{padding:2px 8px;border-radius:12px;font-size:12px;background:#ddf4ff;color:#0969da}.badge.blocked{background:#ffebe9;color:#cf222e}.badge.ready{background:#dafbe1;color:#1a7f37}li.blocked{color:#cf222e}li.check{color:#9a6700}li.note{color:#57606a}.muted{color:#57606a}pre{white-space:pre-wrap;background:#f6f8fa;padding:12px;border-radius:6px}</style></head>
<body><h1>Transport readiness — source side</h1><div class="meta">System: ${esc(model.system)} · Generated: ${esc(model.generatedAt)}</div>
<div class="summary"><div class="stat"><b>${model.summary.total}</b>requests</div><div class="stat"><b>${model.summary.ready}</b>ready</div><div class="stat"><b>${model.summary.check}</b>check</div><div class="stat"><b>${model.summary.blocked}</b>blocked</div></div>
${rows}
<h2>Markdown view</h2><pre>${esc(md)}</pre></body></html>`;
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
  fs.writeFileSync(path.join(outDir, 'tr-check.md'), renderMd(model) + '\n', 'utf-8');
  fs.writeFileSync(path.join(outDir, 'tr-check.html'), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, 'tr-check.json'), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  console.log(`Transport readiness: ${model.summary.ready} ready / ${model.summary.check} check / ${model.summary.blocked} blocked → ${path.relative(process.cwd(), path.join(outDir, 'tr-check.html'))}`);
  process.exit(model.summary.check + model.summary.blocked === 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
