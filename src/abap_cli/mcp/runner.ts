/**
 * Child-process runner for the MCP server.
 *
 * Every tool invocation spawns the same CLI binary with the tool's argv inside
 * the configured workspace directory and captures stdout/stderr. Keeping the
 * execution in a child process means:
 *   - CLI global state (config cache, session, imports) never leaks into the
 *     long-lived MCP process, and a crashing command cannot take the server down;
 *   - the tool output is byte-for-byte the CLI agent contract (`Error [<CODE>]:`
 *     lines, exit codes unchanged);
 *   - the server itself never writes to stdout except JSON-RPC responses.
 *
 * Calls are serialized through one queue so concurrent MCP requests cannot race
 * on the shared SAP session store. Cancellation kills only the active child.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal?: NodeJS.Signals | null;
  cancelled?: boolean;
  spawnError?: string;
}

export interface RunOptions {
  requestId?: string | number;
}

export interface ToolRunner {
  run(args: readonly string[], options?: RunOptions): Promise<CommandResult>;
  cancel(requestId: string | number): boolean;
}

export interface CliRunnerOptions {
  /** Absolute path to the compiled CLI entry (`dist/index.js`). */
  cliEntry: string;
  /** Working directory for every tool call (workspace containing `.abap.json`). */
  workspace: string;
  /** Extra environment variables merged over `process.env`. */
  env?: NodeJS.ProcessEnv;
}

export class CliRunner implements ToolRunner {
  private queue: Promise<void> = Promise.resolve();
  private readonly active = new Map<string | number, ChildProcess>();
  private readonly pending = new Set<string | number>();
  private readonly cancelled = new Set<string | number>();

  constructor(private readonly options: CliRunnerOptions) {}

  run(args: readonly string[], options: RunOptions = {}): Promise<CommandResult> {
    const requestId = options.requestId;
    if (requestId !== undefined) this.pending.add(requestId);
    const task = this.queue.then(() => this.spawnOne(args, requestId));
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  cancel(requestId: string | number): boolean {
    if (!this.pending.has(requestId)) return false;
    this.cancelled.add(requestId);
    const child = this.active.get(requestId);
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Child already exited; the close handler will settle the promise.
      }
    }
    return true;
  }

  /** Kill every active/tracked child; used on process exit. */
  dispose(): void {
    for (const requestId of this.pending) this.cancelled.add(requestId);
    for (const child of this.active.values()) {
      try {
        child.kill('SIGTERM');
      } catch {
        // best-effort
      }
    }
  }

  private spawnOne(args: readonly string[], requestId: string | number | undefined): Promise<CommandResult> {
    if (requestId !== undefined && this.cancelled.has(requestId)) {
      this.cancelled.delete(requestId);
      this.pending.delete(requestId);
      return Promise.resolve({ stdout: '', stderr: 'Cancelled', exitCode: null, cancelled: true });
    }
    return new Promise<CommandResult>((resolve) => {
      let child: ChildProcess;
      try {
        child = spawn(process.execPath, [this.options.cliEntry, ...args], {
          cwd: this.options.workspace,
          env: {
            ...process.env,
            ...this.options.env,
            NO_COLOR: '1',
            FORCE_COLOR: '0',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        if (requestId !== undefined) this.pending.delete(requestId);
        resolve({
          stdout: '',
          stderr: '',
          exitCode: null,
          spawnError: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      if (requestId !== undefined) this.active.set(requestId, child);
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (result: CommandResult): void => {
        if (settled) return;
        settled = true;
        if (requestId !== undefined) {
          this.active.delete(requestId);
          this.pending.delete(requestId);
        }
        resolve(result);
      };

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', (error) => {
        finish({ stdout, stderr, exitCode: null, spawnError: error.message });
      });
      child.on('close', (code, signal) => {
        const wasCancelled = requestId !== undefined && this.cancelled.delete(requestId);
        finish({
          stdout,
          stderr,
          exitCode: code,
          signal,
          ...(wasCancelled ? { cancelled: true } : {}),
        });
      });
    });
  }
}

/** Convert a CLI child result into MCP tool text + isError. */
export function formatToolResult(result: CommandResult): { text: string; isError: boolean } {
  if (result.spawnError) {
    return { text: `Error [UNKNOWN]: failed to run abap CLI: ${result.spawnError}`, isError: true };
  }
  if (result.cancelled) {
    return { text: 'Cancelled', isError: true };
  }
  const stdout = result.stdout.trimEnd();
  const stderr = result.stderr.trimEnd();
  if (result.exitCode === 0) {
    const parts = [stdout, stderr].filter((part) => part.length > 0);
    return { text: parts.length > 0 ? parts.join('\n') : '(no output)', isError: false };
  }
  const detail =
    stderr ||
    stdout ||
    `abap CLI exited with code ${result.exitCode ?? 'unknown'}${result.signal ? ` (signal ${result.signal})` : ''}`;
  return { text: detail, isError: true };
}

/**
 * Locate the CLI entry next to the compiled MCP module (`dist/mcp/runner.js` →
 * `dist/index.js`), falling back to the invoked script path.
 */
export function resolveCliEntry(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const sibling = path.resolve(moduleDir, '..', 'index.js');
  if (fs.existsSync(sibling)) return sibling;
  const argv1 = process.argv[1];
  if (argv1 && fs.existsSync(argv1)) return argv1;
  return sibling;
}
