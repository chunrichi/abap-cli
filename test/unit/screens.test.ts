/** Dynpro screens flow — validation, D020S/D020T merge, titles fallback, human table. */
import { describe, expect, it } from 'vitest';
import {
  formatScreenDetailHuman,
  formatScreensHuman,
  interpretScreenDetail,
  pickScreenTitle,
  runScreens,
  validateProgramName,
  validateScreenLanguage,
  validateScreenNumber,
  validateScreensLimit,
} from '../../src/abap_cli/flows/search/screens.js';
import type { IcfClient } from '../../src/abap_cli/clients/icf-client.js';
import { CliError } from '../../src/abap_cli/output/json.js';

describe('screens validation', () => {
  it('validates program names, screen numbers, language and limit', () => {
    expect(validateProgramName(' saplmgmm ')).toBe('SAPLMGMM');
    expect(validateProgramName('zsd_report')).toBe('ZSD_REPORT');
    expect(validateProgramName('/ns/cl_prog')).toBe('/NS/CL_PROG');
    expect(() => validateProgramName(undefined)).toThrowError(/Program name is required/);
    expect(() => validateProgramName('BAD NAME')).toThrowError(/Invalid program name/);
    expect(() => validateProgramName("X' OR 1=1")).toThrowError(/Invalid program name/);
    expect(validateScreenNumber(undefined)).toBeUndefined();
    expect(validateScreenNumber('100')).toBe('0100');
    expect(validateScreenNumber('0100')).toBe('0100');
    expect(validateScreenNumber('1')).toBe('0001');
    expect(() => validateScreenNumber('12345')).toThrowError(/--number must be/);
    expect(() => validateScreenNumber('010A')).toThrowError(/--number must be/);
    expect(validateScreenLanguage(undefined)).toBeUndefined();
    expect(validateScreenLanguage(' zh ')).toBe('ZH');
    expect(() => validateScreenLanguage('ENG')).toThrowError(/--language must be/);
    expect(validateScreensLimit(undefined)).toBe(1000);
    expect(validateScreensLimit('25')).toBe(25);
    expect(() => validateScreensLimit('0')).toThrowError(/--limit must be an integer/);
    expect(() => validateScreensLimit('10001')).toThrowError(/--limit must be an integer/);
  });

  it('picks titles with preferred language → E → first non-empty fallback', () => {
    const cands = [{ lang: 'D', text: 'Deutsch' }, { lang: 'E', text: 'English' }, { lang: 'ZH', text: '中文' }];
    expect(pickScreenTitle(cands, 'zh')).toEqual({ title: '中文', titleLanguage: 'ZH' });
    expect(pickScreenTitle(cands, 'FR')).toEqual({ title: 'English', titleLanguage: 'E' });
    expect(pickScreenTitle([{ lang: 'D', text: 'Deutsch' }], 'ZH')).toEqual({ title: 'Deutsch', titleLanguage: 'D' });
    expect(pickScreenTitle([{ lang: 'E', text: '' }], 'E')).toEqual({ title: '' });
    expect(pickScreenTitle([], 'E')).toEqual({ title: '' });
  });
});

describe('runScreens', () => {
  function fakeClient(over: { d020s?: Record<string, unknown>[]; d020t?: Record<string, unknown>[]; truncated?: [boolean, boolean] } = {}) {
    const requests: Record<string, unknown>[] = [];
    const [truncS, truncT] = over.truncated ?? [false, false];
    const client = {
      postDataQuery: async (body: unknown) => {
        const req = body as Record<string, unknown>;
        requests.push(req);
        if (req.table === 'D020S') {
          const rows = over.d020s ?? [
            { DNUM: '0001', TYPE: '', FNUM: '0002', DGRP: 'A' },
            { DNUM: '0100', TYPE: 'M', FNUM: '0000', DGRP: '' },
          ];
          return { status: 'success', data: { table: 'D020S', objectType: 'TABL', fields: ['DNUM', 'TYPE', 'FNUM', 'DGRP'], rows, rowCount: rows.length, truncated: truncS, excludedFields: [] } };
        }
        const rows = over.d020t ?? [
          { DYNR: 1, LANG: 'D', DTXT: 'Deutsch' },
          { DYNR: 1, LANG: 'E', DTXT: 'English' },
          { DYNR: 100, LANG: 'E', DTXT: 'Main screen' },
          { DYNR: 100, LANG: 'ZH', DTXT: '主屏幕' },
        ];
        return { status: 'success', data: { table: 'D020T', objectType: 'TABL', fields: ['DYNR', 'LANG', 'DTXT'], rows, rowCount: rows.length, truncated: truncT, excludedFields: [] } };
      },
    } as unknown as IcfClient;
    return { client, requests };
  }

  it('queries D020S + D020T with PROG where, orders screens by DNUM and merges titles', async () => {
    const { client, requests } = fakeClient();
    const out = await runScreens('saplmgmm', { language: 'zh', limit: '50' }, client);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ table: 'D020S', fields: ['DNUM', 'TYPE', 'FNUM', 'DGRP'], where: "PROG = 'SAPLMGMM'", orderBy: [{ field: 'DNUM', direction: 'ASC' }], limit: 50 });
    expect(requests[1]).toMatchObject({ table: 'D020T', fields: ['DYNR', 'LANG', 'DTXT'], where: "PROG = 'SAPLMGMM'", limit: 1000 });
    expect(out.data).toMatchObject({ program: 'SAPLMGMM', language: 'ZH', count: 2, titlesFound: 2, truncated: false, titlesTruncated: false });
    expect(out.data.screens).toEqual([
      { number: '0001', type: '', nextScreen: '0002', group: 'A', title: 'English', titleLanguage: 'E' },
      { number: '0100', type: 'M', nextScreen: '0000', group: '', title: '主屏幕', titleLanguage: 'ZH' },
    ]);
    const human = formatScreensHuman(out.data);
    expect(human).toContain('Screens for SAPLMGMM (language ZH, 2 screen(s)):');
    expect(human).toContain('0100');
    expect(human).toContain('主屏幕');
    expect(human).toContain('titles fall back to EN/other when ZH is missing');
  });

  it('filters --number after normalizing to 4 digits and returns empty success when absent', async () => {
    const { client, requests } = fakeClient();
    const one = await runScreens('SAPLMGMM', { language: 'en', number: '100', limit: '1' }, client);
    expect(requests[0]).toMatchObject({ table: 'D020S', limit: 10000 });
    expect(one.data.number).toBe('0100');
    expect(one.data.screens).toHaveLength(1);
    expect(one.data.screens[0]).toMatchObject({ number: '0100', title: 'Main screen', titleLanguage: 'E' });
    const none = await runScreens('SAPLMGMM', { language: 'EN', number: '9999' }, client);
    expect(none.data.count).toBe(0);
    expect(none.human).toBe('No Dynpro screens found for screen 9999 of SAPLMGMM (language EN).');
  });

  it('reports truncation flags and handles missing titles', async () => {
    const { client } = fakeClient({ d020t: [], truncated: [true, true] });
    const out = await runScreens('ZEMPTY', { language: 'E', limit: '2' }, client);
    expect(out.data).toMatchObject({ count: 2, titlesFound: 0, truncated: true, titlesTruncated: true });
    expect(out.data.screens.every((s) => s.title === '' && s.titleLanguage === undefined)).toBe(true);
    const human = out.human;
    expect(human).toContain('truncated at 2 screens');
    expect(human).toContain('title rows truncated by SAP');
  });

  it('raises INVALID_ARGUMENT before any SAP call for bad options', async () => {
    const { client, requests } = fakeClient();
    await expect(runScreens('SAPLMGMM', { language: 'BADLANG' }, client)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(runScreens('SAPLMGMM', { number: 'X1' }, client)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(runScreens('', {}, client)).rejects.toMatchObject({ code: 'USAGE' });
    expect(requests).toHaveLength(0);
  });

  it('maps ICF screen detail wire data and errors', () => {
    const detail = interpretScreenDetail('SAPLMGMM', '0060', {
      status: 'success',
      data: {
        program: 'saplmgmm',
        screen: '60',
        header: { type: 'N', nextScreen: '60', description: ' Main screen ', screenGroup: 'MENU', lines: '24', columns: '80' },
        fields: [{ name: ' MATNR ', line: 4, column: 10, length: '18', dataType: 'CHAR', typeCode: 'C', color: 'ON', label: 'Material' }],
        flowLogic: ['PROCESS BEFORE OUTPUT.', '  MODULE STATUS_0060.  ', '   '],
      },
    });
    expect(detail.program).toBe('SAPLMGMM');
    expect(detail.screen).toBe('0060');
    expect(detail.header).toEqual({ type: 'N', nextScreen: '0060', description: 'Main screen', screenGroup: 'MENU', lines: 24, columns: 80 });
    expect(detail.fields[0]).toEqual({ name: 'MATNR', line: 4, column: 10, length: 18, dataType: 'CHAR', typeCode: 'C', color: 'ON', label: 'Material' });
    expect(detail.flowLogic).toEqual(['PROCESS BEFORE OUTPUT.', '  MODULE STATUS_0060.', '']);

    const mapError = (errorCode: string) => {
      try { interpretScreenDetail('P', '0001', { status: 'error', error: { code: errorCode, message: 'server message' } }); }
      catch (error: unknown) { return error as { code: string; message: string }; }
      throw new Error('expected error');
    };
    expect(mapError('SCREEN_NOT_FOUND').code).toBe('NOT_FOUND');
    expect(mapError('SCREEN_PERMISSION_ERROR').code).toBe('AUTH_ERROR');
    expect(mapError('INVALID_ARGUMENT').code).toBe('INVALID_ARGUMENT');
    expect(mapError('SCREEN_READ_FAILED').code).toBe('SAP_ERROR');
    expect(mapError('SCREEN_READ_FAILED').message).toBe('server message');
  });

  it('fetch detail through the ICF client and render fields + flow logic', async () => {
    const calls: unknown[][] = [];
    const client = {
      postDataQuery: async (body: unknown) => {
        const req = body as Record<string, unknown>;
        calls.push(['query', req.table]);
        if (req.table === 'D020S') return { status: 'success', data: { table: 'D020S', objectType: 'TABL', fields: ['DNUM', 'TYPE', 'FNUM', 'DGRP'], rows: [{ DNUM: '0060', TYPE: '', FNUM: '0060', DGRP: 'MENU' }], rowCount: 1, truncated: false, excludedFields: [] } };
        return { status: 'success', data: { table: 'D020T', objectType: 'TABL', fields: ['DYNR', 'LANG', 'DTXT'], rows: [{ DYNR: 60, LANG: 'E', DTXT: 'Initial screen' }], rowCount: 1, truncated: false, excludedFields: [] } };
      },
      getScreenDetail: async (program: string, screen: string) => {
        calls.push(['detail', program, screen]);
        return {
          status: 'success',
          data: {
            program: 'SAPLMGMM', screen: '0060',
            header: { type: '', nextScreen: '0060', description: 'Initial screen', screenGroup: 'MENU', lines: 24, columns: 80 },
            fields: [{ name: 'MATNR', line: 3, column: 15, length: 18, dataType: 'CHAR', typeCode: 'C', color: '', label: 'Material' }],
            flowLogic: ['PROCESS BEFORE OUTPUT.', '  MODULE STATUS_0060.'],
          },
        };
      },
    } as unknown as IcfClient;
    const out = await runScreens('SAPLMGMM', { language: 'EN', number: '60', detail: true }, client);
    expect(calls).toEqual([['query', 'D020S'], ['query', 'D020T'], ['detail', 'SAPLMGMM', '0060']]);
    expect(out.data.screens).toHaveLength(1);
    expect(out.data.detail?.fields).toHaveLength(1);
    expect(out.human).toContain('Screens for SAPLMGMM');
    expect(out.human).not.toContain('titles fall back');
    expect(out.human).toContain('Screen detail — SAPLMGMM / 0060:');
    expect(out.human).toContain('header: type=- next=0060 group=MENU size=24x80 description=Initial screen');
    expect(out.human).toContain('fields (1):');
    expect(out.human).toContain('name=MATNR line=3 col=15 len=18 datatype=CHAR typecode=C label=Material');
    expect(out.human).toContain('flow logic (2 lines):');
    expect(out.human).toContain('1  PROCESS BEFORE OUTPUT.');
    expect(out.human).toContain('2    MODULE STATUS_0060.');
    expect(formatScreenDetailHuman({ ...out.data.detail!, fields: [], flowLogic: [] })).toContain('(no fields)');
    expect(formatScreenDetailHuman({ ...out.data.detail!, fields: [], flowLogic: [] })).toContain('(no flow logic)');
  });

  it('requires --number for --detail and maps remote detail errors through runScreens', async () => {
    const calls: string[] = [];
    const client = {
      postDataQuery: async () => { calls.push('query'); return { status: 'success', data: { table: 'D020S', rows: [{ DNUM: '0060', TYPE: '', FNUM: '0000', DGRP: '' }], fields: ['DNUM', 'TYPE', 'FNUM', 'DGRP'], truncated: false } }; },
      getScreenDetail: async () => { calls.push('detail'); return { status: 'error', error: { code: 'SCREEN_NOT_FOUND', message: 'missing' } }; },
    } as unknown as IcfClient;
    await expect(runScreens('SAPLMGMM', { detail: true, language: 'EN' }, client)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(calls).toHaveLength(0);
    await expect(runScreens('SAPLMGMM', { detail: true, number: '60', language: 'EN' }, client)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(calls).toEqual(['query', 'query', 'detail']);
    // IcfClient throws raw remote codes on non-2xx responses; runScreens maps them.
    const throwing = {
      postDataQuery: async () => ({ status: 'success', data: { table: 'D020S', fields: ['DNUM', 'TYPE', 'FNUM', 'DGRP'], rows: [], truncated: false } }),
      getScreenDetail: async () => {
        throw new CliError('SCREEN_NOT_FOUND' as never, 'screen 9999 of program SAPLMGMM was not found');
      },
    } as unknown as IcfClient;
    await expect(runScreens('SAPLMGMM', { detail: true, number: '9999', language: 'EN' }, throwing)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      details: { program: 'SAPLMGMM', screen: '9999' },
    });
  });
});
