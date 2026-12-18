---
type: command
title: abap analyze
description: 离线解析本地 ABAP 源码的事实摘要 — 结构（class/interface/method/form/function/module）、表读写、调用、消息、AUTHORITY-CHECK、INCLUDE 与选择参数，全部带 1-based 行号证据。
tags: [abap-cli, command, analyze, analysis, source, offline, static]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 21:53:00
---

# abap analyze

`abap analyze <file-or-object>` 对本地 ABAP 源码做确定性的源码级事实扫描，输出结构、表访问（读/写与操作类型）、调用、消息、AUTHORITY-CHECK、INCLUDE 与选择参数，每项都带源码行号。**纯本地、离线、不调用 SAP**，适合在 pull 后或改代码前快速理解影响面，也可在无法连接 SAP 的环境使用。

它是源码启发式 token 扫描（`source-facts-v1`），不是 SAP 编译器 AST；每条结论都应结合证据行号回读源码。

## Usage

```bash
abap analyze <file-or-object> [--file <path>] [--type <tadir>] [--only <sections>] [--json]
abap analyze --schema [--json]
```

`<file-or-object>` 可以是本地源码文件路径（`src/zcl_demo.clas.abap`），也可以是本地源码树中能找到主 AFF 文件的对象名（如 `ZCL_DEMO`，需先 `abap pull`）。

## Options

- `--file <path>`：显式指定要分析的本地源码文件，覆盖按对象名的查找。
- `--type <tadir>`：按对象名解析时过滤/覆盖类型（`CLAS`、`PROG` 等），同名多类型时用于消歧。
- `--only <sections>`：逗号分隔，仅返回指定章节；允许值（大小写不敏感）：`structure`、`tables`、`calls`、`messages`、`authorityChecks`、`includes`、`parameters`。省略时返回全部章节。空值或未知 section 报 `INVALID_ARGUMENT`。
- `--schema`：打印机器可读 schema 并退出，不读文件也不连 SAP。
- `--json`：全局开关；成功输出统一 JSON 信封，失败输出错误信封（stdout 为空）。

## Examples

```bash
abap analyze src/zcl_demo.clas.abap --json
abap analyze ZCL_DEMO --only tables,calls,messages --json
abap analyze src/zcli_aff_dynprobe.clas.abap
abap analyze src/zcl_demo.clas.abap --only authorityChecks,parameters
```

## Expected Output

`--json` 输出（真实数据的结构示例）：

```json
{
  "status": "success",
  "data": {
    "object": "ZCLI_AFF_DYNPROBE",
    "type": "CLAS",
    "file": "src/zcli_aff_dynprobe.clas.abap",
    "stats": { "totalLines": 10, "codeLines": 9, "commentLines": 0, "blankLines": 1 },
    "analyzer": {
      "name": "source-facts-v1",
      "note": "Source-level token scan (not the SAP compiler AST). Keywords inside comments/strings are ignored; dynamic SQL/CALL names are not resolved; MODIFY/DELETE targets may be internal tables."
    },
    "structure": [
      { "kind": "class", "name": "ZCLI_AFF_DYNPROBE", "line": 1, "endLine": 4, "state": "definition" },
      { "kind": "class", "name": "ZCLI_AFF_DYNPROBE", "line": 6, "endLine": 10, "state": "implementation" },
      { "kind": "method", "name": "IF_OO_ADT_CLASSRUN~MAIN", "line": 7, "endLine": 9, "parent": "ZCLI_AFF_DYNPROBE" }
    ],
    "tables": [],
    "calls": [ { "kind": "method", "name": "OUT->WRITE", "line": 8 } ],
    "messages": [],
    "authorityChecks": [],
    "includes": [],
    "parameters": []
  }
}
```

当 `--only tables,calls` 时，`data` 只保留 `object`/`type`/`file`/`stats`/`analyzer`/`tables`/`calls`，其余章节键被省略。默认文本输出把各章节压缩为一行：

```text
Source analysis: ZCLI_AFF_DYNPROBE (CLAS) · src/zcli_aff_dynprobe.clas.abap
  lines: 10 total · 9 code · 0 comment · 1 blank
  structure (3): class ZCLI_AFF_DYNPROBE definition L1-4; class ZCLI_AFF_DYNPROBE implementation L6-10; method IF_OO_ADT_CLASSRUN~MAIN L7-9 [parent ZCLI_AFF_DYNPROBE]
  tables (0): none
  calls (1): method OUT->WRITE @L8
  messages (0): none
  authority (0): none
  includes (0): none
  parameters (0): none
  note: source-level token facts, not the SAP compiler AST (see data.analyzer.note).
```

# More

## 前置条件

- 文件已存在于本地（`abap pull <object>` 后位于源码树 `src/`，或显式传路径）；不需要 SAP 连接、profile 凭据或已部署 ICF 服务。
- 目标路径缺失返回 `NOT_FOUND`（exit 8）；同名对象多类型返回 `AMBIGUOUS_OBJECT`（exit 8），需 `--type`；未给目标返回 `USAGE`。
- 源码按 UTF-8 读取；文件无法读取时返回 `NOT_FOUND`。

## 扫描范围与已知限制

- **结构**：`CLASS ... DEFINITION/IMPLEMENTATION`、`INTERFACE`、`METHOD`、`FORM`、`FUNCTION`、`MODULE` 的起止行、父级与方法/类状态；`CLASS ... DEFERRED`、`INTERFACE ... LOAD`、`CLASS-METHODS`/`CLASS-DATA`、`FUNCTION-POOL` 不当作结构块；局部类嵌套在方法内时按最近打开的同类块配对。
- **表访问**：从 `SELECT` 的 `FROM`/`JOIN` 提取读表；`INSERT [INTO]`（skip `INSERT LINES OF`/`TABLE`）、`UPDATE`、`MODIFY`、`DELETE [FROM]` 提取写操作；操作名与行号为启发式。`MODIFY` / `DELETE` 的目标可能是内表而非数据库表；动态 SQL（如 `FROM (lv_tab)`）不解析。
- **调用**：`CALL FUNCTION` + 字符串/变量名、`CALL METHOD <chain>`、直接 `obj->method( )` / `class=>method( )`、`PERFORM`、`SUBMIT`、`CALL TRANSFORMATION`、`RAISE EVENT`；去重按 `kind:name:line`。宏调用、函数模块参数与动态名称不展开。
- **消息**：支持 `MESSAGE <type><number>[(class)]`、`MESSAGE ID ... TYPE ... NUMBER ...` 与 `MESSAGE <literal> TYPE ...` 形式；不解析编译期消息文本或 T100 文本。
- **AUTHORITY-CHECK**：提取 `OBJECT` 值与同一语句内 `ID` 值作为 `fields`；不提取 `FIELD` 值，不模拟权限判定。
- **INCLUDE**：提取 `INCLUDE <name>`（跳过 `INCLUDE TYPE/STRUCTURE` 声明）；不递归展开 include 文件内容——要分析某个 include 请直接传对应文件路径（如 `.clas.implementations.abap`）。
- **选择参数**：`PARAMETERS` / `SELECT-OPTIONS`，支持 `:` 链与后续 `TYPE`/`LIKE`/`FOR`（含 `vbrk-vbeln` 这类连字符链）；不提取 `DEFAULT` / `VALUES` 等全部修饰。
- **词法**：以 `*` 开头的整行注释与行内 `"` 注释被忽略；单引号、反引号与模板 `|...|` 字面量内关键字不参与匹配（模板内 `{ ... }` 表达式不展开）；支持带连字符的 ABAP 关键字/名称（`AUTHORITY-CHECK`、`SELECT-OPTIONS`、`vbrk-vbeln`）。
- **不是编译器**：不做宏预处理、类型推导、语义检查或跨程序引用解析；结果不是 SAP 编译器的 AST。
- **stderr/stdout 契约**：`--json` 失败时 stdout 为空、错误在 stderr；`--only` 过滤只影响输出字段，不改变扫描过程。

## 真机/真实源码证据

- 在 S/4HANA 757 真机 pull 的 `ZCLI_AFF_DYNPROBE` 主文件（SAP103 / client 100）上运行 `abap analyze src/zcli_aff_dynprobe.clas.abap --json`：`stats` 为 10 行（9 code / 0 comment / 1 blank），结构识别 class definition（L1–4）、class implementation（L6–10）与嵌套方法 `IF_OO_ADT_CLASSRUN~MAIN`（L7–9，parent 正确），并识别 `OUT->WRITE` 方法调用 @L8；`--only tables,calls` 仅输出 `calls` 与公共元数据。
- 字段级解析（表读写、CALL FUNCTION/METHOD、消息、AUTHORITY-CHECK、INCLUDE、PARAMETERS/SELECT-OPTIONS、注释/字符串隔离、连字符关键字）由单测用包含这些构造的源码覆盖；未在真机上验证 SAP 编译器对该分析器结果的逐项对照。A4H（ECC）未验证。

# references

- 参数与错误码全表：[docs/commands.md](../../docs/commands.md)
- 设计决策：[024 — 二期核心能力（第一批）](../design-decisions/024-phase2-core-capabilities.md)
- 实现：[src/abap_cli/commands/analyze.ts](../../src/abap_cli/commands/analyze.ts) · [src/abap_cli/flows/analyze/analyze.ts](../../src/abap_cli/flows/analyze/analyze.ts) · [src/abap_cli/flows/analyze/abap-analyzer.ts](../../src/abap_cli/flows/analyze/abap-analyzer.ts)
- 相关命令页：[abap pull](pull.md)、[abap where-used](where-used.md)、[abap check](check.md)
