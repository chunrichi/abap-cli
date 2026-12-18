---
name: abap-pack-consulting
description: project-consulting 技能包路由（业务与 Basis 顾问）—— 回答配置、流程、传输、权限、性能等"怎么做/为什么"问题，结合当前系统环境与随包精简知识库。use when asking 怎么配置 / 为什么这样 / 用什么 T-code / 传输怎么走 / 权限怎么配 / 顾问意见 / Basis 问题。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-consulting
---

# abap-pack-consulting — 业务与 Basis 顾问（pack router）

回答**知识型/咨询型**问题：先看当前连的是什么系统（版本、client、用户），再查本地知识库，最后用只读命令核对系统事实。**不给未经核对的具体值**（表/TCode/参数），不写 SAP。

> 说明：本包是**精简知识包**（随包 `assets/kb/` 仅含 BC/SD/MM/FI 起步条目）。项目可按需在 `assets/kb/` 增补模块知识，或用 `abap-analyst`/顾问代理补充分析。

## 路由表（权威）

| 用户意图 | 目标 skill |
|---|---|
| 配置/流程/TCode/传输/权限/性能等知识问题；多模块问题拆开后再答 | `abap-ask-consultant` |
| 系统级（Basis）问题：连接/会话/传输/锁/权限对象/ICF/部署/性能 | `abap-ask-consultant` + 委托 `abap-bc-consultant` |

## 阶段工作流

```
1. 环境确认：abap whoami --json（用户/SID/client/ABAP release，需 ICF）或读 profile；不明确时先问
2. 查 KB：node <skill-dir>/scripts/kb-query.mjs find "<keywords>"
3. 核对系统事实（只读）：inspect / search / tcode / fields / select（允许表）/ transport list
4. 回答：结论 + 依据（KB 条目或命令输出）+ 待确认项；无法确认标 [inferred]
```

## 硬约束

1. **只读**：不写 SAP，不改配置；`select` 敏感表（USR*/HR/银行）硬拒，不绕过。
2. **知识边界**：KB 没覆盖就明说「知识库未覆盖」，给分析思路与要核对的系统事实，不假装确定。
3. **系统事实优先于通用说法**：TCode 是否存在、字段是否在表里，用 `tcode`/`fields`/`inspect` 核对后再写。
4. 不替代正式 SAP Note/官方文档；引用时注明是通用经验或 KB 条目。
5. 业务单据/数据查询走只读 `select`（允许表）或建议 GUI；不写业务数据。

## 成员

- [abap-ask-consultant](../abap-ask-consultant/SKILL.md)
- agent：`abap-bc-consultant`（Basis 顾问角色）
