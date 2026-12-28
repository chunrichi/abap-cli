---
type: command
title: abap check
description: 校验本地 ABAP 文件 — 子命令 syntax（默认，SAP 语法检查）/ content（本地校验，零 SAP 调用）/ atc（ATC 检查）；--files 是 syntax 的父命令快捷方式；--out 可将原始 ATC worklist 持久化到本地，ATC finding 带 documentationUri 供 abap atc doc 按需取文档
tags: [abap-cli, command, check, syntax, atc, validation, worklist]
created at: 2026-08-17 00:00:00
changed at: 2026-12-28 22:05:00
---

# abap check

校验本地 ABAP 文件（021：模式从 flag 改为子命令）。三个子命令互斥；统一产出 `CheckIssue { file, line, severity, code, message, documentationUri? }`（`documentationUri` 仅 ATC finding 有文档链接时出现）。有 error（或 `--strict` 时含 warning）即失败退出。

## Usage

```bash
abap check syntax [options] [files...]    # 语法检查（默认；对象须已存在于 SAP）
abap check content [options] [files...]   # 本地校验，零 SAP 调用
abap check atc [options] [files...]       # ATC 检查（--variant 必填）
abap check --files <f...>                 # 父命令快捷方式 = check syntax <f...>
```

## Options

- `[files...]`: 要检查的本地 `.abap` 文件路径（一个或多个；参数不做目录展开，批量用 `--all` / `--changed`）
- `--variant <variant>`: ATC 检查 variant（仅 `check atc`，必填）
- `--all`: 检查扫描根下所有 `.abap` 文件
- `--changed`: 仅检查本地 mtime 比 SAP 对象 `changedAt` 新（允许 1s 时钟偏差）的文件；变更集为空则快速失败
- `--strict`: 把 warning 也视为失败
- `--out [file]`: 把原始 ATC worklist 持久化到本地文件（仅 `check atc`）；无值默认写 `.abap/atc/<variant>-<timestamp>.json`，有值写指定路径
- `--files <files...>`: 父命令快捷方式 = `check syntax <files...>`
- `--schema`: 打印本命令参数 schema（unified envelope，无 SAP 调用）

## 行为规则

- **子命令互斥**：`syntax` / `content` / `atc` 只能选一个（各自独立注册）
- **范围互斥**：`[files...]` / `--all` / `--changed` 混用 → `INVALID_ARGUMENT`（exit 2）
- **`--all` / `--changed` 作用域**：扫描根为 `.abap.json::sourceDir`（配置了时，相对配置文件所在目录解析），否则为当前工作目录；不遵循 `<name>.<type>.abap|xml` 布局的杂散文件会被跳过；显式文件路径永不跳过
- **`check atc` 必须配 `--variant`**，缺省 → `INVALID_ARGUMENT`（exit 2）
- **`--out` 仅限 `check atc`**，其他子命令传 → commander 报 unknown option（USAGE 类错误）
- **ATC finding 文档 URI**：`check atc` 把每条 finding 的 worklist `link.href`（`/sap/bc/adt/documentation/atc/documents/...`）原样放进 issue 的可选 `documentationUri`；不发起额外请求、不抓取、不内联文档正文。没有 link 的 finding 不带该字段。文本模式在 issue 下一行打印 `Documentation: <uri>`。要读文档正文用 `abap atc doc <documentationUri>`（[atc](atc.md)），一次只取一条。
- **裸 `abap check`**（无子命令、无 `--files`）是 `USAGE` 失败（exit 2）：`--json` 下 stdout 为空、stderr 单条错误信封（`error.details.help` 指向 `abap check --help`），不打印 help
- **失败判定**：有 error，或 `--strict` 时有 warning → 失败。`syntax` 退出码 7（`SYNTAX_ERROR`）；`content`/`atc` 退出码 7（`VALIDATION_ERROR`），`issues` 放 `error.details`
- **全部通过**：exit 0，`printResult` 输出 `{ issues, failure: false }`；human 摘要逐条列出 `file:line [severity] code — message`
- **空源文件**直接视为通过（abap-adt-api 拒绝空内容）
- **`check atc --out`**：stdout 输出不变（仍是映射后的 `CheckIssue[]`），JSON 信封新增 `out` 字段指向落盘文件；落盘内容为**原始 SAP worklist**（verbatim `AtcWorkList`）
- 文件解析失败 / SAP 解析不到对象 → 生成 `FILE_PARSE_ERROR` / 对应错误码 issue（不中断其余文件）

## Examples

```bash
# 默认语法检查（对 SAP）— 子命令形式
abap check syntax src/zcl_demo.clas.abap
# 快捷方式（父命令 --files）
abap check --files src/zcl_demo.clas.abap

# 本地校验，不连 SAP
abap check content src/zcl_demo.clas.abap

# ATC 检查并落盘原始 worklist（默认路径）
abap check atc src/zcl_demo.clas.abap --variant Z_ATC_VAR --out

# 取某条 finding 的说明文档（URI 来自 check atc 输出的 documentationUri）
abap atc doc /sap/bc/adt/documentation/atc/documents/itemid/<id>/index/<n>

# 全量检查 + 把 warning 当失败
abap check syntax --all --strict
```

## Expected Output

```json
{
  "status": "success",
  "data": { "issues": [], "failure": false }
}
```

失败时（含 `check atc --out`，`--strict`）：

```json
{
  "status": "error",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "1 issue(s) found across 1 file(s)",
    "details": {
      "issues": [
        { "file": "src/zcl_demo.clas.abap", "line": 12, "severity": "warning", "code": "check_style", "message": "Method is too long" }
      ],
      "files": 1,
      "out": "/Users/lei/proj/.abap/atc/Z_ATC_VAR-20260817T120000.json"
    }
  }
}
```

ATC finding（`--strict` 失败信封里的 issue 也可带 `documentationUri`）：

```json
{
  "issues": [
    {
      "file": "src/zcl_demo.clas.abap",
      "line": 12,
      "severity": "warning",
      "code": "check_style",
      "message": "Method is too long",
      "documentationUri": "/sap/bc/adt/documentation/atc/documents/itemid/.../index/1"
    }
  ],
  "failure": false
}
```

# More

## fixme

- [ ] 本页 Expected Output 只展示 `{ issues, failure }`，实际 envelope 还带 `data.scope`（`validated` / `semantics` / `activationStillRequired`），示例待补齐

## todo

- [ ] 真机证据待补：`check atc --out` 落盘的 raw worklist 与 SAP ATC 结果一致性

# references

- 实现: [src/abap_cli/commands/check.ts](../../src/abap_cli/commands/check.ts) · [src/abap_cli/flows/core/check.ts](../../src/abap_cli/flows/core/check.ts) · [src/abap_cli/flows/core/atc.ts](../../src/abap_cli/flows/core/atc.ts)
- 设计决策: [026 — ATC finding 文档](../design-decisions/026-atc-finding-docs.md)
- 共享契约: `src/abap_cli/output/issues.ts`（`CheckIssue`）、`src/abap_cli/core/local-targets.ts`（`--all` / `--changed` 扫描根）
- 文档: [docs/commands.md](../../docs/commands.md)
- 测试: `test/unit/check-modes.test.ts`
