---
type: command
title: abap project
description: 确定性质量门禁 `abap project gate <object>` — 聚合本地 content 检查、SAP syntax、可选 ATC 与 ABAP Unit，写出 JSON + Markdown 回执，并给出 PASS / PASS_WITH_GAPS / FAIL。
tags: [abap-cli, command, project, gate, quality, check, atc, unit]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 21:53:00
---

# abap project

`abap project gate <object>` 是一次可审计的质量门禁：对本地已拉取的源码/对象依次执行**内容检查（本地）**、**语法检查（SAP）**、**可选 ATC（`--variant`）** 与 **ABAP Unit**，把每阶段结果、证据行号与最终判定写入 `.abap/reports/` 下的 JSON + Markdown 回执。适合 push 前自检、agent 的确定性收口，以及需要留痕的评审/交接。

命令只做只读检查并写本地回执；不会加锁、写对象、激活或创建传输请求。

## Usage

```bash
abap project gate <object> [--type <tadir>] [--variant <atc-variant>] [--skip-unit] [--strict] [--file <path>] [--out <dir>] [--json]
abap project gate --schema [--json]
abap project --schema [--json]
```

`<object>` 可以是对象名（需先 `abap pull <object>`，且本地源码树 `/` 中能解析到主源码文件），也可以是本地主源码文件路径（如 `src/zcl_demo.clas.abap`）。

## Options

- `--type <tadir>`：对象类型过滤/覆盖（如 `CLAS`、`PROG`）；同名不同类型并存时用它消歧，也决定 ABAP Unit 传给 SAP 的类型。
- `--variant <variant>`：ATC 检查变体。**省略时 ATC 阶段记为 gap，不访问 ATC 接口**；提供后运行 ATC，priority 1 的 finding（以及 `--strict` 下的 warning）阻塞门禁。
- `--skip-unit`：跳过 ABAP Unit 并记为 gap（`PASS_WITH_GAPS`）。默认会调用 ABAP Unit；没有测试类时同样是 gap，而不是失败。
- `--strict`：把 warning 视为阻塞；默认只有 error 阻塞。
- `--file <path>`：显式指定本地主源码文件，覆盖按对象名的查找。
- `--out <dir>`：回执输出目录，默认 `.abap/reports`。每次运行生成 `gate-<OBJECT>-<stamp>.json` 与 `.md` 两个新文件（时间戳来自 `generatedAt`，`:`/`.` 替换为 `-`）。
- `--schema`：打印命令/子命令的机器可读 schema 并退出，不连 SAP（`project gate --schema` 可用；`project --schema` 打印父命令 schema）。
- `--json`：全局开关；成功时 stdout 输出统一 JSON 信封，失败时 stdout 为空、stderr 输出错误信封。

## Examples

```bash
abap project gate ZCL_MY_CLASS --json
abap project gate ZCL_MY_CLASS --variant Z_ATC_VAR --strict --json
abap project gate src/zcl_my_class.clas.abap --skip-unit --out .abap/reports
abap project gate ZCL_MY_CLASS --skip-unit
```

## Expected Output

成功（`PASS` 或 `PASS_WITH_GAPS`，exit 0）的 `--json` 数据形如：

```json
{
  "status": "success",
  "data": {
    "schemaVersion": 1,
    "object": "ZCLI_AFF_DYNPROBE",
    "type": "CLAS",
    "file": "src/zcli_aff_dynprobe.clas.abap",
    "generatedAt": "2026-12-18T13:51:53.069Z",
    "strict": false,
    "verdict": "PASS_WITH_GAPS",
    "blockingFindings": 0,
    "stages": [
      { "id": "content", "status": "pass", "summary": "no findings" },
      { "id": "syntax", "status": "pass", "summary": "no findings" },
      { "id": "atc", "status": "gap", "summary": "skipped: no ATC variant (--variant) supplied", "reason": "no-atc-variant" },
      { "id": "unit", "status": "gap", "summary": "no ABAP Unit test classes found", "reason": "no-test-classes",
        "unitSummary": { "classes": 0, "methods": 0, "passed": 0, "failed": 0, "errored": 0, "durationMs": 0 } }
    ],
    "receipt": {
      "json": ".abap/reports/gate-ZCLI_AFF_DYNPROBE-2026-12-18T13-51-53-069Z.json",
      "markdown": ".abap/reports/gate-ZCLI_AFF_DYNPROBE-2026-12-18T13-51-53-069Z.md"
    }
  }
}
```

默认文本输出：

```text
Quality gate: ZCLI_AFF_DYNPROBE (CLAS) → PASS_WITH_GAPS
  file: src/zcli_aff_dynprobe.clas.abap
  content: pass — no findings
  syntax: pass — no findings
  atc: gap [no-atc-variant] — skipped: no ATC variant (--variant) supplied
  unit: gap [no-test-classes] — no ABAP Unit test classes found
  receipt: .abap/reports/gate-ZCLI_AFF_DYNPROBE-2026-12-18T13-51-53-069Z.md
           .abap/reports/gate-ZCLI_AFF_DYNPROBE-2026-12-18T13-51-53-069Z.json
```

失败（`FAIL`，exit 7，`GATE_FAILED`）时回执已落盘，`--json` 错误信封的 `error.details` 给出 verdict / 阶段状态 / 回执路径：

```json
{
  "status": "error",
  "error": {
    "code": "GATE_FAILED",
    "category": "VALIDATION_ERROR",
    "message": "Quality gate FAIL for ZCL_GATE_BROKEN: syntax=fail",
    "details": {
      "verdict": "FAIL",
      "object": "ZCL_GATE_BROKEN",
      "type": "CLAS",
      "file": "src/zcl_gate_broken.clas.abap",
      "blockingFindings": 1,
      "stages": [
        { "id": "content", "status": "pass" },
        { "id": "syntax", "status": "fail" },
        { "id": "atc", "status": "gap", "reason": "no-atc-variant" },
        { "id": "unit", "status": "gap", "reason": "skipped" }
      ],
      "receipt": {
        "json": ".abap/reports/gate-ZCL_GATE_BROKEN-2026-12-18T13-52-15-554Z.json",
        "markdown": ".abap/reports/gate-ZCL_GATE_BROKEN-2026-12-18T13-52-15-554Z.md"
      }
    },
    "nextSteps": [
      "Read the receipt: .abap/reports/gate-ZCL_GATE_BROKEN-2026-12-18T13-52-15-554Z.md",
      "Fix the findings and re-run: abap project gate ZCL_GATE_BROKEN",
      "Warnings are advisory unless --strict is set; ATC is only run when --variant is supplied."
    ],
    "example": "abap project gate ZCL_GATE_BROKEN --json"
  }
}
```

回执 Markdown 含 Stages 表、Findings（`[error] CODE: message (file:line)`）或 Unit test failures 列表、Gaps / errors 说明。

# More

## 前置条件

- 目标对象已有本地源码（`abap pull <object>`），或显式传入存在的本地源码文件 / `--file`。对象名按本地源码树解析，类型冲突时需 `--type`。
- `content` 阶段纯本地；`syntax`、`atc`（若给 `--variant`）与 ABAP Unit 需要可用的 SAP profile 与连接（默认 `test` 或当前绑定 profile）；不需要 `abap deploy` 新增服务端组件，沿用现有 ADT 接口。
- 未配置 profile / 登录失败 / 权限不足时相应阶段记为 `error`，门禁 **fail-closed**：最终 `FAIL`（`GATE_FAILED`），不会降级为 `PASS_WITH_GAPS`。

## 判定与 gotcha

- 判定是确定性的：任一阶段 `fail` 或 `error`，或 blocking findings > 0 → `FAIL`；否则有任一 `gap` → `PASS_WITH_GAPS`；所有阶段都执行且通过 → `PASS`。
- 阶段顺序固定：content → syntax → atc → unit。内容检查是本地静态校验，语法检查走 SAP 且**不激活、不加锁**。
- ATC 只有在显式给 `--variant` 时才执行；没给就是记录在案的 gap。ATC 变体不存在 / 服务不可用属于阶段 `error`，导致 FAIL。
- ABAP Unit：没有测试类（`summary.classes === 0`）→ gap；有失败/错误用例（`TEST_FAILED`）→ `fail`，失败列表写入回执；`--skip-unit` → gap。
- warning 默认不阻塞，只在 `--strict` 下阻塞；`blockingFindings` 统计 blocking issues 与 unit failures。
- 回执一定先写盘再抛 `GATE_FAILED`；`error.details.receipt` 与 stdout 无关，仍可直接读文件。每轮新建时间戳文件，不覆盖旧回执。
- `--out` 的相对路径按当前工作目录解析；JSON 回执写 `model` 原样，Markdown 只做可读渲染。
- 常见错误：`NOT_FOUND`（exit 8，无本地源码 / 文件不存在，先 pull 或传路径）、`AMBIGUOUS_OBJECT`（exit 8，同名多类型，传 `--type`）、`INVALID_ARGUMENT`（空 `--variant`）、`USAGE`（缺少对象）、`GATE_FAILED`（exit 7）。

## 真机证据

- 已部署内置 ICF 服务、SAP_BASIS 757 的 S/4HANA 系统（client 100，用户 SAP103）上验证：`ZCLI_AFF_DYNPROBE`（已 pull 的 CLAS）运行 `project gate` → content pass、syntax pass、ATC gap（未给变体）、unit gap（0 个测试类），`verdict: PASS_WITH_GAPS`，JSON/Markdown 回执写入 `.abap/reports/`。
- 同一环境上，故意给出不存在的本地对象 `ZCL_GATE_BROKEN` 并 `--skip-unit`：content pass、syntax 捕获 `OBJECT_NOT_FOUND` finding、exit 7、`GATE_FAILED`，stdout 为空而 stderr 有 JSON 错误信封，回执 Markdown 写出该 finding 与行号证据。
- 带真实 `--variant` 的 ATC 运行、真实 ABAP Unit 失败用例、strict warning 阻塞未在本环境真机验证；这三类由单测（stub check/unit）覆盖。A4H（ECC）未验证。

# references

- 参数与错误码全表：[docs/commands.md](../../docs/commands.md)
- 设计决策：[024 — 二期核心能力（第一批）](../design-decisions/024-phase2-core-capabilities.md)
- 实现：[src/abap_cli/commands/project.ts](../../src/abap_cli/commands/project.ts) · [src/abap_cli/flows/project/gate.ts](../../src/abap_cli/flows/project/gate.ts)
- 复用流程：[src/abap_cli/flows/core/check.ts](../../src/abap_cli/flows/core/check.ts) · [src/abap_cli/flows/core/unit-test.ts](../../src/abap_cli/flows/core/unit-test.ts)
- 相关命令页：[abap check](check.md)、[abap test](test.md)、[abap pull](pull.md)
