---
type: command
title: abap mcp
description: "以 MCP（Model Context Protocol）stdio 服务器把 abap-cli 的工具目录暴露给 Claude Desktop / Claude Code / Cursor 等 AI agent 宿主；默认只读，--allow-write 启用写与执行工具。"
tags: [abap-cli, command, mcp, local, agent, stdio, design-decision]
created at: 2026-12-15 21:30:00
changed at: 2026-12-15 21:30:00
---

# abap mcp

`abap mcp` 在标准输入 / 输出上运行一个 **MCP（Model Context Protocol）stdio 服务器**：按换行分隔的 JSON-RPC 2.0 与 MCP 宿主通信，把收录的 abap-cli 工具暴露给 agent。它是 CLI 的**协议适配层**——每个 `tools/call` 都按 workspace 目录启动一次真实的 `abap` 子进程，工具结果就是 CLI 的默认文本输出（失败时是 `Error [<CODE>]: ...` 行并带 `isError: true`），因此输出契约与手工运行 CLI 完全一致。

默认目录只含 **12 个只读工具**；启动时加 `--allow-write` 才暴露另外 **7 个写 / 执行工具**。`stdout` 只写 JSON-RPC 响应，不打印日志或子进程输出。

## Usage

```bash
abap mcp [--workspace <dir>] [--allow-write] [--json]
abap mcp --schema --json
```

## Options

- `--workspace <dir>`: 工作区目录（含 `.abap.json`）；每个工具调用都在该目录下运行 CLI（默认当前目录）。目录不存在时启动失败（`INVALID_ARGUMENT`，exit 2）。
- `--allow-write`: 暴露写 / 执行工具（`abap_push` / `abap_create` / `abap_delete` / `abap_activate` / `abap_run` / `abap_run_report` / `abap_transport_write`）。不传时工具目录保持只读，调用写工具会得到 JSON-RPC `-32602`。
- `--schema`: 打印命令参数 schema 并退出，不启动服务器、不连 SAP。
- `--json` / `--pretty-json`: 全局输出模式，仅影响 `--schema` 与启动期错误；MCP 协议消息始终是紧凑 JSON-RPC。

## 前置条件

- 工作区已用 `abap init` 绑定 profile（`.abap.json`），profile 凭证在凭据存储中（OS keychain 或 `~/.abap-cli/vault/` 加密 vault）；或在宿主配置里给 MCP 服务器进程设置 `SAP_URL` / `SAP_USER` / `SAP_PASSWORD`（可选 `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA`），子进程继承环境即可在无 `.abap.json` / `systems.json` / 凭据存储的情况下连接（profile 报 `env`）。服务器本身不要求 `.abap.json` 存在才能启动，但工具调用会在既无配置也无环境连接时于子进程里报 `CONFIG_ERROR`。
- 依赖内置 ICF 服务的工具（`abap_whoami`、`abap_select`、`abap_fields`、`abap_create` 的 DDIC 类型、`abap_run` 的 `--method` 等）要求目标系统执行过 `abap deploy --yes`。
- 宿主需要能启动 `abap`（`npm install -g abap-cli` 后）或使用 `node /path/to/abap-cli/dist/index.js` 等价命令。

## 工具目录

只读（默认暴露，12 个）：

| 工具 | 对应 CLI | 用途 |
|---|---|---|
| `abap_whoami` | `whoami` | 系统侧连接身份与 ABAP release |
| `abap_search` | `search` | 按名称模式 / 类型 / 包搜索对象 |
| `abap_inspect` | `inspect` | 结构 / include / 锁 / 包 / 激活状态 / 版本 / 符号 |
| `abap_pull` | `pull` | 拉取对象、包或传输到本地 AFF 文件（写本地，不改 SAP） |
| `abap_status` | `status` | 本地 ↔ SAP 差异概览 |
| `abap_diff` | `diff` | 文件 / 工作区级差异 |
| `abap_select` | `select` | 表数据只读查询（SE16N 等价物） |
| `abap_fields` | `fields` | 表 / 视图字段与反查 |
| `abap_check` | `check syntax\|content\|atc` | 语法 / 本地内容 / ATC 校验 |
| `abap_test` | `test` | 运行 ABAP Unit |
| `abap_where_used` | `where-used` | 直接引用查询 |
| `abap_transport` | `transport list\|show\|resolve\|check` | 只读传输请求查询 |

写 / 执行（需 `--allow-write`，7 个）：

| 工具 | 对应 CLI | 用途 |
|---|---|---|
| `abap_push` | `push` | 锁 → 写 → 语法检查 → 激活 → 解锁 |
| `abap_create` | `create` | 创建并激活对象（file-backed 类型传 `file`） |
| `abap_delete` | `delete` | 删除对象（自动带 `--yes`，破坏性） |
| `abap_activate` | `activate` | 激活对象所有 inactive items |
| `abap_run` | `run` | 执行类或 PUBLIC STATIC 方法 |
| `abap_run_report` | `run-report` | 执行已激活报表 |
| `abap_transport_write` | `transport create\|assign\|release` | 创建 / 分配 / 释放传输请求 |

每个工具的完整参数 schema、描述与 `annotations`（`readOnlyHint` / `destructiveHint`）通过 MCP `tools/list` 获取。

## MCP 协议面

- 支持方法：`initialize`、`ping`、`tools/list`、`tools/call`；通知 `notifications/initialized`、`notifications/cancelled`。
- 协议版本协商：支持 `2025-11-25` / `2025-06-18` / `2025-03-26` / `2024-11-05`，客户端请求未知版本时回退到最新支持版本。
- 错误分层：解析错误 `-32700`、非法请求 `-32600`、未知方法 `-32601`、未知 / 被禁用工具与参数校验失败 `-32602`；子进程非零退出属于工具执行错误，以 `result.isError: true` + 文本返回，不抛协议错误。
- 工具调用在服务器内**串行执行**（避免并发共享 SAP session store）；`notifications/cancelled` 会终止正在运行的子进程并将排队中的调用直接标记为已取消。
- 不声明 resources / prompts / sampling；客户端断开 stdin 后服务器等待进行中的调用完成并退出。

## 客户端配置

Claude Desktop / Cursor / 通用 MCP 宿主（`mcpServers`）：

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

Claude Code：

```bash
claude mcp add abap-cli -- abap mcp --workspace /path/to/your/abap-workspace
```

需要写 / 执行工具时在 `args` 里加 `"--allow-write"`（或在 `claude mcp add` 命令末尾追加）。

## Examples

```bash
# 只读 MCP server（宿主配置里的标准命令）
abap mcp --workspace ~/projects/zdev

# 启用写 / 执行工具
abap mcp --workspace ~/projects/zdev --allow-write

# 自省参数 schema
abap mcp --schema --json
```

手工用管道调试协议：

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | abap mcp --workspace ~/projects/zdev
```

## Expected Output

`initialize` 的响应（单行 JSON-RPC）：

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"abap-cli","version":"2.8.0-alpha.0"},"instructions":"ABAP development tools backed by the abap-cli CLI, running in the workspace directory. ..."}}
```

`tools/call` 的成功与失败结果：

```json
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"ID          STATUS\n0000000001  Y\n1 row(s)"}]}}
{"jsonrpc":"2.0","id":4,"result":{"content":[{"type":"text","text":"Error [CONFIG_ERROR]: System profile 'dev' not found.\n  Try: ..."}],"isError":true}}
```

启动期工作区不存在（非 MCP 协议响应，而是普通 CLI 错误契约）：

```text
Error [INVALID_ARGUMENT]: Workspace directory not found: /path/missing
  Try: Pass an existing directory with .abap.json, e.g. --workspace /path/to/workspace
```

## 关键错误码

| 错误码 | 类别 / exit | 触发场景 | 恢复 |
|---|---|---|---|
| `INVALID_ARGUMENT` | USAGE / 2 | `--workspace` 不是已存在目录 | 传入含 `.abap.json` 的目录 |
| `CONFIG_ERROR` | CONFIG / 3 | 工具调用时子进程找不到 `.abap.json` / profile | 在 workspace 先 `abap init` / `profile add` |
| `AUTH_ERROR` | AUTH / 5 | 工具调用时 SAP 认证失败 | `abap profile test <name>` / 更新凭据存储中的密码 |
| MCP `-32602` | 协议错误 | 未知工具、只读模式调用写工具、参数缺失/类型错误/语义冲突 | 按 `tools/list` schema 修正；写工具需以 `--allow-write` 重启服务器 |

工具子进程的其余错误码（`SYNTAX_ERROR`、`NO_TRANSPORT`、`LOCK_FAILED` 等）原样出现在 `isError` 文本的 `Error [<CODE>]:` 行里，与 CLI 一致。

## 真机证据

- 本地验证：`test/integration/mcp-stdio.test.ts` 以真实 `dist/index.js mcp` 进程 + mock ADT 验证了握手、`tools/list` 只读过滤、`tools/call abap_select` 返回人类表格输出、CLI 失败透传为 `isError`、非法 JSON 的 `-32700`、`--allow-write` 暴露写工具。
- 真机验证（S/4HANA ABAP 757，profile `test`）：stdio 下只读工具 `abap_whoami` / `abap_search` / `abap_fields` / `abap_select` 返回真实系统结果；`--allow-write` 下 `abap_push`（textpool 文件 → activated）与 `abap_run_report` 成功执行。真机证据在 `tests/261217001-realsap-pending/`（本地，不入库）。
- 尚未在 Claude Desktop / Claude Code / Cursor 实机宿主中做端到端连接验证。
- 已知噪声：子进程 stderr 有告警时（如本机 Node 22 针对 IP 地址的 TLS `DEP0123` DeprecationWarning）会附加在 tool result 文本末尾。

# More

## gotcha

- **不要用 `--json` 包 MCP**：`abap mcp` 的 stdout 只能有 JSON-RPC 行；CLI 子进程的输出被捕获进 tool result，不会泄漏到协议流。
- **`--workspace` 决定一切相对路径**：`abap_pull` 的 `src/`、`abap_push` 的 `files`、`abap_check` 的 `files` 都相对该目录解析；MCP 宿主的 default cwd 往往是用户主目录，建议总是显式传 `--workspace`。
- **`abap_pull` 在只读目录里也会写本地文件**：它不修改 SAP，但会在 workspace 生成 AFF 文件；其 `annotations.readOnlyHint` 为 `false`。
- **写 / 执行工具有副作用**：`abap_push` / `abap_create` / `abap_delete` / `abap_run` 等需显式 `--allow-write`；工具描述与 `annotations` 已标注，宿主侧仍应保留人工确认。
- **调用是串行的**：并发的 MCP 工具请求会在服务器内排队，避免共享 session store 竞争；长任务可用 MCP 取消通知终止当前子进程。

# references

- 实现：`src/abap_cli/commands/mcp.ts`、`src/abap_cli/mcp/{server,runner,tools}.ts`
- 设计决策：[019-mcp-stdio-server](../design-decisions/019-mcp-stdio-server.md)
- 生成参数表：[docs/commands.md](../../docs/commands.md)；agent 集成：[docs/agent-integration.md](../../docs/agent-integration.md)
- 所属 skill：[skills/abap-cli-setup/SKILL.md](../../skills/abap-cli-setup/SKILL.md)
