---
name: abap-role-matrix
description: 角色与权限矩阵工作簿 —— 角色×T-code（F/C/D）×用户分配×权限对象，读取 AGR_* 表或新设计草案，自动做 SoD 冲突与基础检查，导出 HTML/CSV；支持 SU53 权限报错 triage。use when asking 角色设计 / 权限矩阵 / T-code 权限 / SoD 冲突 / 权限审计 / SU53 报错 / PFCG 角色整理。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-pm
---

# abap-role-matrix — 角色权限矩阵

一个角色工作簿 JSON → 一页 HTML + 每表 CSV。三类输入：从 SAP 只读同步、顾问新设计、SU53 报错 triage。**只读；USR\* 永不读**（用户只取 ID 与有效期，`AGR_USERS`）。

## 何时用

- 角色设计/重构后的权限矩阵评审
- SoD（职责分离）冲突自查与审计
- 某个用户执行 T-code 报权限错误，快速定位缺哪个对象/角色

## 数据（`roles.json`）

```jsonc
{
  "code": "SD-ROLES", "system": "S4H / 100", "generatedAt": "2026-12-17",
  "roles": [
    { "name": "Z_SD_REPORT_VIEW", "description": "销售报表只读", "type": "business",
      "tcodes": [{ "tcode": "ZSD01", "f": 1, "c": 0, "d": 0 }, { "tcode": "VA03", "f": 1, "c": 0, "d": 0 }],
      "authObjects": ["S_TCODE", "S_PROGRAM"],
      "users": [{ "userId": "UAT_SD1", "from": "2026-11-01", "to": "2026-12-31" }] }
  ],
  "triage": { "user": "UAT_SD1", "tcode": "ZSD01", "message": "没有权限", "checks": ["ZSD01 对应程序 ZSD_SALES_REPORT 的 S_PROGRAM", "角色 Z_SD_REPORT_VIEW 是否分配"] }
}
```
- `type` ∈ `business | technical | composite`；T-code 为 2–20 字符，允许 `A-Z 0-9 _ / - ( ) . +`（真实 SAP 事务码如 `/BCV/AUTH_CHECK`、`V-34`）；`f/c/d` 为 `0|1` 或 `?`（显示/更改/删除，不确定时标 `?`）；`from/to` 日期 `YYYY-MM-DD`。
- 从 SAP 同步（只读、权限允许时）：
  - `abap select --table AGR_DEFINE --fields AGR_NAME,PARENT_AGR,CHANGE_USR --json`（角色清单；该表没有 `AGR_TYPE`，业务/技术/组合类型由顾问确认）
  - `abap select --table AGR_TEXTS --fields AGR_NAME,SPRAS,TEXT --json`（短文本；拉取后在本地按 `SPRAS = 'E'` 过滤——`--where "SPRAS = 'E'"` 在 S/4HANA 757 会被 SAP 侧 where 解析器拒绝）
  - `abap select --table AGR_TCODES --fields AGR_NAME,TYPE,TCODE,EXCLUDE,DIRECT,INHERITED --json`（角色 T-code 清单；只取 `TYPE = 'TR'`——`OT` 是 URL/WebDynpro 等其它引用，不是 T-code；`DIRECT = 'X'` 为直接分配；F/C/D 级别不在此表，一律标 `?`）
  - `abap select --table AGR_USERS --fields AGR_NAME,UNAME,FROM_DAT,TO_DAT --json`（**只用 userId 与日期**）
  - `abap select --table AGR_1251 --fields AGR_NAME,OBJECT,FIELD,LOW,HIGH --json`（权限对象；范围字段是 `LOW`/`HIGH`）
  - 事务码校验：`abap tcode <CODE> --json`
  - 说明：缺 `S_TABU_DIS` 权限时这些表不可读 → 改为顾问新设计草案，并在报告注明「未从系统同步」。
- 新设计：先问清业务角色边界与常用 T-code（可用 `abap tcode` 校验存在），委托 `abap-analyst`/模块顾问（若已装 consulting pack）出草案，人工确认后落 JSON。

## 流程

1. 选模式：同步 / 新设计 / triage（三选一，先问清）。
2. 准备 `roles.json`（同步时只保留必要字段；不确定的级别写 `?` 字符串并在报告标出）。
3. 生成与检查：

```bash
node <skill-dir>/scripts/role-matrix.mjs --input roles.json --out .abap/reports
```
输出 `.abap/reports/<CODE>-role-matrix.html`、`roles.csv`、`tcodes.csv`、`users.csv`、`checks.md`（含 SoD 冲突与基础检查）。脚本退出码：`0` 无高严重度冲突、`1` 有 SoD 冲突、`2` 输入非法。

4. **交回人工**：SoD 冲突与权限缺失是**规则匹配**，逐条列给用户确认（是否误报/是否豁免/如何拆分角色），不自动改角色。

## 脚本强制检查

- SoD 规则库：`assets/sod-library.json`（可编辑；规则 = 一对 T-code 集合 A/B，角色同时含 A 与 B 即冲突）；冲突按规则 `severity` 标注。
- 重复角色名；T-code 格式/未校验；`d>0` 且落在敏感 T-code（库内 `criticalActions` 列表，如 `PFCG`/`SU01`/`F110`/`ME28`）→ 高风险提示；用户分配过期（`to < today`）；`f/c/d` 非 0/1。
- triage 模式下输出检查清单与判定（A=无 T-code 权限 / B=缺权限对象 / C=角色未分配 / D=其他），依据填写的 `checks` 与命中项。

## 硬约束

- 只读 SAP；**永不读 `USR*`**，不写/改角色或用户分配。
- 权限结论只是建议；最终授权按企业流程。
- SoD 规则库可按企业实际情况维护，改动需在报告里说明版本/日期。
