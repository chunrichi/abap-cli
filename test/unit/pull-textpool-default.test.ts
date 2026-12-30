/**
 * Default textpool pull + push separation coverage at the CLI level.
 *
 * Pull always includes text elements for textpool-capable types unless
 * --no-textpool is passed; push stays file-driven and never pushes sibling
 * .properties files when only source is pushed.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registerPullCommand } from '../../src/abap_cli/commands/pull.js';
import { registerPushCommand } from '../../src/abap_cli/commands/push.js';
import { makeProgram, runCommand } from './cli-helper.js';

const searchObject = vi.fn();
const objectStructure = vi.fn();
const getObjectSource = vi.fn();
const getTextElements = vi.fn();
const inactiveObjects = vi.fn(async () => []);
const transportInfo = vi.fn(async () => ({ TRANSPORTS: [] }));
const transportDetails = vi.fn();
const lock = vi.fn(async () => ({ LOCK_HANDLE: 'lock-1' }));
const unLock = vi.fn(async () => '');
const setObjectSource = vi.fn(async () => '');
const setTextElements = vi.fn(async () => '');
const activate = vi.fn(async () => '');

vi.mock('../../src/abap_cli/clients/adt-client.js', () => ({
  AdtClientWrapper: {
    create: async () => ({
      searchObject, objectStructure, getObjectSource, getTextElements, inactiveObjects, transportInfo, transportDetails,
      lock, unLock, setObjectSource, setTextElements, activate,
      getConfig: () => ({ sap: { language: 'EN' }, transport: undefined, package: '' }),
    }),
  },
}));

let cwd: string;
beforeEach(() => {
  vi.clearAllMocks();
  inactiveObjects.mockResolvedValue([]);
  transportInfo.mockResolvedValue({ TRANSPORTS: [] });
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-textpool-default-'));
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
});

const CLAS_URI = '/sap/bc/adt/oo/classes/zcl_demo';
function setupClas(): void {
  searchObject.mockImplementation(async (query: string) => {
    if (query === 'ZCL_DEMO') return [];
    if (query === '*ZCL_DEMO*' || query === '') {
      return [{ 'adtcore:name': 'ZCL_DEMO', 'adtcore:type': 'CLAS/OC', 'adtcore:uri': CLAS_URI, 'adtcore:packageName': '$TMP' }];
    }
    return [];
  });
  objectStructure.mockImplementation(async (uri: string) => ({
    metaData: {
      'adtcore:name': 'ZCL_DEMO',
      'adtcore:type': 'CLAS/OC',
      'adtcore:description': 'Demo class',
      'adtcore:masterLanguage': 'EN',
      'abapsource:sourceUri': `${uri}/source/main`,
    },
    includes: [{ 'class:includeType': 'main', 'abapsource:sourceUri': `${uri}/source/main` }],
  }));
  getObjectSource.mockImplementation(async (url: string) => `" source ${url}`);
  getTextElements.mockImplementation(async (type: string, name: string, category: string) => {
    if (type === 'CLAS' && category === 'symbols') return { textElements: [{ id: '001', text: 'Hello' }] };
    if (type === 'CLAS' && category === 'headings') return { textElements: [{ id: 'LISTHEADER', text: 'Title' }] };
    throw Object.assign(new Error(`${category} not found`), { details: { httpStatus: 404 } });
  });
}

const PROG_URI = '/sap/bc/adt/programs/programs/zprog';
function setupProg(): void {
  searchObject.mockImplementation(async (query: string) => {
    if (query === 'ZPROG') return [];
    if (query === '*ZPROG*') {
      return [{ 'adtcore:name': 'ZPROG', 'adtcore:type': 'PROG/P', 'adtcore:uri': PROG_URI, 'adtcore:packageName': '$TMP' }];
    }
    return [];
  });
  objectStructure.mockImplementation(async (uri: string) => ({
    metaData: {
      'adtcore:name': 'ZPROG',
      'adtcore:type': 'PROG/P',
      'adtcore:description': 'Demo program',
      'adtcore:masterLanguage': 'EN',
      'abapsource:sourceUri': 'source/main',
      'program:programType': 'executableProgram',
    },
    objectUrl: uri,
  }));
  getObjectSource.mockImplementation(async () => 'REPORT zprog.');
  getTextElements.mockImplementation(async (type: string, _name: string, category: string) => {
    if (type === 'PROG' && category === 'symbols') return { textElements: [{ id: '001', text: 'Program text' }] };
    throw Object.assign(new Error('not found'), { details: { httpStatus: 404 } });
  });
}

describe('pull default textpool', () => {
  it('pulls class source and text elements when --type is omitted', async () => {
    setupClas();
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZCL_DEMO', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(fs.existsSync(path.join(cwd, 'src/zcl_demo.clas.abap'))).toBe(true);
    expect(fs.readFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'), 'utf-8')).toContain('001=Hello');
    expect(fs.readFileSync(path.join(cwd, 'src/zcl_demo.clas.headings.en.properties'), 'utf-8')).toContain('LISTHEADER=Title');
    expect(getTextElements).toHaveBeenCalledWith('CLAS', 'ZCL_DEMO', 'symbols');
    const data = JSON.parse(res.stdout).data;
    expect(data.textpool).toEqual({ route: 'adt', writable: false });
    expect(data.written).toContain('src/zcl_demo.clas.texts.en.properties');
  });

  it('pulls program textpool using the normalized PROG type', async () => {
    setupProg();
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).toHaveBeenCalledWith('PROG', 'ZPROG', 'symbols');
    expect(fs.existsSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'))).toBe(true);
  });

  it('--no-textpool skips textpool while keeping the source pull', async () => {
    setupProg();
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZPROG', '--type', 'PROG', '--no-textpool', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(cwd, 'src/zprog.prog.abap'))).toBe(true);
    expect(fs.existsSync(path.join(cwd, 'src/zprog.prog.texts.en.properties'))).toBe(false);
    expect(JSON.parse(res.stdout).data.textpool).toBeUndefined();
  });

  it('pulls textpool for every object in --package by default', async () => {
    setupClas();
    const clasSearch = searchObject.getMockImplementation()!;
    searchObject.mockImplementation(async (query: string) => {
      if (query === '') {
        return [{ 'adtcore:name': 'ZCL_DEMO', 'adtcore:type': 'CLAS/OC', 'adtcore:uri': CLAS_URI, 'adtcore:packageName': 'ZPKG' }];
      }
      return clasSearch(query);
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', '--package', 'ZPKG', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(fs.existsSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'))).toBe(true);
    const data = JSON.parse(res.stdout).data;
    expect(data.written).toContain('src/zcl_demo.clas.texts.en.properties');
  });

  it('pulls textpool for every object in --tr by default', async () => {
    setupClas();
    transportDetails.mockResolvedValue({
      'tm:number': 'NDK123456',
      'tm:desc': 'demo',
      'tm:status': 'D',
      'tm:owner': 'ALICE',
      objects: [{ 'tm:name': 'ZCL_DEMO', 'tm:type': 'CLAS', 'tm:obj_info': '' }],
      tasks: [],
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', '--tr', 'NDK123456', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(fs.existsSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'))).toBe(true);
    const data = JSON.parse(res.stdout).data;
    expect(data.written).toContain('src/zcl_demo.clas.texts.en.properties');
  });

  it('pulls function group textpool for FUGR objects', async () => {
    const FUGR_URI = '/sap/bc/adt/functions/groups/zfg_demo';
    const includes = [
      { 'adtcore:name': 'LZFG_DEMOTOP', 'adtcore:type': 'FUGR/I', 'adtcore:uri': '/sap/bc/adt/programs/includes/lzfg_demotop' },
      { 'adtcore:name': 'LZFG_DEMOUXX', 'adtcore:type': 'FUGR/I', 'adtcore:uri': '/sap/bc/adt/programs/includes/lzfg_demouxx' },
    ];
    searchObject.mockImplementation(async (query: string) => {
      if (query === 'ZFG_DEMO') return [];
      if (query.startsWith('LZFG_DEMO')) return includes;
      return [
        { 'adtcore:name': 'ZFG_DEMO', 'adtcore:type': 'FUGR/F', 'adtcore:uri': FUGR_URI, 'adtcore:packageName': '$TMP' },
        { 'adtcore:name': 'ZFM_ONE', 'adtcore:type': 'FUGR/FF', 'adtcore:uri': `${FUGR_URI}/fmodules/zfm_one` },
      ];
    });
    objectStructure.mockImplementation(async (uri: string) => {
      const metaData: Record<string, unknown> = {
        'adtcore:name': uri.split('/').pop()!.toUpperCase(),
        'abapsource:sourceUri': 'source/main',
      };
      if (uri === FUGR_URI) {
        metaData['adtcore:description'] = 'Demo function group';
        metaData['adtcore:masterLanguage'] = 'EN';
        metaData['abapsource:fixPointArithmetic'] = true;
        metaData['adtcore:type'] = 'FUGR/F';
      } else if (uri.includes('/fmodules/')) {
        metaData['adtcore:description'] = 'Function module';
        metaData['fmodule:processingType'] = 'normal';
        metaData['adtcore:type'] = 'FUGR/FF';
      } else {
        metaData['adtcore:description'] = 'Include';
        metaData['adtcore:type'] = 'FUGR/I';
      }
      return { metaData };
    });
    getObjectSource.mockImplementation(async (url: string) => {
      if (url.includes('zfg_demo') && !url.includes('/fmodules/') && !url.includes('/includes/')) {
        return 'FUNCTION-POOL zfg_demo.';
      }
      if (url.includes('lzfg_demouxx')) {
        return 'INCLUDE LZFG_DEMOU01.  "ZFM_ONE\n';
      }
      if (url.includes('/fmodules/')) return 'FUNCTION zfm_one.\nENDFUNCTION.';
      return 'INCLUDE LZFG_DEMOTOP.';
    });
    getTextElements.mockImplementation(async (type: string, _name: string, category: string) => {
      if (type === 'FUGR' && category === 'symbols') return { textElements: [{ id: '001', text: 'FG text' }] };
      throw Object.assign(new Error('not found'), { details: { httpStatus: 404 } });
    });
    const program = makeProgram();
    registerPullCommand(program);
    const res = await runCommand(program, ['pull', 'ZFG_DEMO', '--type', 'FUGR', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(getTextElements).toHaveBeenCalledWith('FUGR', 'ZFG_DEMO', 'symbols');
    expect(fs.existsSync(path.join(cwd, 'src/zfg_demo.fugr.texts.en.properties'))).toBe(true);
  });

});

describe('push stays separate from textpool', () => {
  it('pushing a source file does not push sibling textpool files', async () => {
    setupClas();
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.abap'), '" source');
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'), '001=Hello\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', 'src/zcl_demo.clas.abap', '--no-activate', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(setObjectSource).toHaveBeenCalledTimes(1);
    expect(setTextElements).not.toHaveBeenCalled();
  });

  it('push --all scans only source files, not .properties textpool files', async () => {
    setupClas();
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.abap'), '" source');
    fs.writeFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'), '001=Hello\n');
    const program = makeProgram();
    registerPushCommand(program);
    const res = await runCommand(program, ['push', '--all', '--no-activate', '--yes', '--json'], { cwd });
    expect(res.exitCode).toBeUndefined();
    expect(setObjectSource).toHaveBeenCalledTimes(1);
    expect(setTextElements).not.toHaveBeenCalled();
    const data = JSON.parse(res.stdout).data;
    expect(data.results).toHaveLength(1);
    expect(data.results[0].file).toBe('src/zcl_demo.clas.abap');
  });
});
