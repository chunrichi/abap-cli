---
type: reference
title: ATC finding 文档按需附带（check atc --docs）
description: check atc --docs 通过 finding 的 ADT worklist link 取回 HTML 文档并转成纯文本，挂在 CheckIssue.documentation；默认不取，失败只发警告
tags: [abap-cli, design-decisions, atc, documentation, check, agent-output]
created at: 2026-12-28 21:20:00
changed at: 2026-12-28 21:20:00
---

# 026 — ATC finding 文档按需附带（check atc --docs）

## 决策

1. `abap check atc ... --docs` 为每条 finding 取回 ADT 文档页（worklist `finding.link.href` → `GET /sap/bc/adt/documentation/atc/documents/...`，复用 `abap-adt-api` 的 `atcDocumentation(docUri)`），挂到该 issue 的可选 `documentation: { uri, text }`。
2. HTML 片段在 CLI 本地转成纯文本：标题保留 `#` 级别、列表为 `-`、段落与换行保留，标签/脚本/样式/注释丢弃，常见 HTML 实体解码。
3. 默认不取文档；没有 link 的 finding 不附；同一 URI 每次检查只请求一次；拉取失败或空文档只记 `ATC_DOC_UNAVAILABLE` warning，finding 与退出码不变。
4. 文本输出在 issue 下缩进显示 `Documentation (<uri>):` 与文档文本；JSON / 错误信封的 issue 结构一致（`error.details.issues` 也带 `documentation`）。

## 上下文

- 真机验证（S/4HANA profile `test`）：worklist 的每条 finding 都带 `link`（`rel=http://www.sap.com/adt/relations/documentation`，`type=text/html`）；`atcDocumentation` 返回 4.5–8 KB 的 HTML 片段，含 Check Class / Message Code、Details of Analysis、Description / Notes。
- 默认输出是 agent 主路径，文档量大，不能默认塞进每条 finding；finding 级 URL 的 itemid/index 各自不同，按 URI 去重只在共享链接时生效。

## 被否决方案

- **默认附带 / 总是取**：token 成本大，且每次检查都多出 SAP 请求；改为 opt-in。
- **直接透传原始 HTML**：标签噪音大，SAP 文档片段还有跨标题的 anchor 等不规范结构；改为本地转纯文本。
- **独立 `atc doc` 命令**：需要先从 `--out` 拿 URI，两步操作对 agent 不友好；先把文档附到 finding 上。
- **抓取失败让 check 失败或静默忽略**：前者把文档可用性变成门禁，后者隐瞒信息；改为 warning 并保留 finding。
- **按 checkId + messageId 去重文档**：Details of Analysis 是 finding 级（含行号/对象引用），合并会丢信息；只按 URI 去重。

## 当前代价

- `--docs` 为每条不同 URI 的 finding 多一次 ADT GET；文档可能让输出增大几 KB；HTML 转换有损（链接 URL、复杂表格、嵌套样式不保留）。
- 只有带 `link.href` 的 finding 才有文档；文档语言跟随 profile/登录语言返回。
- 无跨进程缓存；只在单次检查内按 URI 去重。

## 后果

- 默认输出与 `CheckIssue` 的五字段契约不变；只有 `--docs` 产生可选 `documentation`。
- 需要文档时一次 `check atc --docs` 同时拿到 findings 与说明；失败可降级为 warning，不阻断检查。
- 真机验证：2026-12-28 profile `test` 上以临时类触发 3 条 finding，确认 link、HTML 与转换后的文本；临时类与本地文件已清理。集成测试使用 mock ADT 覆盖 CLI 端到端。

# references

- 实现: `src/abap_cli/flows/core/atc.ts`、`src/abap_cli/flows/core/check.ts`、`src/abap_cli/clients/adt-client.ts`、`src/abap_cli/output/issues.ts`
- 命令页: [abap check](../commands/check.md)
