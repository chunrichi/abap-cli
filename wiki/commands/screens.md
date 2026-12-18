---
type: command
title: abap screens
description: 只读列出 ABAP 程序的 Dynpro 屏幕清单与标题（D020S/D020T），并可用 `--detail --number` 经内置 ICF `/screen` 读取单屏的 D021S 字段与 D022S 流逻辑。
tags: [abap-cli, command, screens, dynpro, d020s, d020t, d021s, d022s, icf, read-only]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 22:35:00
---

# abap screens

`abap screens <program>` 返回一个程序（module pool / 可执行程序等）的 Dynpro 屏幕清单：屏幕号、类型、下一屏幕、屏幕组与标题。数据来自 SAP 标准透明表 `D020S`（屏幕头）与 `D020T`（屏幕标题），经现有 `select` 通道（内置 ICF `/sap/abap_cli/data/query`）只读查询，无需 `abap deploy` 新版本。

默认返回屏幕头与标题。`--detail --number <dynnr>` 额外通过内置 ICF 的 `GET /screen?program=...&screen=...`（`RPY_DYNPRO_READ`）读取**单个屏幕**的 D021S 字段列表与 D022S 流逻辑；该路由需要 ICF 服务 **2.9.0**（旧服务上先 `abap deploy status` / `abap deploy --yes`）。GUI Status 仍不返回。

## Usage

```bash
abap screens <program> [--number <dynnr>] [--language <lang>] [--limit <n>] [--detail] [--json]
abap screens --schema [--json]
```

## Options

- `<program>`（必填）：1–40 位程序名，字母/数字/下划线/命名空间斜杠，必须以字母或 `/` 开头（如 `SAPLMGMM`、`ZSD_REPORT`、`/NS/CL_PROG`）；大小写自动转大写，含空格、引号等非法字符报 `INVALID_ARGUMENT`。
- `--number <dynnr>`：只要指定屏幕号，1–4 位数字（`60` / `060` / `0060` 都归一为 `0060`）。为了不受 `--limit` 影响，带 `--number` 时会先取该程序全部屏幕头（上限 10000）再本地过滤；缺省返回全部（受 `--limit` 限制）。
- `--language <lang>`：屏幕标题语言代码，1–2 位字母数字（`EN`、`DE`、`ZH`、`1` 等；大小写不敏感）。省略时取当前 profile 语言，再回退 `EN`。
- `--limit <n>`：从 `D020S` 取的屏幕头上限，整数 `[1, 10000]`，默认 `1000`。标题从 `D020T` 另行批量查询（上限 `min(10000, max(1000, 6 × 头上限))`；带 `--number` 时按 10000 取），因此标题行数有自己的 `titlesTruncated`。
- `--detail`：与 `--number <dynnr>` 同用，额外读取 D021S 字段与 D022S 流逻辑并放入 `data.detail`；未给 `--number` 报 `INVALID_ARGUMENT`。只查屏幕清单时不要加，避免额外请求/输出。
- `--schema`：打印机器可读 schema 并退出，不连 SAP。
- `--json`：全局开关；错误时 stdout 为空，stderr 输出统一错误信封。

## Examples

```bash
abap screens SAPLMGMM --json
abap screens SAPLMGMM --limit 5 --language EN
abap screens SAPLMGMM --number 60 --language ZH --json
abap screens SAPLMGMM --number 60 --language EN --detail --json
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

`--number 60 --language EN --detail --json` 在 `data.detail` 中追加（真实系统输出节选）：

```json
{
  "program": "SAPLMGMM",
  "number": "0060",
  "language": "EN",
  "screens": [{ "number": "0060", "type": "", "nextScreen": "0060", "group": "MENU", "title": "Initial screen: matl no., industry sector, matl type, etc.", "titleLanguage": "E" }],
  "count": 1,
  "titlesFound": 1,
  "truncated": false,
  "titlesTruncated": false,
  "detail": {
    "program": "SAPLMGMM",
    "screen": "0060",
    "header": { "type": "N", "nextScreen": "0060", "description": "Initial screen: matl no., industry sector, matl type, etc.", "screenGroup": "MENU", "lines": 21, "columns": 83 },
    "fields": [
      { "name": "RMMG1-MATNR", "line": 2, "column": 2, "length": 15, "dataType": "CHAR", "typeCode": "", "color": "", "label": "Material_______" }
    ],
    "flowLogic": ["PROCESS BEFORE OUTPUT.", "*                      Verarbeitung vor der Ausgabe", "  MODULE clear_cursor. ..."]
  }
}
```

（示例只展示节选：实际返回 23 条字段与 94 行流逻辑，字段/流逻辑数组都是完整输出。）默认文本输出在列表后追加 `Screen detail — <PROGRAM> / <NNNN>:`、header 摘要、`fields (N)` 每行 `name=... line=... col=... len=... datatype=... [typecode=...] [color=...] [label=...]` 与 `flow logic (N lines)` 带行号文本。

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

- **屏幕详情只经 `--detail --number`**：`data.detail` 包含 `header`（RPY_DYHEAD：type/nextScreen/description/screenGroup/lines/columns）、`fields[]`（D021S：name/line/column/length/dataType/typeCode/color/label）与 `flowLogic[]`（D022S 行文本，保留缩进并去掉行尾空白，末尾空行裁掉）。D021S/D022S 是 INTTAB，`select` 直接查仍报 `TABLE_TYPE_NOT_SUPPORTED`；没有 ADT 屏幕源端点。GUI Status 不在本页能力内。
- **`--number` 与 `--limit`**：D020S 的 `where` 只按 `PROG` 过滤（实测对 `DNUM` 追加谓词会被 SAP 拒绝，`QUERY_FAILED`），所以带 `--number` 时先以 10000 上限拉全量屏幕头再本地筛选；正常程序的屏幕数远低于 10000。
- **语言回退**：标题按每屏候选优先 `--language`（或 profile 语言）→ `E` → 任一非空语言（按 D020T 返回顺序）。找不到任何标题时 `title` 为 `""` 且无 `titleLanguage`。`data.language` 仍是请求/默认语言，不因回退改变；每项 `titleLanguage` 告诉你实际语言。实测 `SAPLMGMM --language ZH` 的标题回退为 `E`。
- **字段归一化**：D020S 的 `DNUM`/`FNUM` 以 4 位字符串输出（`0001`）；D020T 的 `DYNR` 即使 SAP 返回数字（如 `60`）也归一为 4 位（`0060`）；`TYPE`/`DGRP` 去首尾空白（常为空串）。`nextScreen` 来自 `FNUM`，`0000` 表示 SAP 表中的原值，不额外解释跳转语义。
- **标题截断**：`titlesTruncated: true` 表示 D020T 批次达到上限，可能有屏幕缺少标题；`truncated: true` 仅表示 D020S 屏幕头被 `--limit` 截断。
- **详情字段口径**：`name` 来自 D021S-FNAM（去尾空白，可能含 `RMMG1-MATNR` 这类结构字段或系统占位 `OK-CODE`）；`line`/`column`/`length` 由 D021S 的 RAW1 坐标/长度字节转十进制整数；`dataType` 来自 D021S-TYPE（如 `CHAR`/`DATS`）；`typeCode` 来自 D021S-LTYP（常见为空，`OK-CODE` 等有 `O` 等值）；`label` 来自 D021S-STXT，保留 SAP 屏幕画笔存储的 `_` 填充与大小写；`color` 来自 COLR。源端其它标志位未展开。
- **详情错误**：ICF `SCREEN_NOT_FOUND` → CLI `NOT_FOUND`（exit 8，例如 `--number 9999 --detail`）；`SCREEN_PERMISSION_ERROR` → `AUTH_ERROR`（exit 5）；其它 `/screen` 错误或连接失败按 `SAP_ERROR`（exit 6）并带 `remoteCode`。屏幕不存在时 D020S 清单为空也会在详情阶段明确报 `NOT_FOUND`，而不是悄悄返回空 `detail`。
- **ICF 版本**：`--detail` 需要 `/screen` 路由（ICF 服务 2.9.0）；旧服务返回 404/未知错误时 CLI 报 `SAP_ERROR`，先 `abap deploy status`，outdated 则 `abap deploy --yes`。不带 `--detail` 的清单只依赖 `/data/query`，旧服务仍可用。
- **错误码**：`USAGE`（缺程序名）、`INVALID_ARGUMENT`（程序名/`--number`/`--language`/`--limit` 非法，`--detail` 缺 `--number`）、`NOT_FOUND`（详情屏不存在；表/文件不存在）、`AUTH_ERROR`（详情无权限）、`SAP_ERROR`（详情服务不可用/未知服务错误）、`QUERY_FAILED`（SAP 运行时查询错误）、`TABLE_NOT_FOUND`（系统缺表）。

## 真机证据

- 在 S/4HANA 757（client 100，用户 SAP103）真机验证：`abap screens SAPLMGMM --limit 5 --language EN --json` 返回 5 个屏幕（`0001`/`0002`/`0060`/`0062`/`0070`），每项带 `titleLanguage: E`，`truncated: true`；`--number 60 --language ZH --json` 在 `ZH` 标题缺失时回退到 `E` 并命中 1 行；`--number 60 --limit 1` 仍能命中（内部拉全量后再筛选）；`--number 9999` 和类名 `ZCLI_AFF_DYNPROBE` 返回 `count: 0` 的成功空集。
- 真机同时确认 D020S/D020T 可经 ICF `/data/query` 读取，D021S/D022S 为 INTTAB 不支持查询。A4H（ECC）未验证。
- 部署 ICF 服务 **2.9.0** 后在同一系统验证 `--detail`：`abap screens SAPLMGMM --number 60 --language EN --detail --json` 返回 `header`（type `N`，nextScreen `0060`，screenGroup `MENU`，21×83）、23 条 `fields`（首条 `RMMG1-MATNR` line 2 / col 2 / len 15 / `CHAR`，label `Material_______`）与 94 行 `flowLogic`（首行 `PROCESS BEFORE OUTPUT.`）；`--number 9999 --detail` 由 `/screen` `SCREEN_NOT_FOUND` 映射为 `NOT_FOUND` exit 8。人类可读输出同样包含 header、fields 与带行号流逻辑。

# references

- 参数与错误码全表：[docs/commands.md](../../docs/commands.md)
- 设计决策：[024 — 二期核心能力（第一批）](../design-decisions/024-phase2-core-capabilities.md) · [025 — 第二批（tier 门禁 + 屏幕详情）](../design-decisions/025-phase2-core-capabilities-batch2.md)
- 实现：[src/abap_cli/commands/screens.ts](../../src/abap_cli/commands/screens.ts) · [src/abap_cli/flows/search/screens.ts](../../src/abap_cli/flows/search/screens.ts) · [src/abap_cli/flows/data/select.ts](../../src/abap_cli/flows/data/select.ts) · [src/abap_cli/clients/icf-client.ts](../../src/abap_cli/clients/icf-client.ts)
- SAP 端：`abap/src/zcl_abap_vibe_icf_screen.clas.abap`（`GET /screen`，`RPY_DYNPRO_READ`）、`abap/src/zcl_abap_vibe_icf.clas.abap` 路由
- 相关命令页：[abap select](select.md)、[abap tcode](tcode.md)
