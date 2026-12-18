/**
 * Smoke tests for the deterministic scripts shipped in the optional packs.
 * `check-skills-drift` validates pack metadata only, so a syntax error inside
 * a script would otherwise go unnoticed until a user runs the script.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const PACKS = path.join(ROOT, 'packs');

function scripts(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.name.endsWith('.mjs')) out.push(abs);
    }
  };
  walk(PACKS);
  return out.sort();
}

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-pack-script-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore sandbox bulk-delete guard */
    }
  }
});

function run(script: string, args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

describe('pack scripts', () => {
  it('every shipped script parses (guards against syntax regressions)', () => {
    const all = scripts();
    expect(all.length).toBeGreaterThanOrEqual(11);
    for (const script of all) {
      const r = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
      expect(r.status, `${path.relative(ROOT, script)}: ${r.stderr}`).toBe(0);
    }
  });

  it('gate-receipt enforces FAIL on high findings and PASS after remediation', () => {
    const d = tmp();
    const script = path.join(PACKS, 'project-quality/skills/abap-review/scripts/gate-receipt.mjs');
    const review = {
      object: 'ZTEST_REPORT',
      checks: [
        { name: 'content', status: 'pass' },
        { name: 'syntax', status: 'pass' },
        { name: 'auth', status: 'fail', summary: 'no AUTHORITY-CHECK' },
      ],
      findings: [
        { severity: 'high', file: 'x.abap', line: 1, message: 'missing check', evidence: 'review' },
      ],
    };
    const input = path.join(d, 'review.json');
    fs.writeFileSync(input, JSON.stringify(review));
    const out = path.join(d, 'reports');
    const bad = run(script, ['--input', input, '--out', out]);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain('Gate FAIL');

    review.checks[2] = { name: 'auth', status: 'pass' };
    review.findings = [];
    fs.writeFileSync(input, JSON.stringify(review));
    const good = run(script, ['--input', input, '--out', out]);
    expect(good.status).toBe(0);
    expect(good.stdout).toContain('Gate PASS');
  });

  it('role-matrix accepts real SAP T-code characters and flags high SoD conflicts', () => {
    const d = tmp();
    const script = path.join(PACKS, 'project-pm/skills/abap-role-matrix/scripts/role-matrix.mjs');
    const roles = {
      code: 'TEST-ROLES',
      system: 'S4H / 100',
      roles: [
        {
          name: 'Z_BCV_USER',
          type: 'business',
          tcodes: [
            { tcode: '/BCV/AUTH_CHECK', f: '?', c: '?', d: '?' },
            { tcode: 'F-02', f: '?', c: '?', d: '?' },
            { tcode: 'APB_LPD_CALL_B_I_TXN', f: '?', c: '?', d: '?' },
          ],
          users: [{ userId: 'TESTUSER', from: '2026-01-01', to: '9999-12-31' }],
        },
        {
          name: 'Z_RISKY_ADMIN',
          type: 'composite',
          tcodes: [
            { tcode: 'PFCG', f: 1, c: 1, d: 1 },
            { tcode: 'SU01', f: 1, c: 0, d: 0 },
          ],
        },
      ],
    };
    const input = path.join(d, 'roles.json');
    fs.writeFileSync(input, JSON.stringify(roles));
    const out = path.join(d, 'reports');
    const r = run(script, ['--input', input, '--out', out]);
    expect(r.status).toBe(1); // autonomous admin role hits BASIS-01 (high) → contract exit 1
    const md = fs.readFileSync(path.join(out, 'TEST-ROLES-role-matrix.md'), 'utf8');
    expect(md).toContain('/BCV/AUTH_CHECK');
    expect(md).toContain('Z_RISKY_ADMIN');
    expect(md).toContain('BASIS-01');
  });

  it('uat check validates scenarios and reports a clean document', () => {
    const d = tmp();
    const script = path.join(PACKS, 'project-quality/skills/abap-uat/scripts/uat.mjs');
    const doc = {
      id: 'TEST-UAT-001',
      title: 'Test UAT',
      kind: 'uat',
      module: 'SD',
      cycles: ['1st'],
      scenarios: [
        {
          id: 'S01',
          name: 'Run report',
          steps: [
            { no: 1, tcode: 'ZTEST', action: 'execute', expected: 'ALV shown', results: [{ cycle: '1st', status: 'pass' }] },
          ],
        },
      ],
    };
    const input = path.join(d, 'uat.json');
    fs.writeFileSync(input, JSON.stringify(doc));
    const checked = run(script, ['check', '--input', input]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('0 error(s), 0 warning(s)');

    const exported = run(script, ['export', '--input', input, '--out', path.join(d, 'reports')]);
    expect(exported.status).toBe(0);
    expect(fs.existsSync(path.join(d, 'reports/uat-TEST-UAT-001.csv'))).toBe(true);
  });
});
