#!/usr/bin/env node
/**
 * gate-receipt — deterministic quality-gate receipt (project-quality pack).
 *
 *   node scripts/gate-receipt.mjs --input review.json --out .abap/reports
 *
 * Verdict rules (implemented here, not by the agent):
 *   FAIL             any check fail, or any critical/high finding, or orphan check name
 *   PASS_WITH_GAPS   required check (content, syntax) missing/skipped, or atc/unit skipped
 *   PASS             otherwise
 *
 * Exit codes: 0 PASS / PASS_WITH_GAPS · 1 FAIL · 2 invalid input.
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
      console.log('usage: gate-receipt.mjs --input review.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CHECK_STATUS = new Set(['pass', 'fail', 'skipped']);
const SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const REQUIRED_CHECKS = ['content', 'syntax'];
const BLOCKING_SEVERITIES = new Set(['critical', 'high']);

export function buildReceipt(input, now = new Date()) {
  if (!input || typeof input !== 'object') fail('review.json must be an object');
  if (!input.object) fail('"object" is required');
  const checks = Array.isArray(input.checks) ? input.checks : [];
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const unverified = Array.isArray(input.unverified) ? input.unverified : [];
  for (const c of checks) {
    if (!c || !c.name) fail('every check needs a "name"');
    if (!CHECK_STATUS.has(c.status)) fail(`check ${c.name}: status must be pass|fail|skipped (got ${c.status})`);
    if (c.status === 'fail' && !c.summary) fail(`check ${c.name}: a failing check needs a summary`);
    if (c.status === 'skipped' && !c.reason) fail(`check ${c.name}: a skipped check needs a reason`);
  }
  const seen = new Set();
  for (const c of checks) {
    if (seen.has(c.name)) fail(`duplicate check: ${c.name}`);
    seen.add(c.name);
  }
  for (const f of findings) {
    if (!f || !SEVERITIES.has(f.severity)) fail(`finding severity must be critical|high|medium|low (got ${f.severity})`);
    if (!f.message) fail('every finding needs a "message"');
    if (!f.file || !f.line) fail(`finding needs file and line evidence: ${f.message}`);
    if (!f.evidence) fail(`finding needs "evidence": ${f.message}`);
  }
  const blockingFindings = findings.filter((f) => BLOCKING_SEVERITIES.has(f.severity));
  const failedChecks = checks.filter((c) => c.status === 'fail');
  const missingRequired = REQUIRED_CHECKS.filter((name) => {
    const c = checks.find((x) => x.name === name);
    return !c || c.status === 'skipped';
  });
  const skippedOptional = checks.filter((c) => !REQUIRED_CHECKS.includes(c.name) && c.status === 'skipped');
  let verdict;
  const reasons = [];
  if (failedChecks.length > 0 || blockingFindings.length > 0) {
    verdict = 'FAIL';
    for (const c of failedChecks) reasons.push(`check ${c.name} failed: ${c.summary}`);
    for (const f of blockingFindings) reasons.push(`${f.severity} finding at ${f.file}:${f.line} — ${f.message}`);
  } else if (missingRequired.length > 0 || skippedOptional.length > 0) {
    verdict = 'PASS_WITH_GAPS';
    for (const name of missingRequired) reasons.push(`required check missing/skipped: ${name}`);
    for (const c of skippedOptional) reasons.push(`optional check skipped: ${c.name} (${c.reason})`);
  } else {
    verdict = 'PASS';
  }
  const counts = Object.fromEntries([...SEVERITIES].map((s) => [s, findings.filter((f) => f.severity === s).length]));
  return {
    generatedAt: now.toISOString(),
    object: input.object,
    type: input.type ?? null,
    files: Array.isArray(input.files) ? input.files : [],
    scope: input.scope ?? null,
    verdict,
    reasons,
    counts: { checks: checks.length, findings: findings.length, ...counts, unverified: unverified.length },
    checks,
    findings,
    unverified,
    decisions: Array.isArray(input.decisions) ? input.decisions : [],
  };
}

function renderMd(r) {
  const l = [];
  l.push(`# Quality gate receipt — ${r.object}`);
  l.push('');
  l.push(`- Verdict: **${r.verdict}**`);
  l.push(`- Generated: ${r.generatedAt}`);
  l.push(`- Files: ${r.files.length ? r.files.join(', ') : 'n/a'}`);
  if (r.scope?.acceptance) l.push(`- Acceptance (decided before checks): ${r.scope.acceptance}`);
  l.push('');
  if (r.reasons.length) {
    l.push('## Why this verdict');
    l.push('');
    for (const x of r.reasons) l.push(`- ${x}`);
    l.push('');
  }
  l.push('## Checks');
  l.push('');
  l.push('| Check | Status | Detail |');
  l.push('|---|---|---|');
  for (const c of r.checks) l.push(`| ${c.name} | ${c.status} | ${c.summary ?? c.reason ?? ''} |`);
  l.push('');
  l.push('## Findings');
  l.push('');
  l.push(`Totals: ${r.counts.critical} critical · ${r.counts.high} high · ${r.counts.medium} medium · ${r.counts.low} low · ${r.counts.unverified} unverified`);
  l.push('');
  if (r.findings.length) {
    l.push('| Severity | Location | Rule | Message | Evidence |');
    l.push('|---|---|---|---|---|');
    for (const f of r.findings) {
      l.push(`| ${f.severity} | ${f.file}:${f.line} | ${f.rule ?? ''} | ${String(f.message).replace(/\|/g, '\\|')} | ${String(f.evidence).replace(/\|/g, '\\|')} |`);
    }
  } else l.push('No findings.');
  l.push('');
  if (r.unverified.length) {
    l.push('## Unverified (not counted)');
    l.push('');
    for (const u of r.unverified) l.push(`- ${typeof u === 'string' ? u : `${u.message ?? JSON.stringify(u)}`}`);
    l.push('');
  }
  if (r.decisions.length) {
    l.push('## Decisions & assumptions');
    l.push('');
    for (const d of r.decisions) l.push(`- ${d}`);
    l.push('');
  }
  return l.join('\n');
}

function renderHtml(r) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Gate receipt — ${esc(r.object)}</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}h1{margin:0 0 12px}.verdict{display:inline-block;padding:4px 12px;border-radius:14px;font-weight:600}.PASS{background:#dafbe1;color:#1a7f37}.PASS_WITH_GAPS{background:#fff8c5;color:#9a6700}.FAIL{background:#ffebe9;color:#cf222e}</style></head>
<body><h1>Quality gate receipt — ${esc(r.object)}</h1><div class="verdict ${esc(r.verdict)}">${esc(r.verdict)}</div><pre>${esc(renderMd(r))}</pre></body></html>`;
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
  const receipt = buildReceipt(input);
  const outDir = path.resolve(args.out ?? '.abap/reports');
  fs.mkdirSync(outDir, { recursive: true });
  const safeObj = receipt.object.replace(/[^A-Za-z0-9_.-]/g, '_');
  const stamp = receipt.generatedAt.replace(/[:.]/g, '-');
  const base = `gate-${safeObj}-${stamp}`;
  fs.writeFileSync(path.join(outDir, `${base}.json`), JSON.stringify(receipt, null, 2) + '\n', 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.md`), renderMd(receipt), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${base}.html`), renderHtml(receipt), 'utf-8');
  console.log(`Gate ${receipt.verdict}: ${receipt.object} → ${path.relative(process.cwd(), path.join(outDir, `${base}.md`))}`);
  process.exit(receipt.verdict === 'FAIL' ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
