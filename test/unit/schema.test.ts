import { describe, expect, it, vi } from 'vitest';
import { registerSearchCommand } from '../../src/abap_cli/commands/search.js';
import { registerCreateCommand } from '../../src/abap_cli/commands/create.js';
import { makeProgram, runCommand } from './cli-helper.js';

// --schema must never touch SAP: any client call here is a test failure.
const searchObject = vi.fn(async () => {
  throw new Error('--schema must not call SAP');
});
const createObject = vi.fn(async () => {
  throw new Error('--schema must not call SAP');
});

vi.mock('../../src/abap_cli/clients/adt-client.js', () => ({
  AdtClientWrapper: {
    create: async () => ({
      searchObject,
      createObject,
      getConfig: () => ({ transport: 'TRN001' }),
    }),
  },
}));

function parseStdout(res: { stdout: string }) {
  return JSON.parse(res.stdout);
}

describe('abap search --schema (introspection)', () => {
  it('prints the search schema as JSON without a query and without an SAP call', async () => {
    const program = makeProgram();
    registerSearchCommand(program);
    const res = await runCommand(program, ['search', '--schema']);
    expect(res.exitCode).toBeUndefined();
    const { status, data } = parseStdout(res);
    expect(status).toBe('success');
    expect(data.command).toBe('search');
    expect(data.schemaVersion).toBe(1);
    expect(data.arguments).toEqual([{ name: 'query', type: 'string', required: true, description: 'Search query (supports * wildcard)' }]);
    expect(data.options.map((o: { name: string }) => o.name)).toEqual(
      expect.arrayContaining(['--type', '--limit', '--page', '--exact', '--fuzzy', '--package', '--page-all', '--page-all-max']),
    );
    expect(data.exclusiveGroups).toEqual([['--exact', '--fuzzy'], ['--page', '--page-all']]);
    expect(data.globalOptions).toContain('--json');
    expect(searchObject).not.toHaveBeenCalled();
  });

  it('--limit is documented as an int with the default page size', async () => {
    const program = makeProgram();
    registerSearchCommand(program);
    const res = await runCommand(program, ['search', '--schema']);
    const { data } = parseStdout(res);
    const limit = data.options.find((o: { name: string }) => o.name === '--limit');
    expect(limit).toMatchObject({ type: 'int', default: 20 });
  });

  it('--page-all-max is documented as an int with the default page cap', async () => {
    const program = makeProgram();
    registerSearchCommand(program);
    const res = await runCommand(program, ['search', '--schema']);
    const { data } = parseStdout(res);
    const cap = data.options.find((o: { name: string }) => o.name === '--page-all-max');
    expect(cap).toMatchObject({ type: 'int', default: 50 });
  });

  it('--schema output is the success envelope without meta', async () => {
    const program = makeProgram();
    registerSearchCommand(program);
    const res = await runCommand(program, ['search', '--schema']);
    const parsed = parseStdout(res);
    expect(Object.keys(parsed).sort()).toEqual(['data', 'status']);
    // Introspection carries no warnings, so no meta block is emitted at all.
    expect(parsed).not.toHaveProperty('meta');
  });

  it('a bare search without a query still fails with USAGE (exit 2)', async () => {
    const program = makeProgram();
    registerSearchCommand(program);
    const res = await runCommand(program, ['search', '--json']);
    expect(res.exitCode).toBe(2);
    const json = JSON.parse(res.stderr);
    expect(json.status).toBe('error');
    expect(json.error.code).toBe('USAGE');
  });
});

describe('abap create --schema (introspection)', () => {
  it('prints the general create schema when no type is given', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema']);
    expect(res.exitCode).toBeUndefined();
    const { status, data } = parseStdout(res);
    expect(status).toBe('success');
    expect(data.command).toBe('create');
    expect(data.type).toBeUndefined();
    expect(data.arguments[0].allowedValues).toEqual([
      'CLAS', 'INTF', 'PROG', 'FUGR',
      'DEVC',
      'TABL', 'STRU', 'DOMA', 'DTEL',
      'ENQU', 'VIEW', 'SHLP', 'JOBD',
      'AUTH', 'SUSC', 'SUCU', 'SUSH', 'SUSO',
      'NROB',
      'HTTP', 'TRAN', 'SM59', 'SRFC', 'OA2P', 'UCON_HTTP', 'XSLT',
      // Generic AFF types (registry order); ENHO/ENHS are pull-only and have no create path.
      'APLO', 'CHDO', 'EVTB', 'SMBC',
      'TTYP', 'MSAG', 'DDLS',
      'SRVB', 'SRVD', 'BDEF', 'DCLS', 'DDLX', 'DDLA',
      'CHKC', 'CHKO', 'CHKV',
      'DTDC', 'DTEB', 'DSFD', 'DSFI', 'DRTY', 'TYPE',
      'SAJC', 'SAJT',
    ]);
    expect(data.arguments[0].allowedValues).not.toContain('ENHO');
    expect(data.arguments[0].allowedValues).not.toContain('ENHS');
    expect(data.description).toContain('ABAP object');
    expect(data.description).not.toContain('(CLAS, INTF, PROG, FUGR)');
    expect(data.options.map((o: { name: string }) => o.name)).toEqual(
      expect.arrayContaining(['--package', '--description', '--tr', '--no-activate', '--template', '--no-pull', '--check-only', '--audit']),
    );
    expect(createObject).not.toHaveBeenCalled();
  });

  it('reports pull-only AFF types as unsupported for create', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    for (const t of ['ENHO', 'ENHS']) {
      const res = await runCommand(program, ['create', '--schema', t]);
      const { data } = parseStdout(res);
      expect(data).toMatchObject({ type: t, supported: false, reason: 'TYPE_NOT_SUPPORTED' });
    }
  });

  it('shows the type-specific schema with templates for CLAS', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema', 'CLAS']);
    const { data } = parseStdout(res);
    expect(data.type).toBe('CLAS');
    expect(data.supported).toBe(true);
    expect(data.templates.map((t: { name: string }) => t.name)).toEqual(['minimal', 'public-method']);
    const template = data.options.find((o: { name: string }) => o.name === '--template');
    expect(template.allowedValues).toEqual(['minimal', 'public-method']);
    expect(createObject).not.toHaveBeenCalled();
  });

  it('reports DEVC as a supported ADT type with the DEVC-only flags', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema', 'DEVC']);
    expect(res.exitCode).toBeUndefined();
    const { data } = parseStdout(res);
    expect(data).toMatchObject({ type: 'DEVC', supported: true, route: 'adt' });
    expect(data.options.map((o: { name: string }) => o.name)).toEqual(
      expect.arrayContaining(['--software-component', '--transport-layer', '--package-type']),
    );
    // `--package` means the super package for DEVC.
    expect(data.options.find((o: { name: string }) => o.name === '--package').description).toContain('Super package');
    expect(createObject).not.toHaveBeenCalled();
  });

  it('reports supported DDIC types (DOMA) as supported via ICF', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema', 'DOMA']);
    expect(res.exitCode).toBeUndefined();
    const { data } = parseStdout(res);
    expect(data).toMatchObject({ type: 'DOMA', supported: true, route: 'icf' });
  });

  it('BUG-1: --schema for DDIC types embeds an abap-file-format exampleJson (so agents discover the layout)', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    for (const t of ['DOMA', 'DTEL', 'TABL', 'STRU']) {
      const res = await runCommand(program, ['create', '--schema', t]);
      const { data } = parseStdout(res);
      expect(data.exampleJson, `expected exampleJson for ${t}`).toBeTypeOf('string');
      // For TABL/STRU the example shows the three-piece abap-file-format layout
      // (main JSON + .tabl.ddic + optional .tabl.settings.json), so we look
      // for the `.tabl.ddic` / `.stru.ddic` token rather than wire-flat `name`.
      if (t === 'TABL' || t === 'STRU') {
        expect(data.exampleJson, `TABL/STRU exampleJson must mention .${t.toLowerCase()}.ddic`)
          .toMatch(new RegExp(`\\.${t.toLowerCase()}\\.ddic`));
        expect(data.exampleJson, 'TABL/STRU exampleJson must include a DDL `define` snippet')
          .toMatch(/define\s+(table|structure)\s+\w+\s*\{/);
      } else {
        // DOMA/DTEL are single-file; the example is a wire-flat JSON object
        // possibly prefixed with a `# <path>` comment line.
        const jsonPart = data.exampleJson
          .split('\n')
          .filter((l: string) => !l.trim().startsWith('#'))
          .join('\n');
        const parsed = JSON.parse(jsonPart);
        expect(parsed.name, `exampleJson for ${t} must have top-level name`).toBeTypeOf('string');
      }
    }
  });

  it('reports TTYP/MSAG/DDLS as supported with a required --file (they have create handlers)', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    for (const t of ['TTYP', 'MSAG', 'DDLS']) {
      const res = await runCommand(program, ['create', '--schema', t]);
      expect(res.exitCode).toBeUndefined();
      const { data } = parseStdout(res);
      expect(data, `expected ${t} to be supported`).toMatchObject({ type: t, supported: true });
      // The type-specific branch re-declares --file with required:true on top of
      // the general option list, so assert on the required declaration.
      const requiredFile = data.options.find(
        (o: { name: string; required?: boolean }) => o.name === '--file' && o.required === true,
      );
      expect(requiredFile, `expected ${t} --schema to declare a required --file`).toBeDefined();
    }
  });

  it('reports SM59 as an ICF destination type without a package requirement', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema', 'SM59']);
    expect(res.exitCode).toBeUndefined();
    const { data } = parseStdout(res);
    expect(data).toMatchObject({ type: 'SM59', supported: true, route: 'icf' });
    expect(data.exampleJson).toContain('.sm59.json');
    expect(data.exampleJson).toContain('targetHost');
    // Destinations are client-independent system-table entries.
    expect(data.options.find((o: { name: string }) => o.name === '--package').required).toBe(false);
    expect(data.options.find((o: { name: string }) => o.name === '--package').description).toContain('Not applicable');
    expect(data.options.find((o: { name: string }) => o.name === '--tr').description).toContain('cannot be transported');
    // The document is still mandatory; the type-specific branch re-declares
    // --file with required:true on top of the general option list (same shape
    // as VIEW / SHLP / TTYP).
    expect(
      data.options.find((o: { name: string; required?: boolean }) => o.name === '--file' && o.required === true),
    ).toBeDefined();
    expect(createObject).not.toHaveBeenCalled();
  });

  it('reports unknown types as unsupported (TYPE_NOT_SUPPORTED)', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--schema', 'FOO']);
    expect(res.exitCode).toBeUndefined();
    const { data } = parseStdout(res);
    expect(data).toMatchObject({ type: 'FOO', supported: false, reason: 'TYPE_NOT_SUPPORTED' });
  });

  it('a bare create without type/name still fails with USAGE (exit 2)', async () => {
    const program = makeProgram();
    registerCreateCommand(program);
    const res = await runCommand(program, ['create', '--json']);
    expect(res.exitCode).toBe(2);
    const json = JSON.parse(res.stderr);
    expect(json.status).toBe('error');
    expect(json.error.code).toBe('USAGE');
  });
});
