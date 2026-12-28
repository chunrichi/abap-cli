import { describe, expect, it, vi, beforeEach } from 'vitest';
import { CliError } from '../../src/abap_cli/output/json.js';
import { registerAtcCommand } from '../../src/abap_cli/commands/atc.js';
import { makeProgram, runCommand } from './cli-helper.js';

const DOC_URI = '/sap/bc/adt/documentation/atc/documents/itemid/ABC/index/1';
const DOC_HTML = '<h2>Rule</h2><p>Use <CODE>ORDER BY</CODE> &amp; retry.</p><ul><li>one</li><li>two</li></ul>';
const DOC_TEXT = '## Rule\n\nUse ORDER BY & retry.\n- one\n- two';

const atcDocumentation = vi.fn(async (_uri: string) => DOC_HTML);
const create = vi.fn(async () => ({ atcDocumentation }));

vi.mock('../../src/abap_cli/clients/adt-client.js', () => ({
  AdtClientWrapper: { create: () => create() },
}));

beforeEach(() => {
  atcDocumentation.mockReset().mockResolvedValue(DOC_HTML);
  create.mockReset().mockImplementation(async () => ({ atcDocumentation }));
});

function run(args: string[]) {
  const program = makeProgram();
  registerAtcCommand(program);
  return runCommand(program, args);
}

describe('abap atc doc', () => {
  it('fetches one documentation page and returns uri + plain text as JSON', async () => {
    const res = await run(['atc', 'doc', DOC_URI, '--json']);
    expect(res.exitCode).toBeUndefined();
    expect(JSON.parse(res.stdout)).toEqual({
      status: 'success',
      data: { uri: DOC_URI, text: DOC_TEXT },
    });
    expect(atcDocumentation).toHaveBeenCalledTimes(1);
    expect(atcDocumentation).toHaveBeenCalledWith(DOC_URI);
  });

  it('prints only the documentation text in human mode', async () => {
    const res = await run(['atc', 'doc', DOC_URI]);
    expect(res.exitCode).toBeUndefined();
    expect(res.stdout).toBe(DOC_TEXT);
  });

  it('rejects non-ATC URIs before creating a SAP client', async () => {
    for (const bad of [
      'https://example.com/doc',
      '/sap/bc/adt/oo/classes/zcl_x',
      '/sap/bc/adt/documentation/atc/../../secret',
      '/sap/bc/adt/documentation/atc/documents/itemid/ABC/index/1 extra',
    ]) {
      const res = await run(['atc', 'doc', bad, '--json']);
      expect(res.exitCode, bad).toBe(2);
      expect(JSON.parse(res.stderr).error.code).toBe('INVALID_ARGUMENT');
    }
    expect(create).not.toHaveBeenCalled();
    expect(atcDocumentation).not.toHaveBeenCalled();
  });

  it('maps a missing documentation page to NOT_FOUND (exit 8)', async () => {
    atcDocumentation.mockRejectedValueOnce(
      new CliError('SAP_ERROR', 'not found', { details: { httpStatus: 404 } }),
    );
    const res = await run(['atc', 'doc', DOC_URI, '--json']);
    expect(res.exitCode).toBe(8);
    const json = JSON.parse(res.stderr);
    expect(json.error.code).toBe('NOT_FOUND');
    expect(json.error.details).toMatchObject({ uri: DOC_URI, httpStatus: 404 });
  });

  it('maps the ADT no-documentation sentinel (HTTP 200 plain text) to NOT_FOUND', async () => {
    atcDocumentation.mockResolvedValueOnce('<p>No documentation available.</p>');
    const res = await run(['atc', 'doc', DOC_URI, '--json']);
    expect(res.exitCode).toBe(8);
    const json = JSON.parse(res.stderr);
    expect(json.error.code).toBe('NOT_FOUND');
    expect(json.error.details).toMatchObject({ uri: DOC_URI, reason: 'no-documentation' });
  });

  it('maps an empty documentation page to SAP_ERROR (exit 6)', async () => {
    atcDocumentation.mockResolvedValueOnce('   \n');
    const res = await run(['atc', 'doc', DOC_URI, '--json']);
    expect(res.exitCode).toBe(6);
    expect(JSON.parse(res.stderr).error.code).toBe('SAP_ERROR');
  });

  it('rejects a missing documentation URI with USAGE (exit 2)', async () => {
    const res = await run(['atc', 'doc', '--json']);
    expect(res.exitCode).toBe(2);
    expect(JSON.parse(res.stderr).error.code).toBe('USAGE');
  });

  it('prints the doc subcommand schema without SAP calls', async () => {
    const res = await run(['atc', 'doc', '--schema', '--json']);
    expect(res.exitCode).toBeUndefined();
    const schema = JSON.parse(res.stdout);
    expect(JSON.stringify(schema)).toContain('documentation-uri');
    expect(JSON.stringify(schema)).toContain('documentationUri');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a bare atc invocation with USAGE (exit 2)', async () => {
    const res = await run(['atc', '--json']);
    expect(res.exitCode).toBe(2);
    expect(JSON.parse(res.stderr).error.code).toBe('USAGE');
  });
});
