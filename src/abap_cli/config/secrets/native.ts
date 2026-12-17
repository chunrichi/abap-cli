/**
 * Native OS keychain backend — no native compilation required.
 *
 * Implements `SecretsBackend` by shelling out to the platform's built-in
 * credential store:
 *
 *   - **Windows**: `cmdkey.exe` (write/delete) + PowerShell `Add-Type` calling
 *     `Advapi32.dll!CredReadW` (read). Handles both UTF-8 (legacy `keytar`)
 *     and UTF-16LE (Windows Credential Manager native) byte layouts.
 *   - **macOS**: `/usr/bin/security` CLI (`add-generic-password` /
 *     `find-generic-password` / `delete-generic-password`).
 *   - **Linux**: `secret-tool` CLI (libsecret-tools).
 *
 * The `SERVICE` / `ACCOUNT` pair is preserved across platforms so the
 * keychain entries written by the legacy `keytar` backend remain visible to
 * `find-generic-password` / `secret-tool lookup` and vice versa — migrating
 * from `keytar` to native is data-preserving.
 */
import { spawn } from 'node:child_process';
import { platform } from 'node:os';
import { CliError } from '../../output/json.js';
import { CONFIG_ERROR_REFERENCE } from '../recovery.js';
import type { SecretKind, SecretsBackend } from '../secrets-types.js';
import { execFileAsync } from './exec.js';

/** Mirrors `SERVICE` in secrets.ts — kept in sync deliberately. */
const SERVICE = 'abap-cli';

/** Per-account credential key derivation (must match `keytar` legacy layout). */
function accountKey(account: string, kind: SecretKind): string {
  if (kind === 'session-key') return 'abap-cli/session-key';
  return account;
}

/* ───────────────────── Windows ───────────────────── */

class WindowsKeychainAdapter implements SecretsBackend {
  readonly name = 'native-windows';

  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync('cmdkey.exe', ['/list'], { windowsHide: true, timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  async set(account: string, kind: SecretKind, value: string): Promise<void> {
    const target = `${SERVICE}/${accountKey(account, kind)}`;
    try {
      await execFileAsync('cmdkey.exe',
        [`/generic:${target}`, `/user:${account}`, `/pass:${value}`],
        { windowsHide: true, timeout: 10000 },
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('CONFIG_ERROR', `cmdkey.exe failed: ${message}`);
    }
  }

  async get(account: string, kind: SecretKind): Promise<string | null> {
    const target = `${SERVICE}/${accountKey(account, kind)}`;
    // Single-quoted here-string: PowerShell must not interpolate the C#
    // source. A double-quoted here-string expands `$null` (and any other
    // `$`-prefixed token) before the C# compiler sees it.
    const psScript = `
$ErrorActionPreference = 'Stop'
$target = ${psString(target)}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinCredRead {
  [DllImport("Advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);
  [DllImport("Advapi32.dll", EntryPoint="CredFree", SetLastError=true)]
  public static extern void CredFree(IntPtr cred);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob;
    public int Persist; public int AttributeCount; public IntPtr Attributes;
    public string TargetAlias; public string UserName;
  }
  public static string Read(string target) {
    IntPtr credPtr;
    if (!CredRead(target, 1, 0, out credPtr)) return null;
    try {
      CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(credPtr, typeof(CREDENTIAL));
      if (cred.CredentialBlobSize <= 0 || cred.CredentialBlob == IntPtr.Zero) return string.Empty;
      byte[] bytes = new byte[cred.CredentialBlobSize];
      Marshal.Copy(cred.CredentialBlob, bytes, 0, cred.CredentialBlobSize);
      // The UTF-16 blob written by cmdkey may carry its trailing NUL; the
      // legacy UTF-8 blob written by keytar does not. Drop it either way.
      if (bytes.Length >= 2 && bytes.Length % 2 == 0 && bytes[1] == 0) {
        return Encoding.Unicode.GetString(bytes).TrimEnd('\0');
      }
      return Encoding.UTF8.GetString(bytes).TrimEnd('\0');
    } finally { CredFree(credPtr); }
  }
}
'@
$secret = [WinCredRead]::Read($target)
if ($null -ne $secret) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($secret)) }
`.trim();

    let stdout: string;
    try {
      const result = await execFileAsync('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { windowsHide: true, timeout: 15000 },
      );
      stdout = result.stdout;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('CONFIG_ERROR', `powershell.exe failed: ${message}`);
    }
    // The helper emits Base64: Windows PowerShell encodes redirected stdout
    // with the OEM code page by default, which corrupts non-ASCII secrets.
    // Base64 is ASCII-only and keeps the exact secret bytes.
    const payload = stdout.trim();
    if (payload === '') return null;
    if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
      throw new CliError('CONFIG_ERROR', 'powershell.exe returned an unexpected payload');
    }
    return Buffer.from(payload, 'base64').toString('utf8');
  }

  async delete(account: string, kind: SecretKind): Promise<boolean> {
    const target = `${SERVICE}/${accountKey(account, kind)}`;
    try {
      await execFileAsync('cmdkey.exe', [`/delete:${target}`], { windowsHide: true, timeout: 5000 });
      return true;
    } catch (error: unknown) {
      // cmdkey /delete exits 1 when target doesn't exist; treat as success.
      const code = (error as { code?: unknown })?.code;
      if (code === 1) return false;
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('CONFIG_ERROR', `cmdkey.exe failed: ${message}`);
    }
  }
}

/** PowerShell single-quoted string literal — `'` doubled. */
function psString(s: string): string {
  return "'" + s.replace(/'/g, "''") + "'";
}

/* ───────────────────── macOS ───────────────────── */

class MacosKeychainAdapter implements SecretsBackend {
  readonly name = 'native-macos';

  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync('/usr/bin/security', ['help'], { timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  async set(account: string, kind: SecretKind, value: string): Promise<void> {
    const key = accountKey(account, kind);
    const add = () => execFileAsync('/usr/bin/security',
      ['add-generic-password', '-a', key, '-s', SERVICE, '-w', value],
      { timeout: 10000 },
    );
    try {
      await add();
      return;
    } catch (error: unknown) {
      // 45 = errSecDuplicateItem: fall through to the recreate path.
      if (Number((error as { code?: unknown })?.code) !== 45) throw macWriteError(error);
    }
    // The item already exists. `-U` would update the secret but keep the old
    // access list: entries written by the legacy keytar backend trust the node
    // binary (whose cdhash changes on every node upgrade) instead of
    // /usr/bin/security, so reads through `security` keep prompting. Recreate
    // the item so the creator — the Apple-signed security CLI — is trusted.
    await this.delete(account, kind);
    try {
      await add();
    } catch (error: unknown) {
      throw macWriteError(error);
    }
  }

  async get(account: string, kind: SecretKind): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync('/usr/bin/security',
        ['find-generic-password', '-a', accountKey(account, kind), '-s', SERVICE, '-w'],
        { timeout: 10000 },
      );
      return stdout.replace(/\r?\n$/, '');
    } catch (error: unknown) {
      const code = (error as { code?: unknown })?.code;
      if (code === 44) return null; // item not found
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('CONFIG_ERROR', `security find-generic-password failed: ${message}`);
    }
  }

  async delete(account: string, kind: SecretKind): Promise<boolean> {
    try {
      await execFileAsync('/usr/bin/security',
        ['delete-generic-password', '-a', accountKey(account, kind), '-s', SERVICE],
        { timeout: 10000 },
      );
      return true;
    } catch (error: unknown) {
      const code = (error as { code?: unknown })?.code;
      if (code === 44) return false; // item not found
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('CONFIG_ERROR', `security delete-generic-password failed: ${message}`);
    }
  }
}

/** Map an `execFile` failure from `security add-generic-password` to `CONFIG_ERROR`. */
function macWriteError(error: unknown): CliError {
  const message = error instanceof Error ? error.message : String(error);
  // Sandboxes (agent shells) deny writes under ~/Library/Keychains.
  const hint = /Operation not permitted/i.test(message)
    ? ' (keychain writes are blocked in sandboxed shells; run credential commands from a normal terminal)'
    : '';
  return new CliError('CONFIG_ERROR', `security add-generic-password failed: ${message}${hint}`);
}

/* ───────────────────── Linux ───────────────────── */

interface SecretToolFailure extends Error {
  code?: string;
  stderr?: string;
  stdout?: string;
}

/**
 * `secret-tool lookup` exits 1 both for "no matching item" (silent) and for a
 * missing Secret Service / D-Bus error (non-empty stderr). Only the silent
 * case means the item is absent; the other one must surface as CONFIG_ERROR.
 */
function isSecretToolNotFound(error: unknown): boolean {
  const failure = error as SecretToolFailure;
  return (
    String(failure?.code) === '1' &&
    (failure?.stderr ?? '').trim() === '' &&
    (failure?.stdout ?? '').trim() === ''
  );
}

function secretToolConfigError(action: string, error: unknown): CliError {
  const message = error instanceof Error ? error.message : String(error);
  const hint = /org\.freedesktop\.secrets|Cannot autolaunch|D-Bus/i.test(message)
    ? ' No Secret Service is reachable; unset ABAP_CLI_KEYCHAIN_BACKEND to use the encrypted file vault, or set ABAP_CLI_KEYCHAIN_BACKEND=file.'
    : ' On headless Linux without a Secret Service, use the encrypted file vault (ABAP_CLI_KEYCHAIN_BACKEND=file).';
  return new CliError('CONFIG_ERROR', `secret-tool ${action} failed: ${message.trim()}${hint}`, {
    nextSteps: [
      'Use the encrypted file vault: unset ABAP_CLI_KEYCHAIN_BACKEND or set it to file.',
      'Or run a Secret Service provider (gnome-keyring / KWallet) on the session D-Bus and retry.',
    ],
    references: CONFIG_ERROR_REFERENCE,
  });
}

class LinuxKeychainAdapter implements SecretsBackend {
  readonly name = 'native-linux';

  async isAvailable(): Promise<boolean> {
    // `secret-tool --help` exits 2 on Ubuntu's libsecret-tools, so a binary
    // existence check via --help wrongly reported the backend unavailable even
    // when a working keyring existed. Probe a harmless lookup instead: exit 1
    // with silent stderr means the Secret Service answered "not found".
    try {
      await this.run(['lookup', 'service', SERVICE, 'account', '__abap_cli_probe__'], undefined, 5000);
      return true;
    } catch (error: unknown) {
      return isSecretToolNotFound(error);
    }
  }

  async set(account: string, kind: SecretKind, value: string): Promise<void> {
    try {
      await this.run(['store', '--label', `${SERVICE}/${accountKey(account, kind)}`,
        'service', SERVICE, 'account', accountKey(account, kind)], value);
    } catch (error: unknown) {
      throw secretToolConfigError('store', error);
    }
  }

  async get(account: string, kind: SecretKind): Promise<string | null> {
    try {
      const { stdout } = await this.run(['lookup', 'service', SERVICE, 'account', accountKey(account, kind)]);
      return (stdout ?? '').replace(/\n$/, '');
    } catch (error: unknown) {
      if (isSecretToolNotFound(error)) return null;
      throw secretToolConfigError('lookup', error);
    }
  }

  async delete(account: string, kind: SecretKind): Promise<boolean> {
    try {
      await this.run(['clear', 'service', SERVICE, 'account', accountKey(account, kind)]);
      return true;
    } catch (error: unknown) {
      if (isSecretToolNotFound(error)) return false;
      throw secretToolConfigError('clear', error);
    }
  }

  /** secret-tool reads the secret from stdin; use spawn to pipe value in. */
  private run(args: string[], stdin?: string, timeoutMs = 10000): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn('secret-tool', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let settled = false;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // process already gone
        }
      }, timeoutMs);
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      child.stdin.on('error', () => undefined);
      child.stdout.on('data', (b: Buffer) => out.push(b));
      child.stderr.on('data', (b: Buffer) => err.push(b));
      child.on('error', (e: NodeJS.ErrnoException) => {
        finish(() => {
          const failure = Object.assign(new Error(`secret-tool failed: ${e.message}`), {
            code: e.code ?? 'ERR_SECRET_TOOL',
            stderr: '',
            stdout: '',
          }) as SecretToolFailure;
          reject(failure);
        });
      });
      child.on('close', (code) => {
        const stdout = Buffer.concat(out).toString('utf-8');
        const stderr = Buffer.concat(err).toString('utf-8');
        finish(() => {
          if (timedOut) {
            const failure = Object.assign(new Error(`secret-tool timed out after ${timeoutMs}ms`), {
              code: 'ETIMEDOUT',
              stderr,
              stdout,
            }) as SecretToolFailure;
            reject(failure);
            return;
          }
          if (code === 0) {
            resolve({ stdout, stderr });
            return;
          }
          const message = stderr.trim() || (code === null ? 'terminated by signal' : `exit ${code}`);
          const failure = Object.assign(new Error(message), {
            code: code === null ? 'ESIGNAL' : String(code),
            stderr,
            stdout,
          }) as SecretToolFailure;
          reject(failure);
        });
      });
      child.stdin.end(stdin ?? '');
    });
  }
}

/* ───────────────────── Dispatch ───────────────────── */

/**
 * Resolve the native keychain backend for the current platform. Throws
 * `CONFIG_ERROR` if the platform isn't supported.
 */
export function createNativeBackend(): SecretsBackend {
  const p = platform();
  if (p === 'win32') return new WindowsKeychainAdapter();
  if (p === 'darwin') return new MacosKeychainAdapter();
  if (p === 'linux') return new LinuxKeychainAdapter();
  throw new CliError('CONFIG_ERROR',
    `Native OS keychain not supported on platform '${p}'. Use the encrypted file vault (ABAP_CLI_KEYCHAIN_BACKEND=file) or keytar to fall back.`);
}
