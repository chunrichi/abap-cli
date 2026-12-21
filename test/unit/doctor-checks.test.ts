import { describe, expect, it, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createRequire } from 'module';

import { runDoctorChecks, type DoctorOptions } from '../../src/abap_cli/flows/setup/doctor-checks.js';

// The version env.install must report is the one statically read from the
// package.json this test process is running against.
const { version: pkgVersion } = createRequire(import.meta.url)('../../package.json') as { version: string };

// Pin the runtime doctor evaluates so the suite does not depend on the Node.js
// version of the machine running it; the floor itself is covered separately.
const PATCHED_NODE = 'v24.22.1';
const run = (opts: DoctorOptions = {}) => runDoctorChecks({ nodeVersion: PATCHED_NODE, ...opts });

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-'));
}

function writeSystems(dir: string, systems: Record<string, unknown>): string {
  const cliDir = path.join(dir, '.abap-cli');
  fs.mkdirSync(cliDir, { recursive: true });
  const configPath = path.join(cliDir, 'systems.json');
  fs.writeFileSync(configPath, JSON.stringify({ systems }, null, 2) + '\n');
  return configPath;
}

describe('doctor-checks', () => {
  let home: string;
  let cwd: string;

  beforeEach(() => {
    home = tmpDir();
    // Isolate the workspace check from any real .abap.json in the repo root.
    cwd = tmpDir();
  });

  it('healthy environment → all items ok and empty nextSteps', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    // Workspace initialized so the config section is all ok.
    fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');
    const report = await run({ home, cwd });
    expect(report.environment.every((i) => i.status === 'ok')).toBe(true);
    expect(report.config.every((i) => i.status === 'ok')).toBe(true);
    expect(report.nextSteps).toEqual([]);
  });

  it('env.node errs on an unpatched runtime and suggests a patched release', async () => {
    const report = await runDoctorChecks({ home, cwd, nodeVersion: 'v24.22.0' });
    const item = report.environment.find((i) => i.key === 'env.node');
    expect(item?.status).toBe('err');
    expect(item?.message).toContain('v24.22.0');
    expect(item?.suggestion).toContain('24.22.1');
    expect(report.nextSteps).toContain(item?.suggestion);
  });

  it('env.node errs on an unpatched Node 22 runtime', async () => {
    const report = await runDoctorChecks({ home, cwd, nodeVersion: 'v22.23.3' });
    const item = report.environment.find((i) => i.key === 'env.node');
    expect(item?.status).toBe('err');
    expect(item?.message).toContain('v22.23.3');
    expect(item?.suggestion).toContain('22.23.4');
  });

  it('env.node accepts every supported patched release', async () => {
    for (const nodeVersion of ['v22.23.4', 'v22.30.0', 'v24.22.1', 'v24.30.0']) {
      const report = await runDoctorChecks({ home, cwd, nodeVersion });
      expect(report.environment.find((i) => i.key === 'env.node')?.status).toBe('ok');
    }
  });

  it('uninitialized workspace → config.workspace err + suggestion in nextSteps', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    const report = await run({ home, cwd });
    const item = report.config.find((i) => i.key === 'config.workspace');
    expect(item?.status).toBe('err');
    expect(item?.suggestion).toContain('abap init');
    expect(report.nextSteps).toContain(item?.suggestion);
  });

  it('corrupt systems.json → config item err + suggestion in nextSteps, no throw', async () => {
    const cliDir = path.join(home, '.abap-cli');
    fs.mkdirSync(cliDir, { recursive: true });
    const configPath = path.join(cliDir, 'systems.json');
    fs.writeFileSync(configPath, '{ not valid json');
    const report = await run({ home, cwd });
    const env = report.environment.find((i) => i.key === 'env.config');
    expect(env?.status).toBe('err');
    expect(env?.suggestion).toBeTruthy();
    expect(report.nextSteps.length).toBeGreaterThan(0);
  });

  it('invalid profile → config item err', async () => {
    writeSystems(home, { bad: { url: 'not-a-url', username: 'x' } });
    const report = await run({ home, cwd });
    const item = report.config.find((i) => i.key.startsWith('config.profile'));
    expect(item?.status).toBe('err');
  });

  it('--verbose adds per-item detail', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    const brief = await run({ home, cwd });
    const verbose = await run({ home, cwd, verbose: true });
    expect(brief.environment.every((i) => i.detail === undefined)).toBe(true);
    expect(verbose.environment.some((i) => i.detail !== undefined)).toBe(true);
  });

  it('env.install reports the loaded CLI version and install path, and never fails the run (F-20)', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');

    const brief = await run({ home, cwd });
    const verbose = await run({ home, cwd, verbose: true });

    for (const report of [brief, verbose]) {
      const item = report.environment.find((i) => i.key === 'env.install');
      expect(item).toBeDefined();
      // Diagnostic only: always ok, no suggestion, no nextSteps contribution.
      expect(item?.status).toBe('ok');
      expect(item?.message).toContain(pkgVersion);
      expect(item?.suggestion).toBeUndefined();
      expect(report.nextSteps).toEqual([]);
    }

    // Verbose detail carries the provenance: version, package.json and layout.
    const detail = verbose.environment.find((i) => i.key === 'env.install')?.detail ?? '';
    expect(detail).toContain(pkgVersion);
    expect(detail).toContain('package.json');
    expect(detail).toContain('layout');
    expect(brief.environment.find((i) => i.key === 'env.install')?.detail).toBeUndefined();
  });

  it('finds .abap.json in an ancestor directory when cwd has none', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    // Place .abap.json in the parent of cwd; cwd itself has none.
    const child = path.join(cwd, 'pkg', 'sub');
    fs.mkdirSync(child, { recursive: true });
    fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');
    const report = await run({ home, cwd: child });
    const item = report.config.find((i) => i.key === 'config.active');
    expect(item?.status).toBe('ok');
    expect(report.config.find((i) => i.key === 'config.workspace')).toBeUndefined();
  });

  it('env-only connection makes missing systems.json and .abap.json non-errors', async () => {
    process.env.SAP_URL = 'https://env.example:44300';
    process.env.SAP_USER = 'ENVUSER';
    process.env.SAP_PASSWORD = 'super-secret';
    try {
      const report = await run({ home, cwd });
      const connection = report.environment.find((i) => i.key === 'env.connection');
      expect(connection?.status).toBe('ok');
      expect(connection?.message).toContain('SAP_URL');
      expect(connection?.message).toContain('SAP_USER');
      expect(connection?.message).toContain('SAP_PASSWORD');
      expect(JSON.stringify(report)).not.toContain('super-secret');
      expect(report.environment.find((i) => i.key === 'env.config')?.status).toBe('ok');
      expect(report.config.find((i) => i.key === 'config.workspace')?.status).toBe('ok');
      expect(report.ok).toBe(true);
      expect(report.nextSteps).toEqual([]);
    } finally {
      delete process.env.SAP_URL;
      delete process.env.SAP_USER;
      delete process.env.SAP_PASSWORD;
    }
  });

  it('accepts the reserved env system binding with a complete environment', async () => {
    process.env.SAP_URL = 'https://env.example:44300';
    process.env.SAP_USER = 'ENVUSER';
    try {
      fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'env' }, null, 2) + '\n');
      const report = await run({ home, cwd, verbose: true });
      expect(report.config.find((i) => i.key === 'config.active')?.status).toBe('ok');
      expect(report.config.find((i) => i.key === 'config.active')?.detail).toContain('environment connection');
      expect(report.ok).toBe(true);
    } finally {
      delete process.env.SAP_URL;
      delete process.env.SAP_USER;
    }
  });

  it('reports env overrides for a stored profile without leaking the password', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');
    process.env.SAP_PASSWORD = 'top-secret';
    try {
      const report = await run({ home, cwd });
      const connection = report.environment.find((i) => i.key === 'env.connection');
      expect(connection?.status).toBe('ok');
      expect(connection?.message).toBe('Connection environment: SAP_PASSWORD');
      expect(JSON.stringify(report)).not.toContain('top-secret');
      expect(report.config.find((i) => i.key === 'config.active')?.status).toBe('ok');
      expect(report.ok).toBe(true);
    } finally {
      delete process.env.SAP_PASSWORD;
    }
  });

  it('reports invalid SAP_* environment values as env.connection err', async () => {
    process.env.SAP_URL = 'https://env.example:44300';
    process.env.SAP_USER = 'ENVUSER';
    process.env.SAP_PASSWORD = 'top-secret';
    process.env.SAP_INSECURE = 'maybe';
    try {
      const report = await run({ home, cwd });
      const connection = report.environment.find((i) => i.key === 'env.connection');
      expect(connection?.status).toBe('err');
      expect(connection?.message).toContain('SAP_INSECURE');
      expect(JSON.stringify(report)).not.toContain('top-secret');
      expect(report.ok).toBe(false);
    } finally {
      delete process.env.SAP_URL;
      delete process.env.SAP_USER;
      delete process.env.SAP_PASSWORD;
      delete process.env.SAP_INSECURE;
    }
  });

  it('child .abap.json wins over an ancestor .abap.json', async () => {
    writeSystems(home, {
      mock: { url: 'http://localhost:8080', client: '100', username: 'MOCKUSER', language: 'EN' },
      other: { url: 'http://localhost:8081', client: '100', username: 'MOCKUSER', language: 'EN' },
    });
    const child = path.join(cwd, 'pkg');
    fs.mkdirSync(child, { recursive: true });
    fs.writeFileSync(path.join(cwd, '.abap.json'), JSON.stringify({ system: 'mock' }, null, 2) + '\n');
    fs.writeFileSync(path.join(child, '.abap.json'), JSON.stringify({ system: 'other' }, null, 2) + '\n');
    const report = await run({ home, cwd: child, verbose: true });
    const item = report.config.find((i) => i.key === 'config.active');
    expect(item?.status).toBe('ok');
    expect(item?.detail).toContain('other');
    expect(item?.detail).toContain('.abap.json');
  });
});
