# abap-cli

> **Vibe coding for ABAP.** Edit SAP objects as files, push them back with locks, activation and transports handled, and let an agent run the loop.

<p align="center">
  <a href="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml"><img alt="verify" src="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://nodejs.org"><img alt="Node.js 22.23.4+ or 24.22.1+" src="https://img.shields.io/badge/node-22.23.4%2B%20%7C%2024.22.1%2B-brightgreen.svg"></a>
</p>

`abap-cli` turns SAP's ADT REST API — plus a bundled ABAP service for what ADT does not cover — into one loop: **pull → edit → check → push → run → verify**. Default text output is built for agents (`Error [<CODE>]:` lines plus stable exit codes); `--json` and `--schema --json` serve scripts. The package ships 6 skills and an `abap-developer` agent.

🌐 **Project page** — animated feature tour, object-type matrix, command browser, security and limits: [chunrichi.github.io/abap-cli](https://chunrichi.github.io/abap-cli/)

📖 **简体中文**: [README.zh-CN.md](README.zh-CN.md)

## Quick start

Requires **Node.js 22.23.4+** (22 LTS) or **24.22.1+** (24 LTS), an SAP system with **ADT** enabled, and a user with developer authorizations.

```bash
npm install -g abap-cli

# store a connection profile (password goes to the OS keychain or encrypted vault)
abap profile add DEV --url https://sap.example.com:44300 --client 100 --username DEVELOPER --password '***'
abap init --profile DEV --yes

# pull, edit, push
abap pull ZCL_MY_CLASS
# edit src/zcl_my_class.clas.abap
abap push src/zcl_my_class.clas.abap --tr DEVK900001
```

Enable the DDIC, data and runtime endpoints once per system, and give an agent the bundled context:

```bash
abap deploy --yes
abap init --agent agents    # agents | copilot | claude | cursor | generic
```

New here? [Getting started](docs/getting-started.md) walks through the first full loop. [Configuration](docs/configuration.md) covers profiles, credentials and environment variables.

## What you get

- **ABAP as files.** Pull any object into the flat [abap-file-format](docs/supported.md) layout under `src/`, edit in any editor, then `abap push` handles lock → write → activate → unlock. `abap check` and `abap diff` run before anything reaches SAP.
- **52 object types.** Source, DDIC, CDS/RAP, services, jobs, security and AFF basis objects — 50 creatable, 48 writable, 2 pull-only. Each type routes through ADT or the bundled ICF service. Browse the full matrix on the [project page](https://chunrichi.github.io/abap-cli/#types) or in [docs/supported.md](docs/supported.md).
- **Transports built in.** List, create, resolve and assign requests; `abap push` resolves the transport per object, or takes `--tr`.
- **Agent-native.** Self-describing commands (`--schema`), machine output (`--json`), stable exit codes, progressive skills, and an MCP server (`abap mcp`). See [docs/agent-integration.md](docs/agent-integration.md).
- **Safe by default.** Credentials stay in the OS keychain or encrypted vault, never in project files; profile tiers `dev` / `qa` / `prod`, `--dry-run`, `--check-only` and `--atomic` guard writes. Security details and known limits live on the [project page](https://chunrichi.github.io/abap-cli/#trust).

## Commands

All 39 top-level commands, grouped by workflow:

- **setup** — `abap init` · `abap profile` · `abap doctor` · `abap session` · `abap deploy` · `abap whoami` · `abap pack` · `abap mcp`
- **source** — `abap pull` · `abap push` · `abap check` · `abap atc` · `abap project` · `abap diff` · `abap status` · `abap create` · `abap activate` · `abap delete`
- **explore** — `abap search` · `abap inspect` · `abap where-used` · `abap list` · `abap tcode` · `abap dumps` · `abap traces` · `abap screens` · `abap analyze` · `abap select` · `abap fields` · `abap types`
- **run** — `abap run` · `abap run-report` · `abap test`
- **ship** — `abap transport` · `abap publish` · `abap unpublish` · `abap mime` · `abap validate:aff` · `abap report-stuck`

Every top-level command publishes a `--schema --json` contract, and every command accepts `--json`. Default output is compact text: successes on stdout, failures on stderr as `Error [<CODE>]: message` with `Try:` / `See:` hints and a categorized exit code. Full flag reference: [docs/commands.md](docs/commands.md) or the [browsable command page](https://chunrichi.github.io/abap-cli/#commands).

## Docs

- [Project page](https://chunrichi.github.io/abap-cli/) — animated tour, object types, commands, architecture, security and limits
- [docs/getting-started.md](docs/getting-started.md) — install, first-time setup, end-to-end workflow
- [docs/configuration.md](docs/configuration.md) — profiles, `.abap.json`, credentials, environment variables
- [docs/commands.md](docs/commands.md) — generated command and flag reference
- [docs/supported.md](docs/supported.md) — object types, artifact sets, channel routing, caveats
- [docs/agent-integration.md](docs/agent-integration.md) — output contract, error codes, agent loop, MCP
- [docs/architecture.md](docs/architecture.md) — three-layer design and the bundled ICF service
- [wiki/index.md](wiki/index.md) — knowledge base and design decisions
- [CHANGELOG.md](CHANGELOG.md) — version history and migration notes

## Contributing and license

One logical change per PR, Conventional Commits, and `npm run verify` green before merge — see [CONTRIBUTING.md](CONTRIBUTING.md). Security reports follow [SECURITY.md](SECURITY.md).

MIT — see [LICENSE](LICENSE).
