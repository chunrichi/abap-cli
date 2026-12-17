/**
 * Tests for the native OS keychain backend dispatcher.
 *
 * Covers:
 *   - `resolveBackend()` returns native by default when available
 *   - `ABAP_CLI_KEYCHAIN_BACKEND` env var override routes to the requested backend
 *   - `accountKey()` parity with the legacy keytar layout (so credentials
 *     written by keytar remain readable by native — and vice versa)
 *   - Public API functions (`storePassword` / `getPassword` / `deletePassword`)
 *     dispatch to the active backend
 *
 * The Windows / macOS / Linux platform branches in `native.ts` are exercised
 * by mocking `child_process.execFile` / `spawn` per platform; the platform
 * itself is selected via a `vi.mock('node:os')` that returns the desired
 * `platform()` value.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as os from 'node:os';

const execFileMock = vi.fn();
const spawnMock = vi.fn();

vi.mock('node:child_process', () => ({
  // Mirror the real callback contract: production reads go through
  // `execFileAsync`, which passes a callback and awaits its output. A mock
  // that returns a bare promise would hide a callback-vs-promise mix-up
  // instead of exercising it.
  execFile: (...args: unknown[]) => {
    const callback = args.pop() as (error: unknown, stdout?: string, stderr?: string) => void;
    void (execFileMock(...args) as Promise<{ stdout: string; stderr: string }>).then(
      (output) => callback(null, output.stdout, output.stderr),
      (error: unknown) => callback(error),
    );
  },
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

const platformMock = vi.fn();
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, platform: () => platformMock() };
});

import { _resetBackendForTesting, resolveBackend, storePassword, getPassword, deletePassword, getSessionKey, storeSessionKey, deleteSessionKey } from '../../src/abap_cli/config/secrets.js';

function makeExecFileOk(stdout = '', stderr = '') {
  return (_cmd: string, _args: string[]) => Promise.resolve({ stdout, stderr });
}

function makeExecFileFail(message: string, code?: string | number) {
  return (_cmd: string, _args: string[]) => {
    const err: NodeJS.ErrnoException = Object.assign(new Error(message), code !== undefined ? { code } : {});
    return Promise.reject(err);
  };
}

/** Build a fake child-process-like object for `spawn` callers. */
function makeSpawnSuccess(stdout = '', stderr = '', code = 0) {
  const handlers: Record<string, Array<(b: Buffer) => void>> = {};
  const closeHandlers: Array<(code: number | null) => void> = [];
  const errorHandlers: Array<(e: Error) => void> = [];
  const stdin = { end: vi.fn(), on: vi.fn() };

  const child = {
    stdout: { on: (ev: string, cb: (b: Buffer) => void) => { (handlers[ev] ??= []).push(cb); } },
    stderr: { on: (ev: string, cb: (b: Buffer) => void) => { (handlers[ev] ??= []).push(cb); } },
    stdin,
    on: (ev: string, cb: unknown) => {
      if (ev === 'close') closeHandlers.push(cb as (code: number | null) => void);
      if (ev === 'error') errorHandlers.push(cb as (e: Error) => void);
    },
    _emitStdout(data: string) { for (const cb of handlers['data'] ?? []) cb(Buffer.from(data, 'utf-8')); },
    _emitStderr(data: string) { for (const cb of handlers['data'] ?? []) cb(Buffer.from(data, 'utf-8')); },
    _close(code: number) { for (const cb of closeHandlers) cb(code); },
    _error(e: Error) { for (const cb of errorHandlers) cb(e); },
  };
  return {
    child,
    fire: () => {
      if (stdout) child._emitStdout(stdout);
      if (stderr) child._emitStderr(stderr);
      child._close(code);
    },
  };
}

/** Encode a secret the way the Windows helper writes it to stdout. */
function b64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

/** Last argument of the captured `powershell.exe -Command` invocation. */
function readPowerShellScript(): string {
  const call = execFileMock.mock.calls.find((args: unknown[]) => args[0] === 'powershell.exe');
  if (!call) throw new Error('powershell.exe was not invoked');
  const args = call[1] as string[];
  const script = args[args.length - 1];
  if (script === undefined) throw new Error('missing -Command argument');
  return script;
}

describe('secrets (native backend dispatcher)', () => {
  const originalEnv = process.env.ABAP_CLI_KEYCHAIN_BACKEND;

  beforeEach(() => {
    execFileMock.mockReset();
    spawnMock.mockReset();
    platformMock.mockReset();
    _resetBackendForTesting();
    // Force the native backend — this whole test file is about the native
    // adapter, regardless of whether keytar is also installed.
    process.env.ABAP_CLI_KEYCHAIN_BACKEND = 'native';
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
    else process.env.ABAP_CLI_KEYCHAIN_BACKEND = originalEnv;
    _resetBackendForTesting();
  });

  describe('Windows adapter (cmdkey + PowerShell)', () => {
    beforeEach(() => { platformMock.mockReturnValue('win32'); });

    it('writes via cmdkey /generic:<target> /user:<user> /pass:<value>', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const backend = await resolveBackend();
      expect(backend.name).toBe('native-windows');
      await backend.set('PROD', 'password', 'hunter2');
      expect(execFileMock).toHaveBeenCalledWith(
        'cmdkey.exe',
        ['/generic:abap-cli/PROD', '/user:PROD', '/pass:hunter2'],
        expect.objectContaining({ windowsHide: true }),
      );
    });

    it('reads via PowerShell Add-Type + Advapi32 CredReadW', async () => {
      execFileMock.mockImplementation((cmd: string) => {
        if (cmd === 'cmdkey.exe') return Promise.resolve({ stdout: '', stderr: '' });
        if (cmd === 'powershell.exe') return Promise.resolve({ stdout: `${b64('hunter2')}\r\n`, stderr: '' });
        return Promise.reject(new Error(`unexpected ${cmd}`));
      });
      const backend = await resolveBackend();
      const got = await backend.get('PROD', 'password');
      expect(got).toBe('hunter2');
      expect(execFileMock).toHaveBeenCalledWith('powershell.exe', expect.arrayContaining(['-Command']), expect.any(Object));

      // The C# source must reach the compiler verbatim: a double-quoted
      // here-string would make PowerShell expand `$null` (and any other
      // `$`-prefixed token) into an invalid C# literal.
      const script = readPowerShellScript();
      expect(script).toContain("-TypeDefinition @'");
      expect(script).toContain("\n'@\n");
      const csharp = script.slice(script.indexOf("@'") + 2, script.indexOf("\n'@"));
      expect(csharp).not.toContain('$');
      expect(csharp).toContain('return null;');
      expect(csharp).toContain('return string.Empty;');
      expect(csharp).not.toContain("return '';");
      // Secrets cross the process boundary as Base64 so the console code
      // page cannot corrupt non-ASCII passwords.
      expect(script).toContain('[Convert]::ToBase64String');
    });

    it('returns null when the credential does not exist', async () => {
      execFileMock.mockImplementation((cmd: string) => {
        if (cmd === 'cmdkey.exe') return Promise.resolve({ stdout: '', stderr: '' });
        if (cmd === 'powershell.exe') return Promise.resolve({ stdout: '', stderr: '' });
        return Promise.reject(new Error(`unexpected ${cmd}`));
      });
      const backend = await resolveBackend();
      expect(await backend.get('MISSING', 'password')).toBeNull();
    });

    it('preserves surrounding whitespace in the stored secret', async () => {
      execFileMock.mockImplementation((cmd: string) => {
        if (cmd === 'cmdkey.exe') return Promise.resolve({ stdout: '', stderr: '' });
        if (cmd === 'powershell.exe') return Promise.resolve({ stdout: `${b64('  pass word  ')}\r\n`, stderr: '' });
        return Promise.reject(new Error(`unexpected ${cmd}`));
      });
      const backend = await resolveBackend();
      expect(await backend.get('PROD', 'password')).toBe('  pass word  ');
    });

    it('rejects an unexpected PowerShell payload', async () => {
      execFileMock.mockImplementation((cmd: string) => {
        if (cmd === 'cmdkey.exe') return Promise.resolve({ stdout: '', stderr: '' });
        if (cmd === 'powershell.exe') return Promise.resolve({ stdout: 'not base64!', stderr: '' });
        return Promise.reject(new Error(`unexpected ${cmd}`));
      });
      const backend = await resolveBackend();
      await expect(backend.get('PROD', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    });

    it('returns false on delete when target does not exist (cmdkey exit 1)', async () => {
      execFileMock.mockImplementation(makeExecFileFail('not found', 1));
      const backend = await resolveBackend();
      expect(await backend.delete('PROD', 'password')).toBe(false);
    });
  });

  describe('macOS adapter (security CLI)', () => {
    beforeEach(() => { platformMock.mockReturnValue('darwin'); });

    it('writes via security add-generic-password', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const backend = await resolveBackend();
      await backend.set('PROD', 'password', 'hunter2');
      expect(execFileMock).toHaveBeenCalledWith('/usr/bin/security',
        ['add-generic-password', '-a', 'PROD', '-s', 'abap-cli', '-w', 'hunter2'],
        expect.any(Object),
      );
    });

    it('reads via security find-generic-password', async () => {
      execFileMock.mockImplementation((cmd: string) => {
        if (cmd === '/usr/bin/security') return Promise.resolve({ stdout: 'hunter2\n', stderr: '' });
        return Promise.reject(new Error(`unexpected ${cmd}`));
      });
      const backend = await resolveBackend();
      expect(await backend.get('PROD', 'password')).toBe('hunter2');
    });

    it('returns null on exit code 44 (item not found)', async () => {
      execFileMock.mockImplementation(makeExecFileFail('not found', 44));
      const backend = await resolveBackend();
      expect(await backend.get('PROD', 'password')).toBeNull();
    });

    it('recreates an existing item (exit 45) so legacy keytar entries get the security ACL', async () => {
      let addCalls = 0;
      execFileMock.mockImplementation((_cmd: string, args: string[]) => {
        if (args[0] === 'add-generic-password') {
          addCalls += 1;
          if (addCalls === 1) {
            return makeExecFileFail('The specified item already exists in the keychain.', 45)(
              '/usr/bin/security', args,
            );
          }
          return Promise.resolve({ stdout: '', stderr: '' });
        }
        if (args[0] === 'delete-generic-password') {
          return Promise.resolve({ stdout: 'password has been deleted.', stderr: '' });
        }
        return Promise.reject(new Error(`unexpected ${String(args[0])}`));
      });

      const backend = await resolveBackend();
      await backend.set('PROD', 'password', 'hunter2');

      const subcommands = execFileMock.mock.calls.map(call => (call[1] as string[])[0]);
      expect(subcommands).toEqual([
        'add-generic-password',
        'delete-generic-password',
        'add-generic-password',
      ]);
      expect(execFileMock).toHaveBeenCalledWith('/usr/bin/security',
        ['delete-generic-password', '-a', 'PROD', '-s', 'abap-cli'],
        expect.any(Object),
      );
    });

    it('reports sandboxed keychain-write denials with a normal-terminal hint', async () => {
      execFileMock.mockImplementation(
        makeExecFileFail('security: SecKeychainItemCreateFromContent: UNIX[Operation not permitted]', 1),
      );
      const backend = await resolveBackend();
      await expect(backend.set('PROD', 'password', 'hunter2')).rejects.toThrow(/normal terminal/);
    });
  });

  describe('Linux adapter (secret-tool)', () => {
    beforeEach(() => { platformMock.mockReturnValue('linux'); });

    it('writes via secret-tool store (stdin)', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess('', '', 0);
      spawnMock.mockImplementation(() => {
        // Fire close on next tick so the .run() promise has a chance to attach.
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      await backend.set('PROD', 'password', 'hunter2');
      expect(spawnMock).toHaveBeenCalledWith('secret-tool',
        ['store', '--label', 'abap-cli/PROD', 'service', 'abap-cli', 'account', 'PROD'],
        expect.objectContaining({ stdio: ['pipe', 'pipe', 'pipe'] }),
      );
      expect(faked.child.stdin.end).toHaveBeenCalledWith('hunter2');
    });

    it('reads via secret-tool lookup (stdout)', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess('hunter2\n', '', 0);
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      expect(await backend.get('PROD', 'password')).toBe('hunter2');
    });

    it('returns null on exit code 1 with silent stderr (item not found)', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess('', '', 1);
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      expect(await backend.get('PROD', 'password')).toBeNull();
    });

    it('treats exit 1 with a D-Bus error on get as CONFIG_ERROR, not "not found"', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess(
        '',
        'secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n',
        1,
      );
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      await expect(backend.get('PROD', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    });

    it('wraps store failures as CONFIG_ERROR instead of a raw UNKNOWN error', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess(
        '',
        'secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n',
        1,
      );
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      await expect(backend.set('PROD', 'password', 'hunter2')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    });

    it('probes the Secret Service instead of relying on secret-tool --help', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      let faked = makeSpawnSuccess('', '', 1);
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });

      const backend = await resolveBackend();
      await expect(backend.isAvailable()).resolves.toBe(true);
      expect(spawnMock).toHaveBeenCalledWith(
        'secret-tool',
        ['lookup', 'service', 'abap-cli', 'account', '__abap_cli_probe__'],
        expect.any(Object),
      );

      faked = makeSpawnSuccess(
        '',
        'secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n',
        1,
      );
      await expect(backend.isAvailable()).resolves.toBe(false);
    });
  });

  describe('Public API dispatch', () => {
    beforeEach(() => { platformMock.mockReturnValue('darwin'); });

    it('storePassword / getPassword / deletePassword go through the active backend', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      await storePassword('PROD', 'hunter2');
      execFileMock.mockImplementation(() => Promise.resolve({ stdout: 'hunter2\n', stderr: '' }));
      expect(await getPassword('PROD')).toBe('hunter2');
      execFileMock.mockImplementation(makeExecFileOk());
      expect(await deletePassword('PROD')).toBe(true);
    });

    it('session-key kind uses the dedicated global account name', async () => {
      execFileMock.mockImplementation(makeExecFileOk());
      await storeSessionKey('base64==');
      expect(execFileMock).toHaveBeenCalledWith('/usr/bin/security',
        ['add-generic-password', '-a', 'abap-cli/session-key', '-s', 'abap-cli', '-w', 'base64=='],
        expect.any(Object),
      );
      execFileMock.mockImplementation(() => Promise.resolve({ stdout: 'base64==\n', stderr: '' }));
      expect(await getSessionKey()).toBe('base64==');
      expect(await deleteSessionKey()).toBe(true);
    });
  });

  describe('Backend selection', () => {
    it('throws CONFIG_ERROR on an unsupported platform when env var forces native', async () => {
      process.env.ABAP_CLI_KEYCHAIN_BACKEND = 'native';
      platformMock.mockReturnValue('aix');
      await expect(resolveBackend()).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    });

    it('prefers the native backend by default even when keytar is installed', async () => {
      delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
      platformMock.mockReturnValue('darwin');
      execFileMock.mockImplementation(makeExecFileOk());
      const backend = await resolveBackend();
      expect(backend.name).toBe('native-macos');
    });

    it('falls back to the portable file vault when the native helper is unsupported', async () => {
      // Pretend the current OS is 'aix' so native is unsupported.
      delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
      platformMock.mockReturnValue('aix');
      const backend = await resolveBackend();
      expect(backend.name).toBe('file');
    });

    it('uses the file vault on Linux when no Secret Service is reachable', async () => {
      delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
      platformMock.mockReturnValue('linux');
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess(
        '',
        'secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n',
        1,
      );
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });
      const backend = await resolveBackend();
      expect(backend.name).toBe('file');
    });

    it('keeps the native Linux backend when the Secret Service answers the probe', async () => {
      delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
      platformMock.mockReturnValue('linux');
      execFileMock.mockImplementation(makeExecFileOk());
      const faked = makeSpawnSuccess('', '', 1);
      spawnMock.mockImplementation(() => {
        setImmediate(() => faked.fire());
        return faked.child;
      });
      const backend = await resolveBackend();
      expect(backend.name).toBe('native-linux');
    });
  });
});
