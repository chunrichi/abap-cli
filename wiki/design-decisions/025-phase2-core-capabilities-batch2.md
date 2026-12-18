---
type: reference
title: 二期核心能力（第二批）：profile tier 只读门禁与 screens --detail（D021S/D022S）
description: 第二批补齐 profile 环境安全挡位（dev/qa/prod）与根命令 preAction 只读门禁（TIER_BLOCKED），并通过新增 ICF 2.9.0 的 GET /screen 路由（RPY_DYNPRO_READ）为 screens --detail 提供 D021S 字段与 D022S 流逻辑；ST03N 使用度、SM59 远端比对、GUI Status 与 $TMP harness 继续延期并记录真机依据。
tags: [abap-cli, design-decisions, profile-tier, read-only-gate, screens, dynpro, d021s, d022s, icf]
created at: 2026-12-18 22:36:00
changed at: 2026-12-18 22:36:00
---

# 025 — 二期核心能力（第二批）

## 决策

### 1. Profile tier 与只读门禁

- 每个存储 profile 增加可选 `tier: dev | qa | prod`（缺省 `dev`，保持既有 profile 行为兼容）；`abap profile add/set --tier` 设置，`profile list/show` 展示，export/import bundle（v3）保留并校验。环境变量 `SAP_TIER` 作为运行时覆盖（与 `SAP_URL` 等同一套 `SAP_*` 语义与 `envOverrides` 展示）。
- 访问级别固定为 `read` / `execute` / `write`，矩阵：`dev` 全开；`qa` 允许 read + execute、阻止 write；`prod` 仅允许 read、阻止 execute 与 write。`local` 命令（init / profile / doctor / session / pack / validate:aff / analyze / types / report-stuck / mcp 服务器本身 / create local）在所有 tier 放行。
- 根 Commander `preAction` 钩子在**任何 SAP 调用**前执行门禁；`requiredAccessFor` 用显式命令路径表（含子命令），未知路径 fail-closed 按 `write`；`--schema` 永远放行；文档化承诺无写 SAP 调用的 `--dry-run` 预览与 `deploy --diff` / `deploy status` 按 `read` 放行。`push --check-only` 仍会加锁写源码，因此仍按 `write` 拦截。
- 新增错误码 `TIER_BLOCKED`（`VALIDATION_ERROR`，exit 7），`details` 给出 `{ tier, profile, command, requiredAccess, allowedTiers }` 与恢复步骤（`abap profile set <name> --tier dev`；execute 可用 `qa`）。非法存储 tier 或 `SAP_TIER` 错值报 `CONFIG_ERROR`（exit 3）且不被门禁吞掉。
- tier 是**本地防误触护栏**，不是权限或安全边界；真正的 SAP 写授权仍由 SAP 用户/传输/ATC 决定。`mcp` 子进程命令各自受同一门禁约束，`--allow-write` 不能绕过。

### 2. `abap screens --detail --number <dynnr>`（D021S 字段 + D022S 流逻辑）

- 保持命令数 38 不变，扩展 `screens`：`--detail` 必须与 `--number` 同用（只取单屏；否则 `INVALID_ARGUMENT`）。默认清单路径不变；详情额外调用 `GET /screen?program=<program>&screen=<dynnr>`。
- 内置 ICF 服务新增只读路由与合并 helper `ZCL_ABAP_VIBE_ICF_SCREEN`（release 名 `lcl_screen`，dev 全局类）：调用标准函数 `RPY_DYNPRO_READ`，返回 `RPY_DYHEAD` 摘要、`D021S` 字段表与 `RPY_DYFLOW` 行文本。统一版本线 **2.8.0 → 2.9.0**（CLI/ICF/skill/pack/agent 元数据），升级后每系统需 `abap deploy --yes` 一次；`deploy status` 会提示 outdated。
- 路径使用查询参数而非 `/screen/<program>/<dynnr>`：ABAP 程序名允许命名空间斜杠（如 `/NS/PROG`），路径段拆分不可靠。输入在服务端与 CLI 双重校验（program 1–40 位字母/数字/下划线/斜杠；screen 1–4 位数字补齐 4 位）。
- 输出归一化为字段子集：`header { type, nextScreen, description, screenGroup, lines, columns }`、`fields[] { name, line, column, length, dataType, typeCode, color, label }`、`flowLogic[]`（保留缩进、去行尾空白、裁掉末尾空行）。`name` 来自 FNAM；坐标/长度从 D021S RAW1 字节转十进制；`dataType` 来自 D021S-TYPE（如 CHAR/DATS）；`typeCode` 来自 LTYP；`label` 来自 STXT（保留屏幕画笔存储的 `_` 填充）。不展开不透明标志位，不返回 GUI Status。
- 错误映射：服务端 `SCREEN_NOT_FOUND`(404) → CLI `NOT_FOUND`(8)；`SCREEN_PERMISSION_ERROR`(403) → `AUTH_ERROR`(5)；`INVALID_ARGUMENT`(400) → `INVALID_ARGUMENT`(2)；其余 → `SAP_ERROR`(6) 并带 `remoteCode`。不带 `--detail` 时清单仍只依赖 `/data/query`，旧 ICF 服务可用。

### 3. 本批明确不做（附真机探测依据）

- **ST03N 使用度**：真机探测 `SWNCM_USERTCODE` / `SWNCM_TCDET` / `SWNCM_TIMES` / `SWNCM_APPSTAT` 等透明聚合表在本系统全为空（`SWNCMONIINDEX` 32 行仅为索引）；DD02L 中 396 个 `SWNC*` 表有 323 个 INTTAB、69 个 TRANSP（多为 collector 配置/空聚合）。标准函数模块（如 `SWNC_STAD_READ_STATRECS` / `SWNC_GET_WORKLOAD_STATISTIC`）存在，但需要 SAP 端调用封装与真实工作负载数据才能验证聚合口径；不在本批用空表/猜测补。
- **SM59 远端系统比对**：`RFCDES` 中可见本系统 RFC 目标，但无已知可达的远端 QA/PRD ABAP 目标可供验证，且通用远端表读（RFC_READ_TABLE）需要新 SAP 端受控端点与安全/权限设计；没有像本轮 `screens` 这样可立即真机验证的闭合路径，继续延期。
- **GUI Status**：`TFDIR` 存在 `RS_CUA_GET_STATUS` / `RS_CUA_INTERNAL_FETCH` 等函数模块，但状态名与屏幕的关联依赖流逻辑/状态管理，且状态导出结构复杂；本批只交付字段与流逻辑，从 `flowLogic` 可读 `SET PF-STATUS` 线索，但不宣称抽取 GUI Status。
- **`$TMP` harness / program-test**：核心原语（`create local` / `create` / `push` / `test`（`--type PROG` 解析）/ `run` / `delete`）已存在；一键自动上传→运行→清理的测试 harness 属于工作流与安全策略设计（需写 `$TMP`、清理保证、与 tier 门禁配合），本批不以新命令强行实现；`program-test` 继续由 pack 工作流基于核心原语组合。
- **AST / 完整语义分析**：`analyze` 仍是纯本地 token 扫描（非编译器 AST），动态 SQL/调用不解析、MODIFY/DELETE 目标可能为内表；本批不引入完整解析器。

## 上下文

- 第一批交付了 `project gate` / `traces` / `screens` / `analyze` 与 `select` 掩码抽样，但剩余二期项中：安全护栏只有敏感表硬拒绝，没有按环境分级阻挡写/执行；`screens` 只列 D020S/D020T 清单与标题。
- 真机元数据探测确认 `RPY_DYNPRO_READ` 存在于系统：导入 `PROGNAME/DYNNR`，导出 `HEADER`(RPY_DYHEAD)、`FIELDS_LIST`(D021S) 与 `FLOW_LOGIC`(RPY_DYFLOW)；这使 `screens --detail` 无需自研 Dynpro 解析器即可闭合。
- 现有 ICF 部署/合并基础设施（`abap/deploy.json`、`abap deploy`、`deploy status`、发布形态把 helper 合并为 `lcl_*`）支持新增一个小 helper；只需与 CLI 同步 bump ICF/package 版本并在测试系统部署一次。

## 被否决方案

- **只在各个写命令内部零散检查 tier**：重复、易漏且新增命令可能忘了检查；改为根 `preAction` 集中门禁 + 显式策略表 + 未知路径 fail-closed + 测试断言全部注册命令被策略覆盖。
- **引入 `--allow-write` / `--force` 绕过 tier**：会让 prod 护栏可被 agent 单次命令绕过；改为显式本地配置变更 `profile set <name> --tier dev`（人工决策意图清晰），并保留 `--dry-run` 预览。
- **新增 ICF 路由但不 bump 版本**：`deploy status` 不会提示用户升级，旧 2.8.0 服务上 `--detail` 只会得到未知路由错误；改为统一 2.9.0 并同步 skill/pack/agent/README 版本，保持既有版本线单一事实源。
- **路径式 `/screen/<program>/<screen>`**：命名空间程序名含 `/` 导致段解析歧义；改为查询参数 `/screen?program=&screen=`。
- **直接透传 D021S/D022S 原始结构**：包含大量 RAW 标志与填充字段，token 噪音大且语义不稳定；改为显式字段子集与可读 header/flowLogic，并如实说明 `label` 保留存储 `_` 填充、其他 D021S 标志未展开。
- **在 `screens --detail` 里同时塞 GUI Status / ST03N / 远端读取**：范围与验证路径都不同，容易用猜测字段冒充能力；各自延期并记录真机依据。

## 当前代价

- **版本与部署**：CLI package/ICF 服务统一到 2.9.0，运行 `--detail` 前需在目标系统 `abap deploy --yes`（发布形态 3 个全局类 + 30 个合并 helper，共 33 个源类）；`deploy` 失败过两次均因 ABAP 静态/动态类型（`RAW1` 非内置类型、FM 形参需 `D020S-PROG`/`D020S-DNUM` 而非 string），已修复并在测试系统部署成功。
- **`screens --detail` 输出体积**：单个复杂屏幕可能返回数十字段与上百行流逻辑（SAPLMGMM 0060：23 字段 / 94 行），人类/JSON 输出都显著大于清单；只在需要某屏布局或流逻辑时使用，并按 `--language`/`--number` 精准选择。D021S/D022S 直接 `select` 仍不可用，依赖 ICF 2.9.0。
- **字段语义限制**：D021S 的字段名/坐标/长度/类型/标签经过归一化，但 `OK-CODE` 等系统占位字段（line 255）与 `_` 标签填充按原样保留；未展开 `FLG*`/`FMB*`/`WNAM`/`DMAC` 等高级属性，不能替代 SAP 屏幕画笔的完整属性视图。
- **tier 是本地护栏**：profile 可被本地修改、`SAP_TIER` 可覆盖、本地命令在 prod 仍可运行；对恶意本地用户没有强制力。`project gate` 因默认跑 ABAP Unit 被归为 execute，prod 上被拦截（可用 `check content|syntax|atc` 做静态检查）。
- **真机验证边界**：已在 S/4HANA 757（client 100，用户 SAP103）验证 2.9.0 部署与 `screens SAPLMGMM --number 60 --detail`、缺屏 `9999` 的 `NOT_FOUND`；tier 门禁用进程级集成测试（env-only 连接）与真机 `SAP_TIER` 探针验证（prod 拦截写/执行、schema/local 放行、非法值 `CONFIG_ERROR`），未持久改动共享 `test` profile 的 tier；A4H（ECC）与真实 GUI Status/ST03N 未验证。

## 后果

- **正面**：生产 profile 可在不改变命令用法的情况下阻止 agent 误写/误执行；`screens --detail` 让审查/规格/排障能从 CLI 直接取得单屏字段坐标与流逻辑（含 `SET PF-STATUS` 等线索），无需 SAP GUI；版本线与 deploy 状态保持自洽。
- **负面/后续**：每次 ICF 路由变化都要统一 bump 版本、更新 skills/pack 元数据并重新部署；`screens --detail` 依赖 SAP 标准 FM `RPY_DYNPRO_READ` 与旧/新版本兼容性，若未来 release 移除该 FM 需另寻 ADT 端点。GUI Status、ST03N 使用度、SM59 远端比对、`$TMP` harness 与更完整 AST 仍待独立设计。

# references

- 命令页：[profile](../commands/profile.md) · [screens](../commands/screens.md)
- 实现：
  - [src/abap_cli/config/profile-tier.ts](../../src/abap_cli/config/profile-tier.ts) · [src/abap_cli/core/tier-policy.ts](../../src/abap_cli/core/tier-policy.ts) · [src/abap_cli/index.ts](../../src/abap_cli/index.ts)
  - [src/abap_cli/config/env-config.ts](../../src/abap_cli/config/env-config.ts) · [src/abap_cli/config/project-config.ts](../../src/abap_cli/config/project-config.ts) · [src/abap_cli/flows/setup/profile.ts](../../src/abap_cli/flows/setup/profile.ts)
  - [src/abap_cli/flows/search/screens.ts](../../src/abap_cli/flows/search/screens.ts) · [src/abap_cli/clients/icf-client.ts](../../src/abap_cli/clients/icf-client.ts)
  - [abap/src/zcl_abap_vibe_icf_screen.clas.abap](../../abap/src/zcl_abap_vibe_icf_screen.clas.abap) · [abap/src/zcl_abap_vibe_icf.clas.abap](../../abap/src/zcl_abap_vibe_icf.clas.abap) · [abap/deploy.json](../../abap/deploy.json)
- 测试：[test/unit/profile-tier.test.ts](../../test/unit/profile-tier.test.ts) · [test/integration/profile-tier-gate.test.ts](../../test/integration/profile-tier-gate.test.ts) · [test/unit/screens.test.ts](../../test/unit/screens.test.ts)
- 相关设计决策：[024 — 第一批](024-phase2-core-capabilities.md) · [023 — 可选 Skill Pack](023-optional-skill-packs.md)
