---
name: abap-symptom
description: 单个 SAP 故障的只读根因分析 —— 从 dump、错误消息、TCode、程序、作业、用户线索出发，8 类归因，给 2–3 个假设、确认路径与 SAP Note 关键词，并生成 incident facts 页。use when asking 排障 / 这个 dump 什么原因 / 程序报错 / 作业失败 / 传输后异常 / 这个功能不工作。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-ops
---

# abap-symptom — 只读故障分析

对一个具体故障做**证据优先**的逐步根因分析。全程只读：不改代码、不改配置、不改数据、不跑新 trace。必要时可委托 `abap-debugger`（只读诊断角色）。

## 入口线索

dump id/文本、错误消息（类/消息号）、TCode、程序名、作业名、用户 ID、发生时间、频率、最近是否传过传输。

## 流程

1. **提取线索**：把用户给的一切列成 `clues`（缺失项标注，不要补全）。
2. **默认 quick-dump**：只查 dump 相关（`abap dumps --json` 定位 → `abap select` 不用于 dump 详情当权限不足时，改用 dump 摘要字段）。
3. **必要时升级 full**：非 dump 故障、有变更历史、间歇性、只影响部分用户、或 quick 证据不足。
4. **收集事实**（用现有 CLI）：
   - 相关源码：`abap pull <OBJ>` / `abap inspect <OBJ>`（只读拉本地看，不改 SAP）
   - 调用者：`abap where-used <OBJ> --json`
   - 程序/业务码：`abap tcode <CODE> --json`
   - 变更历史：`abap select --table E071 --where "OBJ_NAME = '<OBJ>'" --fields TRKORR,PGMID,OBJECT,OBJ_NAME --json` + `abap transport show <REQ> --json`
   - 作业：`abap select --table TBTCO --where "JOBNAME = '<JOB>'" --json`（必要时 `TBTCP`）
   - IDoc：`abap select --table EDIDC --where "DOCNUM = '<N>'" --json`
   - 消息文本：`abap select --table T100 --where "SPRSL = 'E' AND MSGNR = '<NO>'" --json`
   - 激活状态：`abap inspect <OBJ> --activation --json`
5. **8 类归因**（脚本模板）：数据/类型错误、空指针/越界、权限、配置/主数据缺失、锁/并发、传输/版本不一致、性能/超时、接口/外部系统。
6. **给 2–3 个假设**：每条 = 假设 + 支撑证据（文件:行/表字段/输出）+ 反证条件 + 确认路径（最省力的下一条只读命令或需用户在 GUI 看什么）。
7. **每轮最多问 3 个问题**；证据不足就停下来问，不猜根因。
8. **SAP Note 关键词**：只给标准可检索词（消息号、runtime error、程序名不用于公网检索）；不要声称"已有 Note"。

## 落 facts 页

```bash
node <skill-dir>/scripts/incident-facts.mjs --input incident.json --out .abap/reports
```

`incident.json`：
```jsonc
{
  "id": "dump-20261212-ZSD_SALES_REPORT", "kind": "dump | job | idoc | message | perf",
  "symptom": "用户执行 ZSD_SALES_REPORT 直接 dump",
  "clues": { "runtimeError": "STRING_OFFSET_TOO_LARGE", "program": "ZSD_SALES_REPORT", "user": "DEV_USER", "tcode": "ZSD01", "firstSeen": "2026-12-12 09:12" },
  "facts": [{ "source": "dumps feed", "statement": "...", "value": "..." }],
  "hypotheses": [{ "id": "H1", "statement": "...", "evidence": ["..."], "confirm": "abap inspect ...", "confidence": "medium", "status": "open" }],
  "noteKeywords": ["STRING_OFFSET_TOO_LARGE", "ZSD_SALES_REPORT"],
  "notReadable": [{ "what": "job log text", "reason": "not in scope" }]
}
```
输出 `.abap/reports/incident-<id>.md` + `.html`（事实页：线索、事实、假设与确认路径、未读项）。

## 硬约束

- 只读：不 `push/create/delete/activate/transport release`，不改业务数据。
- 不读业务表内容；`USR*`/HR/银行类表 `abap select` 会硬拒（返回 `SENSITIVE_TABLE`），不得绕过。
- 每个假设必须有可执行的确认路径；无法确认的标 `unconfirmed` 而不是给结论。
- 会话一次只追一个故障；多个疑点分开排。
