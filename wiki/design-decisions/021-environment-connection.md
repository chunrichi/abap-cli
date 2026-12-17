---
type: reference
title: 环境变量提供连接信息（SAP_*）
description: 运行时用 SAP_* 环境变量覆盖 profile 连接字段或定义无文件的 env 连接；SAP_PASSWORD 绕过凭据存储，所有值不落盘
tags: [abap-cli, design-decisions, config, credentials, environment]
created at: 2026-12-17 21:50:00
changed at: 2026-12-17 21:50:00
---

# 021 — 环境变量提供连接信息（SAP_*）

## 决策

在运行时从 `SAP_*` 环境变量读取连接信息，作为 profile / 凭据存储之外的一层来源：

- `SAP_URL` / `SAP_USER` / `SAP_PASSWORD` / `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` 覆盖已解析 profile 的同名字段；
- 没有绑定任何存储 profile 时（没有 `.abap.json`、`system` 缺失或为 `"env"`），`SAP_URL` + `SAP_USER` 定义一个完整的 `env` 连接（client 默认 `100`、language 默认 `EN`），不需要 `systems.json`；
- `SAP_PASSWORD` 优先于凭据存储；设置后完全跳过凭据存储，不再要求可用的 keychain / file vault；
- `SAP_TRANSPORT` / `SAP_PACKAGE` 只在 `.abap.json` 未设置对应字段时填补工作区默认值；
- 环境值只存在于进程环境，不写入 `systems.json`、`.abap.json` 或凭据存储。非法值报 `CONFIG_ERROR` 并在 `details.env` 指出变量名；`profile show` 列出 `envOverrides` 并把 `password` 标为 `env`；`doctor` 用变量名列表报告 `env.connection`（绝不输出值）。

## 上下文

Linux 无头服务器、容器、CI 与 MCP 宿主常常没有桌面 keychain，也不希望为了连接 SAP 写任何 profile / workspace 文件。加密 file vault（020）解决了持久化问题，但仍有“把密码落盘”和“先建 profile”这两个步骤。另一方面，已有 `SAP_URL` / `SAP_USER` / `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_TRANSPORT` / `SAP_PACKAGE` 这些 `init` 环境变量名字，以及 `.env.example` 模板；把它们扩展成完整的运行时连接来源，不需要发明第二套命名。

`.abap.json` 仍决定工作区默认值（`transport` / `package` / `sourceDir`）；环境只是连接信息的来源，不改变对象文件的本地布局。

## 被否决方案

- **把 `SAP_PASSWORD` 写进凭据存储**：环境变量是每次进程启动时的输入，写入存储会把临时凭据持久化、产生陈旧副本，也破坏“环境值不落盘”的承诺。
- **环境变量直接替换凭据存储 / 默认无 keychain**：交互式桌面用户仍需要持久、加密、按 profile 隔离的密码存储；环境源是显式 opt-in 的运行时覆盖。
- **让 `.abap.json` 绑定缺失 profile 时静默回退到 env**：workspace binding 是一个明确引用，指向不存在的 profile 说明配置错了；静默改连 env 会掩盖拼写错误。要使用 env 连接，工作区应不写 `system` 或写 `"env"`。
- **新增 `ABAP_CLI_*` 连接变量名**：与既有 `SAP_*`（`.env.example`、`init`）重复且割裂；沿用 `SAP_*` 一套名字。
- **自动加载 `.env` 文件**：会把文件变成隐式凭据来源，扩大泄漏面；`.env` 只作为 shell 模板，由用户自行导出。

## 当前代价

- 环境变量对同用户的其它进程和子进程可见（`abap mcp` 的子进程继承环境），这是所有环境变量的共性；`.env` 与进程环境都不得进入版本控制或日志。
- 已绑定的 stored profile 会被 env 同名字段覆盖；shell 里残留的 `SAP_URL` / `SAP_PASSWORD` 会改变实际连接目标（`profile show` 的 `envOverrides` 与 `doctor` 的 `env.connection` 用于诊断）。
- 环境提供的连接不是持久 profile：`abap profile list` / `export` 不包含它；`textpool` 能力无法写回 profile，只在当次调用内使用探测结果。
- `--schema` 不描述环境变量，相关契约由 `docs/configuration.md` 与 setup skill 说明。

## 后果

- **正面**：容器 / CI / 沙箱 / MCP 宿主可以零文件、零凭据存储连接（`SAP_URL=... SAP_USER=... SAP_PASSWORD=... abap whoami`）；`SAP_PASSWORD` 可临时覆盖 stored profile 而不落盘；`profile test env` 可用同一套四层探测诊断环境连接。
- **负面**：多了一层需要文档化的配置来源；`loadConfig` 的缓存需要随环境变量变化失效（用环境签名）；部分代码路径（`profile` CRUD、`export`）刻意只面向存储 profile，环境覆盖不改变其语义。

# references

- 实现：[`src/abap_cli/config/env-config.ts`](../../src/abap_cli/config/env-config.ts)、[`src/abap_cli/config/project-config.ts`](../../src/abap_cli/config/project-config.ts)、[`src/abap_cli/clients/probe.ts`](../../src/abap_cli/clients/probe.ts)、[`src/abap_cli/flows/setup/doctor-checks.ts`](../../src/abap_cli/flows/setup/doctor-checks.ts)
- 配置文档：[docs/configuration.md](../../docs/configuration.md#environment-provided-connections-sap_)
- 相关决策：[009 — 认证只保留 basic](009-basic-auth-only.md)、[020 — 无 keychain 环境用加密文件 vault 兜底](020-portable-credential-vault.md)
