/**
 * Secrets storage — backend dispatcher.
 *
 * Resolves the platform-appropriate `SecretsBackend` on first use:
 *   1. `ABAP_CLI_KEYCHAIN_BACKEND` env var (`file` | `native` | `keytar` |
 *      `none` | `fixture`) forces a specific backend. `file` uses the
 *      encrypted vault under `~/.abap-cli/vault/`; `keytar` requires the
 *      optional dependency; `none` disables credential storage entirely;
 *      `fixture` is a read-only test backend (`ABAP_CLI_KEYCHAIN_FIXTURE_PASSWORD`)
 *      that never touches the OS — use it in CI/E2E so no prompt can block tests.
 *   2. Default: native OS keychain (`cmdkey` / `security` / `secret-tool`) when
 *      it is actually usable, then the portable encrypted file vault
 *      (`~/.abap-cli/vault/`, 0600). Headless Linux servers and containers
 *      without a Secret Service land in the file vault instead of failing with
 *      "No keychain backend available"; macOS / Windows keep their native
 *      keychain entries. `keytar` is opt-in only.
 *
 * The native backend uses the same `SERVICE` / account-key conventions as
 * the legacy `keytar` backend so credentials persist across upgrades and
 * platforms (macOS users migrating from Windows keep their password visible).
 *
 * Public API is re-exported for:
 *   - `flows/setup/profile.ts`, `flows/setup/init.ts`
 *   - `clients/probe.ts`, `adc/runtime-probe.ts`
 *   - `session/key.ts`, `session/jar.ts`
 * Adding a new backend only requires dropping a file under `secrets/` and
 * adding it to the resolver below.
 */
import { CliError } from '../output/json.js';
import { CONFIG_ERROR_REFERENCE } from './recovery.js';
import { createNativeBackend } from './secrets/native.js';
import { createKeytarBackend, tryCreateKeytarBackend } from './secrets/keytar.js';
import { createFileBackend } from './secrets/file.js';
import type { SecretsBackend, SecretKind } from './secrets-types.js';

const SERVICE = 'abap-cli';

/** Account name for the global session-jar encryption key. */
export const SESSION_KEYCHAIN_ACCOUNT = 'abap-cli/session-key';

/* Re-export so existing call sites keep `import { SecretsBackend } from '../secrets.js'` */
export type { SecretsBackend };

/* ─────────── Backend resolution ─────────── */

let cachedBackend: SecretsBackend | undefined;

/**
 * Resolve the active secrets backend. Memoised for the process lifetime so
 * `doctor` / `profile test` don't pay the keychain probe cost repeatedly.
 *
 * Selection rules:
 *   - `ABAP_CLI_KEYCHAIN_BACKEND=file` → encrypted file vault (no OS helper needed)
 *   - `ABAP_CLI_KEYCHAIN_BACKEND=keytar` → keytar (throws if absent)
 *   - `ABAP_CLI_KEYCHAIN_BACKEND=native` → native (throws if unsupported)
 *   - `ABAP_CLI_KEYCHAIN_BACKEND=none` → disabled backend (no OS keychain prompts)
 *   - `ABAP_CLI_KEYCHAIN_BACKEND=fixture` → test backend (fixed password, no OS access)
 *   - Otherwise: native OS keychain first when usable, then the encrypted file
 *     vault; keytar is not used unless explicitly selected.
 *
 * Why native-first: both backends use the same `SERVICE` / account names, so
 * existing entries stay readable. The difference is the item's keychain ACL:
 * a native backend delegates to a platform-signed helper (`/usr/bin/security`,
 * `cmdkey.exe`, `secret-tool`), so the trusted application is stable across
 * upgrades. keytar writes items whose ACL trusts the node binary's cdhash; a
 * Homebrew node upgrade invalidates it and macOS then prompts for keychain
 * access on every read. The reference implementation (`vscode_abap_remote_fs`)
 * dropped keytar for the same reason, delegating to VS Code's secure storage.
 */
/** Explicitly disabled backend — CI/tests only; never touches the OS keychain. */
function createDisabledBackend(): SecretsBackend {
  return {
    name: 'disabled',
    async get() {
      return null;
    },
    async set() {
      throw new CliError(
        'CONFIG_ERROR',
        'Keychain disabled (ABAP_CLI_KEYCHAIN_BACKEND=none): refusing to store credentials.',
      );
    },
    async delete() {
      return false;
    },
    async isAvailable() {
      return false;
    },
  };
}

/** Test/CI backend: fixed password from env + in-memory storage; never touches the OS. */
function createFixtureBackend(): SecretsBackend {
  const value = process.env.ABAP_CLI_KEYCHAIN_FIXTURE_PASSWORD ?? '';
  const memory = new Map<string, string>();
  return {
    name: 'fixture',
    async get(account, kind) {
      if (kind === 'password') return memory.get(account) ?? (value || null);
      return memory.get(`${account}:${kind}`) ?? null;
    },
    async set(account, kind, secret) {
      memory.set(kind === 'password' ? account : `${account}:${kind}`, secret);
    },
    async delete(account, kind) {
      return memory.delete(kind === 'password' ? account : `${account}:${kind}`);
    },
    async isAvailable() {
      return true;
    },
  };
}

export async function resolveBackend(): Promise<SecretsBackend> {
  if (cachedBackend) return cachedBackend;

  const choice = process.env.ABAP_CLI_KEYCHAIN_BACKEND?.toLowerCase();
  if (choice === 'fixture') {
    cachedBackend = createFixtureBackend();
    return cachedBackend;
  }
  if (choice === 'none' || choice === 'disabled') {
    cachedBackend = createDisabledBackend();
    return cachedBackend;
  }
  if (choice === 'file') {
    cachedBackend = createFileBackend();
    return cachedBackend;
  }
  if (choice === 'keytar') {
    cachedBackend = createKeytarBackend();
    return cachedBackend;
  }
  if (choice === 'native') {
    cachedBackend = createNativeBackend();
    return cachedBackend;
  }

  // Default: native OS keychain first when it is actually usable (macOS
  // security / Windows Credential Manager / a reachable Linux Secret Service).
  try {
    const native = createNativeBackend();
    if (await native.isAvailable()) {
      cachedBackend = native;
      return cachedBackend;
    }
  } catch {
    // Unsupported platform or helper failure — fall through to the file vault.
  }

  // Portable fallback: encrypted file vault under ~/.abap-cli/vault/.
  try {
    const file = createFileBackend();
    if (await file.isAvailable()) {
      cachedBackend = file;
      return cachedBackend;
    }
  } catch {
    // Fall through to the final CONFIG_ERROR below.
  }

  const keytar = tryCreateKeytarBackend();
  if (keytar) {
    cachedBackend = keytar;
    return cachedBackend;
  }

  throw new CliError('CONFIG_ERROR',
    'No credential store available. Ensure your home directory is writable for the encrypted file vault under ~/.abap-cli/vault, or force a backend with ABAP_CLI_KEYCHAIN_BACKEND.', {
      nextSteps: [
        'Check that your home directory is writable (the file vault stores 0600 files under ~/.abap-cli/vault).',
        'Or force a backend: ABAP_CLI_KEYCHAIN_BACKEND=file (encrypted vault) / native (OS keychain helper) / keytar (optional npm dependency).',
      ],
      example: 'abap profile set <name> --password <password>',
      references: CONFIG_ERROR_REFERENCE,
    });
}

/** Test-only: forget the cached backend. */
export function _resetBackendForTesting(): void {
  cachedBackend = undefined;
}

/**
 * Whether the active secret store persists values across processes.
 *
 * The `fixture` and `disabled` backends are test/CI stand-ins: anything
 * written there is gone on the next invocation, so a session-jar key stored
 * through them could never decrypt the jar again. Session reuse is disabled
 * for such stores.
 */
export async function isSecretStoreDurable(): Promise<boolean> {
  const backend = await resolveBackend();
  return backend.name !== 'fixture' && backend.name !== 'disabled';
}

/* ─────────── Public API ─────────── */

function accountKey(account: string, kind: SecretKind): string {
  if (kind === 'session-key') return SESSION_KEYCHAIN_ACCOUNT;
  return account;
}

export async function storePassword(account: string, password: string): Promise<void> {
  const backend = await resolveBackend();
  await backend.set(account, 'password', password);
}

export async function getPassword(account: string): Promise<string | null> {
  const backend = await resolveBackend();
  return backend.get(account, 'password');
}

export async function deletePassword(account: string): Promise<boolean> {
  const backend = await resolveBackend();
  return backend.delete(account, 'password');
}

/** Global 32-byte session-jar encryption key (shared across profiles). */
export async function getSessionKey(): Promise<string | null> {
  const backend = await resolveBackend();
  return backend.get(SESSION_KEYCHAIN_ACCOUNT, 'session-key');
}

export async function storeSessionKey(base64: string): Promise<void> {
  const backend = await resolveBackend();
  await backend.set(SESSION_KEYCHAIN_ACCOUNT, 'session-key', base64);
}

export async function deleteSessionKey(): Promise<boolean> {
  const backend = await resolveBackend();
  return backend.delete(SESSION_KEYCHAIN_ACCOUNT, 'session-key');
}
