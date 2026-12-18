---
type: reference
title: 二期核心能力（第一批）：掩码抽样、质量门禁、SAT traces、Dynpro screens 与源码分析
description: 在保持只读与离线优先的前提下补齐 Agent 最常用的四类顶层命令（project / traces / screens / analyze）并扩展 select 输出掩码与确定性抽样；明确不做 ST03N 使用度、SM59 远端比对、$TMP harness、GUI Status 与 D021S 字段流水。
tags: [abap-cli, design-decisions, quality-gate, traces, screens, analyze, mask, sample]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 21:53:00
---

# 024 — 二期核心能力（第一批）

## 决策

- **选择四条新的顶层命令 + 一个 `select` 扩展**（命令总数 34 → 38），全部复用既有通道，不新增 SAP 端 ICF 路由、不需要重新 `abap deploy`：
  - `abap project gate <object>`：确定性质量门禁，聚合本地 content 检查、SAP syntax、可选 ATC（`--variant`）与 ABAP Unit，先写 `.abap/reports/gate-<object>-<stamp>.{json,md}` 回执再给结论；FAIL 以新错误码 `GATE_FAILED`（`VALIDATION_ERROR`，exit 7）返回。
  - `abap traces [list]` / `abap traces show <id> --view statements|db|hitlist [--limit N] [--with-system-events]`：经 ADT `/sap/bc/adt/runtime/traces/abaptraces` 只读查看 SAT 跟踪，归一化关键字段并按 `--limit` 截断输出。
  - `abap screens <program> [--number <dynnr>] [--language <lang>] [--limit <n>]`：经现有内置 ICF `/data/query` 读取透明表 `D020S` / `D020T`，输出 Dynpro 屏幕号、类型、下一屏幕、组与多语言标题。
  - `abap analyze <file-or-object> [--only <sections>] [--type <tadir>] [--file <path>]`：纯本地源码 token 扫描（`source-facts-v1`），提取结构、表读写、调用、消息、AUTHORITY-CHECK、INCLUDE、选择参数与 1-based 证据行。
  - `abap select` 新增 `--mask <auto|FIELD,...>`、`--mask-mode redact|hash|partial`、`--sample <n>`、`--seed <text>`：在 SAP 响应 `interpret` 之后、输出之前做本地后处理；不改写 wire 查询，不削弱敏感表硬拒绝。
- **判定与失败语义向 fail-closed 倾斜**：`project gate` 中任一阶段 `fail` 或 `error`（含 SAP 连接/权限/未知 ATC 变体）→ `FAIL`；只有所有执行阶段通过且存在可选阶段 gap（无 `--variant`、`--skip-unit`、无 ABAP Unit 测试类）→ `PASS_WITH_GAPS`；全部执行并通过 → `PASS`。warning 仅在 `--strict` 下阻塞。
- **输出 token 经济性**：`traces` 不直出原始 ADT XML 树；`screens` 默认 1000 行上限并报告 `truncated` / `titlesTruncated`；`analyze` 提供 `--only` 章节过滤；`select --sample` 在保留原始行序的前提下缩小行集，`--mask` 阻止原始敏感值进入 stdout/stderr 与下游 agent 上下文。
- **证据与诚实边界**：`analyze` 明确标注为「源码级 token 扫描，不是 SAP 编译器 AST」，动态 SQL/动态调用名不解析；`screens` 仅列屏幕头与标题，不含 D021S 字段或 D022S 流逻辑；`traces` 只读，不创建跟踪；无法在测试系统真机验证的路径（非空 trace `show`、真实 ATC 变体门禁、真实 Unit 失败门禁）在命令页标明并由单测覆盖。

## 上下文

- `abap-cli` 已经具备对象拉取/推送、语法与内容检查、ATC、ABAP Unit、表查询、ST22 dumps 等原语，但 agent 完成一次端到端交付时仍缺少：
  1. 一条命令给出可留痕的质量判定（而不是让 agent 自己拼 `check content` / `check syntax` / `test` 并口头总结）；
  2. 对已有 SAT 性能跟踪的结构化只读消费；
  3. 面向 Dynpro 程序的屏幕清单与标题（无需源码）；
  4. 对本地源码的快速结构化理解，减少把整份源码塞进上下文；
  5. 查询表数据时的输出脱敏与可复现抽样（避免把整表/敏感列直接带入 agent 上下文）。
- 真机探测（S/4HANA 757，client 100）确认：ADT discovery 无 AST / 语义 / 屏幕源端点；`abap-adt-api` 已实现 trace list/statements/db/hitlist；`D020S` / `D020T` 是透明表可经 `/data/query` 查询，而 `D021S` / `D022S` 是 INTTAB 报 `TABLE_TYPE_NOT_SUPPORTED`；`D020S` 的 SAP `where` 不接受 `DNUM` 追加谓词（只接受 `PROG`）。
- 既有的 `runCheck`、`runUnitTest`、`runSelect` 与 `resolveLocalTargets` / `resolveGateTarget` 足以支撑新命令，不需要自建第二套校验或连接逻辑。

## 被否决方案

- **把掩码/抽样下推到 SAP SQL（新增 ICF 参数或动态 SQL）**：需要改 SAP 端 handler 与部署版本，扩大信任面；SAP 端截断与排序语义和客户端输出语义会混杂；且敏感表仍须硬拒绝，无法靠 SQL 掩码绕过。当前实现仅在 CLI 拿到响应后后处理，零 SAP 端变更、易单测，代价是仍需 `--limit` 控制返回量。
- **让 `project gate` 复制 `check` / `test` 逻辑或调用 pack 脚本**：会形成第二条判定源与重复维护；我们直接复用 `runCheck(..., 'content'|'syntax'|'atc')` 与 `runUnitTest`，pack 脚本继续只做离线渲染。
- **gate 把未执行的 ATC/Unit 当 PASS**：会给出虚假的绿灯；统一记录为 gap 并输出 `PASS_WITH_GAPS`，同时将 `atc` 是否执行绑定到显式 `--variant`。
- **原样透传 ADT trace 响应或新增 trace 创建/删除配置命令**：原始树过大且含大量无关节点，浪费 agent 上下文；写控制面风险超出本批只读目标，trace 创建仍由 SAP SAT GUI 完成。
- **通过解析 cluster / INTTAB 表实现 ST03N 使用度或屏幕字段**：`D021S` / `D022S` 不支持 `select`；ST03N 使用度、SM59 远端比对、`$TMP` harness/program-test、GUI Status、profile tier/只读门禁不在本批实现范围，不用启发式或伪造数据补齐。
- **引入完整 ABAP parser / 编译器作为 `analyze` 后端**：离线没有 SAP 编译器 AST 服务；完整解析器维护成本高。先交付带证据行号的 token 扫描并明确覆盖边界，后续若引入更完整解析器作为可选提供者再演进。
- **用 `screens` 一次查 D020S 后按 `--number` 本地过滤但保留 `--limit` 截断**：会漏掉排在 limit 之外的请求屏幕（真机发现 `--number 60 --limit 1` 返回空）；修正为带 `--number` 时拉全量屏幕头（上限 10000）再筛选，因为 SAP 拒绝服务端 `DNUM` where 谓词。

## 当前代价

- **命令与文档面扩大**：新增 4 个顶层命令（38 个），需要 `metadata.commands` 归属（search 新增 `traces` / `screens` / `analyze`；edit 新增 `project`）与四张手写 wiki 命令页；总命令数、README 与 `skills/README.md` 的覆盖表必须同步，否则 drift 检查失败。
- **`select --mask/--sample` 是输出后处理**：SAP 仍返回完整窗口（受 `limit` 上限），大表查询应先用 `--fields` / `--limit` / `--where` / `--order-by` 收敛；`--sample` 只在已取窗口内抽样，不是全表采样。`--mask` 不会绕过敏感表硬拒绝，也不是权限/合规脱敏的替代品。
- **`traces show` 无法用 `--limit` 减少 ADT 传输量**：ADT 接口不提供 server-side top，超大 trace 仍会完整拉到本地再截断；`show` 依赖用户拥有 SAT trace 且 ADT 端点可达。
- **`screens` 只覆盖透明表可见信息**：字段/流逻辑/GUI Status 不在能力内；`--number` 拉全量屏幕头（上限 10000），超大生成程序的屏幕号可能超出该上限；标题按 D020T 批次上限（带 `--number` 时 10000）获取，极端多语言大程序可能 `titlesTruncated`。
- **`analyze` 是启发式**：不识别宏展开、动态 SQL/动态调用名、跨 include 内容、所有 ABAP 语法变体；`MODIFY` / `DELETE` 目标可能是内表；输出必须结合证据行号人工/agent 复核，不能替代编译器或运行时验证。
- **gate 执行全部阶段**：即使 content 已失败，仍会继续 syntax / ATC / Unit（便于一次收齐证据），会消耗 SAP 调用与 ABAP Unit 运行时间；可用 `--skip-unit` 缩短本地预检。语法/ATC/Unit 检查从 SAP 侧看是只读，但仍占用连接/执行资源。
- **真机验证边界**：`traces show` 非空视图、真实 ATC 变体、真实 Unit 失败、strict warning、A4H（ECC）未在本次测试环境完成端到端验证；这些路径由单测/固定数据覆盖，命令页如实标注。

## 后果

- **正面**：Agent 可以用 `abap project gate` 一次取得确定性 verdict + 可审计回执；用 `abap traces list/show` 只读定位 SAT 热点；用 `abap screens` 无需源码列出屏幕清单；用 `abap analyze --only ...` 在本地低 token 成本抽取源码事实；用 `select --mask/--sample` 缩小上下文暴露。
- **负面/后续**：`GATE_FAILED` 新增错误码需出现在 `src/abap_cli/output/error-codes.ts` 与 `cli-output-codes.schema.json`；后续若要支持 ST03N 使用度、SM59 远端比对、GUI Status 或更完整 AST，需要独立设计并评估新的只读路径，不应把这些能力藏进 `analyze` 猜测或 pack 脚本里。

# references

- 命令页：[project](../commands/project.md) · [traces](../commands/traces.md) · [screens](../commands/screens.md) · [analyze](../commands/analyze.md) · [select](../commands/select.md)
- 实现：
  - [src/abap_cli/flows/project/gate.ts](../../src/abap_cli/flows/project/gate.ts) · [src/abap_cli/commands/project.ts](../../src/abap_cli/commands/project.ts)
  - [src/abap_cli/flows/search/traces.ts](../../src/abap_cli/flows/search/traces.ts) · [src/abap_cli/commands/traces.ts](../../src/abap_cli/commands/traces.ts)
  - [src/abap_cli/flows/search/screens.ts](../../src/abap_cli/flows/search/screens.ts) · [src/abap_cli/commands/screens.ts](../../src/abap_cli/commands/screens.ts)
  - [src/abap_cli/flows/analyze/abap-analyzer.ts](../../src/abap_cli/flows/analyze/abap-analyzer.ts) · [src/abap_cli/flows/analyze/analyze.ts](../../src/abap_cli/flows/analyze/analyze.ts) · [src/abap_cli/commands/analyze.ts](../../src/abap_cli/commands/analyze.ts)
  - [src/abap_cli/core/row-mask.ts](../../src/abap_cli/core/row-mask.ts) · [src/abap_cli/flows/data/select.ts](../../src/abap_cli/flows/data/select.ts)
- 相关设计决策：[023 — 可选 Skill Pack](023-optional-skill-packs.md)
- 架构与开发说明：[docs/architecture.md](../../docs/architecture.md) · [docs/development.md](../../docs/development.md)
