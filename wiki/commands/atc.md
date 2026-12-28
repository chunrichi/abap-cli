---
type: command
title: abap atc
description: 按需读取一条 ATC finding 的 ADT 说明文档 — documentationUri 来自 abap check atc，默认输出纯文本，--json 返回 { uri, text }
tags: [abap-cli, command, atc, documentation]
created at: 2026-12-28 22:05:00
changed at: 2026-12-28 22:05:00
---

# abap atc

按需读取**一条** ATC finding 的 ADT 说明文档（只读）。URI 来自 `abap check atc` 的 issue `documentationUri`；不重跑 ATC，也不批量拉取其它 finding。

## Usage

```bash
abap atc doc <documentation-uri> [--schema]
```

## Options

- `<documentation-uri>`: 必填。`abap check atc` 输出 issue 里的 `documentationUri`，形如 `/sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>`。
- `--schema`: 打印本命令参数 schema（无 SAP 调用）；`abap atc doc --schema` 打印 `doc` 子命令 schema。

## 前置条件与行为规则

- 需要已绑定 profile 且可访问 SAP ADT；只读，不写 SAP、不需要 ICF 部署。
- URI 必须是 `/sap/bc/adt/documentation/atc/` 下的 ADT 相对路径；完整 URL、其它 ADT 路径、含 `..` / 空白 / `//` 的输入在任何 SAP 调用前以 `INVALID_ARGUMENT`（exit 2）拒绝。
- 通过 `GET <documentation-uri>`（ADT `atcDocumentation`）取回 HTML 片段，在本地转成纯文本：标题保留 `#` 级别、列表转为 `-`、段落/换行保留，标签/脚本/样式/注释丢弃，常见 HTML 实体解码。
- 页面缺失（HTTP 404 或 SAP 的 HTTP 200 哨兵 `<p>No documentation available.</p>`）→ `NOT_FOUND`（exit 8）；空文档 → `SAP_ERROR`（exit 6）；其它 SAP/网络错误沿用统一错误分类。ATC 结果页可能过期，`NOT_FOUND` 时重新跑 `abap check atc` 拿新的 `documentationUri`。
- `--json` 返回 `{ status, data: { uri, text } }`；文本模式直接打印 `text`（文档正文）。

## Examples

```bash
# 先看 finding（文本输出的 Documentation: 行给出 URI）
abap check atc src/zcl_demo.clas.abap --variant Z_ATC_VAR

# 只取其中一条 finding 的说明文档
abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>

# 机器可读输出
abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n> --json
```

## Expected Output

```json
{
  "status": "success",
  "data": {
    "uri": "/sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>",
    "text": "### Appl. Comp. Check / Check Class / Message Code\n\nBC-ABA-LA / CL_CI_TEST_NO_ORDER_BY / AMB_SINGLE\n..."
  }
}
```

## 真机证据

2026-12-28，S/4HANA profile `test`：临时 `$TMP` 类产生 7 条 ATC finding，第一条的 `documentationUri` 经 `atc doc --json` 返回 `status=success`、`text` 5598 字符，文本以 `### Appl. Comp. Check / Check Class / Message Code` 开头；`atc doc` 也直接以纯文本打印。未知 itemid 的文档页返回 HTTP 200 `<p>No documentation available.</p>`，命令映射为 `NOT_FOUND`（exit 8）；`https://example.com/doc` 在 SAP 调用前被 `INVALID_ARGUMENT`（exit 2）拒绝。临时类已删除并确认零残留。

# references

- 实现: [src/abap_cli/commands/atc.ts](../../src/abap_cli/commands/atc.ts) · [src/abap_cli/flows/core/atc.ts](../../src/abap_cli/flows/core/atc.ts) · [src/abap_cli/clients/adt-client.ts](../../src/abap_cli/clients/adt-client.ts)
- 设计决策: [026 — ATC finding 文档按需读取](../design-decisions/026-atc-finding-docs.md)
- 相关命令: [abap check](check.md)
- 测试: `test/unit/atc-doc-command.test.ts`、`test/integration/check-atc-docs.test.ts`
