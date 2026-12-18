---
name: abap-compare-programs
description: 2–5 个同类 ABAP 程序并排对比（模块/国家/角色分叉）—— 源码结构、选择条件、表、消息、增强点按维度对比，输出裁决矩阵、差异表与建议的 HTML/Markdown 报告。use when asking 两个程序有什么区别 / 对比程序 / country version 差异 / 哪个能复用 / 两个报表差在哪。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-docs
---

# abap-compare-programs — 同类程序对比

把 2–5 个「同一业务场景的不同版本」程序放在一起比较，回答：差异在哪、哪个更完整、能不能合并/下线。**源码级对比**：不做屏幕布局重绘（无屏幕读取能力），屏幕相关差异从源码中的 selection/ALV 定义推断并标注。

## 流程

1. **收料确认**：2–5 个程序名（或本地文件路径）+ 类型（PROG/CLAS），超过 5 个拆批。确认对比维度（默认 10 维）。
2. **逐程序取事实**（只读；可并行，委托 `abap-analyst` 或直接做）：
   - `abap pull <OBJ>`（本地源码）+ `abap inspect <OBJ> --json`
   - `abap where-used <OBJ> --json`（调用关系）
   - `abap pull <OBJ> --textpool`（文本）
   - 消息：`abap select --table T100 ...`（可选）
   - 代码中提取：选择屏幕字段、读/写表、调用函数/类、增强点（`GET EXIT`/`BADI`/`ENHANCEMENT`）、硬编码常量、输出方式（ALV/写文件/提交作业）。
3. **维度对比**（10 维，可增删）：入口与类型、选择条件、读取表、写入/副作用、输出形式、核心逻辑/算法、增强/扩展点、硬编码/配置、消息与错误处理、权限与安全。每个程序每维写 `value` + `evidence`（行号或文件）。
4. **组装 `compare.json`**：

```jsonc
{
  "name": "SD 销售报表对比（ZH vs US）", "language": "zh", "generatedAt": "2026-12-17",
  "dimensions": ["selection", "tables", "logic", "output"],
  "programs": [
    { "name": "ZSD_SALES_CN", "package": "ZSD_DEV", "facts": {
      "selection": { "value": "P_BUKRS/P_GJAHR/P_KUNNR", "evidence": "L20-31" },
      "tables": { "value": "VBRK, VBRP, KNA1", "evidence": "L45-70" },
      "logic": { "value": "按开票日期汇总，无税额处理", "evidence": "L80-130" },
      "output": { "value": "cl_salv_table 网格", "evidence": "L140" } } },
    { "name": "ZSD_SALES_US", "package": "ZSD_DEV", "facts": { "selection": { "value": "P_BUKRS/P_GJAHR", "evidence": "L18-25" }, "tables": { "value": "VBRK, VBRP, KNA1, TAX", "evidence": "L48" }, "logic": { "value": "含销售税计算", "evidence": "L90-140" }, "output": { "value": "REUSE_ALV_GRID_DISPLAY", "evidence": "L150" } } }
  ],
  "verdict": "ZSD_SALES_US 覆盖 CN 的字段需求但无公司代码层控制；建议以 US 为基线合并",
  "recommendation": [{ "action": "keep-as-base", "program": "ZSD_SALES_US", "reason": "字段更全，有税额逻辑" }]
}
```
facts 的 key 必须出现在 `dimensions` 中，或为 `other`；每个 fact 必须有 `value` 与 `evidence`。
5. **渲染**：

```bash
node <skill-dir>/scripts/compare-programs.mjs --input compare.json --out .abap/docs
```
输出 `.abap/docs/compare/<name-sanitized>.md` + `.html`（裁决矩阵、维度差异表、并排事实、建议）。退出码 `0` 正常、`2` 输入非法。

6. **交付**：先给一句话结论与差异最大的 2–3 维，再给报告路径与「待确认」项。

## 硬约束

- 只读；不修改任何程序；不改写结论来源。
- 差异必须有证据（行号/文件）；推断的差异标 `inferred`。
- 不把「哪一个更好」写成绝对判断；给适用场景与取舍，最终决定由用户/顾问。
