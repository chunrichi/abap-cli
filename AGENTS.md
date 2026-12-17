# 项目要求

**大胆探索，小心求证，勇于重构**

> 本文件是本仓库的 repo-level 合约。根 `AGENTS.md` 会被 DSH 等 coding agent 自动加载。
> `.agents/skills/` 下的子 skill 只在本文件之上叠加领域规则，不覆盖本文档内容。

## 规则

- 设计与实现优先考虑 LM Agent 使用优化与 token 经济性。agent 读默认文本输出：错误行带 `Error [<code>]:`，配合退出码分支；`--json` 只服务脚本 / 管道（`--schema`、`select`、`jq` / `JSON.parse`），信封不携带命令名、版本、时间戳、耗时，`meta` 仅在有 warning 时出现。
- 命令的机器契约只有一个事实源：命令 schema（`abap <cmd> --schema --json`）。`docs/commands.md`、`skills/*/references/commands-quick.md` 由 `npm run docs:build` 生成，禁止手改；`wiki/commands/<cmd>.md` 用 `okf` skill 手写叙述页（前置条件 / gotcha / 真机证据），生成器只补缺失 stub。
- 设计文档（spec / `specs/`）不进 git；需要长期保留的结论写进 wiki 或本文件。
- 不把 bug / spec / PR 编号写进 commit、PR 描述、代码注释或 wiki；文档不写解释性标注。
- 永不提交 `.env` 或 `.abap.json`（均在 `.gitignore` 中）；SAP 密码只写入凭据存储（OS keychain，或无 keychain 的 Linux 上 `~/.abap-cli/vault/` 加密 vault；`abap profile add/set`，或交互式 `abap init --password`），或由进程环境 `SAP_PASSWORD` 临时提供（运行时覆盖、不落盘）；不落项目配置或明文文件。

## 架构（三层）

- **CLI**（`src/abap_cli/`）：TypeScript 薄客户端，所有命令都支持 `--json`（脚本 / 管道用）；命令清单唯一入口是 src/abap_cli/registry/commands.ts；`abap mcp` 提供 stdio MCP 门面（默认只读，`--allow-write` 启用写 / 执行工具）。
- **SAP**（`abap/`）：ABAP，DDIC CRUD 的 ICF 服务处理器；开发期是全局类树（`abap/src`，32 个类），发布期由 `abap deploy` 合并为单类 handler。
- **Agent**：`skills/` + `agents/` 是随 npm 包分发给用户的内容；`.agents/skills/` 是本仓库开发用的本地技能，不随包分发。
- **分发**：`npm run build` = `tsc --noEmit` 类型检查 + esbuild 打包，产物为 `dist/index.js` 与懒加载命令分包 `dist/chunks/`；npm 包只含 `dist`、`abap/src`、`abap/deploy.json`、`skills`、`agents`。

## 关键约定

- 源对象（Class、Interface、Program、CDS）：通过 `abap-adt-api` 走 ADT REST API。
- DDIC 对象（Domain、DataElement、Table、Structure、TableType 等）：自建 ICF 服务（`/sap/abap_cli`），RESTful JSON 通信。
- 文件格式遵循 SAP abap-file-format 约定；DDIC 的 JSON schema 由 ICF 服务端定义。本地布局为 AFF 原生扁平：所有产物平铺在 `src/`，文件名 `<name>.<type>[.<sub_type>][.<content_type>].<ext>`，命名空间用括号 token（`/UI2/CL_JSON` → `(ui2)cl_json`）。
- 配置放在 `.abap.json`（gitignored）；凭证写入凭据存储（OS keychain 或 `~/.abap-cli/vault/` 加密 vault）；`SAP_*` 环境变量可在运行时覆盖连接信息或提供无配置的 `env` 连接（只读进程环境、不持久化，密码优先于凭据存储）。
- 所有新增 CLI 命令必须注册到 `src/abap_cli/registry/commands.ts`（`COMMAND_SPECS` + lazy load），并补 `wiki/commands/<cmd>.md` 与所属 skill 的 `metadata.commands`。
- 沿用既有命令模式：`export function register<Name>Command(program: Command)`。
- `abap/src/` 下的 ABAP 代码遵循 abap-file-format 文件命名约定。
- 内置 ICF 服务的内部类按普通全局类开发（`abap/src/zcl_abap_vibe_icf_*.clas.abap`）；`abap/deploy.json` 是唯一清单（`handler` / `merged` / `standalone`），`abap deploy` 在推送前把它们降级为 `lcl_*` 合并进 handler 的两个 include（SAP 上只装 3 个全局类）；`abap deploy --dev` 安装开发形态的全部全局类。发布形态的 definitions / implementations 是 deploy 生成的，不进仓库、不 pull 回 `abap/src`。

## 工作风格

- 倾向**重写**而非打补丁：不要叠加兼容层、deprecated 别名、wrapper；允许 breaking change。旧 extension 机制已整体移除，不要在没有新设计文档的情况下重新引入。
- 每次 breaking 必须：在 `CHANGELOG.md` 顶部（按既有 `## [Unreleased]` 格式）记录，并在 commit / PR 描述中写明迁移路径或影响面。
- 改动必须由 `test/` 覆盖；真实 SAP 端到端用例放 `tests/`（本地执行，不入库）。
- 开发流程细则（会话接续、分支/PR/commit 格式、verify 闸门、文档与 handoff 同步、依赖升级、真机门禁、交付自检）：需要时读取 `.agents/skills/repo-workflow/SKILL.md`（`.agents/` 为本地开发资产、不入库）；干净克隆以 `docs/development.md` 的 Delivery Workflow 一节为准。

## 验证

- `npm run verify` = build + 单元测试 + 集成测试（`test/unit`、`test/integration`）+ `docs:check` + skills 漂移检查；改命令后先 `npm run build && npm run docs:build`，生成物必须一起提交。
- pre-push hook 已配置在 `.githooks/`；首次克隆需执行 `bash scripts/setup-hooks.sh`。
- `check-skills-drift` 覆盖命令名 / SKILL 版本 / 脚本 spawn 参数 / ICF 版本 / 退役命令 / agent 版本 / README 版本；`docs:check` 覆盖生成物漂移、相对链接死链、wiki 命令页 frontmatter 与章节契约、以及 `--help` 选项 ⊆ `--schema` 契约。两者都不校验每句散文，别把绿灯当成文档全对。

## 可联调的环境

### 默认系统（S/4HANA，profile `test`）

- Profile: `test`（`abap profile list --json` 中 `current: true`）；连接参数见本地 profile 配置 / 凭据存储，不入库
- 工作目录: `tmp/s4h`（`.abap.json` → `{"system":"test"}`）
- 日常开发、真机回归、`abap deploy` 都以它为准；会话开始只检查默认系统是否可达：
  `(cd tmp/s4h && abap profile test test --json)`。
- 其他 profile 按需使用，默认 `test`。

### 备用：A4H（ECC）

- 当前不在线，且未配置 profile；只在验证 ECC 专属行为（TTYP/MSAG 的 ICF fallback、旧内核端点）时探测
  `nc -z -w 2 vhcala4hci 50000`，不作为每次会话的默认检查项；未验证的 A4H 项标 BLOCKED。

## Agent 上下文布局

- 仓库合约：根 `AGENTS.md`（本文件）。
- 本地技能：`.agents/skills/`（DSH 项目级技能根；启动只加载 name+description，正文按需）。当前含 `abap-style` / `abap-report-style` / `abap-testing` / `okf` / `repo-workflow` / `release`。
- 随包分发：`skills/`、`agents/abap-developer.agent.md`，由 `abap init --agent <agents|copilot|claude|cursor|generic>` 拷入用户项目。
- `.github/` 只承载 CI（`workflows/`、Dependabot）。本文件是仓库根目录的指令源；注意 coding agent 还会按目录加载子目录里的 `AGENTS.md` / `CLAUDE.md`（如 `tmp/repos/**` 的上游克隆），排查冲突指令时把这些也算上。

## 子任务与交接

- 长上下文任务可用 subagent / teammate 拆分，每个只处理一个子任务，完成后由主 agent 整合。
- 会话交接写在 `tmp/handoff/YYYYMMDD-HHMM-<status>-<topic>.md`，带状态（`plan` / `wip` / `done` / `blkd`），供下一个 session 直接接手。
- handoff 只保留最新 1–2 个 `wip` / `plan` 与 7 天内的 `done`，其余移到 `tmp/archive/`。
- 结论沉淀进 `wiki/design-decisions/`；`tmp/` 与 `tests/` 不入库。
