# abap-cli

> **Vibe coding for ABAP.** Edit ABAP like local files, sync it to SAP from the terminal, and let an AI agent run the whole loop.

<p align="center">
  <a href="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml"><img alt="verify" src="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://nodejs.org"><img alt="Node.js 22.23.4+ or 24.22.1+" src="https://img.shields.io/badge/node-22.23.4%2B%20%7C%2024.22.1%2B-brightgreen.svg"></a>
</p>

`abap-cli` turns SAP's ADT REST API — plus a bundled ABAP service for the endpoints ADT does not cover — into one command chain: pull → edit → check → push → run → verify. Every command publishes a `--schema` contract and prints text an agent can branch on (failures carry `Error [<CODE>]:` plus a categorized exit code), with `--json` when a script needs fields; the package ships skills plus an agent definition, so an AI agent can drive SAP end-to-end without the GUI.

🌐 **Project page**: [chunrichi.github.io/abap-cli](https://chunrichi.github.io/abap-cli/)

📖 **简体中文**: [README.zh-CN.md](README.zh-CN.md)

---

## Why abap-cli

A one-line ABAP change usually means: launch SAP GUI, open SE80, hunt for a transport, lock the object, edit, activate, unlock. Five minutes per loop, and any failed step starts you over.

`abap-cli` compresses it to two commands:

```bash
abap pull ZCL_MY_CLASS                                  # class + source parts → src/
# edit src/zcl_my_class.clas.abap in your editor
abap push src/zcl_my_class.clas.abap --tr DEVK900001    # lock → write → activate → unlock
```

Every failure carries a stable code — `Error [<CODE>]: ...` on stderr, plus a categorized exit code — so an agent can run the same loop unattended, from `pull` → edit → `check syntax` → `push` → `run` → verify, and recover without parsing prose.

### Replaces GUI round-trips

| Task | Instead of | Use |
|---|---|---|
| Edit code in your own editor | SE80 | `abap pull` / `abap push` / `abap diff` |
| Syntax check without activating | SE80 + activation | `abap check syntax` |
| Query table data | SE16N / SE16H | `abap select` |
| Inspect table fields | SE11 | `abap fields` |
| Create classes, programs, DDIC objects, SICF nodes | SE80 / SE11 / SICF | `abap create` |
| Manage transport requests | SE01 / SE09 / SE10 | `abap transport` |
| Run a class or a report | SE24 / SE38 + debugger | `abap run` / `abap run-report` |
| Read runtime dumps | ST22 | `abap dumps` |
| Resolve a transaction code | SE93 | `abap tcode` |
| Check references before a refactor | where-used lists | `abap where-used` |

### More than a thin API wrapper

If you would otherwise script the ADT REST API yourself, `abap-cli` packages the parts you would have to build: transport resolution, the lock → write → activate lifecycle, the abap-file-format local layout and its schema validation, a unified JSON/exit-code contract, and a bundled ABAP service for DDIC, table data, reports, MIME and textpool reads that the standard ADT API does not expose. The ADT layer is the same one the [`abap-adt-api`](https://www.npmjs.com/package/abap-adt-api) Node SDK uses.

---

## What you can do

- **Edit in place** — `pull` any object into an abap-file-format tree, edit it with your editor, `push` it back with lock → write → activate → unlock. `check` and `diff` before you write.
- **Cover 52 object types** — classes, interfaces, programs and function groups; packages; DDIC tables, structures, domains, data elements, database views, search helps, lock objects and number ranges; SICF nodes, transaction codes, XSLT transformations and SM59 HTTP destinations; UCON RFC services, UCON HTTP services and OAuth 2.0 client profiles; table types, message classes, CDS views and the CDS / RAP companions; ATC check categories, checks and check variants; CDS dynamic caches, entity buffers, scalar function definitions and implementations, CDS types, type pools, application job catalog entries and templates, application job definitions; the authorization-object family (authorization fields, object classes, groups, SU22 default assignments and authorization objects); and the official AFF objects (application logs, change documents, event bindings, business configuration maintenance objects over ADT blueSource; enhancement spots / implementations as read-only pulls). 50 support create, all 52 support pull, 48 have a push path, and 50 have a delete path; `DEVC` supports create / pull / delete (no push), `SRVB` is metadata-only, and `SUCU` only deletes `$`-prefixed local authorization groups, and `ENHO` / `ENHS` are pull-only (their SAP AFF handler has no working write/delete path).
- **Read SAP safely** — `search`, `inspect`, `where-used`, `tcode`, `list`, `dumps`, `fields`, `select` and `run-report` never change the system.
- **Run and verify** — `abap run` executes a class (classrun) or a PUBLIC STATIC method; `abap run-report` returns list output; `abap select` is the SE16N equivalent.
- **Manage transports** — `transport list / create / show / resolve / assign`, with per-object resolution during `push`.
- **Hand it to an agent** — text output with `Error [<CODE>]:` lines, categorized exit codes, `--json` / `--schema` when a script needs fields, and bundled skills + agent context installed with `abap init --agent`.

---

## Install

Requirements: **Node.js 22 LTS** — 22.23.4+ (maintenance) or **Node.js 24 LTS** — 24.22.1+ (recommended) (see [SECURITY.md](SECURITY.md)); an SAP system with the **ADT service** enabled; a user with developer authorizations (create / change / activate repository objects).

```bash
npm install -g abap-cli
abap --version
```

From source:

```bash
git clone https://github.com/chunrichi/abap-cli.git
cd abap-cli
npm install
npm run build
node dist/index.js --help
```

---

## Quick start

```bash
# 1. Store a connection profile (password goes to the credential store — OS keychain or encrypted vault — not project files)
abap profile add DEV --url https://sap.example.com:44300 --client 100 --username DEVELOPER --password '***'

# 2. Bind this workspace to the profile
abap init --profile DEV --yes
abap doctor                       # environment + config diagnostics

# 3. Pull, edit, push
abap pull ZCL_MY_CLASS
# edit src/zcl_my_class.clas.abap
abap push src/zcl_my_class.clas.abap --tr DEVK900001

# 4. No open transport? Create one
abap transport create "Feature work" --yes
```

In a terminal, a bare `abap init` opens the interactive wizard instead.

### Enable the DDIC, data and runtime endpoints

Source pull / push / check work against ADT alone. DDIC CRUD, SICF node and transaction-code operations, `select`, `fields`, `run-report`, `tcode`, `mime`, `run --method` and `pull --remote` use the bundled ICF service under `/sap/abap_cli`. Install it once per system:

```bash
abap deploy --yes      # 3 global classes into $TMP — no transport needed
abap deploy status     # confirm the installed version matches this CLI
```

For a transported install into your own package, pass `--package <pkg> --tr <request>`.

### Give an AI agent the context

```bash
abap init --agent agents    # agents | copilot | claude | cursor | generic
```

This copies the 6 skills and the `abap-developer` agent definition into the target directory — `.agents/` for the vendor-neutral `agents` target, or `.github/`, `.claude/`, `.cursor/` for the vendor targets — plus a `.cursor/rules/abap.mdc` overlay for `cursor` (`generic` is the earlier name for `agents`). See [skills/README.md](skills/README.md) for the layout and the skill routing table.

---

## How it works

Three layers: a TypeScript CLI, a bundled ABAP service, and agent markdown. [docs/architecture.md](docs/architecture.md) has the full picture.

```mermaid
graph LR
    A[Agent / Editor] -->|abap commands (text / --json)| C[abap-cli<br/>TypeScript CLI]
    C -->|ADT REST API| S1[SAP ADT]
    C -->|JSON /sap/abap_cli| S2[Bundled ICF service]
    C <-->|AFF files| F[src/]
```

- **ADT channel** — source objects (CLAS / INTF / PROG / FUGR / CDS / RAP) use the standard ADT REST API: search, source read/write, lock, syntax check, activation, transports, where-used.
- **ICF channel** — DDIC objects, SICF nodes and transaction codes, table data, reports, MIME, remote version pulls, textpool reads on releases without the ADT text-elements endpoint, the runtime wrapper and the system-side connection identity use the bundled ABAP service, deployed with `abap deploy`. It exposes `/ddic/*`, `/http/*`, `/tran/*`, `/tcode/*`, `/data/*`, `/run/*`, `/mime/*`, `/textpool/*`, `/version-source*`, `/whoami` and `/_class-check*`.

The release form of the service installs **3 global classes** (handler + setup + runtime wrapper); `abap deploy --dev` installs the full 22-class development tree for maintainers. The ICF node is created idempotently by the setup class, so `abap deploy` can be re-run safely.

---

## Local files

Local artifacts follow SAP's **abap-file-format (AFF)** flat layout: one file per artifact directly under `src/`, named `<name>.<type>[.<sub_type>][.<content_type>][.<language>].<ext>`.

```text
src/zcl_my_class.clas.json                # metadata
src/zcl_my_class.clas.abap                # main source
src/zcl_my_class.clas.testclasses.abap    # include part
src/ztabl_demo.tabl.json                  # DDIC table: metadata + definition + settings
src/ztabl_demo.tabl.ddic
src/ztabl_demo.tabl.settings.json
src/(ui2)cl_json.clas.abap                # namespaced object /UI2/CL_JSON
```

No type or object subdirectories, and namespaced objects use the AFF bracket token (`/UI2/CL_JSON` → `(ui2)cl_json`). `abap validate:aff <file-or-dir>` validates any AFF JSON against the official vendored schemas.

---

## Command reference

| Command | What it does |
|---|---|
| `abap init` | Bind the workspace to a profile (writes `.abap.json`), set default transport / package / source dir, inspect (`--show-config`) or clear fields, scaffold agent context (`--agent agents / copilot / claude / cursor / generic`) |
| `abap profile` | Manage global connection profiles: `list` / `show` / `add` / `set` / `test` / `delete` / `export` / `import`; `--tier dev|qa|prod` sets the safety tier (`qa` blocks SAP writes, `prod` is read-only — enforced before any SAP call with `TIER_BLOCKED` on blocked commands) |
| `abap doctor` | Diagnose environment and configuration (read-only and offline — use `abap profile test` for connectivity); `--fix` applies safe fixes |
| `abap session` | Inspect the session cookie jar for the active profile (`session info`) |
| `abap mcp` | MCP stdio server (JSON-RPC 2.0): exposes 19 curated tools to Claude Desktop / Claude Code / Cursor and other MCP hosts (12 read-only by default; `--allow-write` enables write/execute tools; `--workspace` selects the workspace) |
| `abap pack` | Manage optional skill packs (local and offline): `list` / `add <packs...> [--agent <target>]` / `remove` / `status`. Installs the non-development packs (`project-ops`, `project-quality`, `project-pm`, `project-docs`, `project-consulting`) into the workspace agent tree and records them in `.abap/packs.json` |
| `abap whoami` | Print the identity reported by the SAP system itself — user, system/client, and application server / database / OS / ABAP release, plus the workspace profile and endpoint; requires the bundled ICF service |
| `abap deploy` | Deploy the bundled ICF service (`status` probes the installed version; `--dev` installs the development form) |
| `abap transport` | `list` (`--open`) / `create` / `show` / `resolve` / `assign` transport requests |
| `abap pull <object>` | Download an object, a package or a transport to AFF files (`--type`, `--package`, `--tr`, `--remote`, `--textpool`, `--active`, `--dir`, `--overwrite`, `--include-tests`) |
| `abap push <files...>` | Push local files back: lock → write → activate → unlock (`--tr`, `--all`, `--atomic`, `--check-only`, `--dry-run`, `--no-activate`, `--fail-fast`) |
| `abap check` | `syntax` (against SAP) / `content` (local only) / `atc` (`--variant`, `--out`; issues carry `documentationUri`), each with `--all`, `--changed`, `--strict` |
| `abap atc` | `doc <documentation-uri>`: read one ATC finding's ADT documentation page on demand (URI comes from `abap check atc`; plain-text output, `--json` returns `{ uri, text }`) |
| `abap project` | `gate <object>`: deterministic quality gate — local content + SAP syntax + optional ATC (`--variant`) + ABAP Unit (`--skip-unit`, `--strict`); writes `.abap/reports/gate-<object>-<stamp>.{json,md}`; FAIL exits 7 (`GATE_FAILED`), skipped optional stages give `PASS_WITH_GAPS` |
| `abap create <type> <name>` | Create and activate an object (`--package`, `--description`, `--tr`, `--file`, `--template`, `--check-only`, `--audit`); `--func <name>` adds a function module to an existing function group |
| `abap create local <type> <name>` | Generate an offline AFF draft skeleton for CLAS / INTF / PROG / FUGR, no SAP connection |
| `abap activate <object>` | Activate all inactive items of an object (repairs stale activation) |
| `abap publish <object>` | Publish the local OData endpoint of a service binding (SRVB) |
| `abap unpublish <object>` | Unpublish the local OData endpoint of a service binding (SRVB) |
| `abap delete <object>` | Delete an object: lock → delete → unlock (`--type`, `--tr`, `--yes`) |
| `abap mime` | `create` / `delete` (`--recursive`) / `push` MIME repository folders and files |
| `abap validate:aff` | Validate AFF JSON files against the official vendored schemas, locally (`--wire <wire-dir>`) |
| `abap search <query>` | Search objects by name pattern (`--type`, `--package`, `--exact`, `--fuzzy`, `--page-all`) |
| `abap inspect <object>` | Read-only metadata: `--structure`, `--includes`, `--locks`, `--package`, `--activation` |
| `abap where-used <object>` | Direct references for impact analysis (`--type`, `--ref-type`, `--package`, `--limit`) |
| `abap tcode <code>` | Resolve a transaction code to its entry program and screen (TSTC → TSTCT) |
| `abap list` | List objects in a package (`--package` required; `--type`, `--limit`) |
| `abap dumps` | List recent ST22 runtime dumps (`--limit`, `--user`) |
| `abap traces` | Read-only ABAP Profiler (SAT) traces: list runs (`list` / bare, `--user`) or `show <id> --view statements|db|hitlist [--limit N] [--with-system-events]` |
| `abap screens <program>` | List Dynpro screens (D020S: number/type/next/group) with titles (D020T) for a program (`--number`, `--language`, `--limit`); `--detail --number <dynnr>` additionally reads D021S fields and D022S flow logic via ICF `/screen` (requires 2.9.0) |
| `abap analyze <file-or-object>` | Offline source facts with line evidence: structure, table reads/writes, calls, messages, AUTHORITY-CHECK, includes, selection parameters (`--only`, `--type`, `--file`) |
| `abap diff [file]` | Read-only local ↔ SAP comparison (`--all`, `--remote`, `--local-only`) |
| `abap status` | Show which objects differ from SAP (`--remote-only`, `--local-only`, `--since`, `--all`) |
| `abap run <class>` | Execute a class via classrun or a PUBLIC STATIC method (`--method`, `--args`, `--timeout`, `--dry-run`) |
| `abap run-report <report>` | Run an activated report and return its list output (`--variant`, `--param NAME=VALUE`, `--format raw / tsv / csv`) |
| `abap test <object>` | Run ABAP Unit tests and report the summary plus failing tests (`--type`, `--risk`, `--duration`, `--all`, `--strict`) |
| `abap select --table <name>` | Read-only table query, the SE16N equivalent (`--fields`, `--where`, `--limit`, `--offset`, `--order-by`, `--group-by`, `--count-only`, `--mask`/`--mask-mode`, `--sample`/`--seed`) |
| `abap fields <table>` | List table / view fields from DD03L, or reverse-lookup with `--find` (`--with-text`, `--as4local`, `--limit`) |
| `abap types` | Print the CLI type ↔ TADIR / DDIC mapping, locally (`<type>`, `--tadir-object`) |
| `abap report-stuck` | Record a stuck-agent report locally for triage (`--goal`, `--tried`, `--where`) |

Default output is compact text: successes on stdout, failures on stderr as `Error [<CODE>]: message` followed by `Try:` / `See:` — an agent reads that directly. `--json` (compact) and `--pretty-json` (indented) switch to the machine envelope; every top-level command also supports `--schema`, which returns its arguments, options, allowed values, examples and error codes as JSON without touching SAP (nested subcommands such as `create local`, `transport list`, `deploy status` only expose `--help`).

---

## Supported object types

52 object type codes, routed through the ADT REST API or the bundled ICF service: source objects, packages, DDIC objects, SICF nodes, transaction codes, XSLT transformations, SM59 HTTP destinations, UCON RFC services (`SRFC`), UCON HTTP services (`UCON_HTTP`), OAuth 2.0 client profiles (`OA2P`), table types, message classes, CDS and RAP sources, ATC configuration objects, CDS technical objects, type pools, application jobs, application job definitions, the authorization-object family (`AUTH` / `SUSC` / `SUCU` / `SUSH` / `SUSO`), and the official AFF objects (four over ADT blueSource, two pull-only through ICF). 50 types support `create`, all 52 support `pull`, 48 support `push`, and 50 support `delete` — each mapping to one artifact set under `src/` (official AFF documents, plus local schemas for `TTYP` / `VIEW` / `SHLP` / `JOBD` / `SM59` / `SRFC` / `OA2P` / `UCON_HTTP` / `AUTH` / `SUSC` / `SUCU` / `SUSO`).

See **[docs/supported.md](docs/supported.md)** for the full type × command matrix, artifact sets, channel routing and per-type caveats; deeper notes and real-system evidence live in [wiki/object-types.md](wiki/object-types.md).

---

## Designed for agents

### The output contract

```text
# failure — stderr, non-zero exit, stdout stays empty
Error [NO_TRANSPORT]: No open transport request found for package ZDEV
  Try: abap transport create "Feature work" --yes / abap push ... --tr DEVK900001
```

```jsonc
// --json success — stdout, exit 0
{ "status": "success", "data": { /* ... */ } }

// --json failure — stderr, non-zero exit, stdout stays empty
{ "status": "error", "error": { "code": "NO_TRANSPORT", "message": "...", "nextSteps": ["..."] } }
```

Exit codes are stable and 1:1 with the error category: `0` success, `1` unknown, `2` usage, `3` config, `4` TLS, `5` auth, `6` SAP, `7` validation, `8` not found, `9` locked. Reserved-range codes: `64` DDLS not supported on this release, `65` channel detection. `meta` appears only when there are warnings (`{ "warnings": [...] }`), and `error.category` only when it differs from `error.code`.

### Self-describing commands

```bash
abap select --schema    # arguments, options, allowed values, examples, error codes
```

An agent can discover the whole command surface from the binary itself — no documentation lookup, no prompt-time guessing. The schemas are also the single source for the generated [command reference](docs/commands.md).

### Bundled skills and agent

The npm package ships 6 skills and one agent definition:

- **`abap-cli`** — routing meta-skill; dispatches to the domain skills
- **`abap-cli-setup`** / **`abap-cli-search`** / **`abap-cli-edit`** / **`abap-cli-data`** — connection, metadata, write path, data/runtime
- **`abap-cli-performance`** — ABAP performance review methodology
- **`abap-developer`** — the end-to-end agent that orchestrates them

They load progressively (name + description first, full body on demand), so an agent pays only for the context it uses. Install with `abap init --agent`; see [skills/README.md](skills/README.md) and [docs/agent-integration.md](docs/agent-integration.md).

### MCP server (`abap mcp`)

Any MCP host can use abap-cli as a tool server without letting the agent shell out to `abap`:

```json
{
  "mcpServers": {
    "abap-cli": {
      "command": "abap",
      "args": ["mcp", "--workspace", "/path/to/your/abap-workspace"]
    }
  }
}
```

The default catalog exposes 12 read-only tools (`abap_whoami`, `abap_search`, `abap_inspect`, `abap_pull`, `abap_status`, `abap_diff`, `abap_select`, `abap_fields`, `abap_check`, `abap_test`, `abap_where_used`, `abap_transport`); write / execute tools (`abap_push`, `abap_create`, `abap_delete`, `abap_activate`, `abap_run`, `abap_run_report`, `abap_transport_write`) require `--allow-write`. Every tool call runs the same CLI in the workspace and returns its default text output and `Error [<CODE>]:` failure lines unchanged; protocol details and the tool catalog live in [wiki/commands/mcp.md](wiki/commands/mcp.md).

---

## Security and credentials

- **Basic auth only.** The SAP password lives in the credential store — native OS keychain (`security` / `cmdkey.exe` / a reachable `secret-tool`) when usable, otherwise an AES-256-GCM encrypted file vault under `~/.abap-cli/vault/` (0600, no native dependencies; automatic on headless Linux servers) — keyed by profile name. `keytar` is opt-in via `ABAP_CLI_KEYCHAIN_BACKEND=keytar`. It never lands in `.abap.json`, `.env` or logs, and only an explicit `abap profile export --with-passwords` echoes it. For containers, CI and agent hosts, `SAP_URL` / `SAP_USER` / `SAP_PASSWORD` (plus `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` / `SAP_TIER`) can supply the connection from the process environment instead — runtime-only, never persisted; `SAP_PASSWORD` overrides the credential store and skips it entirely; `SAP_TIER` overrides the safety tier (`dev`/`qa`/`prod`). See [docs/configuration.md](docs/configuration.md#environment-provided-connections-sap_).
- **Credential resolution is lazy for metadata-only commands** (`--help`, `types`, `init --show-config`); password paths (`profile add / set / show / delete / export`, `init --test-*`) do access the credential store. Force a backend with `ABAP_CLI_KEYCHAIN_BACKEND=file` (encrypted vault), `native`, `keytar`, `none`, or `fixture`. Environment values are never printed (`profile show` lists override names, `doctor` lists `env.connection` names only).
- **TLS trust** is managed per profile: `--ca` imports a PEM CA; `--insecure` skips verification for development only.
- `.abap.json` and `.env` are gitignored. `abap profile export` includes passwords only with `--with-passwords`; treat that output as a secret.

See [SECURITY.md](SECURITY.md) for the reporting process.

---

## Limitations

- Basic auth only: X.509 client certificates, browser SSO, OAuth password grant and Kerberos are not supported.
- DDIC, table-data / report commands and `run --method` need a one-time `abap deploy`; older ECC releases expose fewer ADT endpoints (CDS is rejected with `DDLS_NOT_SUPPORTED_ON_ECC`).
- Textpool write is unavailable where ADT has no non-interactive text-elements endpoint (`TEXTPOOL_WRITE_UNSUPPORTED`).
- SM59 support covers HTTP destinations only (`RFCTYPE='G'`); other SM59 destination types are out of scope (UCON HTTP services are covered by `UCON_HTTP`). The local document models target host / port / protocol / path prefix / description only — advanced SM59 options (logon data, proxy, SSL certificates, HTTP version / timeout, …) are not edited by the CLI, and pushing an SAP-shipped destination drops legacy option codes the maintenance API does not understand. Destinations are client-independent entries in system table `RFCDES`, so they have no package and cannot be recorded in a transport request — `create` / `push` / `delete` reject `--package` / `--tr` instead of silently ignoring them.
- `SRFC` covers UCON RFC services (function module, scope, default UCON profile, short text) and `OA2P` covers OAuth 2.0 client profiles (service provider type, scopes, no-authority-check flag). Both are TADIR objects: `--package` / `--tr` apply and their lifecycle (runtime cache refresh for `SRFC`, OAuth 2.0 client assignments for `OA2P`) stays in UCONCOCKPIT / OA2C_CONFIG. The `SRFC` short text is single-language (read and written in the session language), and UCON communication assemblies / RFC profiles are not modelled.
- Out of scope today: enhancements (ENHO), SAPscript / Smart Forms, Web Dynpro, BAdI, IDoc / workflow. See [wiki/coverage-matrix.md](wiki/coverage-matrix.md) for the honest snapshot.

---

## Documentation

- [docs/getting-started.md](docs/getting-started.md) — install, first-time setup, end-to-end workflow
- [docs/configuration.md](docs/configuration.md) — profiles, `.abap.json`, credentials, environment variables
- [docs/commands.md](docs/commands.md) — generated command and flag reference
- [docs/supported.md](docs/supported.md) — supported object types, artifact sets, channel routing, per-type caveats
- [docs/agent-integration.md](docs/agent-integration.md) — output contract (text + `--json` envelope), error codes, agent loop
- [docs/architecture.md](docs/architecture.md) — three-layer design and the bundled ICF service
- [docs/development.md](docs/development.md) — build, test, release, adding commands
- [wiki/index.md](wiki/index.md) — knowledge base: object types, coverage matrix, design decisions
- [CHANGELOG.md](CHANGELOG.md) — version history and migration notes

## Contributing

One logical change per PR, Conventional Commits, and `npm run verify` green before merge — see [CONTRIBUTING.md](CONTRIBUTING.md). Issues and questions go to [GitHub Issues](https://github.com/chunrichi/abap-cli/issues): agents can file them directly with a GitHub MCP issue tool or `gh issue create`, and hand the user a prefilled issue URL when no GitHub access is available.

## License

MIT — see [LICENSE](LICENSE).
