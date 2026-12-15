import { describe, expect, it } from 'vitest';
import { registerMcpCommand } from '../../src/abap_cli/commands/mcp.js';
import { makeProgram, runCommand } from './cli-helper.js';

describe('abap mcp command', () => {
  it('prints the MCP command schema without starting a server or touching SAP', async () => {
    const program = makeProgram();
    registerMcpCommand(program);
    const res = await runCommand(program, ['mcp', '--schema']);
    expect(res.exitCode).toBeUndefined();
    const parsed = JSON.parse(res.stdout);
    expect(parsed.status).toBe('success');
    expect(parsed.data.command).toBe('mcp');
    expect(parsed.data.options.map((o: { name: string }) => o.name)).toEqual(
      expect.arrayContaining(['--workspace', '--allow-write', '--schema']),
    );
    expect(parsed.data.notes?.length).toBeGreaterThan(0);
  });

  it('rejects a missing workspace directory with INVALID_ARGUMENT (exit 2)', async () => {
    const program = makeProgram();
    registerMcpCommand(program);
    const res = await runCommand(program, [
      'mcp',
      '--workspace',
      '/definitely/not/a/real/abap-workspace-dir',
      '--json',
    ]);
    expect(res.exitCode).toBe(2);
    const parsed = JSON.parse(res.stderr);
    expect(parsed.status).toBe('error');
    expect(parsed.error.code).toBe('INVALID_ARGUMENT');
    expect(parsed.error.message).toContain('Workspace directory not found');
  });
});
