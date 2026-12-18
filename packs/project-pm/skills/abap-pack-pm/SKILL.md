---
name: abap-pack-pm
description: project-pm 技能包路由（项目管理与权限治理）—— 项目仪表盘/周报/上线就绪页，角色权限矩阵与 SoD 冲突检查。use when asking 项目进度 / 每周状态报告 / 上线就绪 / 里程碑 / WRICEF 跟踪 / 角色设计 / 权限矩阵 / SoD 冲突 / SU53 权限报错。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-pm
---

# abap-pack-pm — 项目管理与权限治理（pack router）

面向 PM/PMO 与角色设计者。计划与状态由人编辑；**SAP 侧数据只读**（传输、包对象、未激活、dump）。不读业务数据、`USR*` 永不读。

## 路由表（权威）

| 用户意图 | 目标 skill |
|---|---|
| 项目仪表盘、WBS/里程碑、周报、WRICEF 进度、上线切换就绪、团队交接 | `abap-project-dashboard` |
| 角色设计、T-code 权限矩阵（F/C/D）、用户分配、SoD 冲突、权限报错 triage | `abap-role-matrix` |

## 数据采集（现有 CLI）

| 数据 | 命令（只读） |
|---|---|
| 开放/已释放传输 | `abap transport list --open --json` / `abap transport list --json`；逐请求 `abap transport show <REQ> --json` |
| 传输对象/请求头 | `abap select --table E070` / `--table E071`（允许则用，否则用 `transport show`） |
| 包内对象 | `abap list --package <PKG> --json` 或 `abap select --table TADIR --where "DEVCLASS = '<PKG>'" --json` |
| 未激活对象 | `abap select --table DWINACTV --json` |
| dump 摘要 | `abap dumps --limit 100 --json` |
| 角色/授权 | `abap select --table AGR_DEFINE/AGR_TEXTS/AGR_TCODES/AGR_USERS/AGR_1251 --json`（仅取角色、T-code、用户 ID、权限对象；**USR\* 不读**） |
| 事务码存在性 | `abap tcode <CODE> --json` |

## 硬约束

1. 计划、owner、里程碑日期由人给；系统实绩只读并可标注 `stale`（asOf 日期）。
2. PM 的填写值优先于 SAP 实绩；两者不一致时要提示「evidence ahead/behind」，不擅自覆盖。
3. 不写 SAP 任何对象；`select` 被 `SENSITIVE_TABLE` 拒绝的表不重试、不绕过。
4. 报告里区分「事实（SAP 读到的数字）」「计划（人填）」「推断（建议）」。
5. 权限/角色结论只是**检查建议**，最终授权由企业流程决定；SoD 冲突只是规则匹配，需人工复核。

## 成员

- [abap-project-dashboard](../abap-project-dashboard/SKILL.md)
- [abap-role-matrix](../abap-role-matrix/SKILL.md)
