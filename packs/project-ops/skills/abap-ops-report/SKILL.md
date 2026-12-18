---
name: abap-ops-report
description: 只读运维健康报告 —— 按时间窗汇总 ST22 dump（按错误/程序分组并与上期对比）、异常后台作业、更新错误、IDoc 错误、相关传输，输出正式 HTML/Markdown 报告。use when asking 运维报告 / 健康检查 / 周报 / dump 趋势 / 作业失败 / IDoc 错误 / 这个星期系统怎么样。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-ops
---

# abap-ops-report — 运维健康报告

面向运维/AMS 的只读系统健康汇总。**不修任何东西**，不读业务数据、job log 明细或 IDoc 数据段。无 LLM 判断：采集 → 脚本建模 → 报告里的事实全部可追溯到表/命令。

## 何时用

- 例行巡检（每日/每周报告）
- 上线后 hypercare 期间的健康总结
- 导入传输后看有没有新增 dump / 作业失败 / 更新错误
- 用户只说「最近系统怎么样」且要的是一份报告而不是单个故障

## 时间窗

默认昨天 → 今天；最长 31 天；用户给反了就交换；超过 31 天先问一次再截断。开始前先打印期间，让用户有机会改。

## 采集（用现有 CLI，落成 collect.json）

1. dump：`abap dumps --limit 200 --json`（按 `runtimeError` / `program` 分组计数；每个分组保留样例 id、用户、时间）。
2. 后台作业异常：`abap select --table TBTCO --where "STATUS = 'A'" --json`（`ABORTED`）或按时间窗 `SELECT`；`TBTCP` 取步骤（只取必要字段）。
3. 更新错误：`abap select --table VBHDR --json`（必要时配 `VBDATA` 只取主键，不读数据段）。
4. IDoc 错误：`abap select --table EDIDC --where "STATUS = '51'" --json`（或 `>= '50'`）。
5. 相关传输：`abap select --table E070 --fields TRKORR,TRFUNCTION,TRSTATUS,TARSYSTEM,AS4USER --json`（窗口内有变更的请求，用于关联 dump 程序；请求短文本另查 `abap select --table E07T --where "TRKORR = '<REQ>'" --fields TRKORR,LANGU,AS4TEXT --json` 后本地按 `LANGU` 过滤——E070 没有 `AS4TEXT`，且 SAP 侧 where 解析器会拒绝直接按 `LANGU` 过滤）。
6. 上期对比：上期报告的摘要数字（`previous` 字段）。

```jsonc
{
  "period": { "from": "2026-12-10", "to": "2026-12-17" },
  "system": "S4H / 100",
  "dumps": { "readable": true, "groups": [
    { "runtimeError": "STRING_OFFSET_TOO_LARGE", "program": "ZSD_SALES_REPORT", "count": 3, "sampleIds": ["20261210..."], "lastSeen": "2026-12-12 09:12" }
  ]},
  "jobs": { "readable": true, "items": [{ "name": "ZSD_NIGHTLY", "count": 2, "status": "ABORTED", "lastRun": "2026-12-12 02:00" }] },
  "updateErrors": { "readable": false, "reason": "no VBHDR authorization" },
  "idocs": { "readable": true, "items": [{ "messageType": "ORDERS", "status": "51", "count": 4 }] },
  "transports": [{ "number": "DEVK900123", "owner": "DEV_USER", "date": "2026-12-11", "description": "SD sales report" }],
  "previous": { "dumps": 5, "jobs": 1, "updateErrors": 0, "idocs": 2 },
  "focusPrograms": ["ZSD_SALES_REPORT"]
}
```

**不可读语义**：某类数据没权限/表不存在时写 `{"readable": false, "reason": "..."}`；报告显示 **not readable**，绝不显示 0 / none。

## 生成报告

```bash
node <skill-dir>/scripts/ops-report.mjs --input collect.json --out .abap/reports
```

输出 `.abap/reports/ops-report-<to>.md` + `.html`：封面（系统/期间）、摘要与 KPI、dump 分组与上期增减、异常作业、更新错误、IDoc 错误、相关传输、未读区、建议转排障条目。脚本退出码 `0` 正常、`2` 输入非法或期间非法。

## 交付规则

1. 先报事实：周期、读取状态、关键数字、与上期变化最大的项。
2. 说明「不可读」的类别与原因（权限/表），不粉饰。
3. 需要深入某条 dump / 作业时，建议转 `abap-symptom`，**不要自动开始**。
4. 报告里的「建议」是推断，需标注并可被驳回。

## 敏感与权限

- 不读用户姓名（只保留 `AS4USER` / dump 用户名 ID），不读业务单据表。
- `select` 无权限时会报错：在 collect.json 把该类标 `readable:false`，继续其余部分。
- 敏感表（`USR*`、HR、银行）`abap select` 直接拒绝，不要重试。
