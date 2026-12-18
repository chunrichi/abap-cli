---
type: reference
title: 可选 Skill Pack：核心保持开发向，非开发阶段能力按需安装
description: 核心分发只保留开发向 skill 与 abap-developer；项目其它阶段（运维/质量/PM/文档/顾问）以自包含的 packs/<id>/ 随包分发，由离线命令 abap pack 按需装入工作区；select 以硬拒敏感表兜底
tags: [abap-cli, design-decisions, skill-packs, agent-context, security]
created at: 2026-12-18 20:35:00
changed at: 2026-12-18 20:35:00
---

# 023 — 可选 Skill Pack：核心保持开发向，非开发阶段能力按需安装

## 决策

- 核心分发（`skills/` 6 个开发向 skill + `agents/abap-developer.agent.md`）与 `abap init --agent <target>` 的默认安装保持不变：**非开发阶段能力不默认进入任何用户工作区**。
- 面向项目其它阶段的 skill 与 agent 放进 `packs/<id>/`，随 npm 包一起分发（`package.json#files` 含 `packs`）。每个包的 `pack.json` 是唯一清单：`id` / `name` / `stages` / `version` / `router` / `skills` / `agents` / `rules` / `requires.commands`。
- 每个包提供一个 `abap-pack-<stage>` router skill + 若干原子 skill（目录自包含：`SKILL.md` + `references/` + `scripts/` + `assets/`，不引用包外路径）。核心 meta skill `abap-cli` 只加一条通用规则：意图命中已安装 `abap-pack-*` 的 description 就加载对应 router，由 router 再分发；meta 路由表不逐个列 pack 内 skill，避免随包变化漂移。pack 内原子 skill 的 `metadata.commands` 为空。
- 新增顶层命令 `abap pack`（`list` / `add <packs...> [--agent <target>] [--force]` / `remove <packs...>` / `status`），纯本地、离线、不读凭据、不连 SAP。安装目录与 `init --agent` 的 `VENDOR_DIR` 完全一致（`agents` / `copilot` / `claude` / `cursor` / `generic`），安装记录写到工作区 `.abap/packs.json`（含 `agentTarget` 与每个 pack 的文件清单）；`init --agent` 顺便记住目标目录，之后 `pack add` 可省略 `--agent`。
- 安装/卸载语义向安全侧倾斜：`add` 先预检所有 pack id 与源文件再落盘，已存在文件默认跳过（`--force` 才覆盖）；规则模板写到 `.abap/rules/`，默认不覆盖已有文件，且只有由 pack 写入的才记为包文件；`remove` 只删除清单里记录的文件并清理空目录；`status` 报告版本差异、缺失文件、每个 `SKILL.md` 行数（预算 250 行）与 `requires.commands` 是否都在当前 CLI 命令表里。
- 首批 5 个包：`project-ops`（`abap-transport-readiness` / `abap-ops-report` / `abap-symptom` + `abap-debugger`）、`project-quality`（`abap-review` / `abap-uat` + `abap-reviewer` / `abap-qa`）、`project-pm`（`abap-project-dashboard` / `abap-role-matrix`）、`project-docs`（`abap-spec` / `abap-interface-spec` / `abap-compare-programs` + 3 个文档 agent）、`project-consulting`（`abap-ask-consultant` 起步 KB + `abap-bc-consultant`）。随包 11 个 `.mjs` 脚本全部离线，只消费 `collect.json` / `review.json` / `uat.json` / `project.json` / `roles.json` / `spec.json` 等输入并渲染 md / html / json / csv；判定（verdict、回执、SoD 匹配、退出码）由脚本确定性完成，叙述与假设留给 agent。
- 隐私安全兜底下沉到核心 CLI：`abap select` 在任何 SAP 调用前硬拒 `USR*`、`PA*`、`PCL*`、`HRP*`、`LFBK`、`KNBK`、`BUT0BK`、`BUT0ID`，返回 `SENSITIVE_TABLE`（`VALIDATION_ERROR`，exit 7），没有绕过开关。`AGR_*` 授权表仍可读（角色矩阵只取 ID / T-code / 分配关系）。
- 边界明确：屏幕/GUI Status、AST/语义分析、ST03N 使用度、SM59 远端比对、掩码取样、`$TMP` harness、SAT trace 等核心 CLI 能力当时没有实现，也不在 pack 脚本里伪造（后续进展见 [024](024-phase2-core-capabilities.md)：核心新增了掩码取样、SAT traces、屏幕清单、源码分析与质量门禁；ST03N 使用度、SM59 远端比对、GUI Status、字段流水与 `$TMP` harness 仍不在核心范围）。

## 上下文

- 参考 `sc4sap` 的项目级工作方式：它把 31 个 skill、27 个 agent、约 25k 行模块 configs 与 68.7k 行脚本都放进一个资产树，并用 Claude Code 专属 hooks / slash 命令 / 模型前缀 / teamMode 串联。直接照搬会让默认上下文与维护面爆炸，且用户明确要求：**非开发类能力不要默认引入当前项目**，应由独立初始化命令按项目阶段引入。
- 现有 CLI 的只读原语已覆盖大部分数据源：`select` / `dumps` / `inspect` / `where-used` / `transport` / `pull` / `check` / `test`；缺的是面向阶段的组织方式、离线渲染与确定性判定。
- agent 上下文成本：默认只加载 `name + description`；pack 按需安装后，meta skill 仍是一张固定的小路由表，只有命中 router description 才加载包内 skill 正文。
- 安全基线：所有 pack 只读数据（写操作仍走核心命令的 `--yes` 与 tier 约束）；敏感表（账号凭据、HR 个人/薪酬/计划数据、银行明细）不得进入 agent 上下文。

## 被否决方案

- **把非开发 skill / agent 并入默认核心安装**：所有用户的项目都多出运维、PM、顾问等阶段的上下文与文件，违背「默认只面向开发」的诉求，也让核心 skill 命令归属与漂移检查承担无关内容。
- **整仓照搬 sc4sap**：Hooks / slash 命令 / 模型路由 / 前缀横幅 / teamMode 是 Claude Code 绑定层，不可移植；25k 行 configs 与行业/国家参考也不是本仓库的维护范围与知识强项；68.7k 行脚本无法可持续维护。
- **把 `assist` 类「写业务单据」能力或 SmartForm/Adobe 五件套纳入 pack**：前者违背只读数据基线，后者与本仓库的 AFF / 开发向工具链无关且依赖专用 SAP 侧实现。
- **在 pack 脚本里连 SAP 或联网**：会让渲染脚本依赖连接、凭据与网络状态，破坏离线可复现与可测试性；采集仍由 agent 用核心 CLI 命令完成，脚本只负责确定性渲染与判定。
- **重新引入扩展 / hook 机制**：已整体移除；pack 的加载只依赖宿主 agent 读取 SKILL.md 的约定，不新增运行时扩展点。

## 当前代价

- 内容版本需与 CLI 同线维护：`pack.json#version`、pack 内 `SKILL.md` frontmatter 的 `metadata.version` 必须等于 `package.json#version`；`check-skills-drift` 第 8 段校验清单、文件存在、版本、命令依赖与命名冲突，但不执行脚本，因此另由 `test/unit/pack-scripts.test.ts` 做全部脚本的 `node --check` 与关键功能冒烟。
- 当前 pack 提供的是源码级分析 / 报告 / 场景集：没有屏幕与 GUI Status 抽取、AST/语义分析、ST03N 使用度、SM59 目标系统比对、掩码取样与真实 `$TMP` harness；相关 skill 明确走源码 + `select` + `where-used` 的降级路线。
- `project-consulting` 只带 BC/SD/MM/FI 起步知识库，不是全量模块 configs；模块知识后续按模块拆成独立小 pack，不整包塞入。
- `rules/` 只是复制到 `.abap/rules/` 的模板，CLI 不自动加载或执行；是否被宿主读取决于宿主配置。
- `.abap/packs.json` 只记录当前工作区的安装状态；升级 CLI 后需要 `abap pack add <id> --force` 刷新包文件（`pack status` 会提示版本差异）。

## 后果

- **正面**：`abap init --agent` 的默认产物保持 6 个开发向 skill + `abap-developer` 不变；项目按阶段用 `abap pack list/add/status/remove` 离线引入 5 个包，全部带路由、脚本与 agent；`abap select` 对敏感表无条件拒绝，覆盖所有用户而不只 pack 用户；后续新增模块知识包只需加 `packs/<id>/` 并过漂移检查。
- **负面**：多维护一层 pack 内容、清单与脚本测试；pack 更新依赖用户重新执行 `pack add --force`；未实现的核心能力（屏幕/AST/使用度/远端比对等）需要另立设计，不应藏进 pack 脚本。

# references

- 包的安装实现：[`src/abap_cli/flows/setup/pack.ts`](../../src/abap_cli/flows/setup/pack.ts)、[`src/abap_cli/commands/pack.ts`](../../src/abap_cli/commands/pack.ts)
- 敏感表护栏：[`src/abap_cli/core/sensitive-tables.ts`](../../src/abap_cli/core/sensitive-tables.ts)
- 命令页：[`wiki/commands/pack.md`](../commands/pack.md)
- 清单与漂移检查：[`scripts/check-skills-drift.mjs`](../../scripts/check-skills-drift.mjs)
