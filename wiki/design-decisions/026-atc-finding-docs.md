---
type: reference
title: ATC finding 文档按需读取（documentationUri + atc doc）
description: abap check atc 的 issue 只带 worklist link 的 documentationUri，不抓文档正文；新增只读 abap atc doc <uri> 一次取一条 ADT 文档并转成纯文本
tags: [abap-cli, design-decisions, atc, documentation, check, agent-output]
created at: 2026-12-28 21:20:00
changed at: 2026-12-28 22:05:00
---

# 026 — ATC finding 文档按需读取（documentationUri + atc doc）

## 决策

1. `abap check atc` 的每条 finding 只在 `CheckIssue` 上附带 `documentationUri`（worklist `finding.link.href` 原文，约百字符）；不发起额外请求、不内联正文、不提供 `--docs`。没有 link 的 finding 不带该字段。文本模式在 issue 下打印 `Documentation: <uri>`。
2. 新增只读命令 `abap atc doc <documentation-uri>`：用 URI 调 `AdtClientWrapper.atcDocumentation` 取回 HTML 片段，在本地转成纯文本（标题保留 `#`、列表为 `-`、段落保留、实体解码），默认直接打印正文，`--json` 返回 `{ uri, text }`。一次只请求一条，不重跑 ATC，不批量拉其它 finding。
3. URI 必须在 `/sap/bc/adt/documentation/atc/` 前缀下且不含空白、`..`、`//`；不合格在任何 SAP 调用前以 `INVALID_ARGUMENT`（exit 2）拒绝。文档页缺失（HTTP 404 或 SAP 的 HTTP 200 哨兵 `<p>No documentation available.</p>`）→ `NOT_FOUND`（exit 8）；空文档 → `SAP_ERROR`（exit 6）。
4. MCP `abap_check` 不接收 `docs`；MCP 目录保持 19 个精选工具，本次不新增工具（新命令的 MCP 入口留待需要时再评估）。

## 上下文

- 2026-12-28 真机（S/4HANA profile `test`）确认 worklist 的每条 finding 都带 `link`（`rel=http://www.sap.com/adt/relations/documentation`，`type=text/html`）；`atcDocumentation` 对有效 finding 返回 4–6 KB HTML 片段（含 Check Class / Message Code、Details of Analysis、Description / Notes）；未知 itemid 返回 HTTP 200 `<p>No documentation available.</p>`。
- 初版实现是 `check atc --docs`：一次把当次所有 finding 的文档都抓回来并内联到 issue。真机 5 条 finding 就返回约 21K 字符（约 5–6K tokens），且没有选择粒度；finding 多时 token 成本不可接受，所以改为 URI + 按需命令。
- 默认输出是 agent 主路径：URI 每条约百字符，足以让 agent 决定要不要读哪条文档；正文只在显式调用 `atc doc` 时产生。

## 被否决方案

- **`check atc --docs` 全量内联**：opt-in 但仍是 all-or-nothing，一次可能返回几万字符；改为两步按需。
- **默认自动抓取文档**：额外 SAP 请求与 token 成本不可控。
- **按 `checkId` / `messageId` 查文档**：文档页是 finding 级的（含行号、对象引用），且 `checkId` 是 GUID 不是实现类名；必须用 worklist 里的 finding link。
- **只靠 `check atc --out` 原始 worklist**：原始 JSON 里有 link，但 agent 需要自己解析 JSON 并请求 ADT；产品化后加 `atc doc` 与文本转换。
- **`atc doc` 接受任意 URI 或完整 URL**：避免把带 SAP 认证的请求发往任意地址，也避免误把别的 ADT 资源当文档读；只接受 ATD 文档 URI 前缀。

## 当前代价

- 需要两步：先 `check atc` 拿到 `documentationUri`，再 `atc doc <uri>`；每 issue 多约 100 字符 URI。
- ATC 结果页可能过期：`NOT_FOUND` 时需重跑 `check atc` 拿新 URI（错误 `nextSteps` 已提示）。
- 无跨命令缓存；每次 `atc doc` 一次 ADT GET。
- HTML 转纯文本是有损的（链接 URL、复杂表格样式不保留）。

## 后果

- 默认 `CheckIssue` 仍是 5 个字段加可选 `documentationUri`，`check atc` 不再产生文档请求/warning；finding 多时输出只增加线性的小 URI。
- agent 可按需只读当前要修的那条 finding 文档，token 可控；也便于人工复制 URI 查看。
- 真机验证：2026-12-28 profile `test` 临时类 7 条 finding；第一条 URI 的 `atc doc --json` 返回 5598 字符纯文本；未知 itemid 映射 `NOT_FOUND`（exit 8），外部 URL 被 `INVALID_ARGUMENT`（exit 2）拒绝；临时类与本地文件已删除。

# references

- 实现: `src/abap_cli/flows/core/atc.ts`、`src/abap_cli/commands/atc.ts`、`src/abap_cli/clients/adt-client.ts`、`src/abap_cli/output/issues.ts`
- 命令页: [abap check](../commands/check.md)、[abap atc](../commands/atc.md)
