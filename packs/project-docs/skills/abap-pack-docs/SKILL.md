---
name: abap-pack-docs
description: project-docs 技能包路由（文档与交接阶段）—— 程序反向规格书、接口字段映射规格、同类程序对比报告；只写文档事实、不编造。use when asking 写规格书 / FS / TS / 程序说明 / 接口映射 / 字段映射 / 两个程序对比 / 交接文档。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-docs
---

# abap-pack-docs — 文档与交接（pack router）

本包面向**设计文档与交接**。所有内容以**源码与元数据事实**为基础；渲染与校验由脚本完成，叙述由文档代理撰写并保留证据来源。**不编造、不画不存在的屏幕**（屏幕级绘制是后续能力）。

## 路由表（权威）

| 用户意图 | 目标 skill |
|---|---|
| 把一个程序/类/Codes 反向写成 FS/TS 规格（MD/HTML） | `abap-spec` |
| 接口字段映射定义书、源→目标字段映射与校验 | `abap-interface-spec` |
| 2–5 个同类程序并排对比（模块/国家/角色分叉），裁决矩阵与差异 | `abap-compare-programs` |

## 阶段工作流

```
收料：对象名 → abap pull <OBJ>（或本地已拉的文件）+ abap inspect + where-used
访谈：读者/格式/深度/语言 → 歧义分 ≤3 再动笔
抽取：源码结构、调用、表、消息（T100）、文本元素（pull --textpool）
成文：abap-analyst 抽事实 → abap-doc-writer 按 spec.json 写正文 → 脚本渲染
复核：abap-critic 逐断言对照证据（可选，L3 时必做）
交付：.abap/docs/<OBJ>/ 或 .abap/docs/interfaces/<ID>/ ，列「事实 / 推断 / 待确认」
```

## 硬约束

1. **事实可追溯**：正文每条功能断言附 `evidence`（文件:行 / 命名对象 / 表字段 / 命令输出）；没证据的标 `[inferred]` 进 assumptions/openQuestions。
2. **不编造**：不写系统里没有的表、消息号、屏幕（本版无屏幕读取能力）、性能数字。
3. **敏感数据**：文档只写元数据与源码逻辑；不写业务数据值；`USR*`/HR/银行表不读。
4. **只读**：不改 SAP 对象；拉取用 `abap pull`（写本地）。
5. 语言：按用户指定（默认跟随对话语言）。

## 成员

- [abap-spec](../abap-spec/SKILL.md)
- [abap-interface-spec](../abap-interface-spec/SKILL.md)
- [abap-compare-programs](../abap-compare-programs/SKILL.md)
- agents：`abap-analyst`（业务/结构分析）、`abap-doc-writer`（文档撰写）、`abap-critic`（断言复核）
