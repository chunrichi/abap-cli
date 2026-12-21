import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createRequire } from 'module';
import { assertValidProfile } from '../../config/validation.js';
import {
  ENV_SYSTEM_NAME,
  isEnvConnectionComplete,
  readEnvConnection,
  resolveEffectiveProfile,
  type EnvConnection,
} from '../../config/env-config.js';
import { findWorkspaceConfig } from '../../config/project-config.js';
import { toOutputPath } from '../../core/path-output.js';
import { nodeSatisfies } from './node-runtime.js';
import { isSecretStoreDurable } from '../../config/secrets.js';
import { sessionKeyModeForced } from '../../session/key.js';
import { displayPath, SESSION_DIR_ENV, writableHint } from '../../session/store.js';

export type DoctorStatus = 'ok' | 'err';

/** One checked item across environment / config sections. */
export interface DoctorItem {
  key: string;
  status: DoctorStatus;
  message: string;
  /** Concrete action when err — aggregated into nextSteps. */
  suggestion?: string;
  /** Verbose-only detail (exact versions/paths/messages). */
  detail?: string;
}

/** The full doctor report. Sections never throw. */
export interface DoctorReport {
  /** False when any environment / config item is `err`. Always emitted so a
   *  gate can branch on one boolean instead of re-scanning both sections. */
  ok: boolean;
  environment: DoctorItem[];
  config: DoctorItem[];
  nextSteps: string[];
}

/** A safe, reversible fix applied by `abap doctor --fix --yes`. */
export interface DoctorFixApplied {
  /** Stable identifier the agent can branch on (e.g. `config-dir`). */
  id: string;
  /** What was done, one line. */
  action: string;
  /** What it touched — home-anchored, so not cwd-relative (`~/.abap-cli`). */
  target: string;
  /** Whether the change can be undone without data loss. */
  reversible: boolean;
}

/** An err item that is still unresolved after `--fix`. */
export interface DoctorRemaining {
  /** Check key, e.g. `config.workspace`. */
  key: string;
  message: string;
  /** The action that would clear it. */
  nextStep?: string;
}

export interface DoctorOptions {
  verbose?: boolean;
  /** Path to the user systems.json (injectable for tests). */
  configPath?: string;
  /** User home directory (injectable for tests; defaults to os.homedir()). */
  home?: string;
  /** Workspace root for .abap.json checks (defaults to cwd). */
  cwd?: string;
  /** Node.js version to evaluate (injectable for tests; defaults to process.version). */
  nodeVersion?: string;
}

const okItem = (key: string, detail?: string): DoctorItem => ({ key, status: 'ok', message: '', detail });
/** Like okItem but always carries a human-readable message (diagnostics that report facts). */
const okInfo = (key: string, message: string, detail?: string): DoctorItem => ({ key, status: 'ok', message, detail });
const errItem = (key: string, message: string, suggestion?: string, detail?: string): DoctorItem => ({
  key,
  status: 'err',
  message,
  suggestion,
  detail,
});

/** Collapse wording differences (case / whitespace) so identical advice is
 *  emitted once in `nextSteps`. */
function normalizeSuggestion(suggestion: string): string {
  return suggestion.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** One remediation text for every "configuration is missing" finding: the
 *  missing systems.json and the missing .abap.json are cleared by the same
 *  command, so doctor reports the fix once. */
const INIT_SUGGESTION =
  'Run "abap init" (interactive wizard) to create the connection profile and .abap.json, or "abap init --profile <name>" to bind an existing profile.';
const INIT_SUGGESTION_KEY = 'init';

/** How the running CLI was loaded — diagnostics only, never used to gate behavior. */
type InstallKind = 'npm-install' | 'source-checkout' | 'linked-checkout' | 'unknown';

const INSTALL_KIND_LABELS: Record<InstallKind, string> = {
  'npm-install': 'npm install',
  'source-checkout': 'source checkout',
  'linked-checkout': 'linked dev checkout',
  unknown: 'unknown layout',
};

interface InstallInfo {
  version: string;
  /** package.json the version was read from, or '' when it could not be located. */
  packageJson: string;
  /** Directory containing package.json. */
  packageDir: string;
  /** packageDir after resolving symlinks. */
  realPath: string;
  /** Detected install layout. */
  kind: InstallKind;
}

/**
 * Locate the package.json the running CLI was loaded from. Reuses the same
 * createRequire(import.meta.url) technique as output/meta.ts, which resolves a
 * fixed relative path to the package root. This module sits one directory
 * deeper than meta.ts (`flows/setup` vs `output`) and also runs straight from
 * `src/` under vitest, so both plausible depths are attempted.
 */
function resolvePackageJson(): string | undefined {
  const require = createRequire(import.meta.url);
  for (const rel of ['../../../../package.json', '../../../../../package.json']) {
    try {
      return require.resolve(rel);
    } catch {
      // Not this layout — try the next candidate depth.
    }
  }
  return undefined;
}

/**
 * Read install provenance for `abap doctor`: the version the process actually
 * loaded, the directory it came from, and whether that is a published npm
 * install, a source checkout, or a symlinked dev checkout. Feedback F-20 was a
 * reported "version change" that was really an install/branch switch, so the
 * doctor surfaces identity instead of trusting `--version` alone. Never throws.
 */
function readInstallInfo(): InstallInfo {
  const unknown: InstallInfo = {
    version: 'unknown',
    packageJson: '',
    packageDir: '',
    realPath: '',
    kind: 'unknown',
  };
  try {
    const packageJson = resolvePackageJson();
    if (!packageJson) return unknown;
    const packageDir = path.dirname(packageJson);

    let version = 'unknown';
    try {
      const parsed = JSON.parse(fs.readFileSync(packageJson, 'utf-8')) as { version?: string };
      version = parsed.version ?? 'unknown';
    } catch {
      // Unreadable/corrupt package.json: still report where the CLI was loaded from.
    }

    // A realpath that differs from the loaded path means the package directory
    // is reached through a symlink (npm link / dev checkout). A path inside
    // node_modules is a regular install; .git or src next to package.json is a
    // checkout used in place.
    let realPath = packageDir;
    try {
      realPath = fs.realpathSync(packageDir);
    } catch {
      // keep the unresolved path
    }
    const linked = realPath !== packageDir;
    const inNodeModules = packageDir.split(path.sep).includes('node_modules');
    const looksLikeSource =
      fs.existsSync(path.join(packageDir, '.git')) || fs.existsSync(path.join(packageDir, 'src'));

    const kind: InstallKind = inNodeModules
      ? 'npm-install'
      : linked
        ? 'linked-checkout'
        : looksLikeSource
          ? 'source-checkout'
          : 'unknown';

    return { version, packageJson, packageDir, realPath, kind };
  } catch {
    return unknown;
  }
}

/** Read systems.json as a record — never throws; reports parse errors as items. */
function readSystems(configPath: string): {
  systems: Record<string, unknown>;
  error?: { message: string; suggestion: string; missing: boolean };
} {
  try {
    if (!fs.existsSync(configPath)) {
      return {
        systems: {},
        error: { message: `Config file not found: ${configPath}`, suggestion: INIT_SUGGESTION, missing: true },
      };
    }
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { systems?: Record<string, unknown> };
    return { systems: parsed.systems ?? {} };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      systems: {},
      error: {
        message: `Cannot parse config file ${configPath}: ${message}`,
        suggestion: `Fix or delete ${configPath}, then re-run "abap doctor".`,
        missing: false,
      },
    };
  }
}

/**
 * Run the doctor check (environment + config). Never throws for probe or
 * config failures — findings are items in the report.
 *
 * Doctor is a read-only diagnostic — it intentionally does not probe live
 * SAP systems. Use `abap profile test <name>` for connection diagnostics;
 * probing here would risk triggering interactive credential prompts and
 * muddying the env/config signal.
 */
export async function runDoctorChecks(opts: DoctorOptions = {}): Promise<DoctorReport> {
  const verbose = opts.verbose ?? false;
  const home = opts.home ?? os.homedir();
  const configPath = opts.configPath ?? path.join(home, '.abap-cli', 'systems.json');
  const cwd = opts.cwd ?? process.cwd();

  const environment: DoctorItem[] = [];
  const config: DoctorItem[] = [];
  const suggestions: string[] = [];
  const suggestionKeys = new Set<string>();

  /** Collect a suggestion once per remediation family. `suggestionKey` groups
   *  advice that overlaps even when the wording differs (e.g. a missing
   *  systems.json and a missing .abap.json are both repaired by `abap init`),
   *  so nextSteps does not repeat the same command twice. */
  const push = (section: DoctorItem[], item: DoctorItem, suggestionKey?: string) => {
    section.push(item);
    if (item.status !== 'err' || !item.suggestion) return;
    const key = suggestionKey ?? normalizeSuggestion(item.suggestion);
    if (suggestionKeys.has(key)) return;
    suggestionKeys.add(key);
    suggestions.push(item.suggestion);
  };

  // --- environment ---
  const nodeVersion = opts.nodeVersion ?? process.version;
  push(
    environment,
    nodeSatisfies(nodeVersion)
      ? okItem('env.node', verbose ? `node ${nodeVersion}` : undefined)
      : errItem(
          'env.node',
          `Node ${nodeVersion} is outside the supported Node.js range (Node 22 LTS 22.23.4+ or Node 24 LTS 24.22.1+).`,
          'Install Node.js 22.23.4+ (Node 22 LTS) or 24.22.1+ (Node 24 LTS).',
        ),
  );

  // Connection-related SAP_* environment variables, if any. Values are never
  // echoed (SAP_PASSWORD is a secret); only the variable names are listed.
  let envConnection: EnvConnection | null = null;
  let envConnectionIssue: string | undefined;
  try {
    envConnection = readEnvConnection();
    if (isEnvConnectionComplete(envConnection)) {
      // Validates URL/client/language/insecure values the same way loadConfig does.
      resolveEffectiveProfile(null, process.env);
    }
  } catch (error: unknown) {
    envConnectionIssue = error instanceof Error ? error.message : String(error);
  }
  const envUsable = envConnection !== null && isEnvConnectionComplete(envConnection) && !envConnectionIssue;
  if (envConnectionIssue) {
    push(
      environment,
      errItem('env.connection', envConnectionIssue, 'Fix or unset the offending SAP_* environment variable.'),
    );
  } else if (envConnection && envConnection.present.length > 0) {
    const names = envConnection.present.join(', ');
    push(environment, okInfo('env.connection', `Connection environment: ${names}`, names));
  }
  push(
    environment,
    process.versions.openssl
      ? okItem('env.tls', verbose ? `openssl ${process.versions.openssl}` : undefined)
      : errItem('env.tls', 'No OpenSSL runtime detected.', 'Reinstall Node.js with OpenSSL support.'),
  );

  // Install provenance (F-20): report which build this process is actually
  // running so a version that looks "wrong" can be traced to an install or
  // branch switch. Purely diagnostic — always ok, never fails the doctor run.
  const install = readInstallInfo();
  const installLabel = INSTALL_KIND_LABELS[install.kind];
  push(
    environment,
    okInfo(
      'env.install',
      install.packageJson
        ? `abap-cli ${install.version} loaded from ${install.packageDir} (${installLabel})`
        : `abap-cli ${install.version} — install location could not be resolved`,
      verbose
        ? [
            `version ${install.version}`,
            `package.json ${install.packageJson || 'unresolved'}`,
            `dir ${install.packageDir || 'unresolved'}`,
            `realpath ${install.realPath || 'unresolved'}`,
            `layout ${installLabel}`,
          ].join('; ')
        : undefined,
    ),
  );

  const sys = readSystems(configPath);
  push(
    environment,
    sys.error
      ? sys.error.missing && envUsable
        ? okInfo('env.config', 'not required when the connection comes from the environment', verbose ? configPath : undefined)
        : errItem('env.config', sys.error.message, sys.error.suggestion)
      : okItem('env.config', verbose ? configPath : undefined),
    sys.error?.missing && !envUsable ? INIT_SUGGESTION_KEY : undefined,
  );

  // Dependency sanity, part 1: packages that the shipped `dist` imports
  // statically. `aff/schema-validator.ts` does a top-level ESM import of `ajv`
  // and `ajv-formats`, so a missing copy aborts the process before commander
  // even parses `--help`, and the failure used to be masked by the top-level
  // error handler (feedback F-01). Probing here turns that into an actionable
  // doctor item. These are declared in `dependencies` now; the check guards
  // against broken/partial installs and third-party repackaging.
  const requiredDeps = ['ajv', 'ajv-formats'];
  const depProblems: string[] = [];
  const depDetails: string[] = [];
  for (const dep of requiredDeps) {
    try {
      await import(dep);
      depDetails.push(`${dep} ok`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      depProblems.push(`${dep} unavailable (${message})`);
    }
  }

  // Dependency sanity, part 2: a working credential store should be
  // available. Native OS keychain (cmdkey / security / secret-tool) is preferred
  // when usable; the encrypted file vault under ~/.abap-cli/vault is the
  // portable fallback (headless Linux servers, containers). The dispatcher
  // resolves the active backend and we surface its isAvailable() probe result.
  let keychainOk = false;
  let keychainDetail = '';
  try {
    const { resolveBackend } = await import('../../config/secrets.js');
    const backend = await resolveBackend();
    if (await backend.isAvailable()) {
      keychainOk = true;
      keychainDetail = `credential store '${backend.name}' available`;
    } else {
      keychainDetail = `credential store '${backend.name}' reported unavailable`;
    }
  } catch (error: unknown) {
    keychainDetail = `no credential store available: ${error instanceof Error ? error.message : String(error)}`;
  }

  const depsOk = depProblems.length === 0 && keychainOk;
  const depsDetail = [keychainDetail, ...depDetails].join('; ');
  push(
    environment,
    depsOk
      ? okItem('env.deps', verbose ? depsDetail : undefined)
      : errItem(
          'env.deps',
          [...depProblems, keychainOk ? '' : keychainDetail].filter(Boolean).join('; '),
          depProblems.length > 0
            ? 'Reinstall the CLI so its runtime dependencies are present: `npm i -g abap-cli` (or `npm install` in a checkout).'
            : 'Ensure your home directory is writable: the encrypted file vault lives under ~/.abap-cli/vault. No Secret Service (D-Bus keyring) is required on Linux. For a specific backend set ABAP_CLI_KEYCHAIN_BACKEND=file / native.',
          verbose ? depsDetail : undefined,
        ),
  );

  // --- config ---
  for (const [name, profile] of Object.entries(sys.systems)) {
    const p = profile as { url?: string; client?: string; username?: string; language?: string };
    try {
      assertValidProfile({ url: p.url ?? '', client: p.client, username: p.username ?? '', language: p.language });
      push(config, okItem(`config.profile.${name}`, verbose ? `profile '${name}' valid` : undefined));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      push(
        config,
        errItem(
          `config.profile.${name}`,
          `Profile '${name}' is invalid: ${message}`,
          `Fix the profile: abap profile set ${name} --url <url> --username <user>`,
        ),
      );
    }
  }

  // Active workspace system (.abap.json) resolves to a configured profile.
  // The search starts at cwd and walks up to the nearest .abap.json (or stops at
  // the repo root / filesystem root) — see findWorkspaceConfig.
  const workspacePath: string | null = findWorkspaceConfig(cwd);
  let activeSystem: string | undefined;
  if (workspacePath) {
    try {
      const ws = JSON.parse(fs.readFileSync(workspacePath, 'utf-8')) as { system?: string };
      activeSystem = ws.system;
      const workspaceLabel = toOutputPath(path.relative(cwd, workspacePath)) || '.abap.json';
      if (activeSystem === ENV_SYSTEM_NAME && envUsable && !(activeSystem in sys.systems)) {
        push(
          config,
          okItem('config.active', verbose ? `active system: env (environment connection, ${workspaceLabel})` : undefined),
        );
      } else if (activeSystem && !(activeSystem in sys.systems)) {
        push(
          config,
          errItem(
            'config.active',
            `Workspace references unknown system '${activeSystem}'.`,
            envUsable
              ? `Use the environment connection (set "system": "${ENV_SYSTEM_NAME}" in ${workspaceLabel}) or create the profile: abap profile add ${activeSystem} --url <url> --username <user>`
              : `Create the profile: abap profile add ${activeSystem} --url <url> --username <user>`,
          ),
        );
      } else if (activeSystem) {
        push(
          config,
          okItem(
            'config.active',
            verbose ? `active system: ${activeSystem} (${workspaceLabel})` : undefined,
          ),
        );
      } else if (envUsable) {
        push(
          config,
          okInfo('config.active', 'Connection from environment (no system binding).'),
        );
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      push(
        config,
        errItem('config.active', `Cannot parse workspace config: ${message}`, 'Fix or delete .abap.json, then re-run abap doctor.'),
      );
    }
  } else if (envUsable) {
    push(
      config,
      okInfo('config.workspace', 'Connection from environment (SAP_URL/SAP_USER); no .abap.json required.'),
    );
  } else {
    push(
      config,
      errItem(
        'config.workspace',
        'No workspace config (.abap.json) found in the current directory or any ancestor.',
        INIT_SUGGESTION,
      ),
      INIT_SUGGESTION_KEY,
    );
  }

  // Session reuse is local (it only needs the store path + key source), so
  // doctor can explain a degraded setup without touching SAP: a read-only HOME
  // without a writable workspace store means "one login + logout per command".
  await addSessionItems(environment, push, { home, cwd, verbose });

  // Connection probing intentionally lives outside doctor. Use
  // `abap profile test <name>` for live connectivity diagnostics; doctor
  // stays read-only and offline.

  return { ok: isOk(environment, config), environment, config, nextSteps: suggestions };
}

/**
 * Session-store / session-key diagnostics (offline, read-only, no keychain
 * probe): reports the store that a SAP command would actually use and whether
 * session reuse is possible there. A read-only HOME plus a writable workspace
 * store is normal for sandboxed agents and counts as ok.
 */
async function addSessionItems(
  environment: DoctorItem[],
  push: (section: DoctorItem[], item: DoctorItem, suggestionKey?: string) => void,
  opts: { home: string; cwd: string; verbose: boolean },
): Promise<void> {
  const candidates: Array<{ kind: 'env' | 'home' | 'workspace'; dir: string }> = [];
  const envDir = process.env[SESSION_DIR_ENV]?.trim();
  if (envDir) candidates.push({ kind: 'env', dir: path.resolve(envDir) });
  candidates.push({ kind: 'home', dir: path.join(opts.home, '.abap-cli', 'sessions') });
  const workspaceConfig = findWorkspaceConfig(opts.cwd);
  if (workspaceConfig) {
    candidates.push({ kind: 'workspace', dir: path.join(path.dirname(workspaceConfig), '.abap-cli', 'sessions') });
  }
  const active = candidates.find((c) => writableHint(c.dir)) ?? null;
  if (active) {
    push(
      environment,
      okInfo(
        'session.store',
        `Session store is writable (${active.kind}).`,
        opts.verbose ? displayPath(active.dir) : undefined,
      ),
    );
  } else {
    push(
      environment,
      errItem(
        'session.store',
        'No writable session store: session reuse is disabled and every command logs in and out again.',
        'Set ABAP_CLI_SESSION_DIR to a writable directory (or make ~/.abap-cli writable) to enable session reuse.',
      ),
    );
  }

  const durable = await isSecretStoreDurable();
  if (sessionKeyModeForced()) {
    push(environment, okInfo('session.key', 'Session key: derived (forced by ABAP_CLI_SESSION_KEY_MODE).'));
  } else if (!durable) {
    push(
      environment,
      okInfo(
        'session.key',
        'Session key store is test/CI-only; session reuse is disabled and every command logs in and out again.',
      ),
    );
  } else {
    let label = 'credential store';
    try {
      const { resolveBackend } = await import('../../config/secrets.js');
      const backend = await resolveBackend();
      label = backend.name === 'file' ? 'encrypted file vault' : `OS keychain (${backend.name})`;
    } catch {
      // Fall back to the generic label when the backend probe is inconclusive.
    }
    push(environment, okInfo('session.key', `Session key: ${label}.`));
  }
}

/** True iff every environment / config item is `ok`. */
function isOk(environment: DoctorItem[], config: DoctorItem[]): boolean {
  return ![...environment, ...config].some((item) => item.status === 'err');
}

/** The err items a `--fix` run could not clear (post-fix re-diagnosis). */
export function remainingIssues(report: DoctorReport): DoctorRemaining[] {
  const out: DoctorRemaining[] = [];
  for (const item of [...report.environment, ...report.config]) {
    if (item.status !== 'err') continue;
    out.push({
      key: item.key,
      message: item.message,
      ...(item.suggestion ? { nextStep: item.suggestion } : {}),
    });
  }
  return out;
}

/** Safe, reversible fixes for `doctor --fix`. Returns what was applied
 *  (structured so an agent can report exactly what changed vs. what remains). */
export function applySafeFixes(home: string = os.homedir()): DoctorFixApplied[] {
  const applied: DoctorFixApplied[] = [];
  const dir = path.join(home, '.abap-cli');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    applied.push({
      id: 'config-dir',
      action: 'Created the CLI config directory with 0700 permissions.',
      target: '~/.abap-cli',
      reversible: true,
    });
  }
  return applied;
}
