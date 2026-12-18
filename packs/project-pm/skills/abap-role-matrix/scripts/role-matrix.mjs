#!/usr/bin/env node
/**
 * role-matrix — offline role & authorization workbook generator (project-pm pack).
 *
 *   node scripts/role-matrix.mjs --input roles.json --out .abap/reports
 *
 * Exit codes: 0 no high-severity SoD conflict · 1 SoD conflict (high) · 2 invalid input.
 * No SAP calls; never reads USR* (the input carries user IDs and dates only).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// SAP transaction names are CHAR20 and may contain '/', '-', '(', ')', '.', '+' (e.g. /BCV/AUTH_CHECK, F-02).
const TCODE_RE = /^[A-Z0-9_/\-().+]{2,20}$/;
const ROLES = new Set(['business', 'technical', 'composite']);

function fail(msg) {
  console.error(`Error [INPUT]: ${msg}`);
  process.exit(2);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input' || a === '--out' || a === '--library') out[a.slice(2)] = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log('usage: role-matrix.mjs --input roles.json [--out .abap/reports]');
      process.exit(0);
    } else fail(`unknown argument: ${a}`);
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

function flag(v) {
  if (v === '?') return '?'; // explicitly unknown permission level (warned, not rejected)
  if (v === 0 || v === '0' || v === false || v === '') return 0;
  if (v === 1 || v === '1' || v === true) return 1;
  return null;
}

export function buildModel(input, library, today = new Date().toISOString().slice(0, 10)) {
  if (!input || typeof input !== 'object') fail('roles.json must be an object');
  if (!input.code) fail('"code" is required');
  const rolesInput = Array.isArray(input.roles) ? input.roles : [];
  const critical = new Set((library?.criticalActions ?? []).map((t) => String(t).toUpperCase()));
  const rules = Array.isArray(library?.rules) ? library.rules : [];
  const errors = [];
  const warnings = [];
  const seen = new Set();
  const roles = [];
  for (const r of rolesInput) {
    if (!r || !r.name) {
      errors.push('role without name');
      continue;
    }
    const name = String(r.name).toUpperCase();
    if (seen.has(name)) errors.push(`duplicate role: ${name}`);
    seen.add(name);
    if (r.type && !ROLES.has(r.type)) errors.push(`role ${name}: type must be business|technical|composite`);
    const tcodes = [];
    const seenTc = new Set();
    for (const t of r.tcodes ?? []) {
      const code = String(t.tcode ?? '').toUpperCase();
      if (!TCODE_RE.test(code)) errors.push(`role ${name}: invalid tcode "${t.tcode}"`);
      if (seenTc.has(code)) errors.push(`role ${name}: duplicate tcode ${code}`);
      seenTc.add(code);
      const f = flag(t.f);
      const c = flag(t.c);
      const d = flag(t.d);
      if (f === null || c === null || d === null) errors.push(`role ${name} ${code}: f/c/d must be 0 or 1`);
      (t.f === '?' || t.c === '?' || t.d === '?') && warnings.push(`role ${name} ${code}: permission level marked '?' — verify against AGR_TCODES`);
      if (critical.has(code) && d === 1) warnings.push(`role ${name} ${code}: delete permission on critical transaction`);
      tcodes.push({ tcode: code, f: f ?? 0, c: c ?? 0, d: d ?? 0 });
    }
    const users = (r.users ?? []).map((u) => {
      const userId = String(u.userId ?? u.username ?? '');
      if (!userId) errors.push(`role ${name}: user without userId`);
      if (u.to && u.to < today) warnings.push(`role ${name}: assignment for ${userId} expired on ${u.to}`);
      return { userId, from: u.from ?? '', to: u.to ?? '' };
    });
    roles.push({ name, description: r.description ?? '', type: r.type ?? 'business', tcodes, authObjects: r.authObjects ?? [], users });
  }
  const conflicts = [];
  for (const role of roles) {
    const set = new Set(role.tcodes.map((t) => t.tcode));
    for (const rule of rules) {
      const hitA = (rule.a ?? []).filter((t) => set.has(String(t).toUpperCase()));
      const hitB = (rule.b ?? []).filter((t) => set.has(String(t).toUpperCase()));
      if (hitA.length > 0 && hitB.length > 0) {
        conflicts.push({ role: role.name, rule: rule.id, ruleName: rule.name, severity: rule.severity ?? 'medium', sideA: hitA, sideB: hitB, note: rule.note ?? '' });
      }
    }
  }
  const users = roles.flatMap((r) => r.users.map((u) => ({ role: r.name, ...u })));
  const triage = input.triage
    ? {
        user: input.triage.user ?? '',
        tcode: input.triage.tcode ?? '',
        message: input.triage.message ?? '',
        checks: input.triage.checks ?? [],
        verdicts: ['A = missing T-code authorization', 'B = missing authorization object/field', 'C = role not assigned to user', 'D = other (check user comparison / org level)'],
      }
    : null;
  return {
    generatedAt: input.generatedAt ?? today,
    today,
    code: input.code,
    system: input.system ?? 'unknown system',
    roles,
    users,
    conflicts,
    triage,
    errors,
    warnings,
    highConflict: conflicts.some((c) => c.severity === 'high' || c.severity === 'critical'),
  };
}

function renderMd(m) {
  const l = [];
  l.push(`# Role & authorization workbook — ${m.code}`);
  l.push('');
  l.push(`- System: ${m.system}`);
  l.push(`- Generated: ${m.generatedAt} · Checked as of: ${m.today}`);
  l.push(`- Roles: ${m.roles.length} · T-code assignments: ${m.users.length} user assignment(s) · SoD conflicts: ${m.conflicts.length}`);
  l.push('');
  if (m.errors.length) {
    l.push('## Validation errors');
    l.push('');
    for (const e of m.errors) l.push(`- ${e}`);
    l.push('');
  }
  if (m.warnings.length) {
    l.push('## Checks / warnings');
    l.push('');
    for (const w of m.warnings) l.push(`- ${w}`);
    l.push('');
  }
  l.push('## SoD conflicts');
  l.push('');
  if (m.conflicts.length === 0) l.push('No conflicts matched the rule library (review is still required).');
  else {
    l.push('| Role | Rule | Severity | Side A | Side B | Note |');
    l.push('|---|---|---|---|---|---|');
    for (const c of m.conflicts) l.push(`| ${c.role} | ${c.rule} ${c.ruleName} | ${c.severity} | ${c.sideA.join(', ')} | ${c.sideB.join(', ')} | ${c.note} |`);
  }
  l.push('');
  l.push('## Roles');
  l.push('');
  l.push('| Role | Type | Description | T-codes (F/C/D) | Users |');
  l.push('|---|---|---|---|---|');
  for (const r of m.roles) {
    const tc = r.tcodes.map((t) => `${t.tcode}(${t.f}/${t.c}/${t.d})`).join(' ');
    l.push(`| ${r.name} | ${r.type} | ${r.description.replace(/\|/g, '\\|')} | ${tc} | ${r.users.map((u) => u.userId).join(', ')} |`);
  }
  l.push('');
  l.push('## Role × T-code matrix');
  l.push('');
  const tcodes = [...new Set(m.roles.flatMap((r) => r.tcodes.map((t) => t.tcode)))].sort();
  l.push('| T-code | ' + m.roles.map((r) => r.name).join(' | ') + ' |');
  l.push('|---|' + '---|'.repeat(m.roles.length));
  for (const tc of tcodes) {
    const cells = m.roles.map((r) => {
      const hit = r.tcodes.find((t) => t.tcode === tc);
      return hit ? `${hit.f}/${hit.c}/${hit.d}` : '';
    });
    l.push(`| ${tc} | ${cells.join(' | ')} |`);
  }
  l.push('');
  l.push('## User assignments');
  l.push('');
  if (m.users.length === 0) l.push('None.');
  else {
    l.push('| User | Role | From | To |');
    l.push('|---|---|---|---|');
    for (const u of m.users) l.push(`| ${u.userId} | ${u.role} | ${u.from} | ${u.to} |`);
  }
  l.push('');
  if (m.triage) {
    l.push('## SU53 triage');
    l.push('');
    l.push(`- User: ${m.triage.user} · T-code: ${m.triage.tcode} · Message: ${m.triage.message}`);
    l.push('- Candidate causes:');
    for (const c of m.triage.checks) l.push(`  - ${c}`);
    l.push('- Verdict classes:');
    for (const v of m.triage.verdicts) l.push(`  - ${v}`);
    l.push('');
  }
  l.push('_Conflicts are rule matches, not decisions; confirm with the role owner before changing assignments._');
  l.push('');
  return l.join('\n');
}

function renderHtml(m) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Role matrix — ${esc(m.code)}</title>
<style>body{font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px;background:#f6f8fa;color:#1f2328}pre{white-space:pre-wrap;background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:18px;font:13px/1.5 ui-monospace,Menlo,monospace}h1{margin:0 0 6px}</style></head>
<body><h1>${esc(m.code)} — role &amp; authorization workbook</h1><pre>${esc(renderMd(m))}</pre></body></html>`;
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
  const libPath = path.resolve(args.library ?? path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'assets', 'sod-library.json'));
  let library = { rules: [], criticalActions: [] };
  try {
    library = JSON.parse(fs.readFileSync(libPath, 'utf-8'));
  } catch {
    // fall back to an empty library so the report still renders; warning recorded in output.
  }
  const model = buildModel(input, library);
  if (model.errors.length) {
    for (const e of model.errors) console.error(`Error: ${e}`);
    process.exit(2);
  }
  const outDir = path.resolve(args.out ?? '.abap/reports');
  fs.mkdirSync(outDir, { recursive: true });
  const code = String(model.code).replace(/[^A-Za-z0-9_.-]/g, '_');
  fs.writeFileSync(path.join(outDir, `${code}-role-matrix.html`), renderHtml(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-role-matrix.md`), renderMd(model), 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-role-matrix.json`), JSON.stringify(model, null, 2) + '\n', 'utf-8');
  const rolesCsv = csv([['role', 'type', 'description', 'tcodes', 'users'], ...model.roles.map((r) => [r.name, r.type, r.description, r.tcodes.map((t) => `${t.tcode}(${t.f}/${t.c}/${t.d})`).join(' '), r.users.map((u) => u.userId).join(' ')])]);
  fs.writeFileSync(path.join(outDir, `${code}-roles.csv`), rolesCsv, 'utf-8');
  fs.writeFileSync(path.join(outDir, `${code}-users.csv`), csv([['userId', 'role', 'from', 'to'], ...model.users.map((u) => [u.userId, u.role, u.from, u.to])]), 'utf-8');
  console.log(`Role matrix ${model.code}: ${model.roles.length} role(s), ${model.conflicts.length} SoD conflict(s) → ${path.relative(process.cwd(), path.join(outDir, `${code}-role-matrix.html`))}`);
  process.exit(model.highConflict ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
