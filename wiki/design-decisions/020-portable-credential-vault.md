---
type: reference
title: 无 keychain 环境用加密文件 vault 兜底
description: Linux 服务器 / 容器没有 Secret Service 时改用 ~/.abap-cli/vault 的 AES-256-GCM 文件存储；修 secret-tool 探测与错误语义；被否决方案与当前代价
tags: [abap-cli, design-decisions, keychain, credentials, linux, vault, security]
created at: 2026-12-17 21:00:00
changed at: 2026-12-17 21:00:00
---

# 020 — 无 keychain 环境用加密文件 vault 兜底

## 决策

凭据后端按以下顺序解析：

1. `ABAP_CLI_KEYCHAIN_BACKEND` 显式指定：`file` / `native` / `keytar` / `none` / `fixture`。
2. 默认先尝试**真正可用**的原生 OS keychain：macOS `security`、Windows `cmdkey.exe`、Linux `secret-tool`（用一个真实 `lookup` 探测 Secret Service，不再用会返回退出码 2 的 `secret-tool --help`）。
3. 原生不可用或探测失败时，自动落到**加密文件 vault**（`file` 后端）：`~/.abap-cli/vault/key`（32 字节随机 AES-256 密钥，0600）+ `~/.abap-cli/vault/secrets/<sha256>.json`（AES-256-GCM 信封，0600，account/kind 作为 AAD 绑定）；目录 0700。
4. 仅当 `file` 也不可用（home 不可写）才尝试显式可选的 `keytar`；否则 `CONFIG_ERROR` 给出清晰下一步。
5. Linux `secret-tool` 的退出码 1 仅在 stderr 为空时视为“条目不存在”；带 D-Bus / Secret Service 错误信息的退出码 1 抛 `CONFIG_ERROR`，写失败也包装成 `CONFIG_ERROR`。

macOS / Windows 上原生 keychain 可用时行为不变，已有 keychain 条目继续可读；无头 Linux 服务器开箱即用，不要求安装 `libsecret-tools` 或运行 gnome-keyring。新的文件 vault 用纯 Node `crypto` + `fs` 实现，Windows 上也可通过 `ABAP_CLI_KEYCHAIN_BACKEND=file` 使用。

## 上下文

- 无头 Linux 服务器 / 容器通常没有会话 D-Bus 的 Secret Service。原默认路径先探测 `secret-tool --help`，Ubuntu 24.04 的 libsecret-tools 对该参数返回退出码 2，导致即使装了工具也被判为不可用；没有 helper 且 optional `keytar` 未装（Node 24+/26 上原生绑定常构建失败）时，任何带密码的 profile 操作直接 `CONFIG_ERROR`，`doctor` 的 `env.deps` 也失败。
- 强制 `native` 时，`secret-tool lookup` 在 Secret Service 不可用（stderr 报 `org.freedesktop.secrets ... not provided`）与“条目不存在”都返回退出码 1，旧实现把前者当成 `null`（密码未存），`store` 失败则从 `run()` 直接冒出未包装错误（表现为 `UNKNOWN`）。
- Windows 的 Credential Manager 适配器依赖 `cmdkey.exe` + PowerShell `CredReadW`，当前没有 Windows 环境实机验证；文件 vault 不依赖任何平台 helper，可作为可移植兜底，但其主要安全边界仍是 OS 用户权限（0600）。
- 现有设计决策 [011](011-macos-keychain-native-backend.md) 的 macOS 原生 `security` 决策继续有效；本决策只补充无原生 keychain 时的路径与 Linux 适配器修复。

## 被否决方案

- **在 Linux 上退回明文 `systems.json` 或 `.env`**：密码进入可被备份、复制、误提交的配置文件，且与仓库合约冲突；加密 vault 至少保证静态密文 + 0600 权限。
- **要求 Linux 服务器安装 `libsecret-tools` + gnome-keyring 并解锁登录密钥环**：无头服务器没有登录会话，解锁和 D-Bus 维护成本高，且在容器里不稳定。
- **默认使用 `keytar`**：optional 原生依赖在 Node 升级 / 无构建工具链的服务器上不可用，重蹈 macOS ACL 与安装面问题。
- **每次读取都提示主密码**：破坏 agent / MCP / 非交互命令的无值守运行；CLI 需要保存凭据以便重复调用。
- **继续原生-only，仅修 `secret-tool` 探测**：修完后无 Secret Service 的服务器仍无法保存密码，问题本质没有解决。

## 当前代价

- vault 密钥与密文在同一用户目录下；能读 `~/.abap-cli/vault/key` 的同 OS 用户或 root 可以解密，保护目标是避免明文落盘/误备份/文件互换，而不是抵御同用户恶意进程。
- 文件 vault 默认不跨机器迁移；换机器需要重新 `profile set <name> --password`（或用 `profile export --with-passwords` / `import`）。
- 删除/丢失 `vault/key` 后已有密文无法解密，需要清空 `~/.abap-cli/vault` 并重新保存密码。
- Windows 上 `chmod` 0600 只是尽力而为（Windows ACL 由用户目录继承）；Windows 原生适配器仍未经实机验证，可在异常时显式切到 `file`。
- 有可用 Secret Service 的 Linux 桌面仍优先走 `secret-tool`，因此旧条目保留；若用户切换 `ABAP_CLI_KEYCHAIN_BACKEND=file`，需要重新写入密码。

## 后果

- Linux 服务器、容器和没有 D-Bus keyring 的环境不再阻塞 `profile add/set`、`profile test` 与 session 复用；`doctor` 会报告当前后端（`file` 或 `native-*`）。
- 凭据读取/写入失败统一为 `CONFIG_ERROR` 并带可操作提示（使用 file vault 或启动 Secret Service），不会再把 D-Bus 故障误报成“密码未存”。
- 三个平台共用同一文件 vault 实现；后续如需彻底移除 `keytar` / `secret-tool`，可在此实现上继续收敛。

# references

- 实现：[`src/abap_cli/config/secrets/file.ts`](../../src/abap_cli/config/secrets/file.ts)、[`src/abap_cli/config/secrets.ts`](../../src/abap_cli/config/secrets.ts)、[`src/abap_cli/config/secrets/native.ts`](../../src/abap_cli/config/secrets/native.ts)
- 配置说明：[docs/configuration.md](../../docs/configuration.md)
- 相关决策：[011 — macOS keychain 原生 security 后端](011-macos-keychain-native-backend.md)、[009 — 认证只保留 basic](009-basic-auth-only.md)
