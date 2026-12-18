---
type: command
title: abap pack
description: "可选技能包管理（list / add / remove / status）：把非开发阶段的 skill 与 agent（上线运维、评审测试、文档交接、项目管理、顾问）按需安装到工作区 agent 目录，纯本地、离线。"
tags: [abap-cli, command, pack, local, skills, agent, offline]
created at: 2026-12-18 00:45:00
changed at: 2026-12-18 00:45:00
---

# abap pack

`abap pack` 管理随 npm 包分发、但**不默认安装**的可选技能包（`packs/<id>/`）。核心安装（`abap init --agent <target>`）只拷贝 6 个开发向 skill 与 `abap-developer`；项目需要的其它阶段能力（发布运维、质量评审、文档交接、项目管理、业务/Basis 顾问）用 `abap pack add` 按需引入。

它不改 SAP、不读凭据、不联网：只复制包内 `packs/<id>/` 的 skill 目录、agent md 与规则模板到目标目录树，并把安装记录写进 `.abap/packs.json`（含 `agentTarget` 与每个 pack 的文件清单），供 `status` / `remove` 使用。

## Usage

```bash
abap pack list [--json]
abap pack add <packs...> [--agent <agents|copilot|claude|cursor|generic>] [--force] [--json]
abap pack remove <packs...> [--json]
abap pack status [--json]
abap pack <subcommand> --schema --json
```

## Options

| Subcommand | Option | 说明 |
|---|---|---|
| `add` | `--agent <target>` | 目标目录树（`agents` / `copilot` / `claude` / `cursor` / `generic`）；首次必须给，之后可省略（读 `.abap/packs.json#agentTarget` 或 `abap init --agent` 记录的目标） |
| `add` | `--force` | 覆盖已存在文件与规则模板（默认跳过） |
| 全部 | `--json` / `--pretty-json` | 统一 JSON 信封（脚本/管道用） |
| 全部子命令 | `--schema` | 输出该子命令的参数契约（不写盘） |

## 行为与安装位置

- 目录映射与 `abap init --agent` 一致：`<vendorDir>/skills/<skill>/**`（如 `.claude/skills/`）、`<vendorDir>/agents/<agent>.md`；规则模板写 `.abap/rules/<file>`（已存在不覆盖，除非 `--force`）。
- 安装前先预检所有 pack id：未知 pack 报 `NOT_FOUND`（exit 8），不落半套文件。
- `remove` 只删除清单里记录的文件并清理空目录；规则模板只有由 pack 写入时才记为 pack 文件。
- `status` 报告：安装版本 vs 随包版本、文件缺失、每个 SKILL.md 行数（预算 250 行）、`requires.commands` 是否都在当前 CLI 命令表里；不完整时标 `DRIFT`。
- 随包 pack：`project-ops`、`project-quality`、`project-pm`、`project-docs`、`project-consulting`（每个含 router skill + 原子 skill + agent + 离线报告脚本）。

## Examples

- 看有哪些包：`abap pack list`
- 安装运维与质量包到 Claude Code 目录：`abap pack add project-ops project-quality --agent claude`
- 查看完整性：`abap pack status --json`
- 移除：`abap pack remove project-ops`

## Expected Output

文本模式：`Installed N pack(s) into .claude/ (target claude): ...`、`files: X written, Y skipped`、`manifest: .abap/packs.json`；`--json` 返回 `{ status, data: { target, added, updated, files, rules, manifest } }` 信封。失败走 stderr，`Error [<CODE>]: ...` 并带分类退出码（`USAGE` 2 / `CONFIG_ERROR` 3 / `VALIDATION_ERROR` 7 / `NOT_FOUND` 8）。

## 前置条件与坑

- pack 里的 skill 不拥有 CLI 命令（不写 `metadata.commands`）；它们组合现有命令（`select`、`dumps`、`check`、`test`、`inspect`、`where-used`、`transport`、`tcode`…）。技能包脚本是离线渲染器（`--input collect.json`），采集由 agent 用现有命令完成。
- 装好 pack 后，核心 meta skill `abap-cli` 不逐个列 pack skill；直接按 pack router（`abap-pack-*`）的 description 命中加载，不预加载全部正文。
- 工作区已由 `abap init --agent <target>` 装过核心技能（或之前 `pack add` 过）时，`pack add` 可省略 `--agent`；若两者都没做过，首次必须显式 `--agent`。
- 包内 `pack.json` 是清单事实源；改动 pack 内容后需同步 `version` 并跑 `npm run check-skills-drift`。

# More

- 设计说明：[`skills/README.md`](../../skills/README.md) 的「Skill Pack」一节与 [023 号设计决策](../design-decisions/023-optional-skill-packs.md)。
- 安全边界：`abap select` 硬拒敏感表（`USR*`、`PA*`/`PCL*`/`HRP*`、银行明细表），错误码 `SENSITIVE_TABLE`；所有 pack 默认只读。

# references

- [docs/commands.md](../../docs/commands.md) — 生成参数参考
- [agent-integration.md](../../docs/agent-integration.md) — agent 输出契约
- [skills/README.md](../../skills/README.md) — 核心 skill 与 Skill Pack 索引
