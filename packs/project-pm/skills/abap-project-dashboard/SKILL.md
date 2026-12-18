---
name: abap-project-dashboard
description: SAP 项目仪表盘与周报 —— 计划（里程碑/团队/WRICEF/风险，人填）加上系统只读实绩（传输、包对象、未激活、dump），输出项目 HTML 页与每周状态 Markdown。use when asking 项目进度 / 项目仪表盘 / 每周状态报告 / 里程碑 / WRICEF 跟踪 / 上线切换就绪 / 团队交接。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-pm
---

# abap-project-dashboard — 项目仪表盘

一个项目一个 JSON 模型（计划由人维护）+ 一份只读实绩 → 一页自包含 HTML + 周报 Markdown。所有数字可追溯到输入与采集时间。

## 何时用

- PMO 周报、里程碑/风险汇报
- WRICEF 项进度跟踪（req → FS → TS → build → unit-test → fut → sit → done）与双负责人交接（`ownerFn` 业务顾问 / `ownerDev` 开发顾问）
- 上线前切换就绪检查（未完成 WRICEF、未释放传输、未激活对象、未决风险）

## 模型（`project.json`）

```jsonc
{
  "code": "SD-REPORT-2026", "name": "销售报表上线", "type": "implementation",
  "startDate": "2026-11-02", "endDate": "2026-12-19", "modules": ["SD"],
  "team": [{ "name": "张顾问", "role": "SD 功能顾问", "from": "2026-11-02", "to": "2026-12-19" },
           { "name": "李开发", "role": "ABAP 开发", "from": "2026-11-02", "to": "2026-12-10" }],
  "milestones": [{ "id": "M1", "name": "蓝图确认", "date": "2026-11-10", "status": "done", "owner": "张顾问" },
                 { "id": "M2", "name": "开发完成", "date": "2026-12-12", "status": "at-risk", "owner": "李开发" }],
  "wricef": [{ "id": "R01", "module": "SD", "title": "销售报表", "stage": "unit-test", "ownerFn": "张顾问", "ownerDev": "李开发", "transport": "DEVK900123" }],
  "risks": [{ "id": "K1", "title": "VA05 口径差异", "severity": "medium", "owner": "张顾问", "status": "open" }],
  "actuals": { "asOf": "2026-12-17", "transports": { "released": 1, "open": 2 }, "packageObjects": 4, "inactiveObjects": 0,
               "dumps": { "count": 3, "top": "STRING_OFFSET_TOO_LARGE" } }
}
```
- `stage` ∈ `req | fs | ts | build | unit-test | fut | sit | done`。
- `milestone.status` ∈ `planned | done | at-risk | late`；`risk.severity` ∈ `high | medium | low`。
- `actuals` 为可选：采集方法见 [references/collect-queries.md](./references/collect-queries.md)；未采集时写 `null` 并在报告显示 not collected。

## 流程

1. **选/建项目**：读已有 `.abap/work/projects/<CODE>/project.json`；新项目先问清 code/类型/起止/模块/团队/里程碑。
2. **更新计划**：只改人给的部分（里程碑、WRICEF 阶段、负责人、风险），不要动 `actuals`。
3. **采集实绩**（可选、只读）：按 references 的命令拉传输/包对象/未激活/dump，写 `actuals` 与 `asOf`。
4. **生成页面**：

```bash
node <skill-dir>/scripts/dashboard.mjs --input project.json --out .abap/reports
```
输出 `.abap/reports/<CODE>-dashboard.html`、`<CODE>-dashboard.md`、`<CODE>-status-<asOf>.md`（周报摘要）；脚本退出码 `0` 正常、`2` 输入非法。

5. **周报**：先报需关注项（at-risk/late 里程碑、超过交接日的 ownerDev、未分配负责人的 WRICEF、未释放传输、未激活对象、open 的高风险），再给进度数字，最后列下周动作。

## 脚本自动检查（写进报告）

- 里程碑 `at-risk`/`late` 且日期在 `endDate` 前 → 红色；
- WRICEF 阶段非 `done` 且 `ownerDev`/`ownerFn` 缺失 → 未分配；
- 团队条目 `to` 已过 `actuals.asOf` 但 WRICEF 未完成 → 交接队列；
- `inactiveObjects > 0` 或 `transports.open > 0` 时上线就绪提示；`dumps.count > 0` 标关注；
- `actuals.asOf` 与今天差距 > 7 天 → 标 `stale`。

## 硬约束

- 不改 SAP；实绩只读并在报告标 `asOf`。
- PM 的填写值优先；系统数字与计划冲突时并列展示，不擅自改计划。
- 不读业务数据、不读 `USR*`/HR/银行表。
