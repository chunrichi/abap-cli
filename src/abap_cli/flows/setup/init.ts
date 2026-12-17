import * as fs from 'fs';
import * as path from 'path';
import { loadPrompts, isPromptCancel, type PromptCancel } from '../../core/prompts.js';
import { getPassword, storePassword } from '../../config/secrets.js';
import { envPassword } from '../../config/env-config.js';
import { getSystem, listSystemNames, type SystemProfile } from '../../config/user-config.js';
import { upsertProfileWithPems } from '../../config/profile-pems.js';
import { assertSupportedAuth, assertValidProfile, assertValidProfileName, normalizeProfileUrl } from '../../config/validation.js';
import { writeProjectConfig } from '../../config/project-config.js';
import { CONFIG_ERROR_REFERENCE } from '../../config/recovery.js';
import { CliError, printResult, type OutputMode } from '../../output/json.js';
import { collectWarning } from '../../output/meta.js';
import { toOutputPath } from '../../core/path-output.js';
import { probeSystem, type ProbeLayerResult } from '../../clients/probe.js';
import type { IcfDeploymentInfo } from '../../clients/icf-version.js';

export interface CollectedConfig extends SystemProfile {
  password: string;
  transport: string;
  pkg: string;
  /** Base directory for `push --all` style scans; written to .abap.json. */
  sourceDir?: string;
}

export type CommandOpts = Record<string, string | boolean | undefined>;

/** Read a string option, falling back when absent or a non-string (boolean flag). */
export function str(v: string | boolean | undefined, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** Exit 130 on Ctrl+C (@clack cancel), otherwise return the value */
export function orCancel<T>(value: T | PromptCancel): T {
  if (isPromptCancel(value)) {
    console.log('\nAborted. No files were created.');
    process.exit(130);
  }
  return value as T;
}

/** Resolve the transport flag from --tr. */
export function transportFromOpts(opts: CommandOpts): string {
  return str(opts.tr);
}

/** Save profile to user config + password to the credential store. */
export async function saveProfile(name: string, profile: SystemProfile, password: string, mode: OutputMode): Promise<void> {
  assertValidProfileName(name);
  assertValidProfile(profile);
  const normalized = normalizeProfileUrl(profile.url);
  if (normalized.dropped.length > 0) {
    collectWarning(
      'URL_NORMALIZED',
      `URL normalized to '${normalized.url}' — dropped ${normalized.dropped.join(', ')} (the ADT client appends its own resource paths).`,
    );
  }
  const storedProfile: SystemProfile = { ...profile, url: normalized.url };
  // Import any local CA path into the content-addressed store before the
  // write, then reclaim whatever the previous profile version dropped. This is
  // the single write path for `init`, so `--ca` behaves the same here as in
  // `profile add/set`.
  upsertProfileWithPems(name, getSystem(name), storedProfile);
  // Only persist the password when it's non-empty — an empty password must NOT
  // clobber whatever the wizard/`profile add` stored earlier.
  if (password.length > 0) {
    await storePassword(name, password);
  }
  await recordCapabilityIfPossible(name);
  if (!mode) console.log(`System profile '${name}' saved. Password stored in the credential store.`);
}

/** informational capability probe — never blocks init; only reached systems persist. */
async function recordCapabilityIfPossible(name: string): Promise<void> {
  try {
    const { probeTextpoolCapability, recordCapability } = await import('../../clients/textpool-capability.js');
    const cap = await probeTextpoolCapability(name);
    if (!cap.reached) return;
    await recordCapability(name, cap);
  } catch {
    // informational — the profile simply has no adtTextpool record
  }
}

/** Auto-derive a profile name from the system URL and username */
export function deriveSystemName(profile: SystemProfile): string {
  try {
    const host = new URL(profile.url).hostname.replace(/\./g, '-');
    return `${profile.username}-${host}`;
  } catch {
    return `${profile.username}-system`;
  }
}

/** Refuse / confirm / skip overwriting an existing .abap.json. */
export async function handleFileOverwrite(mode: 'prompt' | 'overwrite' | 'refuse'): Promise<void> {
  const configPath = path.join(process.cwd(), '.abap.json');

  if (!fs.existsSync(configPath)) return;

  if (mode === 'refuse') {
    throw new CliError(
      'FILE_EXISTS',
      `.abap.json already exists. Delete it first or run interactively:\n  rm ${toOutputPath(configPath)}`,
    );
  }

  if (mode === 'prompt') {
    const { confirm } = await loadPrompts();
    const ok = orCancel(await confirm({ message: '.abap.json already exists. Overwrite?', initialValue: false }));
    if (!ok) {
      console.log('Aborted. Existing configuration preserved.');
      process.exit(0);
    }
  }
  // mode === 'overwrite': fall through and overwrite.
}

/** Input validation. */
export function validateInputs(config: CollectedConfig): void {
  if (!config.password) {
    throw new CliError('INVALID_ARGUMENT', 'Password is required');
  }
}

/** Write workspace config referencing a user-level system profile.
 *  Merges into an existing .abap.json: keys this command does not own (e.g. a
 *  previously configured sourceDir) are preserved. */
export async function writeConfig(systemName: string, config: CollectedConfig, mode: OutputMode): Promise<void> {
  const cwd = process.cwd();
  await writeProjectConfig(
    {
      systemName,
      package: config.pkg,
      transport: config.transport,
      ...(config.sourceDir !== undefined ? { sourceDir: config.sourceDir } : {}),
    },
    { cwd },
  );
  if (!mode) console.log(`Created ${toOutputPath(path.join(cwd, '.abap.json'))}`);
  if (!mode) console.log('Workspace initialized.');
}

/** JSON output */
export function outputJson(
  systemName: string,
  config: CollectedConfig,
  probe?: { tls?: ProbeLayerResult; auth?: ProbeLayerResult },
  icf?: IcfDeploymentInfo,
): void {
  const data = {
    configPath: '.abap.json',
    system: systemName,
    sap: {
      url: config.url,
      client: config.client,
      username: config.username,
      language: config.language,
    },
    transport: config.transport,
    package: config.pkg,
    ...(config.sourceDir ? { sourceDir: config.sourceDir } : {}),
    ...(probe ?? {}),
    ...(icf ? { icf } : {}),
  };
  printResult('json', data, '');
}

/**
 * Informational ICF deployment check.
 * Never throws or blocks init: unreachable degrades to a warning.
 */
export async function icfDeploymentCheck(mode: OutputMode, profileName?: string): Promise<IcfDeploymentInfo | undefined> {
  let icf: IcfDeploymentInfo;
  let expectedVersion = '';
  try {
    const { checkIcfDeployment, ICF_SERVICE_VERSION } = await import('../../clients/icf-version.js');
    expectedVersion = ICF_SERVICE_VERSION;
    icf = await checkIcfDeployment(profileName);
  } catch (error: unknown) {
    icf = {
      status: 'unreachable',
      expectedVersion,
      error: { code: 'ICF_CHECK_DEGRADED', message: error instanceof Error ? error.message : String(error) },
    };
  }
  if (icf.status === 'unreachable') {
    collectWarning('ICF_CHECK_DEGRADED', `ICF deployment check degraded: ${icf.error?.message ?? 'unreachable'}`, {
      status: 'unreachable',
    });
    if (!mode) console.log('Warning: ICF deployment check skipped (SAP unreachable).');
    return icf;
  }
  if (!mode) {
    if (icf.status === 'not_deployed') {
      console.log('ICF service not deployed — run "abap deploy" to deploy/update it.');
    } else if (icf.status === 'current') {
      console.log(`ICF service deployed (version ${icf.remoteVersion}).`);
    } else {
      console.log(
        `ICF service version mismatch (remote ${icf.remoteVersion ?? 'unknown'} vs expected ${icf.expectedVersion}) — run "abap deploy" to upgrade.`,
      );
    }
  }
  return icf;
}

/**
 * Core parameterized write for `abap init`. `--profile <name>` references an
 * existing global profile. Full connection params still create a new profile
 * in TTY mode.
 */
export async function runInitFromOpts(opts: CommandOpts, mode: OutputMode): Promise<void> {
  const isNonTty = !process.stdin.isTTY;
  const profileName = str(opts.profile) || '';
  const hasFullParams = (opts.url || process.env.SAP_URL) &&
    (opts.username || process.env.SAP_USER) &&
    !!opts.password;

  // Non-interactive mode: init never creates or mutates profiles.
  if (isNonTty && hasFullParams) {
    throw new CliError(
      'VALIDATION_ERROR',
      'In non-interactive mode, abap init does not create connection profiles. Use abap profile add.',
      {
        nextSteps: [
          "Create the profile: 'abap profile add <name> --url <url> --username <user> --password <pass>'.",
          "Then reference it: 'abap init --profile <name>'.",
        ],
        example: 'abap profile add dev --url https://sap.example.com --username USER',
      },
    );
  }

  if (hasFullParams) {
    await createSystemFromParams(opts, mode);
  } else if (profileName) {
    await useExistingSystem(profileName, opts, mode);
  } else if (Object.keys(collectFieldUpdates(opts)).length > 0) {
    // Field-only update: keep the current binding, merge the provided defaults.
    await updateWorkspaceFields(collectFieldUpdates(opts), mode);
  } else {
    throw new CliError(
      'USAGE',
      'Non-interactive environment detected. Provide --profile, or field updates (--tr / --package / --source-dir):\n' +
      '  abap init --profile <name>\n' +
      '  abap init --tr <request> --package <package>',
      {
        nextSteps: [
          "Run 'abap init --profile <name>' to bind an existing profile.",
          "Or update workspace defaults: 'abap init --package <pkg> --yes'.",
        ],
        example: 'abap init --profile dev --yes',
      },
    );
  }
}

/** Field updates that only touch .abap.json (no profile change). */
function collectFieldUpdates(opts: CommandOpts): { transport?: string; package?: string; sourceDir?: string } {
  const updates: { transport?: string; package?: string; sourceDir?: string } = {};
  if (opts.tr !== undefined) updates.transport = transportFromOpts(opts);
  if (opts.package !== undefined) updates.package = str(opts.package);
  if (opts.sourceDir !== undefined) updates.sourceDir = str(opts.sourceDir);
  return updates;
}

/** Nearest .abap.json parsed as a plain object (empty when absent/unparseable). */
function readExistingWorkspaceConfig(): Record<string, unknown> {
  const configPath = findNearestWorkspaceConfig();
  if (!configPath) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function stringField(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : '';
}

function optionalStringField(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

/** Merge --tr / --package / --source-dir into the nearest .abap.json. */
async function updateWorkspaceFields(
  updates: { transport?: string; package?: string; sourceDir?: string },
  mode: OutputMode,
): Promise<void> {
  const configPath = findNearestWorkspaceConfig();
  if (!configPath) {
    throw new CliError(
      'CONFIG_ERROR',
      'No .abap.json found (searched cwd and parent directories up to the git boundary).',
      {
        nextSteps: ["Bind a profile first: 'abap init --profile <name> --yes'."],
        example: 'abap init --profile dev --yes',
      },
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError('CONFIG_ERROR', `Cannot parse ${toOutputPath(configPath)}: ${message}.`, { file: toOutputPath(configPath) });
  }
  const system = typeof parsed.system === 'string' ? parsed.system : '';
  if (!system) {
    throw new CliError(
      'CONFIG_ERROR',
      'The workspace .abap.json has no system binding; field updates need one.',
      {
        nextSteps: ["Bind a profile: 'abap init --profile <name> --yes'."],
        example: 'abap init --profile dev --yes',
      },
    );
  }
  await writeProjectConfig({ systemName: system, ...updates }, { cwd: process.cwd() });
  const display = {
    configPath: toOutputPath(path.relative(process.cwd(), configPath)) || '.abap.json',
    system,
    ...updates,
  };
  const human = `Updated ${display.configPath} (${Object.keys(updates).join(', ')}).`;
  printResult(mode, display, human);
}

/** `abap init` (TTY wizard). Replaces the legacy `runConfigWizard`. */
export async function runInitWizard(opts: CommandOpts, mode: OutputMode): Promise<void> {
  const { confirm, text, password } = await loadPrompts();
  const names = listSystemNames();

  let systemName = '';
  if (names.length > 0) {
    systemName = await selectSystem(names);
  }

  let config: CollectedConfig;
  if (systemName) {
    const profile = getSystem(systemName)!;
    assertSupportedAuth(systemName, profile);
    config = {
      ...profile,
      password: '',
      transport: '',
      pkg: '',
    };
    const useStored = orCancel(await confirm({ message: 'Use stored password?', initialValue: true }));
    if (useStored) {
      config.password = (await getPassword(systemName)) || '';
      if (!config.password) {
        if (!mode) console.log(`No stored password for '${systemName}'.`);
        config.password = orCancel(await password({ message: `Password for ${systemName}` }));
        await storePassword(systemName, config.password);
      }
    } else {
      config.password = orCancel(await password({ message: `Password for ${systemName}` }));
    }
    if (!mode) console.log(`Using system profile '${systemName}' (${profile.url}).`);
  } else {
    systemName = orCancel(
      await text({
        message: 'System name',
        placeholder: 'e.g. dev',
        validate: (value) => ((value ?? '').trim() ? undefined : 'System name is required'),
      }),
    );
    config = await collectNewSystem(opts);
    await saveProfile(systemName, {
      url: config.url,
      client: config.client,
      username: config.username,
      language: config.language,
      insecure: config.insecure,
      ca: config.ca,
    }, config.password, mode);
  }

  config.transport = transportFromOpts(opts) || (orCancel(await text({ message: 'Transport request (optional)' }))) || '';
  config.pkg = str(opts.package) || (orCancel(await text({ message: 'Default package (optional)' }))) || '';
  config.sourceDir = str(opts.sourceDir) || undefined;

  validateInputs(config);
  await handleFileOverwrite(opts.yes === true || opts.nonInteractive === true ? 'overwrite' : 'prompt');
  await writeConfig(systemName, config, mode);
  if (mode) outputJson(systemName, config);
}

/** Select an existing system profile, or signal creating a new one (returns ''). */
async function selectSystem(names: string[]): Promise<string> {
  const { select } = await loadPrompts();
  const choice = orCancel(
    await select({
      message: 'Select a system profile',
      options: [
        ...names.map((name) => {
          const p = getSystem(name)!;
          return { value: name, label: name, hint: `${p.username}@${p.url}` };
        }),
        { value: '__new__', label: 'Create a new system profile' },
      ],
    }),
  );
  return choice === '__new__' ? '' : choice;
}

/**
 * Prompt for a brand-new system profile.
 *
 * Order rationale (UX): identity first (URL → Client → Username → Language),
 * credentials last (insecure / ca → password). Asking for a password before
 * the user has named the system feels backwards and forces them to juggle
 * password-manager + paste + URL simultaneously.
 */
async function collectNewSystem(opts: CommandOpts): Promise<CollectedConfig> {
  const { text, confirm, password } = await loadPrompts();
  const url = str(opts.url) || orCancel(await text({
    message: 'SAP URL',
    placeholder: 'https://sap.example.com',
    validate: (value) => ((value ?? '').trim() ? undefined : 'URL is required'),
  }));
  const client = str(opts.client) || orCancel(await text({ message: 'Client', initialValue: '100' }));
  const username = str(opts.username) || orCancel(await text({
    message: 'Username',
    validate: (value) => ((value ?? '').trim() ? undefined : 'Username is required'),
  }));
  const language = str(opts.language) || orCancel(await text({ message: 'Language', initialValue: 'EN' }));

  const insecure = opts.insecure === true
    ? true
    : orCancel(await confirm({
        message: 'Skip SSL certificate verification? (development only)',
        initialValue: false,
      }));
  const ca = insecure
    ? undefined
    : str(opts.ca) || undefined;

  let resolvedPassword = '';
  const fromFlag = str(opts.password);
  if (fromFlag) {
    resolvedPassword = fromFlag;
  } else {
    resolvedPassword = orCancel(await password({ message: 'Password (stored in credential store)' }));
  }

  return {
    url,
    client,
    username,
    password: resolvedPassword,
    language,
    insecure: insecure ? true : undefined,
    ca,
    transport: '',
    pkg: '',
  };
}

/**
 * Resolve the user password. Lookup order: stored > --password > SAP_PASSWORD
 * > TTY prompt (stored back to the credential store). An environment password
 * is runtime-only and never persisted by init.
 */
async function resolvePassword(profileName: string, explicit: string | undefined): Promise<string> {
  const stored = (await getPassword(profileName)) || '';
  if (stored) return stored;
  if (explicit) return explicit;
  const fromEnv = envPassword();
  if (fromEnv) return fromEnv;
  if (process.stdin.isTTY) {
    const { password: promptPassword } = await import('@clack/prompts');
    const entered = await promptPassword({
      message: `Password for '${profileName}' — will be stored in the credential store`,
    });
    if (typeof entered === 'string' && entered.length > 0) {
      await storePassword(profileName, entered);
      return entered;
    }
  }
  return '';
}

/** Use an existing user-level system profile */
async function useExistingSystem(
  profileName: string,
  opts: CommandOpts,
  mode: OutputMode,
): Promise<void> {
  const profile = getSystem(profileName);
  if (!profile) {
    throw new CliError(
      'NOT_FOUND',
      `Profile '${profileName}' not found.`,
      {
        nextSteps: [
          `Create it: 'abap profile add ${profileName} --url <url> --username <user> --password <pass>'.`,
          'Then re-run: abap init --profile <name>',
        ],
        example: `abap profile add ${profileName} --url https://sap.example.com --username USER`,
      },
    );
  }
  assertSupportedAuth(profileName, profile);

  const password = await resolvePassword(profileName, str(opts.password) || undefined);
  const existing = readExistingWorkspaceConfig();

  const config: CollectedConfig = {
    ...profile,
    password,
    // Re-binding preserves workspace defaults unless the flag is explicit —
    // matching the documented "merge, not replace" behavior.
    transport: opts.tr !== undefined ? transportFromOpts(opts) : stringField(existing, 'transport'),
    pkg: opts.package !== undefined ? str(opts.package) : stringField(existing, 'package'),
    sourceDir: opts.sourceDir !== undefined ? str(opts.sourceDir) : optionalStringField(existing, 'sourceDir'),
  };

  if (!config.password) {
    throw new CliError(
      'CONFIG_ERROR',
      `No password stored for profile '${profileName}'.`,
      {
        nextSteps: [
          `Store the password: abap profile set ${profileName} --password <password>`,
          `Then re-run: abap init --profile ${profileName}`,
        ],
        example: `abap init --profile ${profileName} --password <password>`,
        references: CONFIG_ERROR_REFERENCE,
        details: { missing: ['password'], profile: profileName },
      },
    );
  }

  validateInputs(config);
  const probe = await maybeProbe(profileName, opts);
  await handleFileOverwrite(opts.yes === true || opts.nonInteractive === true ? 'overwrite' : 'refuse');
  await writeConfig(profileName, config, mode);

  const icf = await icfDeploymentCheck(mode);
  if (mode) outputJson(profileName, config, probe, icf);
}

/** Run the requested probe layers; throw a structured error if one fails. */
async function maybeProbe(
  systemName: string,
  opts: CommandOpts,
): Promise<{ tls?: ProbeLayerResult; auth?: ProbeLayerResult } | undefined> {
  const wantTls = opts.testTls === true || opts.testConnection === true;
  const wantAuth = opts.testAuth === true || opts.testConnection === true;
  if (!wantTls && !wantAuth) return undefined;

  const probe = await probeSystem(systemName);
  const payload: { tls?: ProbeLayerResult; auth?: ProbeLayerResult } = {};
  if (wantTls) payload.tls = probe.tls;
  if (wantAuth) payload.auth = probe.auth;

  const failed = wantTls && !probe.tls.ok && !probe.tls.skipped
    ? { layer: 'tls' as const, result: probe.tls }
    : wantAuth && !probe.auth.ok && !probe.auth.skipped
      ? { layer: 'auth' as const, result: probe.auth }
      : undefined;
  if (failed) {
    const code = (failed.result.error?.code ?? 'SAP_ERROR') as import('../../output/error-codes.js').ErrorCode;
    const example = failed.layer === 'tls'
      ? `abap profile set ${systemName} --ca ./sap-dev-ca.pem`
      : `abap profile set ${systemName} --password <new>`;
    throw new CliError(
      code,
      `Probe failed at ${failed.layer}: ${failed.result.error?.message ?? 'unknown error'}`,
      {
        details: { layer: failed.layer, system: systemName },
        nextSteps: failed.result.nextSteps,
        example,
      },
    );
  }
  return payload;
}

/** Create/update a system profile from CLI params */
async function createSystemFromParams(opts: CommandOpts, mode: OutputMode): Promise<void> {
  const url = str(opts.url) || process.env.SAP_URL || '';
  const profile: SystemProfile = {
    url,
    client: str(opts.client) || process.env.SAP_CLIENT || '100',
    username: str(opts.username) || process.env.SAP_USER || '',
    language: str(opts.language) || process.env.SAP_LANGUAGE || 'EN',
    insecure: opts.insecure === true ? true : undefined,
    ca: str(opts.ca) || undefined,
  };
  const password = str(opts.password) || '';

  const config: CollectedConfig = {
    ...profile,
    password,
    transport: transportFromOpts(opts) || process.env.SAP_TRANSPORT || '',
    pkg: str(opts.package) || process.env.SAP_PACKAGE || '',
    sourceDir: str(opts.sourceDir) || undefined,
  };
  validateInputs(config);

  const systemName = str(opts.profile) || deriveSystemName(profile);
  await saveProfile(systemName, profile, password, mode);
  await handleFileOverwrite(opts.yes === true || opts.nonInteractive === true ? 'overwrite' : 'refuse');
  await writeConfig(systemName, config, mode);
  const icf = await icfDeploymentCheck(mode, systemName);
  if (mode) outputJson(systemName, config, undefined, icf);
}

/**
 * Read the nearest .abap.json (walking up from cwd, stopping at .git) and print
 * it as JSON. Replaces the legacy `abap config show`. Never connects to SAP.
 */
export async function runInitShowConfig(_opts: CommandOpts, mode: OutputMode): Promise<void> {
  const configPath = findNearestWorkspaceConfig();
  if (!configPath) {
    throw new CliError(
      'CONFIG_ERROR',
      'No .abap.json found (searched cwd and parent directories up to the git boundary).',
      {
        nextSteps: ["Run 'abap init --profile <name> --yes' to create one."],
        example: 'abap init --profile dev --yes',
      },
    );
  }
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const outPath = toOutputPath(configPath);
    throw new CliError('CONFIG_ERROR', `Cannot parse ${outPath}: ${message}.`, {
      file: outPath,
      nextSteps: [`Fix or delete ${outPath} and re-run 'abap init'.`],
    });
  }
  const display = {
    configPath: toOutputPath(path.relative(process.cwd(), configPath)) || '.abap.json',
    ...parsed,
  };
  const human = Object.entries(parsed)
    .map(([k, v]) => `  ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('\n');
  printResult(mode, display, human ? `Workspace config (${display.configPath}):\n${human}` : `Workspace config (${display.configPath}) is empty.`);
}

/**
 * Remove the listed top-level keys from the nearest .abap.json. Refuses without
 * `--yes` in non-TTY. Replaces the legacy `abap config set` (which could only
 * set values, never clear them).
 */
export async function runInitUnset(keys: string[], yes: boolean, mode: OutputMode): Promise<void> {
  if (!yes && !process.stdin.isTTY) {
    throw new CliError(
      'VALIDATION_ERROR',
      '--unset-* is a write operation; confirm with --yes.',
      {
        nextSteps: ["Re-run with --yes, or run interactively in a TTY."],
        example: `abap init --unset-${keys[0] === 'transport' ? 'tr' : keys[0] === 'sourceDir' ? 'source-dir' : keys[0]} --yes`,
      },
    );
  }
  const configPath = findNearestWorkspaceConfig();
  if (!configPath) {
    throw new CliError(
      'CONFIG_ERROR',
      'No .abap.json found (searched cwd and parent directories up to the git boundary).',
      {
        nextSteps: ["Nothing to clear. Run 'abap init --profile <name> --yes' to create one."],
        example: 'abap init --profile dev --yes',
      },
    );
  }
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const outPath = toOutputPath(configPath);
    throw new CliError('CONFIG_ERROR', `Cannot parse ${outPath}: ${message}.`, {
      file: outPath,
    });
  }
  const removed: string[] = [];
  const missing: string[] = [];
  for (const k of keys) {
    if (k in parsed) {
      delete parsed[k];
      removed.push(k);
    } else {
      missing.push(k);
    }
  }
  fs.writeFileSync(configPath, JSON.stringify(parsed, null, 2) + '\n', 'utf-8');
  // Invalidate cached config so the next loadConfig sees the change.
  try {
    const { resetConfig } = await import('../../config/project-config.js');
    resetConfig();
  } catch {
    // best-effort: tests that don't load project-config still work
  }
  const display = { configPath: toOutputPath(path.relative(process.cwd(), configPath)) || '.abap.json', removed, missing };
  const human = removed.length > 0
    ? `Removed from ${display.configPath}: ${removed.join(', ')}${missing.length > 0 ? ` (not present: ${missing.join(', ')})` : ''}.`
    : `No changes to ${display.configPath} (keys not present: ${missing.join(', ')}).`;
  printResult(mode, display, human);
}

/** Find the nearest .abap.json by walking up from cwd, stopping at .git/ or fs root. */
function findNearestWorkspaceConfig(): string | null {
  let dir = path.resolve(process.cwd());
  const seen = new Set<string>();
  while (!seen.has(dir)) {
    seen.add(dir);
    const candidate = path.join(dir, '.abap.json');
    if (fs.existsSync(candidate)) return candidate;
    if (fs.existsSync(path.join(dir, '.git'))) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}
