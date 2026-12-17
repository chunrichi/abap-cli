---
type: reference
title: 纯 Node 分发的启动优化（分包打包 + 懒加载）
description: 保持纯 JS 的 npm 分发（不引入原生二进制），用 esbuild 分包打包、重依赖按需加载与 V8 编译缓存压缩命令启动耗时
tags: [abap-cli, design-decisions, build, startup, performance]
created at: 2026-12-18 00:20:00
changed at: 2026-12-18 00:20:00
---

# 022 — 纯 Node 分发的启动优化（分包打包 + 懒加载）

## 决策

- CLI 继续以纯 JavaScript（Node ≥ 24）经 npm 分发，不产出原生可执行文件。
- `npm run build` = `tsc --noEmit` 类型检查 + esbuild 打包：`dist/index.js` + `dist/chunks/`（`splitting` 保留命令懒加载与共享块，`minify` 压缩体积）；`scripts/build.mjs` 另外输出轻量的 `dist/registry/commands.js` 供文档脚本读取命令清单。
- 本地命令（`profile` / `init` / `doctor` / `validate:aff` / `session` / `mcp` 等）的静态依赖图不加载 SAP 协议层与交互提示库：`probe` 路径需要的 TLS 选项与 `session_types` 常量就地实现，`ICF_BASE_PATH` 独立成无依赖模块，ADT discovery / ICF 检查 / textpool 探测 / `@clack/prompts` / `ajv` 在真正使用时才加载。
- 入口启用 `enableCompileCache()`，让懒加载命令分块复用 V8 编译缓存。
- 命令面、输出、`--schema` 与退出码契约保持不变。

## 上下文

- 优化前实测（热缓存）：本地命令约 110ms、SAP 命令模块约 145ms，其中裸 Node 进程约 20ms、`--version` 约 30ms。主要开销是 300 多个 ESM 文件的查找/读取/编译，以及本地命令静态链上的 `abap-adt-api`、`axios`、`ajv`、`@clack/prompts`。
- 单条 SAP 命令的耗时由网络往返主导；启动优化主要服务 agent 高频调用短命令，以及慢机器 / Windows 冷启动场景。
- 原生二进制分发会引入 macOS 签名与公证（Developer ID，年费）、Windows Authenticode / SmartScreen 信誉积累 / 杀软误报治理等长期成本，且 Azure 签名服务对国内主体不可用。

## 被否决方案

- **整体迁移到 Rust**：数万行 TS 与测试需要重写，`abap-adt-api` 协议层需自建，并承担上述签名/公证/误报成本；启动收益只覆盖本地命令与命令模块加载段，对单条 SAP 命令感知有限。
- **Bun compile / Node SEA 单文件二进制**：启动更快，但仍产出原生可执行文件，回到同一套签名/公证问题，并引入运行时兼容（可选原生依赖、TLS 行为）风险。
- **本次把所有 SAP 命令的 flow 也改为 action 内动态导入**：可把 `abap <cmd> --help/--schema` 压到本地命令水平，但改动扩散到全部命令模块；先解决实际高频的本地命令与 `--help` 热点，后续按需推进。

## 当前代价

- 打包压缩后堆栈指向 chunk 名与短标识符，排查需回到源码或以非压缩方式构建。
- 打包器对 CJS 的动态导入把具名导出放在 `default`（`abap-adt-api` 及其 `discovery` 子路径），调用点需 `mod.X ?? mod.default.X` 兼容。
- `dist/registry/commands.js` 由构建脚本单独产出，文档脚本依赖它；`tsc --watch` 的逐文件产物不再等同于发布包形态。
- 运行时依赖仍声明在 `dependencies`（`ajv` 在同步校验路径通过 `createRequire` 解析），暂未缩减安装体积。
- SAP 命令模块加载仍需约 70ms（ADT 协议层在其静态模块图内）。

## 后果

- **正面**：`profile list` 约 110→30ms、`init --help` 约 110→30ms、`pull/search/create --help` 约 145→70ms；`--version` 保持约 30ms；`dist` 315 文件 / 3.1MB 变为 94 文件 / 2.5MB；零签名 / 公证 / 误报治理成本。
- **负面**：构建多一个 esbuild 依赖与打包步骤；产物里模块边界变模糊，调试成本略升。

# references

- 构建脚本：[`scripts/build.mjs`](../../scripts/build.mjs)
- 懒加载模块：[`src/abap_cli/core/prompts.ts`](../../src/abap_cli/core/prompts.ts)、[`src/abap_cli/clients/icf-paths.ts`](../../src/abap_cli/clients/icf-paths.ts)
- 开发文档：[`docs/development.md`](../../docs/development.md)
