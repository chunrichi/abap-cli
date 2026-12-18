/** Client-side ABAP source analyzer — structure, tables, calls, messages, authority, includes, params. */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeAbapSource, ANALYZE_SECTIONS } from '../../src/abap_cli/flows/analyze/abap-analyzer.js';
import { formatAnalyzeHuman, runAnalyze, validateOnly } from '../../src/abap_cli/flows/analyze/analyze.js';

const SAMPLE = [
  '* Comment line: SELECT FROM fake_table and MESSAGE e999(zfake).',
  'CLASS lcl_demo DEFINITION.',
  '  PUBLIC SECTION.',
  '    METHODS run IMPORTING iv_x TYPE string.',
  'ENDCLASS.',
  '',
  'CLASS lcl_demo IMPLEMENTATION.',
  '  METHOD run.',
  "    DATA lv_name TYPE string VALUE 'SELECT FROM not_a_table'. \" MESSAGE e999(zfake)",
  "    SELECT SINGLE vbeln, fkdat FROM vbrk INTO @DATA(ls_vbrk) WHERE kunnr = '1'.",
  '    SELECT * FROM vbrp INNER JOIN vbak ON vbrp~vbeln = vbak~vbeln INTO TABLE @DATA(lt).',
  '    INSERT INTO ztab VALUES ztab.',
  '    UPDATE ztab SET field = 1 WHERE key = 2.',
  '    MODIFY ztab FROM ztab.',
  '    DELETE FROM ztab WHERE key = 2.',
  "    CALL FUNCTION 'Z_FM_DEMO' EXPORTING iv = 1.",
  '    CALL METHOD lo_obj->do_work EXPORTING iv = 1.',
  '    lo_obj->direct_call( ).',
  '    zcl_static=>static_call( ).',
  '    PERFORM do_form.',
  '    SUBMIT zprog AND RETURN.',
  '    CALL TRANSFORMATION id SOURCE data = ls.',
  '    RAISE EVENT ev_done.',
  "    AUTHORITY-CHECK OBJECT 'S_TCODE'",
  "      ID 'TCODE' FIELD 'SE38'",
  "      ID 'ACTVT' FIELD '03'.",
  '    MESSAGE e001(zmsg_class).',
  "    MESSAGE ID 'ZMSG' TYPE 'W' NUMBER '002'.",
  "    MESSAGE 'Just text' TYPE 'E'.",
  '    INCLUDE zinclude.',
  '    INCLUDE TYPE zdummy.',
  '  ENDMETHOD.',
  'ENDCLASS.',
  '',
  'PARAMETERS: p_bukrs TYPE bukrs OBLIGATORY,',
  '            p_date TYPE dats.',
  'SELECT-OPTIONS s_vbeln FOR vbrk-vbeln.',
  '* MESSAGE e999(zcomment).',
].join('\n');

describe('analyzeAbapSource', () => {
  const facts = analyzeAbapSource(SAMPLE);

  it('computes line stats and marks the analyzer as source-level', () => {
    expect(facts.stats.totalLines).toBe(SAMPLE.split('\n').length);
    expect(facts.stats.commentLines).toBeGreaterThanOrEqual(2);
    expect(facts.stats.blankLines).toBeGreaterThanOrEqual(2);
    expect(facts.stats.codeLines + facts.stats.commentLines + facts.stats.blankLines).toBe(facts.stats.totalLines);
    expect(facts.analyzer.name).toBe('source-facts-v1');
    expect(facts.analyzer.note).toContain('not the SAP compiler AST');
  });

  it('extracts class/interface/method/form/function/module structure with end lines and parents', () => {
    const kinds = facts.structure.map((s) => `${s.kind}:${s.name}:${s.line}-${s.endLine}${s.parent ? `:${s.parent}` : ''}${s.state ? `:${s.state}` : ''}`);
    expect(kinds).toContain('class:LCL_DEMO:2-5:definition');
    expect(kinds).toContain('class:LCL_DEMO:7-33:implementation');
    expect(kinds).toContain('method:RUN:8-32:LCL_DEMO');
  });

  it('extracts nested FORM/FUNCTION/MODULE blocks and ignores declarations/strings/comments', () => {
    const src = [
      "FUNCTION-POOL zpool.",
      'FORM calc USING p_x. PERFORM other. ENDFORM.',
      'FUNCTION z_fm.',
      "  DATA x TYPE string VALUE 'CLASS fake DEFINITION'.",
      'ENDFUNCTION.',
      'MODULE status_0100 OUTPUT.',
      'ENDMODULE.',
      'CLASS zcl_deferred DEFINITION DEFERRED.',
      'CLASS zcl_impl DEFINITION PUBLIC FINAL.',
      '  PUBLIC SECTION.',
      '    CLASS-METHODS create RETURNING VALUE(ro) TYPE REF TO zcl_impl.',
      '    METHODS do_it.',
      'ENDCLASS.',
      'CLASS zcl_impl IMPLEMENTATION.',
      '  METHOD create.',
      '    DATA(lo) = NEW zcl_impl( ).',
      '  ENDMETHOD.',
      '  METHOD do_it.',
      '  ENDMETHOD.',
      'ENDCLASS.',
    ].join('\n');
    const f = analyzeAbapSource(src);
    expect(f.structure.map((s) => `${s.kind}:${s.name}`)).toEqual([
      'form:CALC',
      'function:Z_FM',
      'module:STATUS_0100',
      'class:ZCL_IMPL',
      'class:ZCL_IMPL',
      'method:CREATE',
      'method:DO_IT',
    ]);
    expect(f.structure.find((s) => s.kind === 'function')).toMatchObject({ line: 3, endLine: 5 });
    expect(f.structure.find((s) => s.kind === 'method' && s.name === 'CREATE')).toMatchObject({ line: 15, endLine: 17, parent: 'ZCL_IMPL' });
    expect(f.calls).toEqual([{ kind: 'form', name: 'OTHER', line: 2 }]);
  });

  it('extracts table reads (FROM/JOIN) and writes with operation + line, ignoring strings/comments', () => {
    expect(facts.tables).toEqual([
      { table: 'VBRK', operation: 'read', line: 10 },
      { table: 'VBAK', operation: 'read', line: 11 },
      { table: 'VBRP', operation: 'read', line: 11 },
      { table: 'ZTAB', operation: 'insert', line: 12 },
      { table: 'ZTAB', operation: 'update', line: 13 },
      { table: 'ZTAB', operation: 'modify', line: 14 },
      { table: 'ZTAB', operation: 'delete', line: 15 },
    ]);
    expect(facts.tables.some((t) => t.table === 'NOT_A_TABLE' || t.table === 'FAKE_TABLE')).toBe(false);
  });

  it('extracts calls: function, method (CALL METHOD + direct), form, submit, transformation, event', () => {
    const names = facts.calls.map((c) => `${c.kind}:${c.name}@${c.line}`);
    expect(names).toContain('function:Z_FM_DEMO@16');
    expect(names).toContain('method:LO_OBJ->DO_WORK@17');
    expect(names).toContain('method:LO_OBJ->DIRECT_CALL@18');
    expect(names).toContain('method:ZCL_STATIC=>STATIC_CALL@19');
    expect(names).toContain('form:DO_FORM@20');
    expect(names).toContain('submit:ZPROG@21');
    expect(names).toContain('transformation:ID@22');
    expect(names).toContain('event:EV_DONE@23');
    expect(names.filter((n) => n.startsWith('method:LO_OBJ->DO_WORK'))).toHaveLength(1);
    expect(names.some((n) => n.includes('NOPE'))).toBe(false);
  });

  it('extracts messages in e001(zclass), ID/TYPE/NUMBER and free-text TYPE forms', () => {
    expect(facts.messages).toEqual([
      { line: 27, type: 'E', number: '001', messageClass: 'ZMSG_CLASS' },
      { line: 28, messageClass: 'ZMSG', type: 'W', number: '002' },
      { line: 29, text: 'Just text', type: 'E' },
    ]);
  });

  it('extracts AUTHORITY-CHECK objects and ID field names', () => {
    expect(facts.authorityChecks).toEqual([{ object: 'S_TCODE', fields: ['TCODE', 'ACTVT'], line: 24 }]);
  });

  it('extracts INCLUDEs (skipping INCLUDE TYPE/STRUCTURE) and chained selection parameters', () => {
    expect(facts.includes).toEqual([{ name: 'ZINCLUDE', line: 30 }]);
    expect(facts.parameters).toEqual([
      { kind: 'parameter', name: 'P_BUKRS', typeKind: 'TYPE', type: 'BUKRS', line: 35 },
      { kind: 'parameter', name: 'P_DATE', typeKind: 'TYPE', type: 'DATS', line: 36 },
      { kind: 'select-option', name: 'S_VBELN', for: 'VBRK-VBELN', line: 37 },
    ]);
  });

  it('returns empty sections for blank/comment-only input and dynamic calls by variable name', () => {
    const empty = analyzeAbapSource('* only a comment\n\n" another\n');
    expect(empty.stats).toEqual({ totalLines: 3, codeLines: 0, commentLines: 2, blankLines: 1 });
    expect(empty.tables).toEqual([]);
    expect(empty.structure).toEqual([]);
    const dyn = analyzeAbapSource("CALL FUNCTION lv_fm_name. SELECT * FROM (lv_table) INTO TABLE lt. DELETE lt INDEX 1.");
    expect(dyn.calls).toEqual([{ kind: 'function', name: 'LV_FM_NAME', line: 1 }]);
    expect(dyn.tables.some((t) => t.operation === 'read')).toBe(false);
    expect(dyn.tables).toContainEqual({ table: 'LT', operation: 'delete', line: 1 });
  });
});

describe('analyze flow', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  function workspace(source: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abap-analyze-'));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'zcl_demo.clas.abap'), source);
    return dir;
  }

  it('resolves a local file/object, filters --only sections and renders human summary', async () => {
    const cwd = workspace("CLASS zcl_demo DEFINITION. ENDCLASS.\n");
    const byFile = await runAnalyze('zcl_demo.clas.abap', { only: 'structure,tables' }, { cwd });
    expect(byFile.data.object).toBe('ZCL_DEMO');
    expect(byFile.data.type).toBe('CLAS');
    expect(byFile.data.file).toBe('zcl_demo.clas.abap');
    expect(byFile.data.structure).toHaveLength(1);
    expect(byFile.data.tables).toEqual([]);
    expect(byFile.data.calls).toBeUndefined();
    expect(byFile.data.messages).toBeUndefined();
    expect(byFile.human).toContain('structure (1): class ZCL_DEMO');
    expect(byFile.human).not.toContain('calls (');
    expect(byFile.human).toContain('source-level token facts');
    const byName = await runAnalyze('ZCL_DEMO', {}, { cwd });
    expect(Object.keys(byName.data)).toEqual(expect.arrayContaining([...ANALYZE_SECTIONS]));
    expect(byName.human).toContain('parameters (0): none');
  });

  it('validates --only and reports NOT_FOUND for missing targets', async () => {
    const cwd = workspace('');
    expect(validateOnly('tables, Messages ')).toEqual(['tables', 'messages']);
    expect(() => validateOnly('')).toThrowError(/--only requires/);
    expect(() => validateOnly('tables,nope')).toThrowError(/unknown section/);
    await expect(runAnalyze('ZCL_MISSING', {}, { cwd })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(runAnalyze('', {}, { cwd })).rejects.toMatchObject({ code: 'USAGE' });
    const data = (await runAnalyze('zcl_demo.clas.abap', {}, { cwd })).data;
    expect(formatAnalyzeHuman(data)).toContain('lines: 1 total · 0 code · 0 comment · 1 blank');
  });
});
