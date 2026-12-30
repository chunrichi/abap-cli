/**
 * Textpool helper coverage for the supported object types (CLAS / PROG / FUGR)
 * through the ICF route: per-type category presence, missing-category warnings,
 * and type gating.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pullTextpoolForObject } from '../../src/abap_cli/flows/edit/pull-textpool.js';
import { supportsTextpool } from '../../src/abap_cli/formats/textpool/properties.js';
import { getWarnings, resetWarnings } from '../../src/abap_cli/output/meta.js';

const getSystem = vi.fn();
const upsertSystem = vi.fn(async () => {});

vi.mock('../../src/abap_cli/config/user-config.js', () => ({
  getSystem: (...a: unknown[]) => getSystem(...a),
  upsertSystem: (...a: unknown[]) => upsertSystem(...a),
}));

const icfGetTextpool = vi.fn();
let cwd: string;

beforeEach(() => {
  vi.clearAllMocks();
  resetWarnings();
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'textpool-ml-'));
  fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
  getSystem.mockReturnValue({
    url: 'x', client: '100', username: 'u', language: 'EN',
    adtTextpool: { read: false, write: false, checkedAt: '2026-11-01T00:00:00Z', method: 'discovery-v1' },
  });
  icfGetTextpool.mockImplementation(async (category: string, name: string, type: string) => {
    const adtCat = category === 'texts' ? 'symbols' : category;
    const present: Record<string, Array<{ id: string; text: string }>> = {
      'CLAS:ZCL_DEMO:symbols': [{ id: '001', text: 'Hello (en)' }],
      'CLAS:ZCL_DEMO:headings': [{ id: 'COLUMNHEADER_1', text: 'Col 1 (en)' }],
      'PROG:ZPROG_DEMO:symbols': [{ id: '001', text: 'Program (en)' }],
      'FUGR:ZFG_DEMO:symbols': [{ id: '001', text: 'FG (en)' }],
    };
    const key = `${type}:${name}:${adtCat}`;
    if (present[key]) {
      return { status: 'success' as const, data: { object: name, type, category: adtCat, elements: present[key] }, error: null };
    }
    return {
      status: 'error' as const,
      data: null,
      error: { code: 'TEXTPOOL_OBJECT_NOT_FOUND', message: `${name} has no ${category} text elements` },
    };
  });
});

async function runTextpool(type: string, name: string) {
  const client = { getConfig: () => ({ systemName: 'mock', sap: { language: 'EN' } }) } as never;
  const icf = { getTextpool: icfGetTextpool } as never;
  const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  try {
    return await pullTextpoolForObject({
      client,
      objectName: name,
      objectType: type,
      opts: { dir: 'src' } as never,
      icf,
    });
  } finally {
    cwdSpy.mockRestore();
  }
}

describe('pullTextpoolForObject', () => {
  it('CLAS pulls texts + headings and warns for missing selections', async () => {
    const outcome = await runTextpool('CLAS', 'ZCL_DEMO');
    expect(fs.readFileSync(path.join(cwd, 'src/zcl_demo.clas.texts.en.properties'), 'utf-8')).toContain('001=Hello (en)');
    expect(fs.readFileSync(path.join(cwd, 'src/zcl_demo.clas.headings.en.properties'), 'utf-8')).toContain('COLUMNHEADER_1=Col 1 (en)');
    expect(fs.existsSync(path.join(cwd, 'src/zcl_demo.clas.selections.en.properties'))).toBe(false);
    expect(outcome.written).toEqual([
      'src/zcl_demo.clas.texts.en.properties',
      'src/zcl_demo.clas.headings.en.properties',
    ]);
    const warning = getWarnings().find((w) => w.code === 'TEXTPOOL_CATEGORY_MISSING');
    expect(warning?.message).toContain('CLAS ZCL_DEMO has no selections');
  });

  it('PROG pulls texts', async () => {
    await runTextpool('PROG', 'ZPROG_DEMO');
    expect(fs.existsSync(path.join(cwd, 'src/zprog_demo.prog.texts.en.properties'))).toBe(true);
  });

  it('FUGR pulls texts; selections + headings both missing → warnings', async () => {
    const outcome = await runTextpool('FUGR', 'ZFG_DEMO');
    expect(fs.existsSync(path.join(cwd, 'src/zfg_demo.fugr.texts.en.properties'))).toBe(true);
    expect(fs.existsSync(path.join(cwd, 'src/zfg_demo.fugr.headings.en.properties'))).toBe(false);
    expect(fs.existsSync(path.join(cwd, 'src/zfg_demo.fugr.selections.en.properties'))).toBe(false);
    const warnings = getWarnings().filter((w) => w.code === 'TEXTPOOL_CATEGORY_MISSING');
    expect(warnings).toHaveLength(2);
    expect(outcome.written).toEqual(['src/zfg_demo.fugr.texts.en.properties']);
  });

  it('skips empty categories instead of writing empty property files', async () => {
    icfGetTextpool.mockResolvedValue({
      status: 'success' as const,
      data: { elements: [] },
      error: null,
    });
    const outcome = await runTextpool('CLAS', 'ZCL_EMPTY');
    expect(outcome.written).toEqual([]);
    expect(fs.existsSync(path.join(cwd, 'src/zcl_empty.clas.texts.en.properties'))).toBe(false);
    expect(getWarnings().filter((w) => w.code === 'TEXTPOOL_CATEGORY_MISSING')).toHaveLength(3);
  });
});

describe('supportsTextpool', () => {
  it('accepts only CLAS / PROG / FUGR (and rejects FM, includes and other AFF types)', () => {
    for (const type of ['CLAS', 'CLAS/OC', 'PROG', 'PROG/P', 'FUGR', 'FUGR/F']) {
      expect(supportsTextpool(type), type).toBe(true);
    }
    for (const type of ['FUGR/FF', 'PROG/I', 'INTF', 'TABL', 'TABL/DT', 'STRU', 'DOMA', 'DTEL', 'DDLS', undefined]) {
      expect(supportsTextpool(type), String(type)).toBe(false);
    }
  });
});
