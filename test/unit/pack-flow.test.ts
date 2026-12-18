import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  PACK_MANIFEST_REL,
  PACK_SKILL_LINE_BUDGET,
  listAvailablePacks,
  packAdd,
  packList,
  packRemove,
  packStatus,
  readPackManifest,
  recordAgentTarget,
} from '../../src/abap_cli/flows/setup/pack.js';
import { VENDOR_DIR } from '../../src/abap_cli/flows/setup/init-agents.js';

const workspaces: string[] = [];
function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-pack-test-'));
  workspaces.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of workspaces.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* sandbox bulk-delete guard: temp dir is outside the repo, ignore */
    }
  }
});

describe('skill pack definitions', () => {
  it('ships the five non-development stage packs', () => {
    const packs = listAvailablePacks();
    expect(packs.map((p) => p.id)).toEqual([
      'project-consulting',
      'project-docs',
      'project-ops',
      'project-pm',
      'project-quality',
    ]);
    for (const pack of packs) {
      expect(pack.router, pack.id).toMatch(/^abap-pack-/);
      expect(pack.version, pack.id).toBeTruthy();
      expect(pack.skills.length, pack.id).toBeGreaterThan(0);
      expect(pack.requires.commands.length, pack.id).toBeGreaterThan(0);
      expect(pack.router, pack.id).not.toBe(pack.skills[0]);
    }
  });
});

describe('pack lifecycle', () => {
  it('installs the router skill, atomic skills, agents and rule templates', () => {
    const cwd = workspace();
    expect(packList(cwd).data.agentTarget).toBeNull();

    const result = packAdd(['project-quality'], { agent: 'claude', cwd });
    expect(result.data.target).toBe('claude');
    expect(result.data.added).toEqual(['project-quality']);
    expect(result.data.rules.written).toHaveLength(1);

    const vendor = VENDOR_DIR.claude;
    const written = result.data.files.written;
    expect(written).toContain(`${vendor}/skills/abap-pack-quality/SKILL.md`);
    expect(written).toContain(`${vendor}/skills/abap-review/scripts/gate-receipt.mjs`);
    expect(written).toContain(`${vendor}/agents/abap-reviewer.agent.md`);
    expect(fs.existsSync(path.join(cwd, PACK_MANIFEST_REL))).toBe(true);

    const status = packStatus(cwd);
    expect(status.data.agentTarget).toBe('claude');
    expect(status.data.ok).toBe(true);
    const entry = status.data.packages.find((p) => p.id === 'project-quality');
    expect(entry?.files.missing).toEqual([]);
    expect(entry?.files.present).toBe(entry?.files.total);
    expect(entry?.skills.map((s) => s.name)).toContain('abap-pack-quality');
    expect(entry?.skills.every((s) => !s.overBudget && s.lines <= PACK_SKILL_LINE_BUDGET)).toBe(true);
    expect(entry?.missingCommands).toEqual([]);
  });

  it('is idempotent and never deletes a user-owned rule template', () => {
    const cwd = workspace();
    const ruleRel = '.abap/rules/40-quality-gates.md';
    fs.mkdirSync(path.join(cwd, '.abap/rules'), { recursive: true });
    fs.writeFileSync(path.join(cwd, ruleRel), '# my own quality gates\n');

    const first = packAdd(['project-quality'], { agent: 'claude', cwd });
    expect(first.data.rules.skipped).toContain(ruleRel);
    expect(fs.readFileSync(path.join(cwd, ruleRel), 'utf8')).toBe('# my own quality gates\n');
    expect(readPackManifest(cwd).packs['project-quality'].files).not.toContain(ruleRel);

    const again = packAdd(['project-quality'], { cwd });
    expect(again.data.updated).toEqual(['project-quality']);
    expect(again.data.files.skipped.length).toBeGreaterThan(0);
    expect(again.data.rules.skipped).toContain(ruleRel);

    packRemove(['project-quality'], { cwd });
    expect(fs.readFileSync(path.join(cwd, ruleRel), 'utf8')).toBe('# my own quality gates\n');
    expect(readPackManifest(cwd).packs['project-quality']).toBeUndefined();
  });

  it('pre-checks ids before writing anything and reuses the recorded agent target', () => {
    const cwd = workspace();
    expect(() => packAdd(['does-not-exist'], { agent: 'claude', cwd })).toThrow(/Unknown skill pack/);
    expect(fs.existsSync(path.join(cwd, PACK_MANIFEST_REL))).toBe(false);

    recordAgentTarget('cursor', cwd);
    const result = packAdd(['project-ops'], { cwd });
    expect(result.data.target).toBe('cursor');
    expect(result.data.files.written.some((f) => f.startsWith(`${VENDOR_DIR.cursor}/`))).toBe(true);
    expect(readPackManifest(cwd).agentTarget).toBe('cursor');
  });

  it('removes only recorded pack files and reports missing ids', () => {
    const cwd = workspace();
    packAdd(['project-ops', 'project-quality'], { agent: 'claude', cwd });
    const keep = path.join(cwd, VENDOR_DIR.claude, 'skills', 'abap-pack-ops', 'KEEP.txt');
    fs.writeFileSync(keep, 'user file');

    const result = packRemove(['project-ops'], { cwd });
    expect(result.data.removed).toEqual(['project-ops']);
    expect(fs.existsSync(keep)).toBe(true); // unrecorded user file in a pack dir survives
    expect(fs.existsSync(path.join(cwd, VENDOR_DIR.claude, 'skills', 'abap-review', 'SKILL.md'))).toBe(true);
    expect(packStatus(cwd).data.packages.map((p) => p.id)).toEqual(['project-quality']);
    expect(() => packRemove(['project-ops'], { cwd })).toThrow(/No such installed pack/);
  });

  it('installs the same pack into every agent target vendor tree', () => {
    for (const [target, vendor] of Object.entries(VENDOR_DIR)) {
      const cwd = workspace();
      const result = packAdd(['project-ops'], { agent: target, cwd });
      expect(result.data.target, target).toBe(target);
      expect(result.data.added, target).toEqual(['project-ops']);
      expect(fs.existsSync(path.join(cwd, vendor, 'skills', 'abap-pack-ops', 'SKILL.md')), target).toBe(true);
      expect(
        fs.existsSync(path.join(cwd, vendor, 'skills', 'abap-transport-readiness', 'scripts', 'tr-readiness.mjs')),
        target,
      ).toBe(true);
      expect(fs.existsSync(path.join(cwd, vendor, 'agents', 'abap-debugger.agent.md')), target).toBe(true);
      expect(readPackManifest(cwd).agentTarget, target).toBe(target);
      expect(packStatus(cwd).data.ok, target).toBe(true);
    }
  });
});
