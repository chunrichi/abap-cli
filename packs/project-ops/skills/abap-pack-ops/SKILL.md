---
name: abap-pack-ops
description: project-ops 技能包路由（上线与运维阶段）—— 发布前传输就绪度、运维健康报告、单个故障的只读根因分析。use when asking 这些请求能不能进 QA / 发布前检查 / 有没有未激活对象 / 运维周报 / 系统健康 / dump 趋势 / 作业失败 / IDoc 错误 / 这个 dump 什么原因。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-ops
---

# abap-pack-ops — 上线与运维（pack router）

本包覆盖**发布前**与**上线后运维**两个阶段，全是**只读**能力：不写 SAP 对象、不上传输、不读业务明细。三个子 skill 各管一件事，按意图命中**唯一**一个再加载其 SKILL.md。

## 路由表（权威）

| 用户意图 | 目标 skill | 触发关键词 |
|---|---|---|
| 传输请求能否进 QA/PRD、未激活对象、共享对象、CAB 说明 | `abap-transport-readiness` | 就绪度 / 发布前检查 / 能不能进 QA / 未激活 / 传输检查 |
| 系统级运维健康报告（dump 分组、失败作业、更新错误、IDoc 错误、上期对比） | `abap-ops-report` | 运维报告 / 健康检查 / 周报 / dump 趋势 / 作业失败 / IDoc |
| 一个具体故障的根因分析（dump/报错/超时/job 失败），给假设与确认路径 | `abap-symptom` | 排障 / 这个 dump 为什么 / 报错原因 / 根因 / 慢 |

模糊不清时先问 1 个澄清问题：是「整个系统这一周的健康」还是「这一个故障」，前者走 `abap-ops-report`，后者走 `abap-symptom`。

## 阶段工作流

```
发布前：  abap-cli-setup（profile test / whoami；ICF 版本）
        → abap-transport-readiness（collect → tr-readiness.mjs → verdict）
        → 有 blocked/check：逐条给修复建议（abap-cli-edit / setup）；release 仍需人工 --yes
上线后：  abap-ops-report（采集全天/一周数据 → 出报告 → 标出需转排障的条目）
        → 需要深入单条 → abap-symptom（只读 → 假设 + 确认路径 + SAP Note 关键词）
```

## 数据从哪来（只用现有 CLI，不引入新命令）

- 表数据：`abap select --table <T> ... --json`（内置 ICF `/data`；需 `S_TABU_DIS` 权限；敏感表硬拒，见 `abap-cli-data`）。
- dump：`abap dumps [--limit N] [--user <u>] --json`。
- 对象/激活/锁：`abap inspect <obj> --activation --locks --json`、`abap where-used <obj> --json`。
- 传输：`abap transport list --open --json`、`abap transport show <req> --json`。
- 权限不足或表不可读时：报告写 **not readable**，绝不写"没有"。

## 通用硬约束

1. **只读**：不调用 `push/create/delete/activate/transport release`；发现需要修复时只给命令建议。
2. **数据最小化**：不读业务数据行、不读 `USR*` / HR / 银行表；`abap select` 会直接拒绝这些表。
3. **事实与推断分开**：报告里「事实」带来源（表名/字段/命令），「推断」标 `[inferred]` 并写确认路径。
4. **先定验收再看证据**：先写"到哪里算就绪/健康"，再贴数字；缺数据就说缺什么。

## 成员

- [abap-transport-readiness](../abap-transport-readiness/SKILL.md)
- [abap-ops-report](../abap-ops-report/SKILL.md)
- [abap-symptom](../abap-symptom/SKILL.md)
- agent：`abap-debugger`（只读诊断角色，故障分析时由主 agent 委托）

## 脚本约定

每个 skill 的 `scripts/` 是**离线报告生成器**：读 `--input <collect.json>`，输出 Markdown + 自包含 HTML 到 `--out <dir>`（默认 `.abap/reports`）。采集由 agent 用上面的 CLI 命令完成并落成 JSON；脚本不连 SAP、不联网、不写业务文件。
