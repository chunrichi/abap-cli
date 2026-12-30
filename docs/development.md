# Development

Guidance for building, testing, and extending abap-cli.

## Setup

```bash
git clone <repo-url>
cd abap-cli
npm install
npm run build        # typecheck (tsc --noEmit) + esbuild bundle → dist/
```

## Build & Verify

```bash
npm run build            # typecheck + bundle to dist/
npm test                 # unit tests (vitest, test/unit/)
npm run test:integration # integration tests (vitest, test/integration/; needs build)
npm run verify           # build + unit + integration + docs:check + site:check + skills 漂移检查
node dist/index.js --help
```

Verification is done via:

1. **`npm run build`** — TypeScript compile (`tsc --noEmit`) + esbuild bundle gate
2. **`npm test` (vitest)** — unit tests in `test/unit/` covering command option contracts, error codes, output envelope, config handling, and SAP wire mappings
3. **`npm run test:integration` (vitest)** — process-level tests in `test/integration/` that spawn the built CLI (`dist/index.js`) or drive the mock ADT server over real HTTP; run `npm run build` first
4. **`output-contract-audit.test.ts`** — automated check that all CLI errors carry the correct category/exit-code mapping, that text-mode errors print `Error [<CODE>]:`, and that `meta` appears in a JSON envelope only when there are warnings
5. **`skill-bundle.test.ts`** — automated check that the shipped skill prompts cover every CLI command and respect frontmatter/path/length constraints
6. **Local mock ADT server** — offline end-to-end checks (no SAP needed)
7. **Real SAP integration** — protocol-level verification against a live system (`tests/<run-id>-*` directories)
8. **`npm run docs:check`** — 生成物（`docs/commands.md`、skill quick refs、命令索引）与命令 schema 一致，并跑 `scripts/check-docs.mjs`：wiki 命令页 frontmatter / 章节契约、相对链接死链、重复长行与重复表行、命令 `--help` 选项 ⊆ `--schema` 契约（已并入 `npm run verify`）
9. **`npm run site:check`** — `site/assets/objects.js` 与 `docs/supported.md` 的类型矩阵一致，`site/assets/commands.js` 与各命令的 `--schema --json` 契约一致（已并入 `npm run verify`）

## Test Layout

```
test/
├── unit/                  # pure in-process tests: no dist/, no real HTTP
│   ├── schema-compliance/
│   └── session-reuse/
├── integration/           # needs the built CLI and/or the mock ADT server
│   ├── mock-adt/
│   │   └── server.js
│   ├── exit-codes-process.test.ts
│   ├── json-serialization.test.ts
│   ├── lazy-commands-cli.test.ts
│   ├── mock-activate-doctor-parity.test.ts
│   └── select-safety.test.ts
├── fixtures/
└── setup.ts
```

- `npm test` is the fast feedback loop and must pass on a clean checkout **without** running `npm run build`.
- `npm run test:integration` exercises process boundaries: it spawns `dist/index.js` and/or starts `test/integration/mock-adt/server.js` on localhost. Build-dependent tests skip themselves when `dist/index.js` is missing, so build first when running the suite standalone.
- Integration tests run with a hermetic `fs.mkdtemp` HOME and workspace: they never read or write the checkout's `.abap.json`, `src/`, or the developer's `~/.abap-cli`.
- `npm run test:coverage` reports unit coverage only.
- Optional pack content lives under `packs/`: `test/unit/pack-scripts.test.ts` runs `node --check` on every shipped `.mjs` plus deterministic smoke tests, and `test/unit/pack-flow.test.ts` covers install / status / remove across every agent target.

## 文档生成

命令参考与 skill 速查不是手写的，由各命令模块自己的 schema 常量（`src/abap_cli/commands/<cmd>.ts#SCHEMA`；共享信封字段取 `commands/schema-helpers.ts`）生成：

```bash
npm run build        # 先打包生成 dist（生成器从构建产物读取 schema 与命令清单）
npm run docs:build   # 写 docs/commands.md、skills/*/references/commands-quick.md、命令索引与 README 命令表
npm run docs:check   # 只校验不写；已并入 npm run verify，CI / 发布闸门都会跑
```

**生成文件禁止手改**：改命令 schema 后重新生成并把生成物一起提交；手改会在下一次 `npm run docs:check` 报漂移。

## Project Site

项目主页源码在 `site/`，是无需构建的静态页面；`.github/workflows/pages.yml` 把该目录发布到 GitHub Pages（`https://chunrichi.github.io/abap-cli/`）。

```bash
npm run build && npm run site:data   # 生成 objects.js（类型矩阵）与 commands.js（命令 schema）
npm run site:check   # 校验生成物；已并入 npm run verify
python3 -m http.server 4173 --directory site   # 本地预览
```

- 改 `docs/supported.md` 的类型矩阵后必须重跑 `site:data` 并提交 `site/assets/objects.js`。
- 改命令 param schema 后必须重跑 `npm run build && npm run site:data` 并提交 `site/assets/commands.js`。
- 新增类型时同步 `scripts/gen-site-data.mjs` 里的 `categoryByType`，否则生成器会直接报错。
- 页面里的数字、矩阵和筛选都由这份生成数据驱动，不要手改 `objects.js`。

## Local Mock ADT Server

`test/integration/mock-adt/server.js` implements a subset of the ADT REST API for offline verification:

- login (`compatibility/graph`), repository search, object structure, source GET/PUT
- lock/unlock, content-based checkruns, activation
- object creation (createObject POST)
- transport: `GET /sap/bc/adt/cts/transportrequests` and `POST /sap/bc/adt/cts/transports`

```bash
node test/integration/mock-adt/server.js [port]        # default 8080
MOCK_NO_TRANSPORTS=1 node test/integration/mock-adt/server.js  # simulate no open transports
```

Point a test workspace at it:

```bash
mkdir -p tmp/test && cd tmp/test
abap init --profile mock --url http://localhost:8080 --client 100 --username MOCKUSER --password mockpw --yes
```

Then run the workflows from [Getting Started](getting-started.md) against the mock.

## Project Structure

```
abap/                     # bundled ICF service — development tree of global classes
├── src/                  # 20 AFF classes (one <name>.clas.abap + canonical <name>.clas.json each)
└── deploy.json           # manifest: handler / merged global→lcl_* map / standalone classes
src/abap_cli/
├── index.ts              # commander entry: global options + lifecycle hooks
├── top-error.ts          # top-level commander error routing (--json safe)
├── registry/             # commands.ts (single command list) + lazy.ts (lazy command stubs)
├── commands/             # one file per command — thin: commander declaration + SCHEMA + print
├── flows/                # business logic (edit / setup / search / data / project / analyze / mime / core)
├── formats/              # AFF file resolver + pull strategies + artifact contract; ddic/{types,io,wire,validate,examples}
├── types/                # TYPE_REGISTRY (object-type metadata single source of truth)
├── clients/              # AdtClientWrapper (abap-adt-api), ICF client + version check, probe, basic auth
├── config/               # project + user config, credential store (secrets.ts + file vault), profile export/import, validation
├── session/              # session reuse / cookie policy
├── core/                 # cross-layer utilities: resolve/transport, sensitive-table guard, row masking/sampling, limits, path output, confirmation
├── aff/ adc/             # AFF schema validation; ADT Deployment Channel (probe + ICF register)
├── schema/               # vendored abap-file-format JSON schemas
└── output/               # unified JSON output, error codes, meta, check-issue types — see output/README.md

site/                     # GitHub Pages project page (static; deployed by .github/workflows/pages.yml)
packs/                    # optional stage skill packs (not installed by default): <id>/pack.json + skills/ + agents/ + rules/
skills/                   # core Agent layer: 6 development-oriented skills (shipped with npm)
agents/                   # core agents/abap-developer.agent.md (shipped with npm)
scripts/gen-site-data.mjs # docs/supported.md → objects.js；CLI --schema → commands.js
```

## ICF Service Development

The bundled ICF service ships in two forms generated from the same sources (decision record: [012](../wiki/design-decisions/012-icf-dev-global-release-merged.md)):

- **Development form** — `abap/src/` is a tree of normal global classes: handler `zcl_abap_vibe_icf`, shared types `zcl_abap_vibe_icf_types`, fifteen domain helpers (`response` / `mime` / `http` / `ddic` / `textpool` / `tcode` / `data` / `fields` / `version` / `run` / `xslt` / `sm59` / `srfc` / `oa2p` / `jobd`), five `zcl_abap_vibe_*_format` renderers, and the standalone `zcl_abap_vibe_icf_setup` / `zcl_abap_vibe_runner`. Each class is one `<name>.clas.abap` (definition + implementation) plus a canonical `<name>.clas.json`; there are no committed handler `definitions` / `implementations` includes.
- **Release form** — `abap deploy` merges the 21 merged classes (shared types + 20 helpers) into the handler as `lcl_*` local classes (3 global objects on SAP). `abap/deploy.json` is the single manifest: `handler`, `merged[]` (global name → local `lcl_*` name), `standalone[]`.
- **Merger** — `src/abap_cli/flows/edit/deploy-merge.ts` is pure (strings in / strings out): manifest validation, class-header downgrade, `zcl_*` → `lcl_*` rename, dependency topological sort, deterministic output, leftover-global guard. Covered by unit tests in `test/unit/deploy-merge*.test.ts`; it is not an ABAP compiler, so real syntax errors surface on the first activation.

Loop for a single-class change:

```bash
# 1. iterate: push and activate the development form on a maintainer system
abap push abap/src/zcl_abap_vibe_icf_data.clas.abap --yes   # or:
abap deploy --dev --yes                                  # all 24 globals, dependency order

# 2. verify the class itself, then the endpoint
abap inspect ZCL_ABAP_VIBE_ICF_DATA --activation
abap check syntax abap/src/zcl_abap_vibe_icf_data.clas.abap

# 3. publish-form check (merges into the handler, 3 objects)
abap deploy --yes
abap deploy status

# 4. idempotency
abap deploy --diff     # every part unchanged after the previous deploy
```

Adding or renaming an ICF helper:

1. Add `<name>.clas.abap` + `<name>.clas.json` under `abap/src/` (class header `PUBLIC FINAL CREATE PUBLIC`; implementation in the same file). Reference shared types as `zcl_abap_vibe_icf_types=>ty_*`.
2. Route to it from `zcl_abap_vibe_icf`'s front controller.
3. Register it in `abap/deploy.json`: a new line in `merged` with a fresh `lcl_*` name (must be unique and `^lcl_[a-z0-9_]+$`), or in `standalone` when it must stay a global object in the release form.
4. If it needs `TYPE-POOLS` or other class-pool prelude, put it in a `<name>.clas.definitions.abap` next to the class (this is the one include the dev tree keeps); it is folded into the generated handler definitions.
5. Run `abap deploy --dev --yes` and `abap deploy --yes` on a real system, then `npm run verify`.

Rules that the deploy flow enforces:

- The handler must have **only** its main source in `abap/src`; merged helpers may have only a main source plus an optional definitions prelude. A committed or pulled-back release include fails `abap deploy` with `DEPLOY_MANIFEST_INVALID`.
- Never `abap pull` the deployed handler back into `abap/src` — the pull writes `definitions` / `implementations` files that are generated at deploy time and would then be treated as source.
- A class in `abap/src` that is not listed in the manifest fails the release deploy. A missing manifest degrades to installing every class globally (`DEPLOY_MANIFEST_MISSING` warning).

## Adding a New Command

1. Put the business logic in `src/abap_cli/flows/<area>/` and return `{ data, human }` (throw `CliError` on failures). The command layer must not import `clients/` directly.
2. Create `src/abap_cli/commands/<name>.ts` exporting `register<Name>Command(program: Command)`: commander declaration + that command's own `SCHEMA` + `printResult`/`printError`. Each command module is the only owner of its schema — there is no central schema table.
3. Register it in `src/abap_cli/registry/commands.ts`: add a `COMMAND_SPECS` entry (command `name`, root-help `description`, `scope`, and a `load` that dynamically `import()`s the module). `registry/lazy.ts` turns each entry into a lazy stub; the stub's description must match the one the module registers.
4. 在对应的领域 skill（`skills/abap-cli-<领域>/`）里补该命令的 references 条目，并更新 `metadata.commands`
5. 运行 `npm run build && npm run docs:build` 重新生成 `docs/commands.md`、skills quick refs 与 wiki 命令索引 stub；手写 `wiki/commands/<cmd>.md` 叙述页并按 okf 契约补章节；最后 `npm run docs:check`（含 `scripts/check-docs.mjs` 的 wiki/死链/schema 漂移检查）
6. Add coverage under `test/unit/`（纯单测）或 `test/integration/`（需构建产物 / mock-ADT）

### Command Pattern

Follow the existing pattern (e.g. `commands/status.ts` — declaration + print only):

```ts
import { Command } from 'commander';
import { printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { baseSchema, schemaOption } from './schema-helpers.js';
import { runMyFlow, type MyRunOptions } from '../flows/<area>/my-flow.js';

// This command's machine contract — the only copy of it in the codebase.
export const SCHEMA: CommandSchema = {
  ...baseSchema('mycmd', 'One-line command description.', 'abap mycmd [target] [options]', 'sap'),
  arguments: [{ name: 'target', type: 'string', required: false, description: '...' }],
  options: [
    { name: '--limit', type: 'int', valuePlaceholder: '<n>', default: 20, description: '...' },
    schemaOption(),
  ],
  examples: [{ description: '...', command: 'abap mycmd ZTARGET --limit 50' }],
};

export function registerMyCommand(program: Command): void {
  program
    .command('mycmd [target]')
    .description('...')
    .option('--limit <n>', '...')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (target: string | undefined, opts: MyRunOptions, cmd) => {
      const mode = jsonFromCommand(cmd); // resolves the global --json / --pretty-json flags
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, mode);
        return;
      }
      try {
        const result = await runMyFlow(target, opts);
        printResult(mode, result.data, result.human);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}
```

`jsonFromCommand(cmd)` resolves the global output flags; the command itself only declares its own options and prints the flow's `{ data, human }`.

## Delivery Workflow

本仓库的分支 / PR / commit / 交接纪律。本机完整版见本地技能 `.agents/skills/repo-workflow/SKILL.md`（`.agents/` 为本地开发资产、不入库）；干净克隆按本节执行。

- **一个 PR 一个交付单元**：短期分支 `feat|fix|refactor|docs|chore/<slug>`；PR 标题 = squash 后的 commit subject；合并即删分支。禁止直接 push main（ruleset 会拒）；分支落后 main 时用 `gh pr update-branch <pr>`（或本地 rebase）后再合并；required check `verify` 必须绿。
- **Commit 消息**：Conventional Commits；subject 英文祈使句 ≤72 字符；body 用纯文本段落写 why / 影响面 / 验证（**不要**把 `## Why` / `## What` / `## Verification` 这类 PR 模板标题写进 commit body）；不写任务/spec/bug 编号（GitHub squash 自动追加的 `(#N)` 是平台行为，不要手动再写）；`Co-authored-by` / `Signed-off-by` 只用于真实协同，不要给自己伪造 trailer。breaking 用 `BREAKING CHANGE:` footer + `CHANGELOG.md` 的 `Removed (breaking)` + Migration。
- **验证闸门**：源码/测试改动跑 `npm run verify`；命令 schema/命令面改动先 `npm run build && npm run docs:build` 并提交生成物；docs/wiki/脚本改动跑 `npm run docs:check`；`abap/**` / ICF 改动必须在默认系统 profile `test`（S/4HANA）上走 `abap-testing` skill 的六阶段真机回归；只有 ECC 专属行为才需要 A4H，A4H 离线时明确写「未跑真机」并标 BLOCKED。
- **文档同步**：结构性改动（新增/删除模块、契约或流程变化）必须同步 `docs/architecture.md`、相关 `wiki/design-decisions/00X-*.md`（推进/关闭某决策时更新「当前代价 / 后果」，删掉过时的「下一步」）、`docs/development.md` 与 `wiki/commands/`。只改 `src/` + `test/` 会让设计决策过期。
- **会话交接**：结束前更新 `tmp/handoff/YYYYMMDD-HHMM-<status>-<topic>.md`，保证 HEAD hash、已完成、下一步、事实快照（npm 锁定期 / 默认系统 profile `test` / A4H（仅 ECC 项）/ CI）互相一致，并附可直接粘贴的第一条命令。
- **依赖升级**：patch/minor 以 `verify` 绿为准；major 单独 PR，失败则关闭并留下可复现证据（失败测试 + 错误信息），不要强行合并。
- **交付前自检**：分支命名 + `git status` 干净；`verify` 绿；生成物已重建并提交；架构 / 设计决策 / 交接文档已同步；commit 格式合规；PR CI 绿后 squash merge。

## Release

发版流程见本地技能 `.agents/skills/release/SKILL.md`；干净克隆按本节执行。

1. **定版本号**：SemVer；新增功能 minor，修复 patch；移除命令/参数、收紧运行时要求、不兼容行为变化走 major。`CHANGELOG.md` 的 `Removed (breaking)` 即 breaking 清单。
2. **版本单线**：同一次提交里改 `package.json`、`package-lock.json` 根条目、`ICF_SERVICE_VERSION`、ABAP `gc_version`、6 个 skill 与 agent 的版本、`skills/README.md` 的 CLI 版本，以及 README / wiki 中的当前版本示例；`docs/commands.md` 用 `npm run build && npm run docs:build` 重新生成（禁止手改）。
3. **CHANGELOG 收口**：把 `[Unreleased]` 移到 `## [X.Y.Z] - YYYY-MM-DD`，顶部保留空的 `## [Unreleased]`；条目面向用户（行为 / 体验 / 迁移），breaking 写进 `Removed (breaking)` 并在 **Migration** 给出可执行步骤。
4. **验证**：`npm run verify` 绿后走 PR（`chore(release): X.Y.Z`），CI `verify` 绿后 squash merge。
5. **发布**：在合并后的 commit 上打 annotated tag `vX.Y.Z` 并 push；tag 触发 `publish.yml`，经 npm trusted publishing（OIDC）发布，tag 必须与 `package.json` 版本一致；已发布版本会被 npm view guard 跳过。预发布版本用完整版本号打 tag（如 `v2.8.0-alpha.0`），工作流按预发布标识推导 dist-tag（`alpha` / `beta` / `rc`），不会移动 `latest`；预发布可在独立分支（如 `alpha`）发布，转正式版时把版本号改为 `X.Y.Z` 再合入 `main`。
6. **发布后**：等 registry 出现新版本（注意传播延迟）后创建 GitHub Release（notes 取 CHANGELOG 新版本段，预发布版本加 `--prerelease`），核对 `gitHead` 与 tag commit 一致，`npx --yes abap-cli@X.Y.Z --version` 冒烟；ICF 服务版本变化时提醒用户与测试环境执行一次 `abap deploy --yes`。


## Conventions

- **Reuse, don't duplicate** — config (`loadConfig`), transport resolution (`resolveTransport`), and output helpers are shared; do not re-implement them
- **默认文本输出对 agent 可读**：失败行固定为 `Error [<CODE>]: message`，退出码给出类别；`--json` 留给脚本 / 管道 / `select`（见 `AGENTS.md` 的验证与架构约定）
- **Credentials never in output** — passwords only via credential store (OS keychain or encrypted file vault) / `--password` / TTY prompt
- **SAP-side code via Dogfooding** — develop `abap/` ICF code using the CLI's own pull → edit → push loop (no Eclipse/SAP GUI); `abap deploy --dev` installs the single-class development form so each helper can be checked and activated on its own (see [ICF Service Development](#icf-service-development))

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md) for contribution workflow and PR guidance. See [SUPPORT.md](../SUPPORT.md) for support and bug reporting.
