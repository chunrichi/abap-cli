import { describe, expect, it, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as os from 'node:os';
import { CliRunner } from '../../src/abap_cli/mcp/runner.js';

const TMP = mkdtempSync(join(os.tmpdir(), 'abap-mcp-runner-'));
const FAKE_CLI = join(TMP, 'fake-cli.cjs');
writeFileSync(
  FAKE_CLI,
  `
const args = process.argv.slice(2);
const mode = args[0];
if (mode === 'cwd') { console.log(process.cwd()); console.log('args:' + args.slice(1).join('|')); }
else if (mode === 'fail') { console.log('partial'); console.error('Error [SAP_ERROR]: boom'); process.exitCode = 6; }
else if (mode === 'sleep') { console.log('started'); setTimeout(() => { console.log('done'); }, 10000); }
else if (mode === 'echo') { console.log(args.slice(1).join('|')); }
else { console.error('unknown mode'); process.exitCode = 2; }
`,
);

afterAll(() => {
  rmSync(TMP, { recursive: true, force: true });
});

describe('CliRunner', () => {
  it('runs the CLI entry in the workspace with argv and captures streams/exit code', async () => {
    const runner = new CliRunner({ cliEntry: FAKE_CLI, workspace: TMP });
    const ok = await runner.run(['cwd', 'a', 'b']);
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toContain(`${TMP}\nargs:a|b`);
    expect(ok.stderr).toBe('');

    const failed = await runner.run(['fail']);
    expect(failed.exitCode).toBe(6);
    expect(failed.stdout).toBe('partial\n');
    expect(failed.stderr).toBe('Error [SAP_ERROR]: boom\n');
  });

  it('serializes queued calls in submission order', async () => {
    const runner = new CliRunner({ cliEntry: FAKE_CLI, workspace: TMP });
    const [first, second] = await Promise.all([runner.run(['echo', 'one']), runner.run(['echo', 'two'])]);
    expect(first.stdout).toBe('one\n');
    expect(second.stdout).toBe('two\n');
  });

  it('cancels an active request by id and reports it as cancelled', async () => {
    const runner = new CliRunner({ cliEntry: FAKE_CLI, workspace: TMP });
    const started = Date.now();
    const pending = runner.run(['sleep'], { requestId: 'req-1' });
    // Give the child time to start and print "started".
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(runner.cancel('req-1')).toBe(true);
    const result = await pending;
    expect(result.cancelled).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(runner.cancel('req-1')).toBe(false);
  });

  it('marks a queued request cancelled before it ever starts', async () => {
    const runner = new CliRunner({ cliEntry: FAKE_CLI, workspace: TMP });
    const active = runner.run(['sleep'], { requestId: 'a' });
    const queued = runner.run(['echo', 'never'], { requestId: 'b' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runner.cancel('b')).toBe(true);
    expect(runner.cancel('a')).toBe(true);
    const [activeResult, queuedResult] = await Promise.all([active, queued]);
    expect(activeResult.cancelled).toBe(true);
    expect(queuedResult.cancelled).toBe(true);
    expect(queuedResult.stdout).toBe('');
  });
});
