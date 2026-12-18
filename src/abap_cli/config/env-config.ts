/**
 * Environment-provided connection settings (runtime-only).
 *
 * `SAP_*` environment variables can supply SAP connection information without
 * touching `~/.abap-cli/systems.json`, `.abap.json` or the credential store:
 *
 *   - `SAP_PASSWORD` overrides any stored password and skips the credential
 *     store entirely (useful in containers / CI / sandboxed agent shells);
 *   - `SAP_URL` / `SAP_USER` / `SAP_CLIENT` / `SAP_LANGUAGE` /
 *     `SAP_INSECURE` / `SAP_CA` override the resolved profile fields;
 *   - `SAP_URL` + `SAP_USER` define a complete connection on their own
 *     ("env" profile) when the workspace has no bound profile;
 *   - `SAP_TRANSPORT` / `SAP_PACKAGE` fill workspace defaults when
 *     `.abap.json` leaves them empty.
 *
 * Values are read per process and never written to disk. Invalid values fail
 * with CONFIG_ERROR naming the offending variable; secrets never appear in
 * error messages or diagnostics.
 */
import { createHash } from 'node:crypto';
import { CliError } from '../output/json.js';
import { CONFIG_ERROR_REFERENCE } from './recovery.js';
import { normalizeProfileUrl } from './validation.js';
import { getSystem, type SystemProfile } from './user-config.js';
import { getPassword } from './secrets.js';
import { parseProfileTier, resolveStoredProfileTier, type ProfileTier } from './profile-tier.js';

/** System name reported for a connection defined purely by environment variables. */
export const ENV_SYSTEM_NAME = 'env';

export const ENV_VARS = {
  url: 'SAP_URL',
  username: 'SAP_USER',
  password: 'SAP_PASSWORD',
  client: 'SAP_CLIENT',
  language: 'SAP_LANGUAGE',
  insecure: 'SAP_INSECURE',
  ca: 'SAP_CA',
  transport: 'SAP_TRANSPORT',
  package: 'SAP_PACKAGE',
  tier: 'SAP_TIER',
} as const;

export interface EnvConnection {
  url?: string;
  username?: string;
  password?: string;
  client?: string;
  language?: string;
  insecure?: boolean;
  ca?: string;
  tier?: ProfileTier;
  /** Names of the connection variables that are set (never values). */
  present: string[];
}

export interface EffectiveProfile {
  profile: SystemProfile;
  /** Environment variables that contributed to this profile (names only). */
  envVars: string[];
  /** True when no stored profile exists and env supplies the connection. */
  envOnly: boolean;
}

function trimmed(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmedValue = value.trim();
  return trimmedValue === '' ? undefined : trimmedValue;
}

/** Raw SAP password from the environment; empty string counts as unset. */
export function envPassword(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[ENV_VARS.password];
  return value !== undefined && value !== '' ? value : undefined;
}

function parseInsecure(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const value = raw.toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw envError(ENV_VARS.insecure, `expected 1/true/yes or 0/false/no, got '${raw}'`);
}

function envError(name: string, message: string): CliError {
  return new CliError('CONFIG_ERROR', `Invalid ${name}: ${message}`, {
    details: { env: name },
    nextSteps: [`Fix or unset ${name} in the environment.`],
    references: CONFIG_ERROR_REFERENCE,
  });
}

export function readEnvConnection(env: NodeJS.ProcessEnv = process.env): EnvConnection {
  const url = trimmed(env, ENV_VARS.url);
  const username = trimmed(env, ENV_VARS.username);
  const password = envPassword(env);
  const client = trimmed(env, ENV_VARS.client);
  const language = trimmed(env, ENV_VARS.language);
  const insecureRaw = trimmed(env, ENV_VARS.insecure);
  const insecure = parseInsecure(insecureRaw);
  const ca = trimmed(env, ENV_VARS.ca);
  const tierRaw = trimmed(env, ENV_VARS.tier);
  let tier: ProfileTier | undefined;
  if (tierRaw !== undefined) {
    tier = parseProfileTier(tierRaw);
    if (!tier) throw envError(ENV_VARS.tier, `expected one of dev, qa, prod, got '${tierRaw}'`);
  }

  const present: string[] = [];
  if (url !== undefined) present.push(ENV_VARS.url);
  if (username !== undefined) present.push(ENV_VARS.username);
  if (password !== undefined) present.push(ENV_VARS.password);
  if (client !== undefined) present.push(ENV_VARS.client);
  if (language !== undefined) present.push(ENV_VARS.language);
  if (insecureRaw !== undefined) present.push(ENV_VARS.insecure);
  if (ca !== undefined) present.push(ENV_VARS.ca);
  if (tierRaw !== undefined) present.push(ENV_VARS.tier);

  return {
    ...(url !== undefined ? { url } : {}),
    ...(username !== undefined ? { username } : {}),
    ...(password !== undefined ? { password } : {}),
    ...(client !== undefined ? { client } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(insecure !== undefined ? { insecure } : {}),
    ...(ca !== undefined ? { ca } : {}),
    ...(tier !== undefined ? { tier } : {}),
    present,
  };
}

export interface EnvWorkspaceDefaults {
  transport?: string;
  package?: string;
}

/** Workspace defaults from `SAP_TRANSPORT` / `SAP_PACKAGE`. */
export function readEnvWorkspace(env: NodeJS.ProcessEnv = process.env): EnvWorkspaceDefaults {
  const transport = trimmed(env, ENV_VARS.transport);
  const pkg = trimmed(env, ENV_VARS.package);
  return {
    ...(transport !== undefined ? { transport } : {}),
    ...(pkg !== undefined ? { package: pkg } : {}),
  };
}

function validatedUrl(raw: string): string {
  try {
    return normalizeProfileUrl(raw).url;
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw envError(ENV_VARS.url, reason);
  }
}

function validatedClient(raw: string): string {
  if (!/^\d{3}$/.test(raw)) {
    throw envError(ENV_VARS.client, `expected a 3-digit client, got '${raw}'`);
  }
  return raw;
}

function validatedLanguage(raw: string): string {
  if (!/^[a-zA-Z]{2}$/.test(raw)) {
    throw envError(ENV_VARS.language, `expected a 2-letter language code, got '${raw}'`);
  }
  return raw;
}

/**
 * Merge environment settings onto a stored profile (or build the env-only
 * profile when `base` is null and `SAP_URL` + `SAP_USER` are both set).
 * Returns null when no stored profile exists and env does not define a
 * complete connection.
 */
export function resolveEffectiveProfile(
  base: SystemProfile | null,
  env: NodeJS.ProcessEnv = process.env,
): EffectiveProfile | null {
  const e = readEnvConnection(env);

  if (!base) {
    if (!e.url || !e.username) return null;
    const profile: SystemProfile = {
      url: validatedUrl(e.url),
      client: e.client !== undefined ? validatedClient(e.client) : '100',
      username: e.username,
      language: e.language !== undefined ? validatedLanguage(e.language) : 'EN',
      ...(e.insecure !== undefined ? { insecure: e.insecure } : {}),
      ...(e.ca !== undefined ? { ca: e.ca } : {}),
      ...(e.tier !== undefined ? { tier: e.tier } : {}),
    };
    return { profile, envVars: [...e.present], envOnly: true };
  }

  // Validate the stored tier even when no env override is supplied.
  resolveStoredProfileTier(base.tier);
  const profile: SystemProfile = { ...base };
  const envVars: string[] = [];
  if (e.url !== undefined) {
    profile.url = validatedUrl(e.url);
    envVars.push(ENV_VARS.url);
  }
  if (e.username !== undefined) {
    profile.username = e.username;
    envVars.push(ENV_VARS.username);
  }
  if (e.password !== undefined) envVars.push(ENV_VARS.password);
  if (e.client !== undefined) {
    profile.client = validatedClient(e.client);
    envVars.push(ENV_VARS.client);
  }
  if (e.language !== undefined) {
    profile.language = validatedLanguage(e.language);
    envVars.push(ENV_VARS.language);
  }
  if (e.insecure !== undefined) {
    profile.insecure = e.insecure;
    envVars.push(ENV_VARS.insecure);
  }
  if (e.ca !== undefined) {
    profile.ca = e.ca;
    envVars.push(ENV_VARS.ca);
  }
  if (e.tier !== undefined) {
    profile.tier = e.tier;
    envVars.push(ENV_VARS.tier);
  }
  return { profile, envVars, envOnly: false };
}

/**
 * Effective profile for a named system: stored profile overlaid with env
 * overrides, or the env-only profile when `name` is the reserved `env` name.
 */
export function getEffectiveProfile(name: string, env: NodeJS.ProcessEnv = process.env): EffectiveProfile | null {
  const stored = getSystem(name);
  if (stored) return resolveEffectiveProfile(stored, env);
  if (name === ENV_SYSTEM_NAME) return resolveEffectiveProfile(null, env);
  return null;
}

/**
 * Runtime password resolution: `SAP_PASSWORD` wins and never touches the
 * credential store; otherwise the stored password is read as before.
 */
export async function getRuntimePassword(account: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const fromEnv = envPassword(env);
  if (fromEnv !== undefined) return fromEnv;
  return getPassword(account);
}

export function hasAnyEnvConnection(e: EnvConnection): boolean {
  return e.present.length > 0;
}

export function isEnvConnectionComplete(e: EnvConnection): boolean {
  return e.url !== undefined && e.username !== undefined;
}

/** CONFIG_ERROR for a partially configured environment connection. */
export function incompleteEnvConnectionError(e: EnvConnection): CliError {
  const missing: string[] = [];
  if (!e.url) missing.push(ENV_VARS.url);
  if (!e.username) missing.push(ENV_VARS.username);
  return new CliError('CONFIG_ERROR', `Incomplete environment connection: set ${missing.join(' and ')}.`, {
    details: { missing, env: true },
    nextSteps: [
      `Set ${missing.join(' and ')} (plus ${ENV_VARS.password} for credentials) to connect from the environment.`,
      'Or create a profile: abap profile add <name> --url <url> --username <user>',
    ],
    example: 'SAP_URL=https://sap.example.com:44300 SAP_USER=DEV SAP_PASSWORD=*** abap whoami',
    references: CONFIG_ERROR_REFERENCE,
  });
}

/**
 * Stable signature of the connection environment used to invalidate the
 * project-config cache when env vars change inside one process.
 */
export function envConnectionStamp(env: NodeJS.ProcessEnv = process.env): string {
  const values = [
    ENV_VARS.url,
    ENV_VARS.username,
    ENV_VARS.password,
    ENV_VARS.client,
    ENV_VARS.language,
    ENV_VARS.insecure,
    ENV_VARS.ca,
    ENV_VARS.transport,
    ENV_VARS.package,
    ENV_VARS.tier,
  ].map((name) => env[name] ?? '');
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

/** Names of env variables overriding a stored profile (for display). */
export function envOverrideNamesForStored(env: NodeJS.ProcessEnv = process.env): string[] {
  const e = readEnvConnection(env);
  const names: string[] = [];
  if (e.url !== undefined) names.push(ENV_VARS.url);
  if (e.username !== undefined) names.push(ENV_VARS.username);
  if (e.password !== undefined) names.push(ENV_VARS.password);
  if (e.client !== undefined) names.push(ENV_VARS.client);
  if (e.language !== undefined) names.push(ENV_VARS.language);
  if (e.insecure !== undefined) names.push(ENV_VARS.insecure);
  if (e.ca !== undefined) names.push(ENV_VARS.ca);
  if (e.tier !== undefined) names.push(ENV_VARS.tier);
  return names;
}
