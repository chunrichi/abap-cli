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
const searchObject = vi.fn();
const objectStructure = vi.fn();
const getObjectSource = vi.fn();
const inactiveObjects = vi.fn(async () => []);
let sessionLanguage = 'EN';

const getSystem = vi.fn();
const upsertSystem = vi.fn(async () => {});
const loadConfig = vi.fn();

vi.mock('../../src/abap_cli/clients/adt-client.js', () => ({
  AdtClientWrapper: {
    create: async () => ({
      lock, unLock, getTextElements, setTextElements, activate, textElementsSupported,
      searchObject, objectStructure, getObjectSource, inactiveObjects,
      textElementsUrl: (objectType: string, objectName: string) => {
        const lower = objectName.toLowerCase();
        if (objectType.toUpperCase().startsWith('CLAS')) return `/sap/bc/adt/textelements/classes/${lower}`;
        if (objectType.toUpperCase().startsWith('FUGR')) return `/sap/bc/adt/textelements/functiongroups/${lower}`;
        return `/sap/bc/adt/textelements/programs/${lower}`;
      },
      getConfig: () => ({ systemName: 'mock', sap: { username: 'MOCKUSER', client: '001', language: sessionLanguage }, transport: 'TRN001', package: '$TMP' }),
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
  sessionLanguage = 'EN';
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'textpool-'));
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  loadConfig.mockResolvedValue({ systemName: 'mock', sap: { language: 'EN' }, transport: '', package: '$TMP' });
  searchObject.mockImplementation(async (name: string) => [
    { 'adtcore:name': name.toUpperCase(), 'adtcore:type': 'PROG/P', 'adtcore:uri': `/sap/bc/adt/programs/programs/${name.toLowerCase()}` },
  ]);
  objectStructure.mockImplementation(async (url: string) => ({
    metaData: {
      'adtcore:name': 'ZPROG',
      'adtcore:type': 'PROG/P',
      'adtcore:description': 'Demo program',
      'adtcore:masterLanguage': 'EN',
      'abapsource:sourceUri': 'source/main',
    },
    objectUrl: url,
  }));
  getObjectSource.mockResolvedValue('REPORT zprog.');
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

  it('rejects malformed textpool files before POSTing to ICF', async () => {
    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), 'not a valid line\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBe(2);
    expect(JSON.parse(res.stderr).error.code).toBe('FILE_PARSE_ERROR');
    expect(icfPostTextpool).not.toHaveBeenCalled();
  });

  it('rejects duplicate keys and over-long texts before POSTing to ICF', async () => {
    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), '001=First\n001=Second\n');
    const program = makeProgram();
    registerPushCommand(program);
    const dup = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(dup.exitCode).toBe(7);
    expect(JSON.parse(dup.stderr).error.code).toBe('VALIDATION_ERROR');
    expect(JSON.parse(dup.stderr).error.message).toMatch(/Duplicate/);

    fs.writeFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), `001=${'x'.repeat(133)}\n`);
    const tooLong = await runCommand(program, ['push', 'src/zprog.prog.texts.en.properties', '--yes', '--json'], { cwd });
    expect(tooLong.exitCode).toBe(7);
    expect(JSON.parse(tooLong.stderr).error.message).toMatch(/maximum length of 132/);
    expect(icfPostTextpool).not.toHaveBeenCalled();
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

  it('rejects a textpool file whose language suffix does not match the session language', async () => {
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.zh.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zcl_demo.clas.texts.zh.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBe(2);
    const out = JSON.parse(res.stderr);
    expect(out.error.code).toBe('INVALID_ARGUMENT');
    expect(out.error.message).toContain("'zh'");
    expect(out.error.message).toContain("'en'");
    expect(lock).not.toHaveBeenCalled();
    expect(setTextElements).not.toHaveBeenCalled();
  });

  it('accepts a matching language suffix (zh)', async () => {
    sessionLanguage = 'ZH';
    loadConfig.mockResolvedValue({ systemName: 'mock', sap: { language: 'ZH' }, transport: 'TRN001', package: '$TMP' });
    setTextElements.mockResolvedValue(undefined);
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.zh.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zcl_demo.clas.texts.zh.properties', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(setTextElements).toHaveBeenCalledWith('CLAS', 'ZCL_DEMO', 'symbols', expect.any(Array), 'lock-1', 'TRN001');
  });

  it('rejects a textpool file without a language suffix', async () => {
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zcl_demo.clas.texts.properties', '--yes', '--json'], { cwd });
    const out = JSON.parse(res.stderr);
    expect(out.error.code).toBe('FILE_PARSE_ERROR');
    expect(out.error.message).toContain('<name>.<type>.<category>.<lang>.properties');
    expect(setTextElements).not.toHaveBeenCalled();
  });

  it('rejects textpool files for object types without AFF textpool support', async () => {
    fs.writeFileSync(path.join(cwd, 'src/zif_demo.intf.texts.en.properties'), '001=Example\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zif_demo.intf.texts.en.properties', '--yes', '--json'], { cwd });
    const out = JSON.parse(res.stderr);
    expect(out.error.code).toBe('TYPE_NOT_SUPPORTED');
    expect(out.error.message).toContain('CLAS / PROG / FUGR');
    expect(lock).not.toHaveBeenCalled();
    expect(setTextElements).not.toHaveBeenCalled();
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
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).toHaveBeenCalledTimes(3); // texts/selections/headings
    const out = JSON.parse(res.stdout);
    expect(out.data.textpool).toEqual({ route: 'adt', writable: true });
    expect(out.data.written).toContain('src/zprog.prog.texts.en.properties');
    expect(out.data.written).toContain('src/zprog.prog.selections.en.properties');
    expect(out.data.written).toContain('src/zprog.prog.headings.en.properties');
    expect(out.data.written).toContain('src/zprog.prog.json');
    expect(out.data.written).toContain('src/zprog.prog.abap');
    const texts = fs.readFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), 'utf-8');
    expect(texts).toContain('001=Example');
  });

  it('names the files after the session language and reports writable=false on the ICF route', async () => {
    sessionLanguage = 'ZH';
    getSystem.mockReturnValue({
      url: 'x', client: '100', username: 'u', language: 'ZH',
      adtTextpool: { read: false, write: false, checkedAt: '2026-11-01T00:00:00Z', method: TEXTPOOL_PROBE_METHOD },
    });
    icfGetTextpool.mockImplementation(async (category: string) => {
      if (category === 'headings') return { status: 'success', data: { elements: [{ id: 'LISTHEADER', text: '报表标题' }] } };
      if (category === 'selections') return { status: 'success', data: { elements: [{ id: 'SEL1', text: '选择' }] } };
      return { status: 'success', data: { elements: [{ id: '001', text: '示例' }] } };
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    const out = JSON.parse(res.stdout);
    expect(out.data.textpool).toEqual({ route: 'icf', writable: false });
    expect(out.data.written).toContain('src/zprog.prog.texts.zh.properties');
  });

  it('--no-textpool skips textpool files while still pulling the source', async () => {
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--no-textpool', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(cwd, 'src/zprog.prog.abap'))).toBe(true);
    expect(fs.existsSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'))).toBe(false);
    const out = JSON.parse(res.stdout);
    expect(out.data.textpool).toBeUndefined();
  });

  it('re-pulling unchanged textpool files skips them instead of OVERWRITE_REQUIRED', async () => {
    const program = makeProgram();
    registerPullCommand(program);
    const first = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(first.exitCode).toBeUndefined();
    const second = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(second.exitCode).toBeUndefined();
    const out = JSON.parse(second.stdout);
    expect(out.data.skipped).toContain('src/zprog.prog.texts.en.properties');
    expect(out.data.textpool).toEqual({ route: 'adt', writable: true });
  });

  it('falls back to ICF when the ADT text-elements endpoint returns 404', async () => {
    getTextElements.mockRejectedValue(Object.assign(new Error('not found'), { details: { httpStatus: 404 } }));
    icfGetTextpool.mockImplementation(async (category: string) => {
      if (category === 'headings') return { status: 'success', data: { elements: [{ id: 'LISTHEADER', text: 'Report header' }] } };
      if (category === 'selections') return { status: 'success', data: { elements: [{ id: 'SEL1', text: 'Choice one' }] } };
      return { status: 'success', data: { elements: [{ id: '001', text: 'Example' }] } };
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    const out = JSON.parse(res.stdout);
    expect(out.data.textpool).toEqual({ route: 'icf', writable: false });
    expect(out.data.written).toContain('src/zprog.prog.texts.en.properties');
    expect(fs.readFileSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'), 'utf-8')).toContain('001=Example');
    expect(icfGetTextpool).toHaveBeenCalledWith('texts', 'ZPROG', 'PROG');
  });
});
