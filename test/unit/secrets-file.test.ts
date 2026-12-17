/**
 * Tests for the encrypted file credential vault (headless Linux fallback).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileBackend } from '../../src/abap_cli/config/secrets/file.js';
import { _resetBackendForTesting, resolveBackend } from '../../src/abap_cli/config/secrets.js';

describe('file credential vault', () => {
  let rootDir: string;
  let backend: ReturnType<typeof createFileBackend>;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-vault-'));
    backend = createFileBackend({ rootDir });
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
    _resetBackendForTesting();
  });

  it('stores, reads and deletes passwords and the session key', async () => {
    expect(backend.name).toBe('file');
    expect(await backend.get('PROD', 'password')).toBeNull();
    expect(await backend.delete('PROD', 'password')).toBe(false);

    await backend.set('PROD', 'password', 'hunter2');
    await backend.set('abap-cli/session-key', 'session-key', 'c2Vzc2lvbi1rZXk=');

    expect(await backend.get('PROD', 'password')).toBe('hunter2');
    expect(await backend.get('abap-cli/session-key', 'session-key')).toBe('c2Vzc2lvbi1rZXk=');
    await backend.set('PROD', 'password', 'updated');
    expect(await backend.get('PROD', 'password')).toBe('updated');

    expect(await backend.delete('PROD', 'password')).toBe(true);
    expect(await backend.get('PROD', 'password')).toBeNull();
    expect(await backend.get('abap-cli/session-key', 'session-key')).toBe('c2Vzc2lvbi1rZXk=');
  });

  it('round-trips unicode, spaces and embedded newlines byte-for-byte', async () => {
    const secret = '  pässwörd\twith newline\nand trailing  ';
    await backend.set('UNICODE', 'password', secret);
    expect(await backend.get('UNICODE', 'password')).toBe(secret);
  });

  it('writes encrypted 0600 files and never persists the plaintext', async () => {
    const secret = 'super-secret-value-123';
    await backend.set('PROD', 'password', secret);

    const keyPath = path.join(rootDir, 'key');
    const secretsDir = path.join(rootDir, 'secrets');
    const entries = fs.readdirSync(secretsDir);
    expect(entries).toHaveLength(1);
    const secretPath = path.join(secretsDir, entries[0]!);
    const rawKey = fs.readFileSync(keyPath, 'utf8').trim();
    const rawSecret = fs.readFileSync(secretPath, 'utf8');

    expect(Buffer.from(rawKey, 'base64')).toHaveLength(32);
    expect(rawSecret).not.toContain(secret);
    const envelope = JSON.parse(rawSecret) as { format: string; iv: string; tag: string; data: string };
    expect(envelope.format).toBe('abap-cli-vault-v1');
    expect(envelope.iv.length).toBeGreaterThan(0);
    expect(envelope.tag.length).toBeGreaterThan(0);
    expect(envelope.data.length).toBeGreaterThan(0);

    if (process.platform !== 'win32') {
      expect(fs.statSync(keyPath).mode & 0o777).toBe(0o600);
      expect(fs.statSync(secretPath).mode & 0o777).toBe(0o600);
      expect(fs.statSync(secretsDir).mode & 0o777).toBe(0o700);
    }
  });

  it('uses a fresh IV on every write', async () => {
    await backend.set('PROD', 'password', 'same');
    const secretsDir = path.join(rootDir, 'secrets');
    const file = path.join(secretsDir, fs.readdirSync(secretsDir)[0]!);
    const first = JSON.parse(fs.readFileSync(file, 'utf8')) as { iv: string };
    await backend.set('PROD', 'password', 'same');
    const second = JSON.parse(fs.readFileSync(file, 'utf8')) as { iv: string };
    expect(second.iv).not.toBe(first.iv);
  });

  it('handles concurrent first writes without corrupting the shared key', async () => {
    await Promise.all([
      backend.set('A', 'password', 'alpha'),
      backend.set('B', 'password', 'beta'),
      backend.set('C', 'password', 'gamma'),
    ]);
    expect(await backend.get('A', 'password')).toBe('alpha');
    expect(await backend.get('B', 'password')).toBe('beta');
    expect(await backend.get('C', 'password')).toBe('gamma');
  });

  it('binds entries to account and kind (copying a secret file does not authorize another profile)', async () => {
    await backend.set('PROD', 'password', 'prod-secret');
    const secretsDir = path.join(rootDir, 'secrets');
    const prodFile = path.join(secretsDir, fs.readdirSync(secretsDir)[0]!);
    await backend.set('DEV', 'password', 'dev-secret');
    const files = fs.readdirSync(secretsDir);
    const devFile = files
      .map((name) => path.join(secretsDir, name))
      .find((candidate) => candidate !== prodFile)!;

    fs.copyFileSync(prodFile, devFile);
    await expect(backend.get('DEV', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
  });

  it('reports CONFIG_ERROR for a missing key file or malformed key/entry', async () => {
    await backend.set('PROD', 'password', 'secret');
    fs.rmSync(path.join(rootDir, 'key'));
    await expect(backend.get('PROD', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });

    fs.writeFileSync(path.join(rootDir, 'key'), 'not-a-32-byte-key\n');
    await expect(backend.get('PROD', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });

    // Fresh vault with an unreadable envelope.
    const badRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-vault-bad-'));
    try {
      const bad = createFileBackend({ rootDir: badRoot });
      await bad.set('PROD', 'password', 'secret');
      const dir = path.join(badRoot, 'secrets');
      const file = path.join(dir, fs.readdirSync(dir)[0]!);
      fs.writeFileSync(file, '{not json');
      await expect(bad.get('PROD', 'password')).rejects.toMatchObject({ code: 'CONFIG_ERROR' });
    } finally {
      fs.rmSync(badRoot, { recursive: true, force: true });
    }
  });

  it('reports availability without creating files and honors the explicit file backend', async () => {
    const freshRoot = path.join(rootDir, 'nested', 'vault');
    const fresh = createFileBackend({ rootDir: freshRoot });
    await expect(fresh.isAvailable()).resolves.toBe(true);
    expect(fs.existsSync(freshRoot)).toBe(false);

    const originalEnv = process.env.ABAP_CLI_KEYCHAIN_BACKEND;
    process.env.ABAP_CLI_KEYCHAIN_BACKEND = 'file';
    try {
      _resetBackendForTesting();
      expect((await resolveBackend()).name).toBe('file');
    } finally {
      if (originalEnv === undefined) delete process.env.ABAP_CLI_KEYCHAIN_BACKEND;
      else process.env.ABAP_CLI_KEYCHAIN_BACKEND = originalEnv;
      _resetBackendForTesting();
    }
  });
});
