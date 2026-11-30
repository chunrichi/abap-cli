/**
 * textpool push/pull via the CLI (mixed-mode route).
 * The route comes from the cached SystemProfile capability; a record written by
 * the retired object probe has no `method` marker and is re-probed once through
 * the ADT discovery before routing.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registerPushCommand } from '../../src/abap_cli/commands/push.js';
import { registerPullCommand } from '../../src/abap_cli/commands/pull.js';
import { TEXTPOOL_PROBE_METHOD } from '../../src/abap_cli/clients/textpool-capability.js';
import { makeProgram, runCommand } from './cli-helper.js';

const lock = vi.fn(async () => ({ LOCK_HANDLE: 'lock-1' }));
const unLock = vi.fn(async () => '');
const getTextElements = vi.fn();
const setTextElements = vi.fn();
const activate = vi.fn(async () => ({ messages: [], success: true, inactive: [] }));
const textElementsSupported = vi.fn(async () => true);

const getSystem = vi.fn();
const upsertSystem = vi.fn(async () => {});
const loadConfig = vi.fn();

vi.mock('../../src/abap_cli/clients/adt-client.js', () => ({
  AdtClientWrapper: {
    create: async () => ({
      lock, unLock, getTextElements, setTextElements, activate, textElementsSupported,
      textElementsUrl: (objectType: string, objectName: string) => {
        const lower = objectName.toLowerCase();
        if (objectType.toUpperCase().startsWith('CLAS')) return `/sap/bc/adt/textelements/classes/${lower}`;
        if (objectType.toUpperCase().startsWith('FUGR')) return `/sap/bc/adt/textelements/functiongroups/${lower}`;
        return `/sap/bc/adt/textelements/programs/${lower}`;
      },
      getConfig: () => ({ sap: { username: 'MOCKUSER', client: '001', language: 'EN' }, transport: 'TRN001', package: '$TMP' }),
    }),
  },
}));

vi.mock('../../src/abap_cli/config/user-config.js', () => ({
  getSystem: (...a: unknown[]) => getSystem(...a),
  upsertSystem: (...a: unknown[]) => upsertSystem(...a),
}));

const icfGetTextpool = vi.fn();
const icfPostTextpool = vi.fn();
vi.mock('../../src/abap_cli/clients/icf-client.js', () => ({
  IcfClient: {
    create: async () => ({
      getTextpool: icfGetTextpool,
      postTextpool: icfPostTextpool,
      getDdic: vi.fn(),
      postDdic: vi.fn(),
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
    }),
  },
}));

vi.mock('../../src/abap_cli/config/project-config.js', () => ({
  loadConfig: () => loadConfig(),
}));

let cwd: string;
beforeEach(() => {
  vi.clearAllMocks();
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'textpool-'));
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  loadConfig.mockResolvedValue({ systemName: 'mock', sap: { language: 'EN' }, transport: '', package: '$TMP' });
});

describe('textpool push (ICF route — write=false cached)', () => {
  beforeEach(() => {
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'EN',
      adtTextpool: { read: true, write: false, checkedAt: '2026-11-01T00:00:00Z', method: TEXTPOOL_PROBE_METHOD },
    });
  });

  it('pushes a .texts.properties via ICF POST /textpool/texts', async () => {
    icfPostTextpool.mockResolvedValue({ status: 'success', data: { written: 1 }, error: null });
    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), '@MaxLength:10\n001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(icfPostTextpool).toHaveBeenCalledWith(
      'texts',
      'ZPROG',
      'PROG',
      expect.objectContaining({ elements: expect.arrayContaining([
        expect.objectContaining({ id: '001', text: 'Example', maxLength: 10 }),
      ]) }),
    );
    expect(setTextElements).not.toHaveBeenCalled();
    const out = JSON.parse(res.stdout);
    expect(out.data.results[0].stage).toBe('textpool-icf');
  });

  it('propagates ICF failure as a structured error', async () => {
    icfPostTextpool.mockResolvedValue({
      status: 'error',
      data: null,
      error: { code: 'TEXTPOOL_WRITE_FAILED', message: 'simulated' },
    });
    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).not.toBeUndefined();
    const out = JSON.parse(res.stderr);
    expect(out.error.code).toBe('TEXTPOOL_WRITE_FAILED');
  });
});

describe('textpool push (ADT route — write=true)', () => {
  beforeEach(() => {
    loadConfig.mockResolvedValue({ systemName: 'mock', sap: { language: 'EN' }, transport: 'TRN001', package: '$TMP' });
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'EN',
      adtTextpool: { read: true, write: true, checkedAt: '2026-11-01T00:00:00Z', method: TEXTPOOL_PROBE_METHOD },
    });
  });

  it('locks, writes and activates the text-elements resource of a class', async () => {
    setTextElements.mockResolvedValue(undefined);
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zcl_demo.clas.texts.en.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    const url = '/sap/bc/adt/textelements/classes/zcl_demo';
    expect(lock).toHaveBeenCalledWith(url);
    expect(unLock).toHaveBeenCalledWith(url, 'lock-1');
    expect(setTextElements).toHaveBeenCalledWith('CLAS', 'ZCL_DEMO', 'symbols', expect.any(Array), 'lock-1', 'TRN001');
    expect(activate).toHaveBeenCalledWith(url, 'REPT', 'ZCL_DEMO', { requireExecuted: true });
    expect(textElementsSupported).not.toHaveBeenCalled();
  });

  it('re-probes a legacy capability record before writing (old probe was a false negative)', async () => {
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'EN',
      adtTextpool: { read: false, write: false, checkedAt: '2026-10-30T00:00:00Z' },
    });
    setTextElements.mockResolvedValue(undefined);
    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(textElementsSupported).toHaveBeenCalledTimes(1);
    expect(upsertSystem).toHaveBeenCalledWith(
      'mock',
      expect.objectContaining({
        adtTextpool: expect.objectContaining({ read: true, write: true, method: TEXTPOOL_PROBE_METHOD }),
      }),
    );
    expect(setTextElements).toHaveBeenCalled();
  });
});

describe('textpool pull (ADT route — read=true cached)', () => {
  beforeEach(() => {
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'EN',
      adtTextpool: { read: true, write: true, checkedAt: '2026-11-01T00:00:00Z', method: TEXTPOOL_PROBE_METHOD },
    });
  });

  it('pulls the three .properties files via ADT getTextElements', async () => {
    // Per-category data so headings validation passes.
    getTextElements.mockImplementation(async (_type: string, _name: string, category: string) => {
      if (category === 'headings') return { textElements: [{ id: 'LISTHEADER', text: 'Report header' }] };
      if (category === 'selections') return { textElements: [{ id: 'SEL1', text: 'Choice one' }] };
      return { textElements: [{ id: '001', text: 'Example', maxLength: 10 }] };
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--textpool', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).toHaveBeenCalledTimes(3); // texts/selections/headings
    const out = JSON.parse(res.stdout);
    expect(out.data.route).toBe('adt');
    expect(out.data.writable).toBe(true);
    expect(out.data.written).toHaveLength(3);
    const texts = fs.readFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), 'utf-8');
    expect(texts).toContain('001=Example');
  });

  it('names the files after the session language and reports writable=false on the ICF route', async () => {
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'ZH',
      adtTextpool: { read: false, write: false, checkedAt: '2026-11-01T00:00:00Z', method: TEXTPOOL_PROBE_METHOD },
    });
    loadConfig.mockResolvedValue({ systemName: 'mock', sap: { language: 'ZH' }, transport: '', package: '$TMP' });
    icfGetTextpool.mockImplementation(async (category: string) => {
      if (category === 'headings') return { status: 'success', data: { elements: [{ id: 'LISTHEADER', text: '报表标题' }] } };
      if (category === 'selections') return { status: 'success', data: { elements: [{ id: 'SEL1', text: '选择' }] } };
      return { status: 'success', data: { elements: [{ id: '001', text: '示例' }] } };
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--textpool', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    const out = JSON.parse(res.stdout);
    expect(out.data.route).toBe('icf');
    expect(out.data.writable).toBe(false);
    expect(out.data.written).toContain('src/zprog.prog.texts.zh.properties');
  });
});
