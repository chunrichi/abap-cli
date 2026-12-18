# Agent Integration

abap-cli is designed to be driven by AI agents. Commands never require an interactive TTY (write commands take `--yes`), and the default **text** output is already agent-readable: every failure line carries the error code, and the exit code carries its category.

`--json` is for programs that need typed fields — shell pipes, `jq`, `JSON.parse`, and the data-heavy `select` command. It is not the default contract for an LLM agent.

## Text Output Contract

Default output (no `--json`) is compact text:

```text
# success — stdout
Pulled ZCL_DEMO (CLAS):
  src/zcl_demo.clas.abap

# failure — stderr, exit code non-zero
Error [USAGE]: missing required argument 'description'
  Try: Run 'abap transport create --help' for the full option list.
```

- Failures go to **stderr**, successes to **stdout**. Exit code `0` = success, `1` = unknown/unmapped failure, `2`–`9` = categorized (usage / config / TLS / auth / SAP / validation / not-found / locked), plus reserved-range codes `64` DDLS not supported on this release and `65` channel detection.
- The `Error [<CODE>]:` prefix is the stable branch point — `CODE` is one of the [error codes](commands.md#error-codes). Exit code and code always agree, so `if abap push ...; then` plus the bracketed code is enough for recovery logic.
- Non-fatal problems print as `Warning: ...` lines before the result and never change the exit code.

## The `--json` Contract

Use `--json` when a script needs fields, not when an agent needs to read.

```jsonc
// Success — stdout
{ "status": "success", "data": { ... } }

// Failure — stderr (stdout stays empty), exit code non-zero
{ "status": "error", "error": { "code": "NO_TRANSPORT", "category": "VALIDATION_ERROR", "message": "...", "nextSteps": ["..."], "example": "..." } }
```

- `meta` is **omitted** when there are no warnings. When warnings exist it is the last key and holds only them: `"meta": { "warnings": [ { "code": "...", "message": "..." } ] }`.
- `error.category` is present only when it differs from `code` (for example `LOCK_FAILED` → `LOCKED`); otherwise the exit code already carries it.
- `error.example` is dropped when one of `nextSteps` already contains it verbatim.
- In `--json` mode a failure writes **exactly one** envelope to stderr and nothing to stdout — do not expect a help block appended to the error, and `JSON.parse(stderr)` always succeeds.
- Human-readable help is only printed by `--help` (and `abap help <command>`). A bare invocation (for example `abap pull` with no object/`--package`/`--tr`) or a missing required argument is a `USAGE` failure (`exit 2`); its envelope points at the full option list through `error.details.help`.
- Recovery metadata is structured, not prose: `error.nextSteps` (ordered actions), `error.example` (one canonical invocation), `error.references` (repo-relative skill doc) and, where a value is missing, `error.details.missing`. A first run in an unconfigured workspace therefore reports `CONFIG_ERROR` with `details.missing: ["system"]` instead of a message-only error.
- `--schema` always emits `{ "status": "success", "data": { ... } }` with no `meta`; it is a machine contract, so `--json` is implied there.

## Non-Interactive Operation

Commands require no TTY:

- Fully parameterized `abap init` (no prompts)
- `--json` available on every command (for scripts, not required for agents)
- Write commands (`create`, `push`, `delete`, `mime create/push/delete`, `transport create`) require `--yes` outside a TTY, or `--dry-run` where supported to preview; read-only commands never prompt

## The Core Loop for Agents

### 1. Create → Pull → Edit → Push (source objects)

```bash
# Create a class with a default skeleton (activated by default)
abap create CLAS ZCL_DEMO --package ZDEV --description "Demo" --tr DEVK900001 --yes
# → Created CLAS ZCL_DEMO in ZDEV (DEVK900001)

# Pull it back to edit locally
abap pull ZCL_DEMO
# → Pulled ZCL_DEMO (CLAS):
#     src/zcl_demo.clas.abap

# ... edit src/zcl_demo.clas.abap ...

# Push the change (lock → write → activate → unlock)
abap push src/zcl_demo.clas.abap --tr DEVK900001 --yes
# → Pushed 1 file(s):
#     src/zcl_demo.clas.abap → activated (DEVK900001)
```

### 2. Recovering from `NO_TRANSPORT`

When a test/dev account has no open transport request, `push`/`create` fail with `NO_TRANSPORT`. The agent can manage transports entirely from the CLI:

```bash
# Confirm no request is available
abap transport list --open
# → No transport requests

# Create a request (default $TMP → local request)
abap transport create "Feature work" --yes
# → Created transport request DEVK900123 ($TMP)

# Retry with the explicit request
abap push src/zcl_demo.clas.abap --tr DEVK900123 --yes
```

This closes the "no request → create → use with `--tr`" loop without touching SAP GUI.

### 3. Detecting & fixing stale activation

A `push` that reports `activated` can still leave the object stale on real SAP when method/OSI-level inactive items were not included in the activation. Verify with the read-only check, then repair:

```bash
# Check whether active source really matches latest (per part)
abap inspect <object> --activation
# → ZCL_DEMO (CLAS)
#     activation: STALE (active != latest)
#       main: active (/sap/bc/adt/oo/classes/zcl_demo/source/main)
#       implementations: stale (/sap/bc/adt/oo/classes/zcl_demo/source/implementations)

# Activate all inactive items of the object (method/OSI level)
abap activate <object> --yes
# → Activated 2 inactive item(s) of ZCL_DEMO.

# Re-verify
abap inspect <object> --activation   # → activation: OK (active == latest)
```

This keeps the normal `push` flow lightweight: diagnose on demand with `inspect --activation`, repair with `activate`.

## Parsing Examples

Scripts are the one place where `--json` pays for itself — the envelope never reaches the model.

### Node.js

```js
import { execFileSync } from 'node:child_process';

const stdout = execFileSync('abap', ['transport', 'list', '--open', '--json'], { encoding: 'utf8' });
const result = JSON.parse(stdout);
if (result.status === 'success') {
  const numbers = result.data.workbench.map((r) => r.number);
  console.log(numbers);
}
```

### Shell (jq)

```bash
transport=$(abap transport create "task" --yes --json | jq -r '.data.transport')
abap push src/zcl_demo.clas.abap --tr "$transport" --yes
```

### Data-heavy reads

`abap select` returns rows and columns; keep `--json` there so exact values and `NULL`s survive intact:

```bash
abap select --table SFLIGHT --fields carrid,connid,price --where "CARRID EQ 'AA'" --limit 20 --json
```

## MCP Server (`abap mcp`)

MCP hosts can use abap-cli through a stdio MCP server instead of shelling out to `abap`:

```json
{
  "mcpServers": {
    "abap-cli": {
      "command": "abap",
      "args": ["mcp", "--workspace", "/path/to/workspace"]
    }
  }
}
```

- 19 curated tools: 12 read-only tools by default (`abap_whoami`, `abap_search`, `abap_inspect`, `abap_pull`, `abap_status`, `abap_diff`, `abap_select`, `abap_fields`, `abap_check`, `abap_test`, `abap_where_used`, `abap_transport`) and 7 write/execute tools behind `--allow-write` (`abap_push`, `abap_create`, `abap_delete`, `abap_activate`, `abap_run`, `abap_run_report`, `abap_transport_write`).
- Each `tools/call` spawns this same CLI in `--workspace` and returns the compact text output as MCP `content[].text`; CLI failures become `result.isError: true` with the original `Error [<CODE>]:` line. Invalid / disabled tool requests and argument validation failures use JSON-RPC `-32602`.
- stdout carries only newline-delimited JSON-RPC 2.0 messages (`initialize`, `ping`, `tools/list`, `tools/call`); notifications `notifications/initialized` and `notifications/cancelled` are supported. Tool calls are serialized; cancelling kills the active child process.
- `--workspace` fixes the working directory (and therefore `.abap.json` / relative `src/` paths) for every tool call — always set it explicitly because MCP hosts often launch servers from the home directory.

## Guidance for Agents

- **Read the text output by default.** Branch on the `Error [<CODE>]:` line and the exit code; add `--json` only when you need a specific field that the text does not show, or when piping into a script.
- **Check the code, not the prose** — messages are for humans and may be reworded.
- **Never echo credentials** — passwords come from the credential store (OS keychain or encrypted file vault), a runtime-only `SAP_PASSWORD` environment variable, or `--password` / a TTY prompt; never pass them on command lines that are logged.
- **File-less environments** — with `SAP_URL` + `SAP_USER` (+ `SAP_PASSWORD`, optionally `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` / `SAP_TIER`) an agent or MCP host can connect without `.abap.json` / `systems.json`; the env connection reports profile `env` and `SAP_PASSWORD` skips the credential store. Environment values are inherited by `abap mcp` child processes.
- **Respect profile tiers** — set `tier: prod` (or `SAP_TIER=prod`) for production-bound profiles: write and execute commands fail fast with `TIER_BLOCKED` (exit 7) before touching SAP, while read-only commands remain available. `qa` allows read + execution (tests) but blocks writes. Use `--dry-run` for previews where documented; do not assume the tier gate replaces SAP authorizations.
- **Prefer explicit `--tr`** when a specific transport is required; automatic resolution only finds requests in the user's modifiable list.
- **Loop safely** — each step is idempotent at the boundary (create reports `OBJECT_EXISTS` rather than overwriting; push reports per-file results).
