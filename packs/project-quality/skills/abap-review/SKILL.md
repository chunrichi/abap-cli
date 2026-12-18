---
name: abap-review
description: 只读代码评审与门禁回执 —— 汇总本地 content、SAP syntax、ATC、ABAP Unit 结果，按 Clean ABAP / 性能 / 安全 / 版本兼容四视角输出带 file:line 证据的分级 findings，并由脚本生成 gate 回执。use when asking 评审代码 / code review / 推之前检查 / 有没有质量问题 / 出评审报告。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-quality
---

# abap-review — 只读评审 + 门禁回执

对一次改动做四视角评审并产出一份**可审计的回执**。不改代码：修复交回 `abap-cli-edit` 或生成流程。

## 何时用

- 推送/交付前的最后一道自查
- 接手旧代码 / 重构前想先知道风险点
- 需要一份「查了什么、结论是什么、证据在哪」的门禁回执

## 流程

1. **定范围**：`abap status --json` / `abap diff <obj> --json` 或用户给定的文件（`src/*.abap`）。先写验收口径：哪些检查必需、哪些可按需跳过及原因。
2. **跑确定性检查**（全部只读）：
   - `abap check content <files>`（本地，无 SAP 调用；先跑最便宜的）
   - `abap check syntax <files>`（SAP 语法检查）
   - `abap check atc <files> --variant <VARIANT> --out`（用户给变体才跑；不要编造变体名）
   - `abap test <OBJECT>`（对象有 ABAP Unit 时；默认 harmless+short，`--all` 需用户同意）
3. **读上下文**：`abap pull <OBJ>`（若本地还没有）、`abap where-used <OBJ> --json`（评估改动影响面）。
4. **四视角评审**：按 [references/review-lenses.md](./references/review-lenses.md) 逐项检查，每条 finding 记 `severity`（critical/high/medium/low）、`file`、`line`、`rule`、`message`、`evidence`（引用源码行或工具输出）。**没有证据的发现放 `unverified`，不计分**。
   - 可委托 `abap-reviewer`（只读评审角色）执行第 4 步；>800 行的对象按文件/子程序拆分逐块读。
5. **整理 review.json**：

```jsonc
{
  "object": "ZSD_SALES_REPORT", "type": "PROG",
  "files": ["src/zsd_sales_report.prog.abap"],
  "scope": { "changedOnly": true, "acceptance": "content + syntax 必须通过；ATC/Unit 可缺并在回执注明" },
  "checks": [
    { "name": "content", "status": "pass", "summary": "0 errors, 1 warning" },
    { "name": "syntax", "status": "pass" },
    { "name": "atc", "status": "skipped", "reason": "no ATC variant provided" },
    { "name": "unit", "status": "skipped", "reason": "program has no ABAP Unit class" }
  ],
  "findings": [
    { "severity": "medium", "file": "src/zsd_sales_report.prog.abap", "line": 42,
      "rule": "perf/select-single", "message": "SELECT ... ENDSELECT 循环内查询", "evidence": "L42 SELECT SINGLE in LOOP", "fix": "改用 FOR ALL ENTRIES / JOIN" }
  ],
  "unverified": [],
  "decisions": ["保持标准 ALV 布局，不改交互"]
}
```
`checks[].status` 仅允许 `pass | fail | skipped`；`fail` 必须带摘要。必需的两项是 `content` 与 `syntax`。

6. **生成回执**（脚本判定，agent 不改结论）：

```bash
node <skill-dir>/scripts/gate-receipt.mjs --input review.json --out .abap/reports
```
输出 `.abap/reports/gate-<object>-<timestamp>.json` 与 `.md`。判定：任一 check `fail` 或存在 `critical`/`high` finding → **FAIL**；必需 check 缺失/`skipped` 或 ATC/Unit 被跳过 → **PASS_WITH_GAPS**；否则 **PASS**。脚本退出码：`0` PASS / PASS_WITH_GAPS，`1` FAIL，`2` 输入非法。

7. **交付**：先给回执结论与计数，再列 findings（按严重度），最后给「未验证项 / 残余风险 / 下一步修复建议」。修复后重跑第 2–6 步。

## 硬约束

- 不修改任何 SAP 对象或本地源码；不改回执文件。
- 不臆造 ATC 变体、不伪造检查输出；工具失败的检查标 `skipped` 并写原因，不得写成 `pass`。
- 业务意图类疑问（"这是否是预期行为"）转成问题问用户，不直接判为缺陷。

## 常见错误

| 现象 | 处理 |
|---|---|
| `check content` 报 `VALIDATION_ERROR` | 按 `file:line [severity] code — message` 修；或只把结果写进 checks 而不修（由调用方修） |
| `check syntax` 报 `SYNTAX_ERROR` | 记 `checks.syntax=fail` + 摘要，回执即 FAIL |
| `test` 报 `TEST_FAILED` | 记 `checks.unit=fail`，把失败用例写进 findings（severity high） |
| 对象很大 | 按 include/方法拆块读，先列清单再逐块，避免一次读全部 |
