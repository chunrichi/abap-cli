---
type: reference
title: 设计决策录
description: abap-cli 关键架构与契约决策的「为什么」— 决策 / 被否决方案 / 当前代价，便于新人和 agent 快速理解项目取舍
tags: [abap-cli, design-decisions, architecture, adr]
created at: 2026-09-01 00:00:00
changed at: 2026-12-28 21:20:00
---

# 设计决策录（Design Decisions）

每篇文档遵循 **决策 / 上下文 / 被否决方案 / 当前代价 / 后果** 五段式。面向新人 onboarding 与 agent 上下文读取。

## 索引

| # | 标题 | 摘要 |
|---|---|---|
| [001](001-3layer-architecture.md) | 三层架构（CLI / SAP / Agent） | 把"对外契约"和"对内实现"分层；spec/issue 不进 git |
| [002](002-icf-bypass-ddic.md) | DDIC 走自建 ICF 而非 ADT | ADT 写 DDIC 不稳；ICF 自托管换取稳定性 |
| [003](003-typesubdir-layout.md) | 类型子目录布局（`src/clas/...`）— **已被 010 取代** | 历史决策：曾偏离 abap-file-format 扁平布局换取多类型共存整洁；现回退到 AFF 原生扁平 |
| [005](005-btp-vs-onprem.md) | BTP trial vs on-prem 双路径 | runtime 分流（deploy / DDIC / ICF 注册）；认证统一 basic auth；同一命令在不同 runtime 下走不同 code path |
| [006](006-write-and-observe-semantics.md) | 写路径与观测语义的五条硬契约 | latest/active 版本语义、激活行号与半写状态、ICF 400 会话重试、DDIC 行类型、发布依赖边界 |
| [007](007-explicit-type-routing.md) | 单一路由表（`TYPE_ROUTES`） | create / pull / push 路由收敛到一张显式表；每操作标注 adt / icf / auto 通道 |
| [009](009-basic-auth-only.md) | 认证只保留 basic | 删除 cert / browser_sso / oauth_password / sso；profile schema 去掉 auth 判别联合 |
| [008](008-formats-artifact-contract.md) | AFF 格式层 Artifact 契约与 ddic 拆分 | 5 个纯 JSON 格式模块共享 read/write/validate/load；880 行 ddic/json.ts 拆 wire/io/validate/examples |
| [010](010-aff-flat-layout.md) | AFF 原生扁平布局（`src/` 平铺 + 命名空间括号） | 所有产物平铺 `src/`，文件名遵循 AFF 规范；命名空间 `/UI2/CL_JSON` → `(ui2)cl_json` |
| [011](011-macos-keychain-native-backend.md) | macOS keychain 默认走原生 security 后端 | 条目由 Apple 签名的 `/usr/bin/security` 创建，ACL 稳定、不再弹授权窗；keytar 降为回退 |
| [012](012-icf-dev-global-release-merged.md) | ICF 服务开发期全局类树 / 发布期合并单类 | `abap/src` 按全局类维护（20 个），`abap/deploy.json` 是清单；`abap deploy` 推送前把 helper 降级为 `lcl_*` 合并进 handler，SAP 上只装 3 个全局类；`--dev` 装开发形态 |
| [013](013-github-issues-feedback.md) | 反馈改走 GitHub Issues，删除自建反馈服务 | 删除 `abap feedback` 与自建 issue HTTP 契约；agent 用 GitHub MCP / `gh` / token / 预填 URL 提 issue，离线留档仍用 `report-stuck` |
| [014](014-profile-input-hardening.md) | profile 输入在写入前归一化与校验 | URL 只存 origin、profile 名限字符集、交互/参数同一套校验、textpool 探测定向、`init` 字段更新走 merge |
| [015](015-session-lifecycle.md) | 会话复用的存储与生命周期 | 只有 durable 存储 + 完整会话身份（含 `sap-contextid`）+ 未被连续拒绝才保留会话；移除 `$TMPDIR` 兜底，新增工作区存储与结构化降级告警 |
| [016](016-aff-over-icf-vs-adt-bluesource.md) | AFF 对象按能力拆分通道 | `APLO` / `CHDO` / `EVTB` / `SMBC` 走 ADT blueSource（`source/main` 即官方 AFF JSON，读写全生命周期）；`ENHO` / `ENHS` 保留 ICF `/aff` 只读 pull（AFF handler 写/删不完整），写入留后续 SEEF 适配 |
| [017](017-textpool-capability-discovery.md) | textpool 能力按 ADT discovery 判定 | 用 discovery 是否广告 text-elements collection 取代「对临时程序试写」；旧缓存带 `method` 标记，缺省即重判；ECC 保持只读 |
| [018](018-agent-text-output.md) | agent 默认读文本输出，`--json` 退回脚本 | 文本错误行带 `Error [<code>]:`，配合退出码即可分支；信封只留 warning；`--json` 只给脚本 / 管道 / `select` / `--schema` |
| [019](019-mcp-stdio-server.md) | MCP stdio 门面：协议适配 CLI，默认只读 | `abap mcp` 以换行 JSON-RPC 2.0 stdio 暴露 19 个精选工具（12 只读 + 7 写/执行需 `--allow-write`）；每次调用子进程跑 CLI，结果复用文本输出契约 |
| [020](020-portable-credential-vault.md) | 无 keychain 环境用加密文件 vault 兜底 | 原生 OS keychain 真正可用时优先；否则用 `~/.abap-cli/vault/` 的 AES-256-GCM 文件存储（0600）；修 Linux `secret-tool` 探测与错误语义，keytar 仅显式启用 |
| [021](021-environment-connection.md) | 环境变量提供连接信息（`SAP_*`） | 运行时覆盖 profile 字段或定义无文件的 `env` 连接；`SAP_PASSWORD` 优先并跳过凭据存储；环境值不落盘，非法值按变量名报 `CONFIG_ERROR` |
| [022](022-bundled-lazy-cli-startup.md) | 纯 Node 分发的启动优化（分包打包 + 懒加载） | 保持 JS 分发避免原生二进制签名/公证；esbuild 分包 + 重依赖按需加载 + V8 编译缓存；本地命令 ~110→30ms，SAP 命令模块 ~145→70ms |
| [023](023-optional-skill-packs.md) | 可选 Skill Pack：核心保持开发向，非开发阶段能力按需安装 | 核心默认只装 6 个开发向 skill + `abap-developer`；非开发阶段能力放在 `packs/<id>/`，由离线 `abap pack` 按需装入工作区；`select` 硬拒敏感表（exit 7） |
| [024](024-phase2-core-capabilities.md) | 二期核心能力（第一批）：掩码抽样、质量门禁、SAT traces、Dynpro screens 与源码分析 | 新增 `project`（gate 回执 + `GATE_FAILED`）、`traces`、`screens`、`analyze`（本地 token 扫描）；`select` 增加本地 `--mask`/`--sample` 后处理；不做 ST03N/SM59 远端/字段流水/GUI Status |
| [025](025-phase2-core-capabilities-batch2.md) | 二期核心能力（第二批）：profile tier 只读门禁与 screens --detail（D021S/D022S） | profile 增加 `dev/qa/prod` tier 与根 `preAction` 门禁（`TIER_BLOCKED`、`SAP_TIER`）；ICF 2.9.0 新增 `GET /screen`（`RPY_DYNPRO_READ`），`screens --detail --number` 返回字段/流逻辑；ST03N、SM59 远端、GUI Status、`$TMP` harness 延期并记录真机依据 |
| [026](026-atc-finding-docs.md) | ATC finding 文档按需读取（`documentationUri` + `atc doc`） | `check atc` 的 issue 只带 worklist link 的 `documentationUri`（不抓正文）；新增只读 `abap atc doc <uri>` 一次取一条 ADT 文档并转纯文本，非法 URI 拒绝、缺失映射 `NOT_FOUND` |

## 阅读顺序建议

- 第一次接触项目：先读 [001](001-3layer-architecture.md) → [002](002-icf-bypass-ddic.md) → [010](010-aff-flat-layout.md)（[003](003-typesubdir-layout.md) 是已被取代的历史决策）
- 改 ICF / DDIC 相关代码：先读 [002](002-icf-bypass-ddic.md) → [005](005-btp-vs-onprem.md)
- 改 pull / push / inspect / select 的契约：先读 [006](006-write-and-observe-semantics.md)
- 改 create / pull / push 的类型路由：先读 [007](007-explicit-type-routing.md)
- 改 formats/ 的文件格式或 wire 映射：先读 [008](008-formats-artifact-contract.md)
- 改本地落盘布局 / 文件名规则：先读 [010](010-aff-flat-layout.md)（历史背景见 [003](003-typesubdir-layout.md)）
- 改 keychain / 凭据存储：先读 [020](020-portable-credential-vault.md) 与 [011](011-macos-keychain-native-backend.md)（历史认证背景见 [009](009-basic-auth-only.md)）
- 改连接配置来源 / `SAP_*` 环境变量 / 密码解析：先读 [021](021-environment-connection.md)
- 改会话复用 / SM04 相关行为：先读 [015](015-session-lifecycle.md)
- 改内置 ICF 服务的源码布局 / deploy 形态：先读 [012](012-icf-dev-global-release-merged.md)
- 改 AFF 对象（APLO/CHDO/EVTB/SMBC/ENHO/ENHS）的通道与能力：先读 [016](016-aff-over-icf-vs-adt-bluesource.md)
- 改 textpool 能力探测 / 读写路由：先读 [017](017-textpool-capability-discovery.md)
- 改 output 契约（信封 / 错误行 / 日志文案）：先读 [018](018-agent-text-output.md)
- 改 MCP 工具目录 / 协议面 / 读写门控：先读 [019](019-mcp-stdio-server.md)
- 改反馈链路 / 反馈文档：先读 [013](013-github-issues-feedback.md)
- 改 profile / init 的输入与配置写入：先读 [014](014-profile-input-hardening.md)（认证边界见 [009](009-basic-auth-only.md)）

- 改构建脚本 / 启动路径 / 新增重依赖：先读 [022](022-bundled-lazy-cli-startup.md)
- 改可选技能包 / `abap pack` / `packs/` 内容 / 敏感表护栏：先读 [023](023-optional-skill-packs.md)
- 改 `select` 掩码/抽样、`project gate`、`traces`、`screens` 或 `analyze`：先读 [024](024-phase2-core-capabilities.md)
- 改 profile tier / 只读门禁 / `SAP_TIER` / `TIER_BLOCKED`，或 `screens --detail` / ICF `/screen` / 版本线 2.9.0：先读 [025](025-phase2-core-capabilities-batch2.md)
- 改 `check atc` 的 `documentationUri` / `abap atc doc`：先读 [026](026-atc-finding-docs.md)

# references

- 命令参考：[`docs/commands.md`](../../docs/commands.md)（生成物）；命令叙述页见 [`wiki/commands/`](../commands/)
- 命令元数据源：各命令模块自己的 `SCHEMA`（`src/abap_cli/commands/<cmd>.ts`）
- 仓库合约：根 [`AGENTS.md`](../../AGENTS.md)
