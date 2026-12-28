# abap-cli

> **Vibe coding for ABAP.** 开发 ABAP 像写本地文件一样：从编辑器改代码，用 CLI 同步进 SAP，由 AI agent 编排整个闭环。

<p align="center">
  <a href="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml"><img alt="verify" src="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://nodejs.org"><img alt="Node.js 22.23.4+ 或 24.22.1+" src="https://img.shields.io/badge/node-22.23.4%2B%20%7C%2024.22.1%2B-brightgreen.svg"></a>
</p>

`abap-cli` 把 SAP 的 ADT REST API，连同 ADT 覆盖不到的那部分能力所需的捆绑 ABAP 服务，收敛成一条命令链：pull → 编辑 → check → push → run → 验证。每条命令都提供 `--schema` 契约，默认文本输出就能被 agent 直接读懂（失败行是 `Error [<CODE>]:`，退出码给出错误类别），脚本需要字段时再加 `--json`；npm 包还自带 skills 与 agent 定义，所以 AI agent 可以完全脱离 GUI 端到端驱动 SAP。

🌐 **项目主页**: [chunrichi.github.io/abap-cli](https://chunrichi.github.io/abap-cli/)

📖 **English version**: [README.md](README.md)

---

## 为什么选 abap-cli

改一行 ABAP 通常意味着：登录 SAP GUI、打开 SE80、找 transport、锁对象、改代码、激活、解锁。一个循环 5 分钟起步，任何一步失败都要重来。

`abap-cli` 把它压缩成两条命令：

```bash
abap pull ZCL_MY_CLASS                                  # 类 + 源码 part → src/
# 用你喜欢的编辑器改 src/zcl_my_class.clas.abap
abap push src/zcl_my_class.clas.abap --tr DEVK900001    # 锁 → 写 → 激活 → 解锁
```

每次失败都带稳定错误码——stderr 的 `Error [<CODE>]: ...` 行加上按类别区分的退出码——agent 可以不间断地跑同一个循环（`pull` → 编辑 → `check syntax` → `push` → `run` → 验证），并靠错误码而不是自然语言去恢复。

### 替代 GUI 里的往返操作

| 任务 | 以前 | 现在 |
|---|---|---|
| 用本地编辑器改代码 | SE80 | `abap pull` / `abap push` / `abap diff` |
| 不激活先做语法检查 | SE80 + 激活 | `abap check syntax` |
| 查表数据 | SE16N / SE16H | `abap select` |
| 查表字段 | SE11 | `abap fields` |
| 建类、程序、DDIC 对象、SICF 节点 | SE80 / SE11 / SICF | `abap create` |
| 管理传输请求 | SE01 / SE09 / SE10 | `abap transport` |
| 跑类或报表 | SE24 / SE38 + 调试器 | `abap run` / `abap run-report` |
| 看运行时 dump | ST22 | `abap dumps` |
| 解析事务码 | SE93 | `abap tcode` |
| 重构前查引用 | where-used 列表 | `abap where-used` |

### 不只是 ADT 的薄封装

如果你打算自己写脚本调 ADT REST API，`abap-cli` 已经替你补齐了这些部分：transport 自动解析、lock → write → activate 生命周期、abap-file-format 本地布局与 schema 校验、统一的 JSON / 退出码契约，以及一个承载 DDIC、表数据、报表、MIME、textpool 读取等标准 ADT API 不提供的端点的捆绑 ABAP 服务。底层 ADT 能力与 [`abap-adt-api`](https://www.npmjs.com/package/abap-adt-api) Node SDK 同源。

---

## 能做什么

- **就地在本地编辑**——`pull` 把对象拉成 abap-file-format 文件树，用编辑器改，`push` 写回（锁 → 写 → 激活 → 解锁）；写之前可以先 `check` 和 `diff`。
- **覆盖 52 种对象类型**——类、接口、程序、函数组；包；DDIC 表、结构、域、数据元素、数据库视图、搜索帮助、锁对象、编号范围对象；SICF 节点、事务码、XSLT 转换程序、SM59 HTTP 目标；UCON RFC service、UCON HTTP service 与 OAuth 2.0 client profile；表类型、消息类、CDS 视图及 CDS / RAP 配套对象；ATC 检查分类、检查与检查变式；CDS 技术对象、类型池、应用程序作业目录条目与模板、应用作业定义（SM36）；授权对象族（授权字段、授权对象类、授权组、SU22 授权缺省值分配、授权对象）；以及官方 AFF 对象（应用日志、更改文档、事件绑定、业务配置维护对象走标准 ADT 通道；BAdI 增强点 / 实现只读 pull）。其中 50 种支持 create、52 种支持 pull、48 种支持 push、50 种支持 delete；`DEVC` 支持 create / pull / delete（无 push），`SRVB` 仅元数据，`SAJC` / `SAJT` / `JOBD` 写入即激活，`SUCU` 只删除 `$` 前缀本地授权组，`ENHO` / `ENHS` 只读。
- **只读探查 SAP**——`search`、`inspect`、`where-used`、`tcode`、`list`、`dumps`、`fields`、`select`、`run-report` 都不改系统。
- **运行与验证**——`abap run` 执行类（classrun）或 PUBLIC STATIC 方法；`abap run-report` 返回列表输出；`abap select` 就是 SE16N 的等价物。
- **管理传输**——`transport list / create / show / resolve / assign`，`push` 时按对象自动解析。
- **交给 agent**——文本输出带 `Error [<CODE>]:` 行、退出码按类别稳定，脚本需要字段时有 `--json` / `--schema`，npm 包自带 skills 与 agent 上下文，用 `abap init --agent` 一键安装。

---

## 安装

要求：**Node.js 22 LTS** —— 22.23.4+（维护期）或 **Node.js 24 LTS** —— 24.22.1+（推荐）（见 [SECURITY.md](SECURITY.md)）；启用 **ADT 服务**的 SAP 系统；具备开发权限的用户（创建 / 修改 / 激活仓库对象）。

```bash
npm install -g abap-cli
abap --version
```

从源码构建：

```bash
git clone https://github.com/chunrichi/abap-cli.git
cd abap-cli
npm install
npm run build
node dist/index.js --help
```

---

## 快速开始

```bash
# 1. 保存连接 profile（密码写入凭据存储——OS keychain 或加密 vault——不落项目文件）
abap profile add DEV --url https://sap.example.com:44300 --client 100 --username DEVELOPER --password '***'

# 2. 把当前工作区绑定到该 profile
abap init --profile DEV --yes
abap doctor                       # 环境 + 配置诊断

# 3. 拉取、编辑、推送
abap pull ZCL_MY_CLASS
# 编辑 src/zcl_my_class.clas.abap
abap push src/zcl_my_class.clas.abap --tr DEVK900001

# 4. 没有打开的 transport？现建一个
abap transport create "Feature work" --yes
```

在终端里裸跑 `abap init` 会进入交互向导。

### 启用 DDIC、数据与运行时端点

源对象的 pull / push / check 只依赖 ADT。DDIC CRUD、SICF 节点与事务码操作、`select`、`fields`、`run-report`、`tcode`、`mime`、`run --method` 以及 `pull --remote` 走捆绑在 `/sap/abap_cli` 下的 ICF 服务。每个系统装一次即可：

```bash
abap deploy --yes      # 3 个全局类装进 $TMP —— 无需 transport
abap deploy status     # 确认 SAP 侧版本与当前 CLI 一致
```

如果要装进自己的包并走传输，加 `--package <pkg> --tr <request>`。

### 给 AI agent 装上下文

```bash
abap init --agent agents    # agents | copilot | claude | cursor | generic
```

把 6 个 skill 与 `abap-developer` agent 定义拷到对应 target 目录——vendor 中立的 `agents` 目标写 `.agents/`，厂商目标写 `.github/`、`.claude/`、`.cursor/`——`cursor` 目标额外写 `.cursor/rules/abap.mdc` 覆盖文件（`generic` 是 `agents` 的早期名称）。目录结构与路由表见 [skills/README.md](skills/README.md)。

---

## 工作原理

三层：TypeScript CLI、捆绑的 ABAP 服务、agent markdown。完整说明见 [docs/architecture.md](docs/architecture.md)。

```mermaid
graph LR
    A[Agent / 编辑器] -->|abap 命令（文本 / --json）| C[abap-cli<br/>TypeScript CLI]
    C -->|ADT REST API| S1[SAP ADT]
    C -->|JSON /sap/abap_cli| S2[捆绑 ICF 服务]
    C <-->|AFF 文件| F[src/]
```

- **ADT 通道**——源对象（CLAS / INTF / PROG / FUGR / CDS / RAP）走标准 ADT REST API：搜索、源码读写、加锁、语法检查、激活、传输、where-used。
- **ICF 通道**——DDIC 对象、SICF 节点与事务码、表数据、报表、MIME、远程版本拉取、无 ADT text-elements 端点时的 textpool 读取、运行时 wrapper，以及由系统返回的连接身份走捆绑 ABAP 服务，由 `abap deploy` 安装。端点包括 `/ddic/*`、`/http/*`、`/tran/*`、`/tcode/*`、`/data/*`、`/run/*`、`/mime/*`、`/textpool/*`、`/version-source*`、`/whoami` 与 `/_class-check*`。

发布形态只装 **3 个全局类**（handler + setup + 运行时 wrapper）；`abap deploy --dev` 装完整的 20 类开发形态供维护者使用。ICF 节点由 setup 类幂等创建，所以 `abap deploy` 可以安全重跑。

---

## 本地文件

本地产物遵循 SAP 的 **abap-file-format（AFF）** 扁平布局：每个产物直接平铺在 `src/` 下，文件名形如 `<name>.<type>[.<sub_type>][.<content_type>][.<language>].<ext>`。

```text
src/zcl_my_class.clas.json                # 元数据
src/zcl_my_class.clas.abap                # 主源码
src/zcl_my_class.clas.testclasses.abap    # include part
src/ztabl_demo.tabl.json                  # DDIC 表：元数据 + 定义 + settings
src/ztabl_demo.tabl.ddic
src/ztabl_demo.tabl.settings.json
src/(ui2)cl_json.clas.abap                # 命名空间对象 /UI2/CL_JSON
```

没有类型 / 对象子目录；命名空间对象用 AFF 括号 token（`/UI2/CL_JSON` → `(ui2)cl_json`）。`abap validate:aff <file-or-dir>` 按官方 schema 校验任意 AFF JSON。

---

## 命令速查

| 命令 | 干什么 |
|---|---|
| `abap init` | 把工作区绑定到 profile（写 `.abap.json`），设置默认 transport / 包 / 源目录，自省（`--show-config`）或清空字段，脚手架 agent 上下文（`--agent agents / copilot / claude / cursor / generic`） |
| `abap profile` | 管理全局连接 profile：`list` / `show` / `add` / `set` / `test` / `delete` / `export` / `import`；`--tier dev|qa|prod` 设置安全挡位（`qa` 阻断 SAP 写、`prod` 只读，在任何 SAP 调用前以 `TIER_BLOCKED` 拒绝被挡命令） |
| `abap doctor` | 诊断环境与配置（只读且不连 SAP——连通性用 `abap profile test`）；`--fix` 应用安全修复 |
| `abap session` | 查看当前 profile 的会话 cookie jar（`session info`） |
| `abap mcp` | MCP stdio 服务器（JSON-RPC 2.0）：向 Claude Desktop / Claude Code / Cursor 等宿主暴露 19 个精选工具（默认 12 个只读；`--allow-write` 启用写与执行；`--workspace` 指定工作区） |
| `abap pack` | 管理可选技能包（纯本地、离线）：`list` / `add <packs...> [--agent <target>]` / `remove` / `status`。把非开发阶段技能包（`project-ops`、`project-quality`、`project-pm`、`project-docs`、`project-consulting`）装到工作区 agent 目录并记录到 `.abap/packs.json` |
| `abap whoami` | 打印由 SAP 系统返回的连接身份——用户、系统 / 客户端，以及应用服务器 / 数据库 / OS / ABAP release；附带工作区 profile 与 endpoint，需要内置 ICF 服务 |
| `abap deploy` | 部署捆绑 ICF 服务（`status` 探测 SAP 侧已装版本；`--dev` 安装开发形态） |
| `abap transport` | `list`（`--open`）/ `create` / `show` / `resolve` / `assign` 传输请求 |
| `abap pull <object>` | 把对象、包或整个 transport 拉成本地 AFF 文件（`--type`、`--package`、`--tr`、`--remote`、`--textpool`、`--active`、`--dir`、`--overwrite`、`--include-tests`） |
| `abap push <files...>` | 把本地改动写回 SAP：锁 → 写 → 激活 → 解锁（`--tr`、`--all`、`--atomic`、`--check-only`、`--dry-run`、`--no-activate`、`--fail-fast`） |
| `abap check` | `syntax`（走 SAP）/ `content`（纯本地）/ `atc`（`--variant`、`--out`；finding 带 `documentationUri`），三者都支持 `--all`、`--changed`、`--strict` |
| `abap atc` | `doc <documentation-uri>`：按需读取一条 ATC finding 的 ADT 说明文档（URI 来自 `abap check atc`；纯文本输出，`--json` 返回 `{ uri, text }`） |
| `abap project` | `gate <object>`：确定性质量门禁——本地 content + SAP syntax + 可选 ATC（`--variant`）+ ABAP Unit（`--skip-unit`、`--strict`）；写 `.abap/reports/gate-<object>-<stamp>.{json,md}`；FAIL 退出码 7（`GATE_FAILED`），可选阶段跳过为 `PASS_WITH_GAPS` |
| `abap create <type> <name>` | 在 SAP 创建并激活对象（`--package`、`--description`、`--tr`、`--file`、`--template`、`--check-only`、`--audit`）；`--func <name>` 在已有函数组里加函数模块 |
| `abap create local <type> <name>` | 离线生成 AFF 草稿骨架，仅支持 CLAS / INTF / PROG / FUGR，不连 SAP |
| `abap activate <object>` | 激活对象的所有 inactive items（修复陈旧未激活） |
| `abap publish <object>` | 发布服务绑定（SRVB）的本地 OData endpoint |
| `abap unpublish <object>` | 取消发布服务绑定（SRVB）的本地 OData endpoint |
| `abap delete <object>` | 删除对象：锁 → 删除 → 解锁（`--type`、`--tr`、`--yes`） |
| `abap mime` | `create` / `delete`（`--recursive`）/ `push` MIME 仓库目录与文件 |
| `abap validate:aff` | 按官方 vendored schema 本地校验 AFF JSON 文件（`--wire <wire-dir>`） |
| `abap search <query>` | 按名称模式搜索对象（`--type`、`--package`、`--exact`、`--fuzzy`、`--page-all`） |
| `abap inspect <object>` | 只读对象元数据：`--structure`、`--includes`、`--locks`、`--package`、`--activation` |
| `abap where-used <object>` | 查对象直接引用，用于改动影响面评估（`--type`、`--ref-type`、`--package`、`--limit`） |
| `abap tcode <code>` | 事务码 → 入口程序与屏幕（TSTC → TSTCT） |
| `abap list` | 按包列对象（`--package` 必填；`--type`、`--limit`） |
| `abap dumps` | 列最近的 ST22 运行时 dump（`--limit`、`--user`） |
| `abap traces` | 只读 ABAP Profiler (SAT) 跟踪：列当前用户运行（`list` 或裸命令，`--user`）或 `show <id> --view statements|db|hitlist [--limit N] [--with-system-events]` 看聚合语句 / DB 访问 / 命中列表 |
| `abap screens <program>` | 列程序的 Dynpro 屏幕（D020S：号/类型/下一屏幕/组）与标题（D020T）（`--number`、`--language`、`--limit`）；`--detail --number <dynnr>` 额外经 ICF `/screen` 读取 D021S 字段与 D022S 流逻辑（需 2.9.0） |
| `abap analyze <file-or-object>` | 离线源码事实（带行号证据）：结构、表读写、调用、消息、AUTHORITY-CHECK、INCLUDE、选择参数（`--only`、`--type`、`--file`） |
| `abap diff [file]` | 本地 ↔ SAP 只读对比（`--all`、`--remote`、`--local-only`） |
| `abap status` | 看哪些对象与 SAP 有差异（`--remote-only`、`--local-only`、`--since`、`--all`） |
| `abap run <class>` | 通过 classrun 或 PUBLIC STATIC 方法执行类（`--method`、`--args`、`--timeout`、`--dry-run`） |
| `abap run-report <report>` | 执行已激活报表并返回列表输出（`--variant`、`--param NAME=VALUE`、`--format raw / tsv / csv`） |
| `abap test <object>` | 跑 ABAP Unit 单测，返回摘要与失败用例（`--type`、`--risk`、`--duration`、`--all`、`--strict`） |
| `abap select --table <name>` | 只读查表，SE16N 等价物（`--fields`、`--where`、`--limit`、`--offset`、`--order-by`、`--group-by`、`--count-only`、`--mask`/`--mask-mode`、`--sample`/`--seed`） |
| `abap fields <table>` | 从 DD03L 列表 / 视图字段，`--find` 反查（`--with-text`、`--as4local`、`--limit`） |
| `abap types` | 打印 CLI 类型 ↔ TADIR / DDIC 映射，纯本地（`<type>`、`--tadir-object`） |
| `abap report-stuck` | 在本地记录 agent 卡死报告用于 triage（`--goal`、`--tried`、`--where`） |

默认输出是紧凑文本：成功写 stdout，失败写 stderr，形如 `Error [<CODE>]: message` 后跟 `Try:` / `See:`——agent 直接读这行。`--json`（紧凑）与 `--pretty-json`（缩进）切换到机器信封；每个顶层命令还支持 `--schema`，在不连 SAP 的情况下以 JSON 返回参数、选项、允许值、示例与错误码；嵌套子命令（如 `create local`、`transport list`、`deploy status`）只提供 `--help`。

---

## 支持的对象类型

52 个类型码，按 ADT REST API 或捆绑 ICF 服务路由：源对象、包、DDIC 对象、SICF 节点、事务码、XSLT 转换、SM59 HTTP 目标、UCON RFC service（`SRFC`）、UCON HTTP service（`UCON_HTTP`）、OAuth 2.0 client profile（`OA2P`）、表类型、消息类、CDS 与 RAP 源对象、ATC 检查配置对象、CDS 技术对象、类型池、应用程序作业、应用作业定义（`JOBD`），授权对象族（`AUTH` / `SUSC` / `SUCU` / `SUSH` / `SUSO`），以及官方 AFF 对象（应用日志、更改凭证、事件绑定、业务配置维护对象走 ADT blueSource；增强点 / 增强实现通过 ICF 只读 pull）。50 种支持 `create`，52 种支持 `pull`，48 种支持 `push`，50 种支持 `delete`；`ENHO` / `ENHS` 只读（SAP 的 AFF handler 没有可用的写/删路径）。每个类型对应一组平铺在 `src/` 下的产物文件（多数为官方 AFF，`TTYP` / `VIEW` / `SHLP` / `JOBD` / `SM59` / `SRFC` / `OA2P` / `UCON_HTTP` / `AUTH` / `SUSC` / `SUCU` / `SUSO` 使用本地扩展 schema）。

完整类型 × 命令矩阵、产物文件集、通道路由与逐类型注意事项见 **[docs/supported.md](docs/supported.md)**；逐类型细节与真机证据见 [wiki/object-types.md](wiki/object-types.md)。

---

## 为 agent 设计

### 输出契约

```text
# 失败 — 写 stderr，非零退出码，stdout 保持为空
Error [NO_TRANSPORT]: No open transport request found for package ZDEV
  Try: abap transport create "Feature work" --yes / abap push ... --tr DEVK900001
```

```jsonc
// --json 成功 — 写 stdout，exit 0
{ "status": "success", "data": { /* ... */ } }

// --json 失败 — 写 stderr，非零退出码，stdout 保持为空
{ "status": "error", "error": { "code": "NO_TRANSPORT", "message": "...", "nextSteps": ["..."] } }
```

退出码稳定且与错误类别一一对应：`0` 成功、`1` 未知、`2` 用法、`3` 配置、`4` TLS、`5` 认证、`6` SAP、`7` 校验、`8` 未找到、`9` 锁定。另有保留区退出码：`64` 本版本不支持 DDLS、`65` 通道探测。`meta` 只在有 warning 时出现（`{ "warnings": [...] }`），`error.category` 只在它不同于 `error.code` 时出现。

### 命令自描述

```bash
abap select --schema    # 参数、选项、允许值、示例、错误码
```

agent 可以直接从二进制里发现整个命令面——不用查文档，也不用在 prompt 里猜。`--schema` 同时是[命令参考](docs/commands.md)的唯一生成来源。

### 随包分发的 skills 与 agent

npm 包内含 6 个 skill 和 1 个 agent 定义：

- **`abap-cli`**——路由 meta skill，把意图分发给领域 skill
- **`abap-cli-setup`** / **`abap-cli-search`** / **`abap-cli-edit`** / **`abap-cli-data`**——连接、元数据、写路径、数据与运行时
- **`abap-cli-performance`**——ABAP 性能 review 方法论
- **`abap-developer`**——编排上述 skill 的端到端 agent

上下文按需渐进加载（先 name + description，命中后再读正文），agent 只为用到的上下文付费。用 `abap init --agent` 安装；详见 [skills/README.md](skills/README.md) 与 [docs/agent-integration.md](docs/agent-integration.md)。

### MCP 服务器（`abap mcp`）

任何支持 MCP 的宿主都能把 abap-cli 当工具集接入——不用让 agent 自己 shell 调 `abap`：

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

默认只暴露 12 个只读工具（`abap_whoami`、`abap_search`、`abap_inspect`、`abap_pull`、`abap_status`、`abap_diff`、`abap_select`、`abap_fields`、`abap_check`、`abap_test`、`abap_where_used`、`abap_transport`）；写 / 执行工具（`abap_push`、`abap_create`、`abap_delete`、`abap_activate`、`abap_run`、`abap_run_report`、`abap_transport_write`）需加 `--allow-write`。每次工具调用在 workspace 里运行同一个 CLI，结果直接复用默认文本输出与 `Error [<CODE>]:` 错误行；协议面与工具清单见 [wiki/commands/mcp.md](wiki/commands/mcp.md)。

---

## 安全与凭证

- **只支持 basic 认证。** SAP 密码住在凭据存储——当系统 keychain 真正可用（`security` / `cmdkey.exe` / 可达的 `secret-tool`）时用原生后端，否则自动回退到 `~/.abap-cli/vault/` 下的 AES-256-GCM 加密文件 vault（0600，无原生依赖；无头 Linux 服务器默认走它）——按 profile 名索引；`keytar` 只能通过 `ABAP_CLI_KEYCHAIN_BACKEND=keytar` 显式启用。它不会出现在 `.abap.json`、`.env` 或日志里；只有显式 `abap profile export --with-passwords` 会输出它。容器 / CI / agent 宿主也可以通过进程环境提供连接信息（`SAP_URL` / `SAP_USER` / `SAP_PASSWORD`，以及 `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` / `SAP_TIER`）——仅运行时有效、不落盘；`SAP_PASSWORD` 优先于凭据存储并完全跳过它；`SAP_TIER` 覆盖安全挡位（`dev`/`qa`/`prod`）。详见 [docs/configuration.md](docs/configuration.md#environment-provided-connections-sap_)。
- **仅元数据类命令惰性解析凭证**（`--help`、`types`、`init --show-config`）；密码路径（`profile add / set / show / delete / export`、`init --test-*`）会访问凭据存储。可用 `ABAP_CLI_KEYCHAIN_BACKEND=file`（加密 vault）、`native`、`keytar`、`none`、`fixture` 强制后端。环境变量的值不会被输出（`profile show` 只列覆盖变量名，`doctor` 的 `env.connection` 只列变量名）。
- **TLS 信任**按 profile 管理：`--ca` 导入 PEM CA；`--insecure` 仅供开发期跳过校验。
- `.abap.json` 与 `.env` 均在 `.gitignore` 中。`abap profile export` 只有在加 `--with-passwords` 时才导出密码，该输出需按密钥对待。

漏洞报告流程见 [SECURITY.md](SECURITY.md)。

---

## 已知限制

- 仅 basic 认证：不支持 X.509 客户端证书、浏览器 SSO、OAuth password grant 与 Kerberos。
- DDIC、表数据 / 报表类命令以及 `run --method` 需要先 `abap deploy` 一次；较旧的 ECC 版本 ADT 端点更少（CDS 会以 `DDLS_NOT_SUPPORTED_ON_ECC` 拒绝）。
- 当 ADT 没有非交互式 text-elements 写端点时，textpool 写入不可用（`TEXTPOOL_WRITE_UNSUPPORTED`）。
- SM59 只覆盖 HTTP 目标（`RFCTYPE='G'`）；其他 SM59 目标类型不在范围内（UCON HTTP service 由独立类型 `UCON_HTTP` 覆盖）。本地文档只建模 target host / port / protocol / path prefix / description——高级 SM59 选项（登录数据、代理、SSL 证书、HTTP version / timeout 等）不由 CLI 编辑；对 SAP 自带目标执行 push 会丢掉维护 API 不认识的 legacy option 代码。目标是 client-independent 系统表 `RFCDES` 的条目，没有 package、也无法记录到传输请求——`create` / `push` / `delete` 显式拒绝 `--package` / `--tr`，不会静默忽略。
- `SRFC` 覆盖 UCON RFC service（function module / scope / 默认 UCON profile / 短文本），`OA2P` 覆盖 OAuth 2.0 client profile（service provider type / scopes / no-authority-check 标志）。两者都是 TADIR 对象：`--package` / `--tr` 适用；`SRFC` 的运行时缓存刷新、`OA2P` 的 OAuth 2.0 client 分配等生命周期操作仍在 UCONCOCKPIT / OA2C_CONFIG 中完成。`SRFC` 短文本是单语言的（按会话语言读写），UCON communication assembly / RFC profile 不在建模范围内。
- 目前不支持：增强（ENHO）、SAPscript / Smart Forms、Web Dynpro、BAdI、IDoc / workflow。诚实的覆盖快照见 [wiki/coverage-matrix.md](wiki/coverage-matrix.md)。

---

## 文档

- [docs/getting-started.md](docs/getting-started.md)——安装、首次配置、端到端流程
- [docs/configuration.md](docs/configuration.md)——profile、`.abap.json`、凭证、环境变量
- [docs/commands.md](docs/commands.md)——生成的命令与参数参考
- [docs/supported.md](docs/supported.md)——支持的对象类型、产物文件集、通道路由与逐类型注意事项
- [docs/agent-integration.md](docs/agent-integration.md)——输出契约（文本 + `--json` 信封）、错误码、agent 循环
- [docs/architecture.md](docs/architecture.md)——三层架构与捆绑 ICF 服务
- [docs/development.md](docs/development.md)——构建、测试、发布、新增命令
- [wiki/index.md](wiki/index.md)——知识库：对象类型、覆盖率矩阵、设计决策
- [CHANGELOG.md](CHANGELOG.md)——版本历史与迁移说明

## 贡献

一个 PR 一个交付单元，Conventional Commits，合并前 `npm run verify` 全绿——详见 [CONTRIBUTING.md](CONTRIBUTING.md)。问题与讨论走 [GitHub Issues](https://github.com/chunrichi/abap-cli/issues)：agent 可用 GitHub MCP 的建 issue 工具或 `gh issue create` 直接提交，没有 GitHub 访问能力时把预填 issue URL 交给用户。

## License

MIT——见 [LICENSE](LICENSE)。
