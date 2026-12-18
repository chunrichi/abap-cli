---
name: abap-transport-readiness
description: 发布前传输就绪度检查（源端，只读）—— 汇总传输请求里的未激活对象、锁、本地包对象、同对象在其它开放请求、未释放依赖，逐请求给 ready/check/blocked 并生成报告与 CAB 事实摘要。use when asking 这些请求能不能进 QA / 发布前检查 / 有没有未激活对象 / 传输就绪度 / CAB 变更说明。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-ops
---

# abap-transport-readiness — 传输就绪度（源端）

只读检查一组传输请求是否具备进入 QA/PRD 的条件。**不 release、不 import、不改对象**。目标系统比对（读远端 TADIR/VRSD）暂不在本版范围；需要时在报告里标注 `target compare: not checked`。

## 何时用

- 发布窗口前、把请求交给 Basis 之前，确认「这些请求能不能走」
- 请求里有对象未激活 / 被他人锁 / 对象同时挂在别的开放请求里
- 需要一份给 CAB 的事实清单（请求、对象、风险点、回滚事实）

## 采集（用现有 CLI，落成 collect.json）

1. 选请求：`abap transport list --open --json` 或用户给定的请求号列表；逐个 `abap transport show <REQ> --json`。
2. 若需精确表数据（权限允许时）：
   - `abap select --table E070 --where "TRKORR = '<REQ>'" --json`（请求头：状态、owner、描述）
   - `abap select --table E071 --where "TRKORR = '<REQ>'" --json`（对象清单：PGMID/OBJECT/OBJ_NAME）
   - `abap select --table E071 --where "OBJ_NAME = '<OBJ>'" --fields TRKORR,PGMID,OBJECT,OBJ_NAME --json`（找同对象其它开放请求）
   - `abap select --table DWINACTV --json`（未激活对象；S/4HANA 757 上该表不存在，会返回 `TABLE_NOT_FOUND` exit 8 → 改用逐对象 `abap inspect <OBJ> --activation --json`，未采集的写 `not collected`）
   - `abap select --table D010TAB --where "MASTER = '<TABL>'" --json`（DDIC 依赖表）
3. 锁：`abap inspect <OBJ> --locks --json`。
4. 依赖：`abap where-used <OBJ> --json`（只对新增/修改的 DDIC 对象查，限量）。
5. 把结果整理为 `collect.json`（结构见下），字段缺什么写 `null` / `unknown`，**不要猜**。

```jsonc
{
  "generatedAt": "2026-12-17T22:00:00Z",
  "system": "S4H / 100",
  "requests": [
    {
      "number": "DEVK900123", "description": "SD sales report", "owner": "DEV_USER", "status": "D",
      "tasks": [{ "number": "DEVK900124", "owner": "DEV_USER", "status": "D" }],
      "objects": [
        { "type": "PROG", "name": "ZSD_SALES_REPORT", "package": "ZSD_DEV",
          "inactive": false, "lockedBy": null, "inOtherOpenRequest": "DEVK900130",
          "hasUnreleasedDependency": false, "dependency": null }
      ],
      "target": { "checked": false, "diverged": [], "missingInTarget": [], "olderThanTarget": [] }
    }
  ]
}
```

## 判定规则（脚本强制实现）

| 结论 | 条件 |
|---|---|
| `blocked` | 任一对象未激活；任一对象被他人锁定；任一对象依赖的 DDIC 对象未释放（`hasUnreleasedDependency: true`） |
| `check` | 对象同时挂在其它开放请求（导入顺序风险）；对象在本地包（`$*`）；目标系统比对发现 diverged/missing/older；对象有锁但属于本人（需确认）|
| `ready` | 以上都没有（且目标比对未做时报告注明 `target compare: not checked`） |

## 生成报告

```bash
node <skill-dir>/scripts/tr-readiness.mjs --input collect.json --out .abap/reports
```

输出：`.abap/reports/tr-check.md` + `tr-check.html`（自包含、含逐请求 verdict 与原因、CAB 事实摘要：请求/对象/风险等级/回滚事实）。脚本退出码：`0` 全部 ready；`1` 存在 check/blocked；`2` 输入非法。

## 修复建议（只给命令，不执行）

- 未激活：`abap activate <OBJ> --yes` 或 `abap inspect <OBJ> --activation` 复核
- 被锁：`abap inspect <OBJ> --locks` 查持有者；本人锁可 `abap push`/`abap unlock` 流程释放
- 未释放依赖：把 DDIC 对象并入同一请求或先建/释前序请求
- 同对象多请求：合并请求或调整导入顺序；本地包对象：确认是否确实无需传输
- 释放动作永远交人工：`abap transport release <REQ> --yes`（破坏性，需确认）

## 常见错误

| 现象 | 处理 |
|---|---|
| `select` 报 `AUTH_ERROR` / `QUERY_FAILED` | 无 `S_TABU_DIS` 或表未激活；改用 `inspect --activation` / `transport show` 的可得信息，并在报告标注未读项 |
| 请求 `TRANSPORT_NOT_FOUND` | 核对请求号与系统；只列当前系统可见的请求 |
| 采集不完整 | 报告保留 `unknown`，结论最高只能给 `check`，不得给 `ready` |
