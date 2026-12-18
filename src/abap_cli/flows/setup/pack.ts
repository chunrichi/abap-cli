/**
 * Skill Pack lifecycle — offline, workspace-local.
 *
 * Packs live in `<pkg-root>/packs/<id>/` (shipped with the npm package, NOT
 * copied by `abap init --agent`). `abap pack add` copies the selected pack's
 * skills / agents / rules into the same vendor directories `init --agent`
 * uses and records the installation in `.abap/packs.json`.
 *
 * Nothing here talks to SAP or reads credentials.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CliError } from '../../output/json.js';
import { toOutputPath } from '../../core/path-output.js';
import { AGENT_TARGETS, VENDOR_DIR, bundledDir, type AgentTarget } from './init-agents.js';
import { COMMAND_SPECS } from '../../registry/commands.js';

export const PACK_MANIFEST_REL = '.abap/packs.json';
/** SKILL.md line budget for pack skills (progressive loading discipline). */
export const PACK_SKILL_LINE_BUDGET = 250;
const RULES_DIR_REL = '.abap/rules';

export interface PackRequires {
  commands?: string[];
}

export interface PackDefinition {
  id: string;
  name: string;
  description: string;
  stages: string[];
  version: string;
  router: string;
  skills: string[];
  agents: string[];
  rules: string[];
  requires: PackRequires;
  dir: string;
}

interface InstalledPackRecord {
  version: string;
  installedAt: string;
  files: string[];
}

export interface PackManifest {
  version: 1;
  agentTarget?: AgentTarget;
  packs: Record<string, InstalledPackRecord>;
}

function manifestPath(cwd: string): string {
  return path.join(cwd, PACK_MANIFEST_REL);
}

function emptyManifest(): PackManifest {
  return { version: 1, packs: {} };
}

export function readPackManifest(cwd: string): PackManifest {
  const file = manifestPath(cwd);
  if (!fs.existsSync(file)) return emptyManifest();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    throw new CliError('CONFIG_ERROR', `Malformed pack manifest: ${PACK_MANIFEST_REL}`, {
      nextSteps: [`Fix or delete ${PACK_MANIFEST_REL}, then re-run 'abap pack add <pack>'.`],
    });
  }
  if (!parsed || typeof parsed !== 'object' || (parsed as PackManifest).version !== 1) {
    throw new CliError('CONFIG_ERROR', `Unsupported pack manifest in ${PACK_MANIFEST_REL}`, {
      nextSteps: [`Delete ${PACK_MANIFEST_REL} and re-run 'abap pack add <pack>'.`],
    });
  }
  const m = parsed as PackManifest;
  return {
    version: 1,
    ...(m.agentTarget ? { agentTarget: m.agentTarget } : {}),
    packs: m.packs && typeof m.packs === 'object' ? m.packs : {},
  };
}

function writePackManifest(cwd: string, manifest: PackManifest): void {
  const file = manifestPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ordered: PackManifest = {
    version: 1,
    ...(manifest.agentTarget ? { agentTarget: manifest.agentTarget } : {}),
    packs: Object.fromEntries(Object.entries(manifest.packs).sort(([a], [b]) => a.localeCompare(b))),
  };
  fs.writeFileSync(file, JSON.stringify(ordered, null, 2) + '\n', 'utf-8');
}

/** Remember which agent target the workspace uses so `pack add` can omit --agent. */
export function recordAgentTarget(target: AgentTarget, cwd: string = process.cwd()): void {
  let manifest: PackManifest;
  try {
    manifest = readPackManifest(cwd);
  } catch {
    manifest = emptyManifest();
  }
  manifest.agentTarget = target;
  writePackManifest(cwd, manifest);
}

function packsRoot(): string {
  return path.join(bundledDir(), 'packs');
}

function parsePack(dir: string, baseName: string): PackDefinition {
  const jsonPath = path.join(dir, 'pack.json');
  const fail = (message: string): never => {
    throw new CliError('CONFIG_ERROR', `Invalid pack definition (${baseName}/pack.json): ${message}`, {
      nextSteps: ['Fix pack.json or report this as a packaging bug.'],
    });
  };
  if (!fs.existsSync(jsonPath)) fail('pack.json is missing');
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as Record<string, unknown>;
  } catch (err) {
    return fail(`not valid JSON (${(err as Error).message})`);
  }
  const strArr = (key: string): string[] => {
    const value = raw[key];
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) fail(`'${key}' must be a string array`);
    return value as string[];
  };
  const id = typeof raw.id === 'string' && raw.id ? raw.id : fail("'id' is required");
  if (id !== baseName) fail(`'id' (${id}) does not match directory name (${baseName})`);
  const version = typeof raw.version === 'string' && raw.version ? raw.version : fail("'version' is required");
  const router = typeof raw.router === 'string' && raw.router ? raw.router : fail("'router' is required");
  const requiresRaw = (raw.requires ?? {}) as Record<string, unknown>;
  const requiresCommands = Array.isArray(requiresRaw.commands)
    ? (requiresRaw.commands as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  return {
    id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : id,
    description: typeof raw.description === 'string' ? raw.description : '',
    stages: strArr('stages'),
    version,
    router,
    skills: strArr('skills'),
    agents: strArr('agents'),
    rules: strArr('rules'),
    requires: { commands: requiresCommands },
    dir,
  };
}

/** All packs shipped with this build, in directory order. */
export function listAvailablePacks(): PackDefinition[] {
  const root = packsRoot();
  if (!fs.existsSync(root)) return [];
  const out: PackDefinition[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    out.push(parsePack(path.join(root, entry.name), entry.name));
  }
  return out;
}

function findPack(id: string): PackDefinition | undefined {
  return listAvailablePacks().find((p) => p.id === id);
}

function isAgentTarget(value: string): value is AgentTarget {
  return (AGENT_TARGETS as string[]).includes(value);
}

/** All source files in a skill directory, as POSIX paths relative to it. */
function walkSkillFiles(skillDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childAbs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) files.push(childRel);
    }
  };
  walk(skillDir, '');
  return files.sort();
}

interface PlannedCopy {
  sourceAbs: string;
  destRel: string;
}

function planPackFiles(pack: PackDefinition, target: AgentTarget): { files: PlannedCopy[]; rules: PlannedCopy[] } {
  const vendorDir = VENDOR_DIR[target];
  const files: PlannedCopy[] = [];
  const rules: PlannedCopy[] = [];
  const skillsDir = path.join(pack.dir, 'skills');
  const agentsDir = path.join(pack.dir, 'agents');
  const packRulesDir = path.join(pack.dir, 'rules');
  const allSkills = [pack.router, ...pack.skills.filter((s) => s !== pack.router)];
  for (const skill of allSkills) {
    const skillDir = path.join(skillsDir, skill);
    if (!fs.existsSync(path.join(skillDir, 'SKILL.md'))) {
      throw new CliError('VALIDATION_ERROR', `Pack ${pack.id} lists skill '${skill}' but skills/${skill}/SKILL.md is missing.`, {
        nextSteps: ['Fix the package content; this is a packaging bug.'],
      });
    }
    for (const rel of walkSkillFiles(skillDir)) {
      files.push({
        sourceAbs: path.join(skillDir, rel),
        destRel: `${vendorDir}/skills/${skill}/${rel}`,
      });
    }
  }
  for (const agent of pack.agents) {
    const source = path.join(agentsDir, agent);
    if (!fs.existsSync(source)) {
      throw new CliError('VALIDATION_ERROR', `Pack ${pack.id} lists agent '${agent}' but agents/${agent} is missing.`, {
        nextSteps: ['Fix the package content; this is a packaging bug.'],
      });
    }
    files.push({ sourceAbs: source, destRel: `${vendorDir}/agents/${agent}` });
  }
  for (const rule of pack.rules) {
    const source = path.join(packRulesDir, rule);
    if (!fs.existsSync(source)) {
      throw new CliError('VALIDATION_ERROR', `Pack ${pack.id} lists rule '${rule}' but rules/${rule} is missing.`, {
        nextSteps: ['Fix the package content; this is a packaging bug.'],
      });
    }
    rules.push({ sourceAbs: source, destRel: `${RULES_DIR_REL}/${path.basename(rule)}` });
  }
  return { files, rules };
}

function resolveTarget(agentOption: string | undefined, manifest: PackManifest, example: string): AgentTarget {
  const candidate = agentOption ?? manifest.agentTarget;
  if (!candidate) {
    throw new CliError('USAGE', 'No agent target for this workspace yet.', {
      nextSteps: [
        'Pass --agent <agents|copilot|claude|cursor|generic> on the first `abap pack add`.',
        'Or run `abap init --agent <target>` once to scaffold the core skills and remember the target.',
      ],
      example,
    });
  }
  if (!isAgentTarget(candidate)) {
    throw new CliError('USAGE', `Unknown agent target: ${candidate}. Allowed: ${AGENT_TARGETS.join(', ')}`, {
      nextSteps: ['Use one of: agents, copilot, claude, cursor, generic.'],
      example,
    });
  }
  return candidate;
}

export interface PackListEntry {
  id: string;
  name: string;
  description: string;
  stages: string[];
  version: string;
  router: string;
  skills: string[];
  agents: string[];
  requires: string[];
  installed: boolean;
  installedVersion?: string;
}

export function packList(cwd: string = process.cwd()): { data: { agentTarget: string | null; packs: PackListEntry[] }; human: string } {
  const manifest = readPackManifest(cwd);
  const available = listAvailablePacks();
  const entries = available.map((p) => {
    const rec = manifest.packs[p.id];
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      stages: p.stages,
      version: p.version,
      router: p.router,
      skills: p.skills,
      agents: p.agents,
      requires: p.requires.commands ?? [],
      installed: Boolean(rec),
      ...(rec ? { installedVersion: rec.version } : {}),
    };
  });
  const lines: string[] = [];
  if (entries.length === 0) {
    lines.push('No skill packs are shipped with this build.');
  } else {
    lines.push(`Skill packs (${entries.length})${manifest.agentTarget ? ` — workspace target: ${manifest.agentTarget}` : ''}:`);
    for (const e of entries) {
      const mark = e.installed ? `[installed ${e.installedVersion}]` : '[not installed]';
      lines.push(`  ${e.id}  ${mark}  v${e.version} — ${e.name}${e.stages.length ? ` (${e.stages.join('/')})` : ''}`);
      lines.push(`    ${e.description}`);
      lines.push(`    skills: ${[e.router, ...e.skills].join(', ')}${e.agents.length ? ` | agents: ${e.agents.join(', ')}` : ''}`);
    }
    lines.push('');
    lines.push('Install: abap pack add <id...> --agent <target>   (or omit --agent after `abap init --agent`)');
  }
  return { data: { agentTarget: manifest.agentTarget ?? null, packs: entries }, human: lines.join('\n') };
}

export interface PackAddResult {
  data: {
    target: AgentTarget;
    added: string[];
    updated: string[];
    files: { written: string[]; skipped: string[] };
    rules: { written: string[]; skipped: string[] };
    manifest: string;
  };
  human: string;
}

export function packAdd(
  packIds: string[],
  options: { agent?: string; force?: boolean; cwd?: string } = {},
): PackAddResult {
  const cwd = options.cwd ?? process.cwd();
  if (!packIds || packIds.length === 0) {
    throw new CliError('USAGE', 'Missing pack id(s).', {
      nextSteps: ["Run 'abap pack list' to see available packs, then 'abap pack add <id> ...'."],
      example: 'abap pack add project-ops project-quality --agent claude',
    });
  }
  const manifest = readPackManifest(cwd);
  const target = resolveTarget(options.agent, manifest, 'abap pack add project-ops --agent claude');
  // Pre-check every id before touching disk so a typo never leaves a half install.
  const packs: PackDefinition[] = [];
  for (const rawId of packIds) {
    const id = rawId.trim();
    const pack = findPack(id);
    if (!pack) {
      const known = listAvailablePacks().map((p) => p.id);
      throw new CliError('NOT_FOUND', `Unknown skill pack: ${id}`, {
        nextSteps: [`Available packs: ${known.join(', ') || '(none)'}`],
        example: 'abap pack list',
      });
    }
    if (!packs.some((p) => p.id === pack.id)) packs.push(pack);
  }
  const plans = packs.map((pack) => ({ pack, plan: planPackFiles(pack, target) }));

  const written: string[] = [];
  const skipped: string[] = [];
  const rulesWritten: string[] = [];
  const rulesSkipped: string[] = [];
  const added: string[] = [];
  const updated: string[] = [];
  const force = options.force === true;
  for (const { pack, plan } of plans) {
    const existed = Boolean(manifest.packs[pack.id]);
    const recordedFiles = new Set<string>();
    for (const copy of plan.files) {
      const destAbs = path.join(cwd, copy.destRel);
      if (fs.existsSync(destAbs) && !force) {
        skipped.push(copy.destRel);
      } else {
        fs.mkdirSync(path.dirname(destAbs), { recursive: true });
        fs.copyFileSync(copy.sourceAbs, destAbs);
        written.push(copy.destRel);
      }
      recordedFiles.add(copy.destRel);
    }
    // Rules are user-owned templates: never overwrite unless --force. A skipped
    // template is not recorded as pack-owned, so `remove` never deletes a rule
    // the workspace already had.
    for (const copy of plan.rules) {
      const destAbs = path.join(cwd, copy.destRel);
      if (fs.existsSync(destAbs) && !force) {
        rulesSkipped.push(copy.destRel);
        continue;
      }
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(copy.sourceAbs, destAbs);
      rulesWritten.push(copy.destRel);
      recordedFiles.add(copy.destRel);
    }
    // Records every copied skill/agent file (even skipped ones) so `remove` and `status` see the full set.
    for (const copy of plan.files) recordedFiles.add(copy.destRel);
    manifest.packs[pack.id] = {
      version: pack.version,
      installedAt: new Date().toISOString(),
      files: [...recordedFiles].sort(),
    };
    (existed ? updated : added).push(pack.id);
  }
  manifest.agentTarget = target;
  writePackManifest(cwd, manifest);

  const rel = (p: string): string => toOutputPath(p);
  const lines: string[] = [];
  lines.push(
    `Installed ${added.length + updated.length} pack(s) into ${VENDOR_DIR[target]}/ (target ${target}): ${[...added, ...updated].join(', ')}`,
  );
  lines.push(`  files: ${written.length} written, ${skipped.length} skipped${skipped.length && !force ? ' (use --force to overwrite)' : ''}`);
  if (rulesWritten.length || rulesSkipped.length) {
    lines.push(`  rules: ${rulesWritten.length} written, ${rulesSkipped.length} skipped → ${RULES_DIR_REL}/`);
  }
  lines.push(`  manifest: ${PACK_MANIFEST_REL}`);
  return {
    data: {
      target,
      added,
      updated,
      files: { written: written.map(rel), skipped: skipped.map(rel) },
      rules: { written: rulesWritten.map(rel), skipped: rulesSkipped.map(rel) },
      manifest: PACK_MANIFEST_REL,
    },
    human: lines.join('\n'),
  };
}

export function packRemove(packIds: string[], options: { cwd?: string } = {}): { data: Record<string, unknown>; human: string } {
  const cwd = options.cwd ?? process.cwd();
  if (!packIds || packIds.length === 0) {
    throw new CliError('USAGE', 'Missing pack id(s).', {
      nextSteps: ["Run 'abap pack status' to see installed packs."],
      example: 'abap pack remove project-ops',
    });
  }
  const manifest = readPackManifest(cwd);
  const removed: string[] = [];
  const removedFiles: string[] = [];
  const missing: string[] = [];
  for (const rawId of packIds) {
    const id = rawId.trim();
    const rec = manifest.packs[id];
    if (!rec) {
      missing.push(id);
      continue;
    }
    for (const rel of rec.files) {
      const abs = path.join(cwd, rel);
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
        removedFiles.push(rel);
        removeEmptyDirs(path.dirname(abs), cwd);
      }
    }
    delete manifest.packs[id];
    removed.push(id);
  }
  if (removed.length > 0) writePackManifest(cwd, manifest);
  if (removed.length === 0) {
    throw new CliError('NOT_FOUND', `No such installed pack(s): ${missing.join(', ')}`, {
      nextSteps: ["Run 'abap pack status' to see what is installed."],
      example: 'abap pack status',
    });
  }
  const lines = [
    `Removed ${removed.length} pack(s): ${removed.join(', ')}${missing.length ? ` (not installed: ${missing.join(', ')})` : ''}`,
    `  files deleted: ${removedFiles.length}`,
  ];
  return { data: { removed, missing, filesDeleted: removedFiles.map(toOutputPath), manifest: PACK_MANIFEST_REL }, human: lines.join('\n') };
}

function removeEmptyDirs(dir: string, stopAt: string): void {
  let current = dir;
  const stop = path.resolve(stopAt);
  while (path.resolve(current) !== stop && path.resolve(current).startsWith(stop + path.sep)) {
    try {
      if (fs.readdirSync(current).length > 0) return;
      fs.rmdirSync(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

export interface PackStatusEntry {
  id: string;
  version: string;
  installedVersion: string;
  installedAt: string;
  files: { total: number; present: number; missing: string[] };
  skills: { name: string; lines: number; overBudget: boolean }[];
  missingCommands: string[];
}

export function packStatus(cwd: string = process.cwd()): {
  data: { agentTarget: string | null; packages: PackStatusEntry[]; ok: boolean };
  human: string;
} {
  const manifest = readPackManifest(cwd);
  const available = new Map(listAvailablePacks().map((p) => [p.id, p]));
  const knownCommands = new Set(COMMAND_SPECS.map((c) => c.name));
  const packages: PackStatusEntry[] = [];
  for (const [id, rec] of Object.entries(manifest.packs)) {
    const def = available.get(id);
    const missing = rec.files.filter((rel) => !fs.existsSync(path.join(cwd, rel)));
    const skills: PackStatusEntry['skills'] = [];
    if (def) {
      for (const skill of [def.router, ...def.skills]) {
        const skillPath = rec.files.find((rel) => rel.endsWith(`/skills/${skill}/SKILL.md`));
        if (!skillPath) continue;
        const abs = path.join(cwd, skillPath);
        const lines = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8').split('\n').length : 0;
        skills.push({ name: skill, lines, overBudget: lines > PACK_SKILL_LINE_BUDGET });
      }
    }
    const missingCommands = (def?.requires.commands ?? []).filter((cmd) => !knownCommands.has(cmd));
    packages.push({
      id,
      version: def?.version ?? rec.version,
      installedVersion: rec.version,
      installedAt: rec.installedAt,
      files: { total: rec.files.length, present: rec.files.length - missing.length, missing },
      skills,
      missingCommands,
    });
  }
  const ok = packages.every((p) => p.files.missing.length === 0 && p.missingCommands.length === 0 && p.skills.every((s) => !s.overBudget));
  const lines: string[] = [];
  if (packages.length === 0) {
    lines.push('No skill packs installed. Run `abap pack list` to see what is available.');
  } else {
    lines.push(
      `Installed skill packs (${packages.length})${manifest.agentTarget ? ` — target: ${manifest.agentTarget}` : ''}${ok ? '' : ' — DRIFT'}`,
    );
    for (const p of packages) {
      lines.push(`  ${p.id} v${p.installedVersion}  files ${p.files.present}/${p.files.total}${p.files.missing.length ? `  missing: ${p.files.missing.join(', ')}` : ''}`);
      if (p.installedVersion !== p.version) lines.push(`    update available: installed v${p.installedVersion}, shipped v${p.version} (re-run: abap pack add ${p.id} --force)`);
      for (const s of p.skills) {
        lines.push(`    skill ${s.name}: ${s.lines} lines${s.overBudget ? ` (over budget ${PACK_SKILL_LINE_BUDGET})` : ''}`);
      }
      if (p.missingCommands.length) lines.push(`    requires commands not in this CLI: ${p.missingCommands.join(', ')}`);
    }
  }
  return { data: { agentTarget: manifest.agentTarget ?? null, packages, ok }, human: lines.join('\n') };
}
