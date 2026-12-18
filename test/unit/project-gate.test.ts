/** `abap project gate` flow — verdict, strictness, target lookup, receipts. */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildGateModel,
  renderGateHuman,
  renderGateMarkdown,
  resolveGateTarget,
  runProjectGate,
  type GateDeps,
  type GateStage,
  type GateTarget,
} from '../../src/abap_cli/flows/project/gate.js';
import { resolveFile } from '../../src/abap_cli/formats/file-resolver.js';
import { CliError } from '../../src/abap_cli/output/json.js';

const tmpDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-gate-'));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function targetFor(dir: string, name = 'zcl_demo.clas.abap'): GateTarget {
  const file = path.join(dir, name);
  fs.writeFileSync(file, 'CLASS zcl_demo DEFINITION PUBLIC. ENDCLASS.\n');
  const resolved = resolveFile(file);
  return { objectName: resolved.objectName, objectType: resolved.objectType, file, resolved };
}

function stubDeps(dir: string, stages: Partial<Record<'content' | 'syntax' | 'atc' | 'unit', GateStage>> = {}): GateDeps {
  return {
    cwd: dir,
    now: () => new Date('2026-12-18T22:00:00.000Z'),
    resolveTarget: async () => targetFor(dir),
    checkStage: async (_target, mode) =>
      stages[mode] ?? { id: mode, status: 'pass', summary: 'no findings' },
    unitStage: async () => stages.unit ?? { id: 'unit', status: 'pass', summary: '1 class(es), 2 method(s), 2 passed' },
  };
}

describe('project gate verdicts', () => {
  it('PASS only when content, syntax, ATC and unit all pass', async () => {
    const dir = tmp();
    const out = await runProjectGate('ZCL_DEMO', { variant: 'Z_ATC_VAR' }, stubDeps(dir));
    expect(out.model.verdict).toBe('PASS');
    expect(out.model.stages.map((s) => `${s.id}:${s.status}`)).toEqual(['content:pass', 'syntax:pass', 'atc:pass', 'unit:pass']);
    expect(out.model.blockingFindings).toBe(0);
    expect(fs.existsSync(path.join(dir, out.receipt.json))).toBe(true);
    expect(fs.existsSync(path.join(dir, out.receipt.markdown))).toBe(true);
    expect(out.receipt.json).toMatch(/^\.abap\/reports\/gate-ZCL_DEMO-.*\.json$/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, out.receipt.json), 'utf-8')) as { verdict: string; stages: GateStage[] };
    expect(saved.verdict).toBe('PASS');
    expect(saved.stages).toHaveLength(4);
  });

  it('PASS_WITH_GAPS when ATC variant is omitted; --skip-unit adds a unit gap', async () => {
    const dir = tmp();
    const out = await runProjectGate('ZCL_DEMO', { skipUnit: true }, stubDeps(dir));
    expect(out.model.verdict).toBe('PASS_WITH_GAPS');
    const byId = Object.fromEntries(out.model.stages.map((s) => [s.id, s]));
    expect(byId.atc).toMatchObject({ status: 'gap', reason: 'no-atc-variant' });
    expect(byId.unit).toMatchObject({ status: 'gap', reason: 'skipped' });
    expect(out.human).toContain('PASS_WITH_GAPS');
    expect(out.human).toContain('atc: gap [no-atc-variant]');
  });

  it('PASS_WITH_GAPS when ABAP Unit finds no test classes', async () => {
    const dir = tmp();
    const out = await runProjectGate(
      'ZCL_DEMO',
      { variant: 'V' },
      stubDeps(dir, { unit: { id: 'unit', status: 'gap', reason: 'no-test-classes', summary: 'no ABAP Unit test classes found' } }),
    );
    expect(out.model.verdict).toBe('PASS_WITH_GAPS');
  });

  it('FAIL on blocking issues and records findings in receipts', async () => {
    const dir = tmp();
    const issues = [
      { file: 'src/zcl_demo.clas.abap', line: 12, severity: 'error' as const, code: 'SOME_CHECK', message: 'broken thing' },
      { file: 'src/zcl_demo.clas.abap', line: 0, severity: 'warning' as const, code: 'WARN', message: 'mild' },
    ];
    const out = await runProjectGate('ZCL_DEMO', {}, stubDeps(dir, { syntax: { id: 'syntax', status: 'fail', summary: '2 issue(s) found', issues } }));
    expect(out.model.verdict).toBe('FAIL');
    expect(out.model.blockingFindings).toBe(1);
    const md = fs.readFileSync(path.join(dir, out.receipt.markdown), 'utf-8');
    expect(md).toContain('**FAIL**');
    expect(md).toContain('[error] SOME_CHECK: broken thing');
    expect(md).toContain('[warning] WARN: mild');
    expect(md).toContain('src/zcl_demo.clas.abap:12');
  });

  it('warnings are advisory unless --strict is set', () => {
    const dir = tmp();
    const target = targetFor(dir);
    const stages: GateStage[] = [
      { id: 'content', status: 'pass', summary: 'ok', issues: [{ file: 'f', line: 1, severity: 'warning', code: 'W', message: 'warn' }] },
      { id: 'syntax', status: 'pass', summary: 'ok' },
      { id: 'atc', status: 'pass', summary: 'ok' },
      { id: 'unit', status: 'pass', summary: 'ok' },
    ];
    expect(buildGateModel({ target, opts: {}, stages, generatedAt: 't', cwd: dir }).verdict).toBe('PASS');
    expect(buildGateModel({ target, opts: {}, stages, generatedAt: 't', cwd: dir }).blockingFindings).toBe(0);
    const strict = buildGateModel({ target, opts: { strict: true }, stages, generatedAt: 't', cwd: dir });
    expect(strict.verdict).toBe('FAIL');
    expect(strict.blockingFindings).toBe(1);
    expect(strict.strict).toBe(true);
  });

  it('FAIL when unit tests fail or a stage errors', async () => {
    const dir = tmp();
    const unitFail = await runProjectGate(
      'ZCL_DEMO',
      {},
      stubDeps(dir, {
        unit: {
          id: 'unit',
          status: 'fail',
          summary: '1 failing test(s)',
          failures: [{ class: 'LTCL_DEMO', method: 'TEST_FAIL', kind: 'failedAssertion', severity: 'fatal', title: 'assert', details: ['expected 1'] }],
        },
      }),
    );
    expect(unitFail.model.verdict).toBe('FAIL');
    expect(unitFail.model.blockingFindings).toBe(1);
    expect(fs.readFileSync(path.join(dir, unitFail.receipt.markdown), 'utf-8')).toContain('LTCL_DEMO~TEST_FAIL');
    const dir2 = tmp();
    const errored = await runProjectGate(
      'ZCL_DEMO',
      {},
      stubDeps(dir2, { syntax: { id: 'syntax', status: 'error', summary: 'AUTH_ERROR: login failed', reason: 'AUTH_ERROR' } }),
    );
    expect(errored.model.verdict).toBe('FAIL');
    expect(errored.human).toContain('syntax: error [AUTH_ERROR]');
  });

  it('rejects an empty --variant and honors a custom --out directory', async () => {
    const dir = tmp();
    await expect(runProjectGate('ZCL_DEMO', { variant: '  ' }, stubDeps(dir))).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const out = await runProjectGate('ZCL_DEMO', { out: 'custom/receipts', variant: 'V' }, stubDeps(dir));
    expect(out.receipt.json).toMatch(/^custom\/receipts\/gate-ZCL_DEMO-.*\.json$/);
    expect(fs.existsSync(path.join(dir, out.receipt.json))).toBe(true);
  });
});

describe('resolveGateTarget', () => {
  it('resolves an object name to its main AFF file and accepts explicit paths / --file', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'zcl_demo.clas.definitions.abap'), 'CLASS zcl_demo DEFINITION PUBLIC. ENDCLASS.\n');
    fs.writeFileSync(path.join(dir, 'zcl_demo.clas.abap'), 'CLASS zcl_demo DEFINITION PUBLIC. ENDCLASS.\n');
    const byName = await resolveGateTarget('zcl_demo', {}, dir);
    expect(byName.objectName).toBe('ZCL_DEMO');
    expect(byName.resolved.subtype).toBe('main');
    expect(path.basename(byName.file)).toBe('zcl_demo.clas.abap');
    const byPath = await resolveGateTarget('zcl_demo.clas.abap', {}, dir);
    expect(byPath.objectName).toBe('ZCL_DEMO');
    const byOption = await resolveGateTarget('ignored-name', { file: 'zcl_demo.clas.abap' }, dir);
    expect(byOption.objectName).toBe('ZCL_DEMO');
    const typed = await resolveGateTarget('ZCL_DEMO', { type: 'CLAS' }, dir);
    expect(typed.objectType).toBe('CLAS');
  });

  it('reports NOT_FOUND for missing files/objects and AMBIGUOUS_OBJECT for multiple types', async () => {
    const dir = tmp();
    await expect(resolveGateTarget('', {}, dir)).rejects.toMatchObject({ code: 'USAGE' });
    await expect(resolveGateTarget('ZCL_MISSING', {}, dir)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(resolveGateTarget('src/nope.clas.abap', {}, dir)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(resolveGateTarget('ZCL_MISSING', { file: 'nope.abap' }, dir)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    fs.writeFileSync(path.join(dir, 'zdup.clas.abap'), 'CLASS zdup DEFINITION PUBLIC. ENDCLASS.\n');
    fs.writeFileSync(path.join(dir, 'zdup.intf.abap'), 'INTERFACE zdup PUBLIC. ENDINTERFACE.\n');
    await expect(resolveGateTarget('ZDUP', {}, dir)).rejects.toMatchObject({ code: 'AMBIGUOUS_OBJECT' });
    const chosen = await resolveGateTarget('ZDUP', { type: 'INTF' }, dir);
    expect(chosen.objectType).toBe('INTF');
  });
});

describe('render helpers', () => {
  it('renders Markdown stages, gaps and human summary paths', () => {
    const dir = tmp();
    const target = targetFor(dir);
    const model = buildGateModel({
      target,
      opts: {},
      stages: [
        { id: 'content', status: 'pass', summary: 'no findings' },
        { id: 'syntax', status: 'pass', summary: 'no findings' },
        { id: 'atc', status: 'gap', reason: 'no-atc-variant', summary: 'skipped: no ATC variant' },
        { id: 'unit', status: 'gap', reason: 'no-test-classes', summary: 'no ABAP Unit test classes found' },
      ],
      generatedAt: '2026-12-18T22:00:00.000Z',
      cwd: dir,
    });
    const md = renderGateMarkdown(model);
    expect(md).toContain('# Quality gate — ZCL_DEMO (CLAS)');
    expect(md).toContain('| atc | gap | skipped: no ATC variant |');
    expect(md).toContain('- atc (gap, no-atc-variant)');
    const human = renderGateHuman(model, { json: '.abap/reports/x.json', markdown: '.abap/reports/x.md' });
    expect(human.split('\n')[0]).toBe('Quality gate: ZCL_DEMO (CLAS) → PASS_WITH_GAPS');
    expect(human).toContain('receipt: .abap/reports/x.md');
  });
});
