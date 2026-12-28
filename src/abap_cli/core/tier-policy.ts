/**
 * Profile-tier safety gate.
 *
 * Every SAP-facing command is classified as read / execute / write. The
 * active profile tier then decides whether the invocation may proceed:
 *   - dev  : everything allowed
 *   - qa   : read + execute allowed, write blocked
 *   - prod : read only (write and execute blocked)
 *
 * Local-only commands (config, workspace, analysis, MCP server) are always
 * allowed. `--schema` is always allowed. `--dry-run` plans (push / deploy /
 * run / mime / transport) are treated as read because they promise no
 * mutating SAP calls; `deploy --diff` is also read-only.
 *
 * The gate is enforced in the root `preAction` hook, before any command
 * action can touch SAP. This is a local safety rail (not an access-control
 * boundary): changing the profile tier or `SAP_TIER` is a local operation.
 */
import type { Command } from 'commander';
import { loadConfig } from '../config/project-config.js';
import {
  PROFILE_TIERS,
  type ProfileTier,
} from '../config/profile-tier.js';
import { CliError } from '../output/json.js';

export type CommandAccess = 'read' | 'execute' | 'write';
export type RequiredAccess = CommandAccess | 'local';

/** Explicit access map keyed by the full command path (`project gate`). */
export const TIER_POLICY: Record<string, RequiredAccess> = {
  // Local-only commands (no SAP mutation; allowed on every tier).
  init: 'local',
  pack: 'local',
  'pack list': 'local',
  'pack add': 'local',
  'pack remove': 'local',
  'pack status': 'local',
  profile: 'local',
  'profile list': 'local',
  'profile show': 'local',
  'profile add': 'local',
  'profile set': 'local',
  'profile test': 'local',
  'profile delete': 'local',
  'profile export': 'local',
  'profile import': 'local',
  doctor: 'local',
  session: 'local',
  'session info': 'local',
  'session reset': 'local',
  mcp: 'local',
  types: 'local',
  'report-stuck': 'local',
  'validate:aff': 'local',
  analyze: 'local',
  'create local': 'local',

  // SAP read-only commands.
  pull: 'read',
  search: 'read',
  inspect: 'read',
  'where-used': 'read',
  tcode: 'read',
  list: 'read',
  dumps: 'read',
  diff: 'read',
  status: 'read',
  fields: 'read',
  select: 'read',
  screens: 'read',
  traces: 'read',
  'traces list': 'read',
  'traces show': 'read',
  whoami: 'read',
  check: 'read',
  'check syntax': 'read',
  'check content': 'read',
  'check atc': 'read',
  atc: 'read',
  'atc doc': 'read',
  transport: 'read',
  'transport list': 'read',
  'transport show': 'read',
  'transport resolve': 'read',
  'transport check': 'read',
  'deploy status': 'read',
  mime: 'read',

  // SAP execution commands (may run ABAP code).
  run: 'execute',
  'run-report': 'execute',
  test: 'execute',
  'project gate': 'execute',

  // SAP-writing commands.
  push: 'write',
  create: 'write',
  delete: 'write',
  activate: 'write',
  publish: 'write',
  unpublish: 'write',
  deploy: 'write',
  'transport create': 'write',
  'transport assign': 'write',
  'transport release': 'write',
  'mime create': 'write',
  'mime delete': 'write',
  'mime push': 'write',
  project: 'read',
};

/** Build the full command path for an action command (root excluded). */
export function commandPath(actionCommand: Command): string[] {
  const parts: string[] = [];
  for (let current: Command | null = actionCommand; current; current = current.parent) {
    const parent = current.parent;
    if (!parent) break; // root program
    parts.unshift(current.name());
  }
  return parts;
}

/** Resolve the required access for a command path + parsed options. */
export function requiredAccess(path: readonly string[], opts: Record<string, unknown> = {}): RequiredAccess {
  if (opts.schema === true) return 'local';
  const key = path.join(' ');
  let access: RequiredAccess;
  if (Object.prototype.hasOwnProperty.call(TIER_POLICY, key)) {
    access = TIER_POLICY[key]!;
  } else {
    // Unknown / newly added command paths fail closed until classified here.
    access = 'write';
  }
  // Documented plan-only switches make no mutating SAP calls.
  if ((access === 'write' || access === 'execute') && opts.dryRun === true) return 'read';
  if (key === 'deploy' && opts.diff === true) return 'read';
  return access;
}

/** True when the tier allows the required access. */
export function tierAllows(tier: ProfileTier, required: RequiredAccess): boolean {
  if (required === 'local' || required === 'read') return true;
  if (tier === 'dev') return true;
  if (tier === 'qa') return required === 'execute';
  return false; // prod: read-only
}

export function allowedTiersFor(required: CommandAccess): ProfileTier[] {
  if (required === 'write') return ['dev'];
  if (required === 'execute') return ['dev', 'qa'];
  return [...PROFILE_TIERS];
}

/** Throw TIER_BLOCKED when the tier does not allow this command. */
export function assertTierAllows(
  tier: ProfileTier,
  profileName: string,
  path: readonly string[],
  opts: Record<string, unknown> = {},
): void {
  const required = requiredAccess(path, opts);
  if (required === 'local' || required === 'read' || tierAllows(tier, required)) return;
  const command = path.join(' ');
  const action = required === 'write' ? 'writes to SAP' : 'executes ABAP code';
  const suffix = tier === 'prod' ? ' (read-only)' : '';
  const allowed = allowedTiersFor(required);
  const recoveryTier = required === 'write' ? 'dev' : 'qa';
  throw new CliError(
    'TIER_BLOCKED',
    `Command '${command}' ${action}, which profile '${profileName}' blocks on tier '${tier}'${suffix}.`,
    {
      details: {
        tier,
        profile: profileName,
        command,
        requiredAccess: required,
        allowedTiers: allowed,
      },
      nextSteps: [
        `Use a ${allowed.join(' or ')} tier profile for this command, or explicitly change it: abap profile set ${profileName} --tier ${recoveryTier}`,
        'Read-only commands (search, inspect, select, pull, screens, traces, analyze, check, ...) remain available on every tier.',
        required === 'write' ? 'For previews that make no SAP writes, use the documented --dry-run flag where supported.' : 'Use a dev or qa tier profile to run ABAP code / ABAP Unit.',
      ],
      example: `abap profile set ${profileName} --tier ${recoveryTier}`,
    },
  );
}

/** Root preAction hook: enforce the tier before any SAP-facing action runs. */
export async function enforceProfileTier(actionCommand: Command): Promise<void> {
  const opts = actionCommand.opts() as Record<string, unknown>;
  const path = commandPath(actionCommand);
  const required = requiredAccess(path, opts);
  if (required === 'local' || required === 'read') return;
  let config;
  try {
    config = await loadConfig({ withSecret: false });
  } catch (error: unknown) {
    // Invalid tier configuration (SAP_TIER or a corrupt stored tier) must fail
    // loudly even if the command would have checked its own preconditions
    // first; missing/unbound profiles keep the command's normal CONFIG_ERROR.
    if (
      error instanceof CliError &&
      error.code === 'CONFIG_ERROR' &&
      (error.details?.env === 'SAP_TIER' || /Invalid tier/i.test(error.message))
    ) {
      throw error;
    }
    return;
  }
  const tier = (config.sap.tier ?? 'dev') as ProfileTier;
  assertTierAllows(tier, config.systemName, path, opts);
}
