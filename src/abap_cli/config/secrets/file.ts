/**
 * Portable encrypted file credential vault.
 *
 * Headless Linux servers and containers often have no Secret Service (D-Bus
 * keyring) and no native keytar binding, which made the credential store
 * unusable there. This backend keeps the same service/account model but stores
 * every secret in a 0600 AES-256-GCM file under `~/.abap-cli/vault/`, encrypted
 * with a random 256-bit key in the sibling `key` file (also 0600). It has no
 * native dependency and behaves the same on Linux, macOS and Windows.
 *
 * Layout:
 *   ~/.abap-cli/vault/key                  base64 32-byte AES key (0600)
 *   ~/.abap-cli/vault/secrets/<sha256>.json  encrypted envelope per secret (0600)
 *
 * The account/kind pair is bound as AEAD associated data so swapping two
 * secret files cannot silently authorize the wrong profile.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { CliError } from '../../output/json.js';
import { CONFIG_ERROR_REFERENCE } from '../recovery.js';
import { userConfigDir } from '../paths.js';
import type { SecretKind, SecretsBackend } from '../secrets-types.js';

const ENVELOPE_FORMAT = 'abap-cli-vault-v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

export interface FileBackendOptions {
  /** Override the vault root directory (tests / isolation). */
  rootDir?: string;
  /** Override the home directory used to derive the default vault root. */
  home?: string;
}

interface VaultEnvelope {
  format: string;
  iv: string;
  tag: string;
  data: string;
}

function configError(message: string, details?: Record<string, unknown>): CliError {
  return new CliError('CONFIG_ERROR', message, {
    ...(details ? { details } : {}),
    nextSteps: [
      'Re-store the credential: abap profile set <name> --password <password>',
      'If the vault is unreadable, remove ~/.abap-cli/vault and store the credentials again.',
    ],
    example: 'abap profile set <name> --password <password>',
    references: CONFIG_ERROR_REFERENCE,
  });
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function isNotFoundError(error: unknown): boolean {
  return errnoCode(error) === 'ENOENT';
}

function associatedData(account: string, kind: SecretKind): Buffer {
  return Buffer.from(`${ENVELOPE_FORMAT}\0${kind}\0${account}`, 'utf8');
}

function encryptSecret(value: string, key: Buffer, account: string, kind: SecretKind): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(associatedData(account, kind));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const envelope: VaultEnvelope = {
    format: ENVELOPE_FORMAT,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  return JSON.stringify(envelope) + '\n';
}

function decryptSecret(raw: string, key: Buffer, account: string, kind: SecretKind): string {
  let envelope: VaultEnvelope;
  try {
    envelope = JSON.parse(raw) as VaultEnvelope;
  } catch {
    throw configError('Credential vault entry is not valid JSON.', { kind });
  }
  if (
    envelope.format !== ENVELOPE_FORMAT ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.tag !== 'string' ||
    typeof envelope.data !== 'string'
  ) {
    throw configError('Credential vault entry has an unsupported format.', { kind });
  }
  try {
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const data = Buffer.from(envelope.data, 'base64');
    if (iv.length !== IV_BYTES || tag.length !== 16) {
      throw new Error('invalid IV or authentication tag length');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(associatedData(account, kind));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw configError(`Credential vault entry cannot be decrypted (${message}).`, { kind });
  }
}

async function ensurePrivateDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await fs.chmod(dir, 0o700);
  } catch {
    // Windows and restricted filesystems may not support POSIX modes.
  }
}

async function writePrivateFile(target: string, content: string): Promise<void> {
  const tmp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tmp, 'wx', 0o600);
    await handle.writeFile(content, 'utf8');
    await handle.close();
    handle = undefined;
    try {
      await fs.chmod(tmp, 0o600);
    } catch {
      // Modes are advisory on Windows.
    }
    await fs.rename(tmp, target);
  } catch (error: unknown) {
    if (handle) await handle.close().catch(() => undefined);
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    throw configError(`Cannot write credential vault file at ${target}: ${message}`);
  }
}

export function createFileBackend(options: FileBackendOptions = {}): SecretsBackend {
  const home = options.home ?? os.homedir();
  const rootDir = options.rootDir ?? path.join(userConfigDir(home), 'vault');
  const keyPath = path.join(rootDir, 'key');
  const secretsDir = path.join(rootDir, 'secrets');

  const secretPath = (account: string, kind: SecretKind): string => {
    const digest = crypto
      .createHash('sha256')
      .update(`${kind}\0${account}`, 'utf8')
      .digest('hex');
    return path.join(secretsDir, `${digest}.json`);
  };

  const readKey = async (): Promise<Buffer | null> => {
    let text: string;
    try {
      text = await fs.readFile(keyPath, 'utf8');
    } catch (error: unknown) {
      if (isNotFoundError(error)) return null;
      const message = error instanceof Error ? error.message : String(error);
      throw configError(`Cannot read credential vault key at ${keyPath}: ${message}`);
    }
    const key = Buffer.from(text.trim(), 'base64');
    if (key.length !== KEY_BYTES) {
      throw configError(`Credential vault key at ${keyPath} is invalid (expected ${KEY_BYTES} bytes).`);
    }
    return key;
  };

  const getOrCreateKey = async (): Promise<Buffer> => {
    const existing = await readKey();
    if (existing) return existing;
    await ensurePrivateDir(rootDir);
    const fresh = crypto.randomBytes(KEY_BYTES);
    const tmp = path.join(
      rootDir,
      `.key.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(tmp, 'wx', 0o600);
      await handle.writeFile(fresh.toString('base64') + '\n', 'utf8');
      await handle.close();
      handle = undefined;
      try {
        await fs.chmod(tmp, 0o600);
      } catch {
        // Modes are advisory on Windows.
      }
      // Publish the fully written key with an atomic no-overwrite link so two
      // concurrent first commands cannot observe a partially written key.
      try {
        await fs.link(tmp, keyPath);
        return fresh;
      } catch (error: unknown) {
        const code = errnoCode(error);
        if (code === 'EEXIST') {
          const winner = await readKey();
          if (winner) return winner;
          throw error;
        }
        if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EXDEV') {
          // Filesystems without hard links: COPYFILE_EXCL also refuses to
          // replace an existing key and is the best available fallback.
          try {
            await fs.copyFile(tmp, keyPath, fs.constants.COPYFILE_EXCL);
            return fresh;
          } catch (copyError: unknown) {
            if (errnoCode(copyError) === 'EEXIST') {
              const winner = await readKey();
              if (winner) return winner;
            }
            throw copyError;
          }
        }
        throw error;
      }
    } catch (error: unknown) {
      if (error instanceof CliError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw configError(`Cannot create credential vault key at ${keyPath}: ${message}`);
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  };

  return {
    name: 'file',

    async isAvailable(): Promise<boolean> {
      const check = async (dir: string): Promise<boolean> => {
        try {
          await fs.access(dir, fs.constants.W_OK);
          return true;
        } catch {
          return false;
        }
      };
      try {
        await fs.access(rootDir, fs.constants.F_OK);
        return await check(rootDir);
      } catch {
        // Vault not created yet: the nearest existing parent must be writable.
      }
      const configDir = userConfigDir(home);
      try {
        await fs.access(configDir, fs.constants.F_OK);
        return await check(configDir);
      } catch {
        return check(home);
      }
    },

    async get(account, kind) {
      const target = secretPath(account, kind);
      let raw: string;
      try {
        raw = await fs.readFile(target, 'utf8');
      } catch (error: unknown) {
        if (isNotFoundError(error)) return null;
        const message = error instanceof Error ? error.message : String(error);
        throw configError(`Cannot read credential vault entry: ${message}`, { kind });
      }
      const key = await readKey();
      if (!key) {
        throw configError('Credential vault entry exists but its key file is missing.', {
          keyPath,
        });
      }
      return decryptSecret(raw, key, account, kind);
    },

    async set(account, kind, value) {
      const key = await getOrCreateKey();
      await ensurePrivateDir(secretsDir);
      await writePrivateFile(secretPath(account, kind), encryptSecret(value, key, account, kind));
    },

    async delete(account, kind) {
      try {
        await fs.unlink(secretPath(account, kind));
        return true;
      } catch (error: unknown) {
        if (isNotFoundError(error)) return false;
        const message = error instanceof Error ? error.message : String(error);
        throw configError(`Cannot delete credential vault entry: ${message}`, { kind });
      }
    },
  };
}
