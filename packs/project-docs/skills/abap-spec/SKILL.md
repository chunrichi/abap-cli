---
name: abap-spec
description: 单对象反向规格书（源码级，MD/HTML）—— 拉取程序/类/接口/函数组的源码与文本元素，做结构+调用+表+消息分析，输出功能/技术规格（含证据、假设与待确认项）。use when asking 写规格书 / FS / TS / 反向工程 / 交接文档 / 这个程序干什么的。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-docs
---

# abap-spec — 单对象规格书（源码级）

把已有 ABAP 对象（PROG / CLAS / INTF / FUGR / 含 DDIC 视图）写成可评审的功能/技术规格。**本版基于源码与元数据**：不做屏幕布局绘制、不做 AST/语义推理（列为后续能力）；所有结论必须有源码/元数据证据。

## 流程

1. **范围访谈**（一次 4 问，歧义分 0–10，≤3 才动笔）：读者（业务/开发/混合）、格式（MD / HTML / 两者）、深度（L1 概览 / L2 功能+接口 / L3 技术细节+逐条证据）、语言。
2. **取数**（只读）：
   - `abap pull <OBJ>` → 本地 AFF 源码（`.prog.abap` / `.clas.abap` 等）；本地已有则直接用。
   - `abap pull <OBJ>`（默认含文本元素；按会话语言；`--no-textpool` 跳过）。
   - `abap inspect <OBJ> --json`（元数据：包/描述/类型/language version）。
   - `abap where-used <OBJ> --json`（直接调用方/被调用方，L3 用）。
   - `abap fields <TABLE> --json`（文中引用的表字段解释）。
   - 消息文本：`abap select --table T100 --where "SPRSL = 'E' AND MSGNR = '<NO>'" --fields SPRSL,ARBGB,MSGNR,TEXT --json`（消息号字段是 `MSGNR`，不是 `MSGNO`）。
3. **分析**（可委托 `abap-analyst`）：业务目的、入口/选择条件、输入输出、主要处理步骤、涉及表（读/写）、消息、权限/增强点、异常与边界；每项写 `evidence`（`file:line` 或「表/对象」）。
4. **组装 `spec.json`**：

```jsonc
{
  "object": "ZSD_SALES_REPORT", "type": "PROG", "language": "zh",
  "reader": "developer", "level": "L2", "generatedAt": "2026-12-17",
  "scope": "月度销售报表：按客户/物料汇总开票金额与成本",
  "purpose": "……", "overview": "……",
  "selection": [{ "name": "P_BUKRS", "type": "BUKRS", "required": false, "description": "公司代码" }],
  "tables": [{ "name": "VBRK", "operation": "read", "purpose": "开票抬头", "evidence": "L45 SELECT" }],
  "flow": [{ "step": 1, "description": "读取选择条件", "evidence": "L32-40" }],
  "outputs": [{ "name": "ALV 网格", "description": "列：客户/物料/金额", "evidence": "L120 cl_salv_table" }],
  "messages": [{ "code": "ZSD001", "text": "没有符合条件的数据", "evidence": "L150" }],
  "evidence": [{ "claim": "按开票日期过滤", "source": "src/zsd_sales_report.prog.abap:52" }],
  "assumptions": ["假设 VKORG 来自选择屏幕默认值"],
  "openQuestions": ["是否需要包含贷项凭证？"]
}
```
L2 至少含 scope/purpose/tables/flow/outputs；L3 追加 messages、evidence 全量、where-used 调用链。

5. **复核**（可选）：`abap-critic` 逐条断言对照 `evidence`：无来源的移入 `assumptions` 或删。
6. **渲染**：

```bash
node <skill-dir>/scripts/spec-render.mjs --input spec.json --out .abap/docs
```
输出 `.abap/docs/<object>/<object>-spec.md` + `.html`（自包含）。脚本退出码 `0` 正常、`2` 输入非法（缺 object/证据缺失占比 > 30% 时给 warning 但仍渲染）。

7. **交付**：先给概览（对象/行数/主要表/入口），列 assumptions 与 openQuestions，再给文件路径。

## 硬约束

- 只读；不改 SAP；拉本地文件用 `abap pull`。
- 不编造屏幕/事务码/表/性能数字；未知写「未确认」。
- 业务数据不写进文档（只写字段/表名/逻辑）。
