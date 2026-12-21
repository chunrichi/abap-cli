---
name: abap-cli-setup
description: abap-cli 接入、诊断与基础设施就绪 — 配置工作区（`abap init` / `profile`）、诊断环境（`abap doctor`）、由 SAP 系统返回实际连接身份（`abap whoami`，需已部署新版 ICF 服务）、管理传输请求（`abap transport`）、部署/探测自带 ICF 服务（`abap deploy` / `abap deploy status`）、查看 / 重置 SAP 会话存储（`abap session info` / `abap session reset`）、查阅 CLI ↔ TADIR 类型映射（`abap types`）、运行 MCP stdio 服务器让 Claude Desktop / Claude Code / Cursor 等宿主调用 abap-cli 工具（`abap mcp`，默认只读）、按项目阶段安装可选技能包（`abap pack list/add/remove/status`，离线），以及设置 profile 安全挡位/只读门禁（`profile add/set --tier dev|qa|prod`、`SAP_TIER`、`TIER_BLOCKED`）。use when asking how to connect to SAP / configure a workspace / add a system profile / diagnose the CLI environment / check which system, client and user the workspace is actually logged on as — reported by the SAP system itself, so it keeps working when SSO or other auth methods are added — / list / create / show / resolve / assign a transport request / install or upgrade the bundled ICF service / check whether the bundled ICF service is current / inspect or reset the SAP session store / debug a 400 "session timed out" auth error / what TADIR OBJECT a CLI type code maps to / connect an MCP client (Claude Desktop / Claude Code / Cursor) to abap-cli / pass SAP connection info or the password through environment variables (SAP_URL / SAP_USER / SAP_PASSWORD) instead of profile files / install optional non-development skill packs (project-ops / project-quality / project-pm / project-docs / project-consulting) with `abap pack` / mark a profile as qa or prod so writes or ABAP execution are blocked by the tier gate.
metadata:
  version: "2.9.0"
  scope: workspace-and-sap
  commands: [init, profile, doctor, whoami, transport, deploy, session, types, mcp, pack]
---

# abap-cli-setup — 接入、诊断与基础设施就绪

`workspace-and-sap` scope — 10 个命令管工作区配置、profile 凭证、本地诊断、系统侧连接身份确认、SAP 传输请求、ICF 服务部署、session 会话存储查看/重置、MCP stdio 服务器（`abap mcp`）与可选技能包（`abap pack`）。本 skill **不**管对象操作（拉 / 推 / 查 / 跑）—— 那走 `abap-cli-search` / `abap-cli-edit` / `abap-cli-data`。

## 接入前提

- agent skills 由 `abap init --agent <agents|copilot|claude|cursor|generic>` 安装（随 npm 包分发），无需手工拷贝。
- 1.0.0 只支持 basic auth（SAP 用户名 + 凭据存储中的密码：OS keychain，或无 keychain 的 Linux 自动用 `~/.abap-cli/vault/` 加密 vault；或运行时环境变量 `SAP_PASSWORD`）：依赖 OAuth（BTP ABAP Environment / trial）、SAML SSO 或 X.509 证书认证的系统无法连接。
- 无桌面 / 容器 / CI / 沙箱可用 `SAP_URL` + `SAP_USER` (+ `SAP_PASSWORD`，可选 `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` / `SAP_TIER`) 直接从环境变量取连接信息——不写 `systems.json` / `.abap.json` / 凭据存储；环境变量覆盖已绑定 profile 的同名字段，`SAP_PASSWORD` 优先于凭据存储并跳过它。

## 何时用

- 第一次使用 abap-cli，需要配置 SAP 系统
- 切换 SAP 系统或多系统切换
- 怀疑配置 / 连接 / 环境有问题，需要系统诊断
- 不确定当前工作区实际连的是哪个 SAP 系统 / 客户端 / 用户（切换 profile 或 CI 注入配置之后）→ `abap whoami`（身份由 SAP 系统返回，需已部署新版 ICF 服务；`abap deploy status` 报 `not_deployed` / `outdated` 时先 `abap deploy --yes`）
- 推送对象前缺传输请求，需要 `transport list` 查 + `transport create` 建
- 把现有对象绑到指定传输请求（`transport assign`）或查对象的请求归属（`transport resolve`）
- 第一次跑 `abap-cli-data` 的 `run` / `select` 之前，要部署 bundled ICF 服务
- 升级 CLI 后 ICF 服务版本过期（`deploy status` 报 `outdated`；`screens --detail --number` 需要 ICF 2.9.0 的 `/screen` 路由）
- 不想在测试/生产 profile 上误触发写或执行 → `abap profile set <name> --tier qa`（可测不可写）或 `--tier prod`（只读）；被拦截时报 `TIER_BLOCKED`（exit 7），`SAP_TIER` 可在进程环境临时覆盖
- 看到 `400 Session Timed Out` 想确认本地 cookie jar 是否有效 → `session info`
- 让 Claude Desktop / Claude Code / Cursor 等 MCP 宿主直接调用 abap-cli 工具 → `abap mcp --workspace <dir>`（默认只读；写 / 执行加 `--allow-write`；子进程继承 `SAP_*`，可在无 `.abap.json` 时用环境变量连接）
- 项目需要**非开发阶段**能力（上线运维 / 评审测试 / 文档交接 / 项目 PM / 顾问）→ `abap pack list` 看可用包，`abap pack add <id...> --agent <target>` 安装（详见 `skills/README.md` 的 Skill Pack 一节）
- 容器 / CI / 无 profile 环境想直接连接 → `SAP_URL=... SAP_USER=... SAP_PASSWORD=... abap whoami`（profile 显示 `env`；`profile show` 看 `envOverrides`；`abap profile test env` 分层探测；`doctor` 的 `env.connection` 只列变量名）
- debug `AUTH_ERROR` 报"400 而非 401"（其实是 SAP 端 cookie 过期被踢，已修复自动分类）

## 决策树

```
接入 / 基础设施就绪？
├── 首次接入？
│   ├── 容器 / CI / 无 profile 文件？→ 设 SAP_URL + SAP_USER + SAP_PASSWORD（不落盘）→ 直接进领域 skill；需要分层探测用 `abap profile test env`
│   ├── 是 → [scripts/diagnose.mjs](./scripts/diagnose.mjs) 一次性诊断
│   │         ├── doctor 报告 OK → 已配置？看连接
│   │         ├── doctor 报告 config 缺失 → abap init --url ... --username ...
│   │         ├── doctor 报告 TLS 失败 → 加 --insecure 或 --ca <pem>
│   │         └── doctor 报告 auth 失败 → abap profile test <name>
│   └── 否 → 缺传输请求？
│       ├── 是 → [scripts/resolve-transport.mjs](./scripts/resolve-transport.mjs) 自动建
│       └── 否 → ICF 服务状态？
│           ├── ICF 健康？→ 直接进 abap-cli-search / -edit / -data
│           ├── not_deployed / outdated → [scripts/deploy-if-outdated.mjs](./scripts/deploy-if-outdated.mjs) → 进对应领域 skill
│           └── unreachable (warning) → 不阻断；领域 skill 可能失败，再回这查
├── 领域 skill 跑类 / 查表 / 查码 报 WRAPPER_NOT_DEPLOYED？
│   └── → abap deploy --yes → 复跑
├── ICF 服务版本过期 (doctor 或 doctor/init 提示 outdated)？
│   └── → abap deploy --yes（升级）→ 重跑领域 skill
├── 要写 query TADIR 或理解 "CLI X 是 TADIR Y" 的映射？
│   └── → abap types [STRU] [--tadir-object]    # 纯本地；揭示 HTTP↔SICF、STRU↔TABL+INTTAB 等坑
├── 不确定当前实际连的是哪个系统 / 客户端 / 用户？
│   ├── ICF 服务 current？→ abap whoami    # 身份由 SAP 系统返回；打印 user / SID+client / 服务器信息
│   └── not_deployed / outdated → abap deploy --yes → abap whoami
├── 要装非开发技能包（上线运维 / 质量 / 文档 / PM / 顾问）？
│   └── → abap pack list → abap pack add <pack...> [--agent <target>] → abap pack status    # 纯离线；写入 .abap/packs.json
└── 要接入 MCP 宿主（Claude Desktop / Claude Code / Cursor）？
│   └── → abap mcp --workspace <dir> [--allow-write]    # stdio JSON-RPC；默认 12 个只读工具，19 个含 7 个写/执行
└── debug 400 "Session Timed Out" auth 错误？
    └── → abap session info [--profile <name>]    # 确认 cookie jar 状态；session jar 内容用 AES-256-GCM 加密（密钥在凭据存储）
```

## 错误恢复（本 skill 专属错误码）

| 错误 | 动作 |
|---|---|
| `CONFIG_ERROR` (exit 3) | 检查 `.abap.json` / `~/.abap-cli/systems.json` JSON 语法；重新 `abap init`；`error.details.env` 存在时按变量名修正或取消对应 `SAP_*`（`Invalid SAP_*` / `Incomplete environment connection`） |
| `TLS_ERROR` (exit 4) | `profile add <name> --insecure`（自签证书）或 `--ca <pem>` |
| `AUTH_ERROR` (exit 5) | `profile test <name>` 诊断；重写凭据存储中的密码（`profile set <name> --password '***'`） |
| `NO_TRANSPORT` (exit 7) | `transport list --open` 查 → 没有则 `transport create "..." --package $PKG` |
| `TRANSPORT_CREATE_FAILED` | 描述非空；用户须有 developer 权限 |
| `ACTIVATION_FAILED` (exit 7) | **仅 ICF 部署语境**：ICF handler 激活失败；走 `inspect <obj> --activation` 复检 → `activate --yes`（后两步跳 `abap-cli-edit`） |
| `SAP_ERROR` (exit 6) | `data.objects[]` 看哪个失败 |
| `ICF_CHECK_DEGRADED` | **双形态**：① 多数场景为 `meta.warnings` 条目（`deploy status` 探测 / `init` 信息性检查），不阻断；② `init` 的 ICF 探针若解析失败且不致命则降级为 warning，若致命则升级为 error（exit 7） | 看 `meta.warnings` 详情 / 跳过；致命时按 SAP_ERROR 处理 |
| `STEAMPUNK_ICF_MANUAL` (exit 7) | BTP / Steampunk 不允许 ICF 自动部署 | 走 GUI 手动部署 |
| `FORCE_BYPASSED` (exit 7) | `deploy --force` 跳过安全守卫 | 检查 `data.forced: true` 是否预期 |
| `ICF_OUTDATED_DEADLOCK` | `deploy status` 报 outdated 且 transport 持有新源（用户已导入但未 release） | 走 transport release 后重 deploy；当前 CLI 无 `transport release` 子命令 |
| `TIER_BLOCKED` (exit 7) | 当前 profile 的 `tier` 不允许该命令：`qa` 阻止写 SAP，`prod` 阻止写与执行（`run`/`run-report`/`test`/`project gate`） | 确需在该系统操作时显式放宽：`abap profile set <name> --tier dev`（execute 可用 `qa`）；只读命令与 `--schema` 不受限；`--dry-run` 预览按只读放行 |
| `USAGE` / `INVALID_ARGUMENT` | 看 `error.nextSteps` 或 `error.references` |

## 通用规则

1. **安全挡位先于 SAP 调用**：`tier` 由根 `preAction` 钩子检查；`qa` 禁止写、`prod` 只读且禁止执行 ABAP 代码（`run`/`run-report`/`test`/`project gate`）；本地命令与 `--schema` 始终允许。`tier` 是本地防误触护栏，不是 SAP 权限边界；`SAP_TIER` 覆盖存储 profile 的 tier，非法值报 `CONFIG_ERROR`。
2. **默认不加 `--json`**：读文本输出；失败时 stderr 首行是 `Error [<code>]: ...`（结构化错误码，不是自由文本），按下方错误表分支；脚本 / 管道需要字段时才加 `--json`
2. **密码走凭据存储或运行时环境**：`profile add/set` 写入（OS keychain 或 Linux 上的加密 file vault），**不**通过命令行传明文；容器 / CI 可用 `SAP_PASSWORD` 环境变量（只存在于进程环境、不落盘，优先于凭据存储）
3. **多系统用 profile**：每个系统一个 profile，切换用 `--profile <name>`
4. **`profile test` 退出码反映最差失败层**：TLS→4 / AUTH→5 / ADT-ICF→6
5. **跨 skill handoff**：`deploy` 修 `abap-cli-data` 的 `WRAPPER_NOT_DEPLOYED`；`transport create` 修 `abap-cli-edit` 的 `NO_TRANSPORT`
6. **MCP server 默认只读**：`abap mcp --workspace <dir>`（stdout 只走 JSON-RPC，工作区用绝对路径）；只有用户明确要写 / 执行时才加 `--allow-write`，工具结果中的 `isError` 文本保持 `Error [<CODE>]:` 契约

## references（按需加载）

- [references/commands-quick.md](./references/commands-quick.md) — 10 命令完整速查
- [references/errors.md](./references/errors.md) — 本 skill 错误码全表

## scripts / assets

- [scripts/diagnose.mjs](./scripts/diagnose.mjs) — 一次性跑 `doctor` + `profile test`（Node 22.23.4+ / 24.22.1+ 跨平台）
- [scripts/resolve-transport.mjs](./scripts/resolve-transport.mjs) — 自动 list → create → 输出新请求号
- [scripts/deploy-if-outdated.mjs](./scripts/deploy-if-outdated.mjs) — 仅在 ICF 服务版本过期时才部署
- [assets/.abap.json.template](./assets/.abap.json.template) — 工作区配置样板