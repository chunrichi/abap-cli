---
type: command
title: abap screens
description: 只读列出 ABAP 程序的 Dynpro 屏幕清单与标题 — 经内置 ICF `/data/query` 查询 D020S（屏幕号/类型/下一屏幕/组）与 D020T（多语言标题）。
tags: [abap-cli, command, screens, dynpro, d020s, d020t, icf, read-only]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 21:53:00
---

# abap screens

`abap screens <program>` 返回一个程序（module pool / 可执行程序等）的 Dynpro 屏幕清单：屏幕号、类型、下一屏幕、屏幕组与标题。数据来自 SAP 标准透明表 `D020S`（屏幕头）与 `D020T`（屏幕标题），经现有 `select` 通道（内置 ICF `/sap/abap_cli/data/query`）只读查询，无需 `abap deploy` 新版本。

只返回屏幕头与标题：不返回字段列表（D021S）、流逻辑（D022S）或 GUI Status；这些对象是 INTTAB 或没有可用的只读 ADT 端点。

## Usage

```bash
abap screens <program> [--number <dynnr>] [--language <lang>] [--limit <n>] [--json]
abap screens --schema [--json]
```

## Options

- `<program>`（必填）：1–40 位程序名，字母/数字/下划线/命名空间斜杠，必须以字母或 `/` 开头（如 `SAPLMGMM`、`ZSD_REPORT`、`/NS/CL_PROG`）；大小写自动转大写，含空格、引号等非法字符报 `INVALID_ARGUMENT`。
- `--number <dynnr>`：只要指定屏幕号，1–4 位数字（`60` / `060` / `0060` 都归一为 `0060`）。为了不受 `--limit` 影响，带 `--number` 时会先取该程序全部屏幕头（上限 10000）再本地过滤；缺省返回全部（受 `--limit` 限制）。
- `--language <lang>`：屏幕标题语言代码，1–2 位字母数字（`EN`、`DE`、`ZH`、`1` 等；大小写不敏感）。省略时取当前 profile 语言，再回退 `EN`。
- `--limit <n>`：从 `D020S` 取的屏幕头上限，整数 `[1, 10000]`，默认 `1000`。标题从 `D020T` 另行批量查询（上限 `min(10000, max(1000, 6 × 头上限))`；带 `--number` 时按 10000 取），因此标题行数有自己的 `titlesTruncated`。
- `--schema`：打印机器可读 schema 并退出，不连 SAP。
- `--json`：全局开关；错误时 stdout 为空，stderr 输出统一错误信封。

## Examples

```bash
abap screens SAPLMGMM --json
abap screens SAPLMGMM --limit 5 --language EN
abap screens SAPLMGMM --number 60 --language ZH --json
abap screens /NS/CL_PROG --number 0100
```

## Expected Output

`--json` 成功结果（真实系统输出示例）：

```json
{
  "status": "success",
  "data": {
    "program": "SAPLMGMM",
    "number": "0060",
    "language": "ZH",
    "screens": [
      {
        "number": "0060",
        "type": "",
        "nextScreen": "0060",
        "group": "MENU",
        "title": "Initial screen: matl no., industry sector, matl type, etc.",
        "titleLanguage": "E"
      }
    ],
    "count": 1,
    "titlesFound": 1,
    "truncated": false,
    "titlesTruncated": false
  }
}
```

列表（`--limit 5 --language EN`）时 `screens[]` 每项同样含 `number`/`type`/`nextScreen`/`group`/`title`/`titleLanguage`，`count: 5`、`truncated: true`。没有屏幕时成功返回 `count: 0`、`titlesFound: 0`（紧凑 JSON 省略空 `screens` 数组）；默认文本输出 `No Dynpro screens found for ...`。

默认文本输出：

```text
Screens for SAPLMGMM (language EN, 5 screen(s)):
  NUMBER  TYPE  NEXT  GROUP  TITLE
  ------  ----  ----  -----  -----
  0001          0000  DATE   Dummy: for secondary screens with screens from ext. programs
  0002          0002         Table Control Definitions: DO NOT DELETE
  ...
  (truncated at 5 screens — raise --limit to see more)
```

# More

## 前置条件

- 工作区已绑定可用 profile，且系统已部署带 `/data/query` 的内置 ICF 服务（`abap profile test` / `abap deploy status` 可检查）。
- 查询使用当前连接用户对 `D020S` / `D020T` 的读取权限；权限不足会返回 SAP/ICF 错误（`QUERY_FAILED` / `AUTH_ERROR`），不会返回伪造的空列表。
- 无需访问目标程序本身或拉取源码；纯只读，不激活/修改对象。

## Gotchas

- **只含屏幕头与标题**：字段（D021S）、流逻辑（D022S）与 GUI Status 不在能力内；D021S/D022S 为 INTTAB，`select` 会直接报 `TABLE_TYPE_NOT_SUPPORTED`，且 discovery 无程序屏幕源端点。
- **`--number` 与 `--limit`**：D020S 的 `where` 只按 `PROG` 过滤（实测对 `DNUM` 追加谓词会被 SAP 拒绝，`QUERY_FAILED`），所以带 `--number` 时先以 10000 上限拉全量屏幕头再本地筛选；正常程序的屏幕数远低于 10000。
- **语言回退**：标题按每屏候选优先 `--language`（或 profile 语言）→ `E` → 任一非空语言（按 D020T 返回顺序）。找不到任何标题时 `title` 为 `""` 且无 `titleLanguage`。`data.language` 仍是请求/默认语言，不因回退改变；每项 `titleLanguage` 告诉你实际语言。实测 `SAPLMGMM --language ZH` 的标题回退为 `E`。
- **字段归一化**：D020S 的 `DNUM`/`FNUM` 以 4 位字符串输出（`0001`）；D020T 的 `DYNR` 即使 SAP 返回数字（如 `60`）也归一为 4 位（`0060`）；`TYPE`/`DGRP` 去首尾空白（常为空串）。`nextScreen` 来自 `FNUM`，`0000` 表示 SAP 表中的原值，不额外解释跳转语义。
- **标题截断**：`titlesTruncated: true` 表示 D020T 批次达到上限，可能有屏幕缺少标题；`truncated: true` 仅表示 D020S 屏幕头被 `--limit` 截断。
- **错误码**：`USAGE`（缺程序名）、`INVALID_ARGUMENT`（程序名/`--number`/`--language`/`--limit` 非法）、`NOT_FOUND`（对象/文件路径错误由上游给出）、`QUERY_FAILED`（SAP 运行时查询错误）、`TABLE_NOT_FOUND`（系统缺表）。

## 真机证据

- 在 S/4HANA 757（client 100，用户 SAP103）真机验证：`abap screens SAPLMGMM --limit 5 --language EN --json` 返回 5 个屏幕（`0001`/`0002`/`0060`/`0062`/`0070`），每项带 `titleLanguage: E`，`truncated: true`；`--number 60 --language ZH --json` 在 `ZH` 标题缺失时回退到 `E` 并命中 1 行；`--number 60 --limit 1` 仍能命中（内部拉全量后再筛选）；`--number 9999` 和类名 `ZCLI_AFF_DYNPROBE` 返回 `count: 0` 的成功空集。
- 真机同时确认 D020S/D020T 可经 ICF `/data/query` 读取，D021S/D022S 为 INTTAB 不支持查询。A4H（ECC）未验证。

# references

- 参数与错误码全表：[docs/commands.md](../../docs/commands.md)
- 设计决策：[024 — 二期核心能力（第一批）](../design-decisions/024-phase2-core-capabilities.md)
- 实现：[src/abap_cli/commands/screens.ts](../../src/abap_cli/commands/screens.ts) · [src/abap_cli/flows/search/screens.ts](../../src/abap_cli/flows/search/screens.ts) · [src/abap_cli/flows/data/select.ts](../../src/abap_cli/flows/data/select.ts)
- 相关命令页：[abap select](select.md)、[abap tcode](tcode.md)
