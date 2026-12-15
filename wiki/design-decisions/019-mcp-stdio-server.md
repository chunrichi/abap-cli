---
type: reference
title: MCP stdio 门面：协议适配 CLI，默认只读
description: 为什么 abap mcp 采用 stdio JSON-RPC 薄适配 + 子进程调用 CLI、精选 19 个工具与 --allow-write 门控；被否决方案与当前代价
tags: [abap-cli, mcp, agent, stdio, design-decision]
created at: 2026-12-15 21:30:00
changed at: 2026-12-15 21:30:00
---

# MCP stdio 门面：协议适配 CLI，默认只读

## 决策

用 `abap mcp` 提供一个 **MCP（Model Context Protocol）stdio 服务器**作为 CLI 的协议门面：

1. **传输**：仅 stdio，换行分隔的 JSON-RPC 2.0（MCP stdio transport）；不启 HTTP 端口，stdout 只写协议消息。
2. **薄适配**：每个 `tools/call` 都在 `--workspace` 目录下启动一次真实的 `abap` 子进程并捕获输出；工具结果是 CLI 的默认文本输出，失败是 `Error [<CODE>]: ...` 文本并带 `result.isError: true`。不复制业务流程、不绕过 CLI 契约。
3. **精选目录**：19 个手写工具（12 个只读 + 7 个写 / 执行），而不是为 33 个命令 / 52 个类型自动生成工具或选项；每个工具有 JSON Schema、简洁描述与 `readOnlyHint` / `destructiveHint` annotations。
4. **默认只读**：只读工具默认可见；写 / 执行工具（push / create / delete / activate / run / run-report / transport 写操作）必须启动时加 `--allow-write` 才列出并允许调用。
5. **协议层自实现**：只实现 `initialize` / `ping` / `tools/list` / `tools/call` 与初始化 / 取消通知，不引入 MCP SDK 依赖。
6. **串行执行 + 取消**：服务器内工具调用排队串行执行（共享 SAP session store 的并发安全），`notifications/cancelled` 终止活动子进程；关闭 stdin 后等待在途调用完成再退出。

## 上下文

- 官方 SAP ADT for VS Code 1.2 / Eclipse ADT 3.62 已内置 ADT MCP Server（Streamable HTTP, localhost, bearer token, 34 个工具），社区也有大量 ABAP MCP 实现。它们的覆盖集中在 ADT 源对象读写；abap-cli 的差异在 **CLI-first（无 IDE / JVM）+ 内置 ICF 通道**（DDIC / 授权族 / UCON / SM59 / JOBD / 表数据 / 报表 / 运行时）。
- 不少 agent 宿主（Claude Desktop / Cursor 等）只通过 MCP 接工具，不会让 agent 自己 shell 调 `abap`；一个轻量 MCP 入口能把这些宿主接到已经存在的 CLI 能力上，而不必另建 SAP 客户端。
- 既有设计决策 [018](018-agent-text-output.md) 把 agent 契约定为「默认读文本 + `Error [<CODE>]:` 错误行」；MCP 的 tool result 正是 agent 读的文本，复用同一套输出可以避免出现第二份 agent 契约。
- 仓库合约要求 token 经济：自动生成 33 个命令 + 几十个选项会显著膨胀 `tools/list`；手工目录能压到约 11 KB（只读模式）并让描述聚焦高频闭环。

## 被否决方案

- **引入 @modelcontextprotocol/sdk**：协议面只需要四个方法与两种通知，自实现约 250 行且无新依赖；SDK 的流式 HTTP / resources / prompts 能力当前用不到，增加安装面与版本跟随成本。
- **在 MCP 进程内直接 import flows 调用**：需要改造每个 flow / 命令的打印与全局状态，还会让长驻进程持有配置缓存、session 与异常状态；子进程复用现有 CLI 契约且崩溃隔离，冷启动成本可接受。
- **Streamable HTTP 服务器**：需要端口、Host 白名单、Bearer token、会话管理等安全面；stdio 由宿主进程直接拉起，无监听端口，攻击面最小。
- **为每个 CLI 命令 / 每个对象类型生成工具**：工具数爆炸、描述与选项占用上下文，且许多命令的语义并不适合作为独立工具；复杂操作仍可通过 `abap_pull` + `abap_push` + `abap_check` 闭环。
- **默认暴露写工具、用描述提醒谨慎**：MCP 宿主常按 `readOnlyHint` 自动批准只读工具；默认只读能让「探索 / 阅读」无需确认，写操作显式 opt-in。
- **把 MCP 当作独立产品（自带 SAP 客户端）**：与 CLI / ICF 双份实现、双份契约，违背三层架构与薄客户端原则。

## 当前代价

- 每次工具调用多一次 Node 子进程启动（约 100–500ms）；会话复用依赖 CLI 现有 cookie jar，不是长连接。
- `tools/list` 只读模式约 10.5 KB，`--allow-write` 约 16.5 KB（19 个工具仍是一笔上下文成本）；后续可用 `--tools` 过滤或进一步精简描述。
- 协议层自实现没有 Streamable HTTP / resources / prompts / sampling / 进度通知 / 日志级别；客户端若要求这些能力不满足。
- 工具目录是手工维护的第二份清单：新增命令不会自动出现在 MCP 中；`test/unit/mcp-tools.test.ts` 与 `test/unit/mcp-server.test.ts` 锁住目录、schema 与 argv 映射。
- 工具调用串行，长任务排队；取消依赖宿主发送 `notifications/cancelled`。
- 目前只在 mock ADT 集成测试中验证工具调用；`--allow-write` 的真实 SAP 写路径与真实 MCP 宿主（Claude Desktop / Claude Code / Cursor）端到端尚未实机验证。
- 工具调用错误分两类：协议层 `-32602`（未知 / 禁用工具、参数校验）与工具层 `isError: true`（CLI 非零退出）；宿主需按 MCP 规范分别呈现。

## 后果

- 任何 MCP 宿主都能把 abap-cli 作为工具接入；工具结果与 CLI 文本输出、错误码、退出码语义保持一致。
- 新能力先做 CLI 命令，再决定是否收录为 MCP 工具；MCP 不反向驱动业务层复杂化。
- 只读 / 写门控成为 MCP 层的安全边界；真实写路径和宿主兼容性验证是后续独立工作。

# references

- 命令页：[wiki/commands/mcp.md](../commands/mcp.md)
- 输出契约：[018-agent-text-output.md](018-agent-text-output.md)
- 三层架构：[001-3layer-architecture.md](001-3layer-architecture.md)
- 实现：`src/abap_cli/commands/mcp.ts`、`src/abap_cli/mcp/{server,runner,tools}.ts`
