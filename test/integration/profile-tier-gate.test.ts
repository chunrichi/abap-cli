/**
 * Process-level profile-tier gate: blocked writes/executions fail before any
 * SAP call with TIER_BLOCKED (exit 7), schemas and local commands stay allowed,
 * and invalid SAP_TIER is a CONFIG_ERROR rather than silently bypassing the gate.
 */
import { describe, expect, it, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CLI = path.join(ROOT, 'dist/index.js');
const hasBuiltCli = fs.existsSync(CLI);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-tier-gate-'));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

function run(args: string[], tier: string) {
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env, HOME: TMP, USERPROFILE: TMP, ABAP_CLI_SESSION_DIR: path.join(TMP, 'sessions') };
  for (const key of ['SAP_PASSWORD', 'SAP_CLIENT', 'SAP_LANGUAGE', 'SAP_INSECURE', 'SAP_CA', 'SAP_TRANSPORT', 'SAP_PACKAGE']) delete cleanEnv[key];
  Object.assign(cleanEnv, {
    SAP_URL: 'http://127.0.0.1:1',
    SAP_USER: 'TIERUSER',
    SAP_TIER: tier,
    ABAP_CLI_KEYCHAIN_BACKEND: 'none',
  });
  return spawnSync(process.execPath, [CLI, ...args], { cwd: TMP, env: cleanEnv, encoding: 'utf-8', timeout: 15000 });
}

describe.skipIf(!hasBuiltCli)('profile tier gate (process)', () => {
  it('blocks writes on prod and qa before any SAP call', () => {
    for (const tier of ['prod', 'qa']) {
      const res = run(['create', 'PROG', 'ZTIER', '--package', '$TMP', '--description', 'tier probe', '--json'], tier);
      expect(res.status).toBe(7);
      expect(res.stdout).toBe('');
      const err = JSON.parse(res.stderr);
      expect(err.error.code).toBe('TIER_BLOCKED');
      expect(err.error.details).toMatchObject({ tier, command: 'create', requiredAccess: 'write', allowedTiers: ['dev'] });
    }
  });

  it('blocks execution on prod but lets qa reach the command flow', () => {
    const prod = run(['run', 'ZCL_DOES_NOT_EXIST', '--json'], 'prod');
    expect(prod.status).toBe(7);
    expect(JSON.parse(prod.stderr).error.code).toBe('TIER_BLOCKED');
    expect(JSON.parse(prod.stderr).error.details).toMatchObject({ tier: 'prod', command: 'run', requiredAccess: 'execute' });

    const qa = run(['project', 'gate', 'src/does_not_exist.clas.abap', '--json'], 'qa');
    expect(qa.status).toBe(8);
    expect(JSON.parse(qa.stderr).error.code).toBe('NOT_FOUND');
  });

  it('always allows --schema and local commands, including on prod', () => {
    const schema = run(['push', '--schema', '--json'], 'prod');
    expect(schema.status).toBe(0);
    expect(JSON.parse(schema.stdout).data.command).toBe('push');
    const local = run(['profile', 'list', '--json'], 'prod');
    expect(local.status).toBe(0);
    expect(JSON.parse(local.stdout).status).toBe('success');
  });

  it('rejects invalid SAP_TIER with CONFIG_ERROR instead of bypassing the gate', () => {
    const res = run(['create', 'PROG', 'ZTIER', '--package', '$TMP', '--description', 'x', '--json'], 'staging');
    expect(res.status).toBe(3);
    expect(res.stdout).toBe('');
    const err = JSON.parse(res.stderr);
    expect(err.error.code).toBe('CONFIG_ERROR');
    expect(err.error.details).toMatchObject({ env: 'SAP_TIER' });
  });
});
