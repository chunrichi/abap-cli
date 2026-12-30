---
type: reference
title: SAP 开发任务覆盖率矩阵
description: abap-cli 当前能 / 不能完成的 SAP 开发任务全景 — 用于未来 spec 选题 + 用户预期管理
tags: [abap-cli, coverage, roadmap, scope]
created at: 2026-09-01 00:00:00
changed at: 2026-11-04 02:42:00
---

# SAP 开发任务覆盖率矩阵

abap-cli 的终极目标：**用 CLI + agent 覆盖绝大部分 SAP 内支持的开发工作**。本页是一份**诚实快照**——按 SAP 开发任务分类，给出当前覆盖度与缺口。对象类型补充的排序与取舍见 [roadmap](roadmap.md)。

> 当前规模：**34 个顶层命令**、**52 个对象类型**（50 类可 create、52 类可 pull、48 类有 push 入口）、**6 个 skill + 1 个 agent**。基线：`v2.8.0`（MCP stdio server：`abap mcp`，19 个精选工具：12 只读 + 7 写/执行；`SAP_*` 环境变量连接；Linux 加密凭据 vault）+ AFF 对象（ADT blueSource 读写 + ENHO/ENHS 只读 pull）/ 授权对象族（AUTH / SUSC / SUCU / SUSH / SUSO）/ 应用作业定义（JOBD）/ UCON RFC service（SRFC）/ UCON HTTP service（UCON_HTTP）/ OAuth 2.0 client profile（OA2P）/ SM59 HTTP 目标（RFCTYPE=G）/ 连接身份（whoami）/ SRVB 发布命令 / 本地 ATC / CDS 技术 / 类型池 / 应用作业扩展。

## 评分图例

| 图标 | 含义 |
|---|---|
| ✅ | 完整支持（含 `--json` + 错误码 + 退出码） |
| 🟡 | 部分支持（少数场景回退或绕过） |
| ⚪ | 仅只读查询（不写 SAP） |
| ❌ | 未实现 |

---

## 1. 对象类型 CRUD

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 创建 OO 类（CLAS） | `create CLAS` | ✅ | 含 template 骨架 |
| 修改 OO 类（CLAS） | `pull / push` | ✅ | lock → write → activate 闭环 |
| 创建接口（INTF） | `create INTF` | ✅ | |
| 创建报表程序（PROG） | `create PROG` | ✅ | 多种 programType + 模板 |
| 创建函数组（FUGR） | `create FUGR` | ✅ | 多文件布局；`--func` 建 FM |
| 创建/修改 DDIC 域（DOMA） | `create / pull / push DOMA` | ✅ | ICF |
| 创建/修改 DDIC 数据元素（DTEL） | `create / pull / push DTEL` | ✅ | ICF |
| 创建/修改透明表（TABL） | `create / pull / push TABL` | ✅ | 三件套 + ICF；AFF 不覆盖索引 |
| 创建/修改结构（STRU） | `create / pull / push STRU` | ✅ | 三件套 + ICF |
| 创建/修改锁对象（ENQU） | `create / pull / push / delete ENQU` | ✅ | ICF；`create --file` 并写本地 TADIR；delete 仅 `$TMP`（TADIR 缺失时回填后再 `RS_DD_DELETE_OBJ`）；真机 create/delete 验证 |
| 创建/修改编号范围对象（NROB） | `create / pull / push / delete NROB` | ✅ | pull 主 ADT + ICF 兜底；`create --file` 并写本地 TADIR；delete 仅 `$TMP`（清区间 + `NUMBER_RANGE_OBJECT_DELETE ohne_tp_flag`）；真机 create/delete 验证 |
| 创建/修改 SICF 节点（HTTP） | `create / pull / push / delete HTTP` | ✅ | ICF `/http`；`create --file`；delete 仅 `$` 前缀本地包，拒根节点/有子节点/可传输节点；真机 create/delete 验证 |
| 创建/修改事务码（SE93 / TRAN） | `create / pull / push / delete TRAN` | ✅ | ICF `/tran` GET/POST/PUT/DELETE；dialog/report/parameter/variant，OO 明确拒绝；真机 23/23 TC |
| 创建/修改 SM59 HTTP 目标（RFCTYPE='G'） | `create / pull / push / delete SM59` | ✅ | ICF `/sm59` + SRFC_DESTAPI；本地扩展 `sm59-v1`（targetHost / port / protocol / pathPrefix / description）；client-independent 系统表 `RFCDES`，无 package/传输（`--package`/`--tr` 拒绝）；pull→push 是整份定义覆盖；非 G 类型拒绝；真机闭环 |
| 创建/修改转换程序（XSLT） | `create / pull / push / delete XSLT` | ✅ | ICF `/xslt` + `CL_O2_API_XSLTDESC`；AFF 两件套 `.xslt.json` + `.xslt.xml`；更新=原地更新并保留版本历史；真机 18/18 TC |
| 创建/修改应用作业定义（SM36） | `create / pull / push / delete JOBD` | ✅ | ICF `/jobd` + `CL_JR_JOB_DEFINITION`；本地扩展 `jobd-v1.json`；`RS_CORR_INSERT` 记录 TADIR/传输；写入即激活；真机闭环 |
| 创建/修改 UCON RFC service（SRFC） | `create / pull / push / delete SRFC` | ✅ | ICF `/srfc` + 公共 UCON RFC API / `CL_UCONRFC_OBJECT_PERSIST`；本地扩展 `srfc-v1`（functionName / scope / defaultProfile / description）；TADIR 对象（`--package` / `--tr` 适用）；写入后刷新运行时缓存；真机闭环 |
| 创建/修改 OAuth 2.0 client profile（OA2P） | `create / pull / push / delete OA2P` | ✅ | ICF `/oa2p` + OA2P Workbench 持久化类；本地扩展 `oa2p-v1`（type / noAuthCheck / scopes）；TADIR 对象（`--package` / `--tr` 适用）；被 client 分配时拒绝删除；真机闭环 |
| 创建/修改 UCON HTTP service（UCON_HTTP） | `create / pull / push / delete UCON_HTTP` | 🟡 | ICF `/ucon_http` + 公共 UCON HTTP service API；本地扩展 `ucon_http-v1`（有序 handlers / description / 可选 icfService）；TADIR 对象（`--package` / `--tr` 适用）；mock/unit/integration 已覆盖，真机闭环待补跑 |
| Table Type（TTYP） | `create / pull / push TTYP` | ✅ | ADT 主通道；ECC 自动 ICF 兜底 |
| 消息类（MSAG） | `create / pull / push MSAG` | ✅ | ADT 主通道；ECC 自动 ICF 兜底 |
| CDS View（DDLS） | `create / pull / push DDLS` | ✅ | 仅 ADT；ECC 旧内核硬错 `DDLS_NOT_SUPPORTED_ON_ECC` |
| Service Definition（SRVD） | `create / pull / push SRVD` | ✅ | ADT；`create --file` |
| Access Control（DCLS） | `create / pull / push DCLS` | ✅ | ADT；`create --file` |
| Metadata Extension（DDLX） | `create / pull / push DDLX` | ✅ | ADT；`create --file` |
| Annotation Definition（DDLA） | `create / pull / push DDLA` | ✅ | ADT；`create --file` |
| Behavior Definition（BDEF） | `create / pull / push / delete BDEF` | ✅ | ADT blueSource + `.abdl` 源码；`create --file`（需同目录 `.bdef.abdl`）；真机 create/pull/delete 验证 |
| Service Binding（SRVB） | `create / pull / delete SRVB` | ✅ | metadata-only；`create --file`（AFF `srvb-v1`）后激活；`--publish` 走 ADT publish job（受系统 transport 设置约束）；push/update 不支持；真机 create/pull/delete 验证 |
| ATC 检查配置（CHKC / CHKO / CHKV） | `create / pull / push / delete CHKC|CHKO|CHKV` | ✅ | ADT `/atc/checkcategories|checks|checkvariants` 版本化 XML；AFF 官方 schema（`chkc-v1` / `chko-v1` / `chkv-v1`）；create/update 后需激活；真机 create/pull/push/delete 闭环 |
| CDS 技术对象（DTDC / DTEB / DSFD） | `create / pull / push / delete` | ✅ | ADT `/ddic/{dtdc,dteb,dsfd}/sources`；AFF 元数据 + `.acds` 源码；DTEB 需可缓冲 view entity、DSFD 需 `DD_CDS_DSFD` 用户参数；真机闭环 |
| CDS 标量函数实现（DSFI） | `create / pull / push / delete DSFI` | ✅ | ADT `/ddic/dsfi`；`source/main` 即 AFF JSON；名称须 `<函数>_ANA`，引用 DSFD 须已激活；真机闭环 |
| CDS 简单类型（DRTY） | `create / pull / push / delete DRTY` | ✅ | ADT `/ddic/drty/sources`；AFF 元数据 + `.acds`；写入需 `CDS_SIMPLE_TYPES` 用户参数；真机闭环 |
| 类型池（TYPE） | `create / pull / push / delete TYPE` | ✅ | ADT `/ddic/typegroups`（`TYPE/DG`，名称 ≤5）；AFF 官方 `type-v1.json` + `.type.abap` 经典 ABAP 源码；真机闭环 |
| 应用作业目录/模板（SAJC / SAJT） | `create / pull / push / delete SAJC|SAJT` | ✅ | ADT `/applicationjob/{catalogs,templates}` blueSource + `source/main` JSON；本地 AFF 单 JSON（官方 `sajc-v1` / `sajt-v1`）；参考 release 为旧扁平模型，CLI 做双向转换、不可表达字段显式报错；名称 ≤40；真机闭环 |
| AFF 对象 · ADT blueSource（APLO / CHDO / EVTB / SMBC） | `create / pull / push / delete` | ✅ | ADT blueSource：`source/main` 即官方 AFF JSON（lock / 保存即激活 / transport 由 ADT 承担）；本地即官方 AFF v1 单 JSON；APLO / CHDO / EVTB 真机 create/pull/push/delete 闭环；SMBC 参考系统无对象、未真机验证（需先有 SRVB service binding） |
| AFF 对象 · ICF 只读（ENHO / ENHS） | `pull` | 🟡 | ICF `GET /aff/<TYPE>/<name>`（SAP AFF 框架序列化）；**仅 pull**：SAP AFF handler 对这两类只读（保存空实现 / 删除断言），`create` / `push` / `delete` 不支持，写入需 SEEF API 适配（后续）；pull 已真机验证；仅覆盖 BAdI 范围 |
| CDS 方面 / 字典调优索引 / 静态缓存（DRAS / DTIX / DTSC） | — | ❌（延后） | 官方 AFF schema 存在，但本机 typestructure 无 CREATE 能力、discovery 无 REST 资源；等有 ADT 通道的 release |
| Pool/Cluster Table | — | ❌ | 仅 TABL/STRU |
| 创建/修改数据库视图（VIEW） | `create / pull / push / delete VIEW` | ✅ | ICF `/ddic/view`；自建 `view-v1.json`（本地扩展）；DD25V/DD26V/DD27P/DD28J/DD28V 映射；删除仅 `$TMP`；真机 17/17 TC（join 视图 + 单表视图 create/pull/push/delete + DD26S/DD27S/DD28S 校验） |
| 创建/修改搜索帮助（SHLP） | `create / pull / push / delete SHLP` | ✅ | ICF `/ddic/shlp`；自建 `shlp-v1.json`（本地扩展）；elementary + collective、参数映射；删除仅 `$TMP`；真机 18/18 TC（create/pull/push/delete + DD30L/DD31S/DD32S/DD33S 校验） |
| 授权对象族（AUTH / SUSC / SUCU / SUSH / SUSO） | `create / pull / push / delete` | ✅ | ICF `/auth/<sub>/<name>`；SUSO 权限重生成需显式 `--regenerate-profiles`，SUCU 仅本地包可删，SUSH create 仅 `RF` 应用 |
| Enhancement（ENHO / ENHS）写路径 | — | ❌（已知限制） | AFF handler 只读：create/push/delete 需 SEEF API 适配（后续独立排期）；pull 已支持（见上） |
| BAdI 定义/实现 | — | ❌ | 可用 `where-used` 查引用 |
| AMDP 类 / CDS Table Function | — | ❌ | |
| 创建/删除包（DEVC） | `create / pull / delete DEVC` | ✅ | ADT `DEVC/K`；软件组件 LOCAL 的包名须以 `$`/`TEST` 开头；**push 不支持**（ADT 拒绝 `PUT`），改包需 SAP GUI 或删后重建 |
| 文本元素（textpool） | `pull`（默认，`--no-textpool` 跳过） / `push *.texts.*.properties`（分开推送） | 🟡 | 仅 CLAS / PROG / FUGR（AFF/ADT 对齐）；push 要求文件名 `<lang>` 与当前 SAP 会话语言一致。读双路由可用（ADT / ICF）；写需要系统广告 ADT text-elements 服务（S/4HANA / SAP_BASIS ≥ 7.51，写后激活文本池）。ECC EHP7/EHP8 无此服务：读走 ICF，写返回 `TEXTPOOL_WRITE_UNSUPPORTED` |
| Simple Transformation（STRANS） | — | ❌ | 与 XSLT program 共用 `xslt-v1.json`，但写路径仅支持 XSLT program；可用 `abap pull` 前的 XSLT program 路径替代大部分场景 |
| SAPscript / Smart Form / Adobe Form | — | ❌ | |
| Web Dynpro / ITS / BSP | — | ❌ | |
| IDoc / ALE 配置 | — | ❌ | |
| Workflow | — | ❌ | |

**覆盖率**：基础开发对象（CLAS / INTF / PROG / FUGR / DOMA / DTEL / TABL / STRU / ENQU / VIEW / SHLP / NROB / HTTP / XSLT / TTYP / MSAG / DDLS / CDS-RAP 5 类）已形成 create/pull/push 闭环；`DEVC` 的 create / pull / delete 闭环也已打通（push 因 ADT 无更新端点而不支持）。

高级/遗留对象（BAdI / AMDP / forms / Web Dynpro / IDoc / Workflow / STRANS）= **0/7** ❌（授权对象族已接入）；VIEW、SHLP、XSLT 均已完成（真机 ✅）。AFF 对象已接入：APLO / CHDO / EVTB / SMBC 走 ADT blueSource 读写（前三类真机闭环，SMBC 未验证），ENHO / ENHS 走 ICF 只读 pull（写路径为已知限制，后续 SEEF 适配）。

---

## 2. 运行时执行与查询

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 跑 OO 类（classrun） | `run <class>` | ✅ | 走 ADT /sap/bc/adt/oo/classrun |
| 跑 PUBLIC STATIC 方法 | `run <class> --method` | ✅ | 走 ICF wrapper（需 `deploy`） |
| **跑 ABAP Unit 测试** | `test <object>` | ✅ | ADT ABAP Unit `/sap/bc/adt/abapunit/testruns`；只输出汇总 + 失败项，`--strict` 让告警也失败 |
| SELECT 表数据 | `select --table` | ✅ | 走 ICF /data/query；最大 10000 行 |
| SELECT with WHERE / LIMIT / ORDER BY | `select --where --limit --order-by` | ✅ | 全功能 |
| COUNT-only | `select --count-only` | ✅ | |
| 翻页 OFFSET | `select --offset` | ✅ | 最大 offset 100000 |
| 表字段清单 / 反查 | `fields` | ✅ | DD03L / DD02L；`--find` 反查 |
| ST22 读 dumps | `dumps` | ✅ | 仅查询 |
| 事务码解析 | `tcode` | ✅ | TSTC → TSTCT；ICF |
| ATC 静态检查 | `check atc` | ✅ | `--variant` 必须已存在 |
| SE16N 等价 | `select` | ✅ | |
| SE16H（带 HINT） | — | ❌ | |
| SE11（数据浏览器） | — | ⚪ | 对象元数据走 `inspect`；DDIC 读写走 create/pull/push |
| SM37（作业） | — | 🟡 | `SAJC` / `SAJT` 已覆盖作业目录与模板的 create/pull/push/delete；SM37 的运行时监控、计划/调度仍未覆盖 | |
| ST05（SQL 跟踪） | — | ❌ | |
| STA（运行时统计） | — | ❌ | |

**覆盖率**：核心（classrun / ABAP Unit / select / fields / dumps / tcode / atc）= **7/7** ✅；性能/调试（trace / job / SE16H）= **0/3** ❌。

---

## 3. 传输请求（Transport）

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 列出 transport | `transport list` | ✅ | 仅 `--open`（无 `--mine` / `--all`） |
| 创建 transport | `transport create` | ✅ | `--type workbench / customization` |
| 查看 transport 详情 | `transport show` | ✅ | 含嵌套任务 |
| 解析 transport | `transport resolve` | ✅ | |
| 分配 transport | `transport assign` | ✅ | |
| 释放 / 解锁 transport | — | ❌ | 待办（本轮按约定不做） |
| 删除 transport | — | ❌ | 待办（本轮按约定不做） |
| 拉取 transport 内全部对象 | `pull --tr` | ✅ | |
| 推送时绑定 transport | `push --tr` | ✅ | |

**覆盖率**：7/9（release / delete 缺，属"请求管理"范围，本轮明确不做）。

---

## 4. 元数据查询（只读）

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| Quick Search | `search` | ✅ | 带 type/package/limit/page 过滤 |
| Object Structure | `inspect --structure` | ✅ | |
| Includes | `inspect --includes` | ✅ | |
| Locks | `inspect --locks` | ✅ | 查持有者 |
| Activation 状态 | `inspect --activation` | ✅ | 分 active / inactive |
| Where-used | `where-used` | ✅ | 直接引用（对象级，非全文扫描） |
| Cross-reference（增强版） | — | ❌ | 需要 REPS 全文扫描 |
| 包内对象列表 | `pull --package` / `list` | ✅ | |
| 对象差异（本地↔SAP） | `diff` | ✅ | |
| 工作区状态（哪些改了） | `status` | ✅ | `--remote-only` / `--local-only` |
| 对象生命周期收尾 | `delete` | ✅ | lock → delete → unlock；非 `$TMP` 需 `--tr` |

**覆盖率**：10/11（cross-reference 缺）。

---

## 5. 跨系统与版本管理

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 拉取远端系统 active 版本 | `pull --remote <id>` | ✅ | 走 ICF `/version-source` |
| 拉取 local/latest 版本 | `pull`（默认） | ✅ | 当前工作区版本（未激活改动） |
| 拉取 active 版本 | `pull --active` | ✅ | 与 latest 区分，配合 `inspect --activation` 使用 |
| 远端版本未传输时返回空 | — | ✅ | `data.source === ''` |
| 跨 transport 迁移 | `pull NDK1 → push DEVK1` | ✅ | 命令组合 |
| 多 profile 切换 | `profile list/show/add` | ✅ | |
| 系统健康检查 | `profile test` | ✅ | 分层：TLS / AUTH / ADT / ICF |

**覆盖率**：7/7 ✅。

---

## 6. 配置与连接

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 初始化 workspace | `init` | ✅ | 向导 / 非向导 |
| 添加 connection profile | `profile add` | ✅ | |
| 删除 profile | `profile delete` | ✅ | 非 TTY 需 --yes |
| 导入/导出 profile | `profile export/import` | ✅ | |
| Basic auth（user/password） | `profile add --password` | ✅ | 唯一登录方式；密码在凭据存储（OS keychain 或 Linux 加密 vault） |
| 环境变量连接（`SAP_*`） | 环境变量 + `whoami` / `profile test env` | ✅ | `SAP_URL`/`SAP_USER` 定义无文件 `env` 连接；`SAP_PASSWORD` 覆盖并跳过凭据存储；其余字段运行时覆盖 profile；不落盘 |
| 历史 auth profile 迁移 | `profile show/set` | ✅ | 旧 cert/SSO/OAuth profile → basic |
| 路径解析 | — | ✅ | BTP trial 包路径校验 |
| 会话 cookie 查看 | `session info` | ✅ | 只读 |
| AFF 校验 | `validate:aff` | ✅ | 本地官方 schema 校验 |

**覆盖率**：9/9 ✅。

---

## 7. ICF 扩展与代理（自托管后端）

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| 部署 ICF 服务 | `deploy` | ✅ | on-prem / Steampunk / BTP trial；`--dev` 开发形态 |
| 检查 ICF 状态 | `deploy status` | ✅ | 版本 + 已部署 |
| DDIC CRUD（DOMA/DTEL/TABL/STRU/ENQU/NROB） | `pull / create / push / delete` | ✅ | ICF；`/ddic/<type>`；ENQU/NROB delete 仅 `$TMP` |
| AFF 只读端点（ENHO/ENHS pull） | `pull` | ✅ | ICF；`GET /aff/<TYPE>/<name>`，SAP 自带 AFF 框架序列化；create/push/delete 不支持（已知限制） |
| 双通道 DDIC（TTYP/MSAG） | `pull / create / push` | ✅ | ADT 主 + ECC ICF 兜底 |
| 解析 SICF 节点（HTTP 类型） | `pull / create / push / delete HTTP` | ✅ | ICF；删除仅本地包（见 §1） |
| 解析事务码（TRAN 类型） | `pull / create / push / delete TRAN` | ✅ | 读写闭环；删除仅 `$TMP`（见 §1） |
| 解析 SM59 HTTP 目标（SM59 类型） | `pull / create / push / delete SM59` | ✅ | ICF `/sm59`；无 package/传输（显式拒绝 `--package` / `--tr`）；非 G 类型拒绝（见 §1） |
| 解析 UCON RFC service（SRFC 类型） | `pull / create / push / delete SRFC` | ✅ | ICF `/srfc`；TADIR 对象（`--package` / `--tr` 适用）；FM 存在 / RFC-enabled 与 profile 存在性校验在 SAP 侧 |
| 解析 OAuth 2.0 client profile（OA2P 类型） | `pull / create / push / delete OA2P` | ✅ | ICF `/oa2p`；TADIR 对象（`--package` / `--tr` 适用）；provider type 校验 + 被 client 分配时拒绝删除 |
| 解析 UCON HTTP service（UCON_HTTP 类型） | `pull / create / push / delete UCON_HTTP` | 🟡 | ICF `/ucon_http`；TADIR 对象（`--package` / `--tr` 适用）；handler 类存在性与序号唯一性在 SAP 侧校验；真机待补跑 |
| 数据查询（SELECT） | `select` / `fields` | ✅ | ICF |
| 报表运行 | `run-report` | ✅ | ICF；经典 list，5000 行/200k 字符 |
| classrun wrapper | `deploy` | ✅ | ZCL_ABAP_VIBE_RUNNER |
| tcode wrapper | `tcode` | ✅ | ICF |
| MIME Repository | `mime create / delete / push` | ✅ | ICF；当前只有 folder/resources 两类端点 |

**覆盖率**：12/12（TRAN 写路径已实现；OO 事务按规范拒绝；AFF 对象按通道拆分：ADT blueSource 四类读写、ENHO/ENHS ICF 只读 pull）。

---

## 8. 文档与诊断

| 任务 | 命令 | 覆盖 | 备注 |
|---|---|---|---|
| Doctor（环境诊断） | `doctor` | ✅ | `--fix` 自动修 |
| --schema（命令 schema 自描述） | `--schema` | ✅ | 全部 34 命令 |
| --json / --pretty-json | `--json / --pretty-json` | ✅ | 全部命令 |
| MCP stdio server | `abap mcp` | 🟡 | JSON-RPC 2.0 stdio 协议适配 CLI；19 个精选工具（12 只读 + 7 写/执行需 `--allow-write`）；mock ADT 集成闭环通过，真实 MCP 宿主与真机写路径未验证 |
| Skill bundle | `init --agent` | ✅ | agents/copilot/claude/cursor/generic |
| Wiki | `wiki/` | ✅ | 命令页 34 个 |
| 命令文档生成 | `scripts/gen-docs.mjs`（docs:check 入 verify） | ✅ | 单一事实源 |
| 错误码自描述 | `CliError.references` | ✅ | 指向 skills/.../references/errors.md |
| Release notes | `CHANGELOG.md` | ✅ | Keep a Changelog |

**覆盖率**：8/8 ✅。

---

## 9. 缺失的主要能力（按优先级）

| 缺失能力 | 价值 | 工作量 | 状态 / 去向 |
|---|---|---|---|
| ENHO / ENHS 写路径（create / push / delete，SEEF API 适配） | 中 | 大 | AFF handler 对这两类只读（保存空实现 / 删除断言）；需 `CL_ENH_FACTORY` + ADT persist + `ENH_WB_ACTIVATE`，后续独立排期；当前 pull 可用、写请在 SE80/SE11 维护 |
| ENHO / ENHS 的非 BAdI 部分（source-code plug-in / 其他增强工具） | 中 | 大 | 官方 AFF 只覆盖 BAdI，非 BAdI 增强无 AFF 格式 |
| TRAN OO 事务写入 | 中 | 中 | 规范 FM `RPY_TRANSACTION_INSERT` 无 class/method 参数；需 SE93 BDC，ICF 上下文不可用，继续走 SE93 |
| Cross-reference / where-used 全集 | 中 | 中-大 | 需 REPS 全文扫描 |
| Transport release / delete | 低 | 小 | 本轮按约定不做 |
| 表单（SFPF / SSFO / SAPscript） | 中 | 大 | 按需；AFF 只覆盖 SFPF |
| IDoc / ALE | 中 | 大 | 按需；AFF 无格式 |
| Web Dynpro / ITS / BSP | 低 | 大 | AFF 无格式，不建议 |
| 性能 trace（ST05 / STA） / 后台作业（SM36/SM37） | 低 | 中 | 按需 |
| Pool / Cluster Table、TABL 索引 | 低 | 中 | AFF 不覆盖；按需扩展 |

**路线图与取舍**见 [roadmap](roadmap.md)（对象类型补充 P0/P1/P2 与"不做"清单）。

## AFF Fixture Coverage

> 手工维护：`abap validate:aff --json test/fixtures/` 的按类型汇总。
> Last run: 2026-11-01（`test/fixtures` 共 65 个文件、覆盖 18 个对象类型码；其中 35 个 AFF 文档进入 validate:aff，PASS 35 / WARN 0 / FAIL 0，14 个类型）。

| Type | Fixtures | PASS | WARN | FAIL |
|------|----------|------|------|------|
| CLAS | 1 | 1 | 0 | 0 |
| INTF | 1 | 1 | 0 | 0 |
| PROG | 1 | 1 | 0 | 0 |
| FUGR | 5 | 5 | 0 | 0 |
| TABL | 10 | 10 | 0 | 0 |
| STRU | 3 | 3 | 0 | 0 |
| DOMA | 5 | 5 | 0 | 0 |
| DTEL | 3 | 3 | 0 | 0 |
| DEVC / HTTP / TRAN / TTYP / MSAG / DDLS | 各 1 | 各 1 | 0 | 0 |

> 尚无 fixture 的类型：AUTH / SUSC / SUCU / SUSH / SUSO / ENQU / NROB / VIEW / SHLP / SM59 / SRFC / OA2P / UCON_HTTP / XSLT / SRVB / BDEF / CHKC / CHKO / CHKV / DTDC / DTEB / DSFD / DSFI / DRTY / TYPE；SRVD / DCLS / DDLA / DDLX 的 fixture 已存在，但 `aff/router.ts` 没有对应后缀规则，`validate:aff` 不覆盖它们。补类型时应同步补 fixture。 APLO / CHDO / EVTB / SMBC / ENHO / ENHS 的 schema 合规用例内嵌上游 example（`test/unit/schema-compliance/`），不占 `test/fixtures`；SM59 / SRFC / OA2P / UCON_HTTP / JOBD / 授权族使用本地扩展 schema 或上游变体，见 `src/abap_cli/schema/README.md`。

### Schema paths

| Type | Schema file |
|------|-------------|
| CLAS | `src/abap_cli/schema/clas-v1.json` |
| INTF | `src/abap_cli/schema/intf-v1.json` |
| PROG | `src/abap_cli/schema/prog-v1.json` |
| FUGR | `src/abap_cli/schema/fugr-v1.json`（+ `func-v1` / `reps-v1`） |
| TABL | `src/abap_cli/schema/tabl-v1.json`（+ `tabt-v1`） |
| STRU | `src/abap_cli/schema/tabl-v1.json` (alias) |
| DOMA | `src/abap_cli/schema/doma-v1.json` |
| DTEL | `src/abap_cli/schema/dtel-v1.json` |
| ENQU | `src/abap_cli/schema/enqu-v1.json` |
| NROB | `src/abap_cli/schema/nrob-v1.json` |
| HTTP | `src/abap_cli/schema/http-v1.json` |
| SM59 | `src/abap_cli/schema/sm59-v1.json`（上游无此格式，本地扩展） |
| SRFC | `src/abap_cli/schema/srfc-v1.json`（上游无此格式，本地扩展） |
| UCON_HTTP | `src/abap_cli/schema/ucon_http-v1.json`（上游无此格式，本地扩展） |
| OA2P | `src/abap_cli/schema/oa2p-v1.json`（上游无此格式，本地扩展） |
| TRAN | `src/abap_cli/schema/tran-v1.json` |
| TTYP | `src/abap_cli/schema/ttyp-v1.json`（上游无此格式，本地维护） |
| MSAG | `src/abap_cli/schema/msag-v1.json` |
| DDLS / SRVD / BDEF / DCLS / DDLX / DDLA | 同名 `*-v1.json` |
| APLO / CHDO / EVTB / SMBC / ENHO / ENHS | `src/abap_cli/schema/{aplo,chdo,evtb,smbc,enho,enhs}-v1.json` |

Companion files (TABL/STRU `.settings.json`) validate against `tabt-v1.json`。PROG 与 HTTP fixture 为手写样本（引入 fixture 时上游 abap-file-format 尚未提供 examples）。

---

# references

- 详细 wiki 索引：[`wiki/index.md`](index.md)
- 决策录：[`wiki/design-decisions/`](design-decisions/)
- 对象详细文档：[`wiki/objects/`](objects/)
- 对象类型矩阵：[`wiki/object-types.md`](object-types.md)
- 命令文档：[`docs/commands.md`](../docs/commands.md)
- 端到端剧本：[`wiki/agent-cookbook.md`](agent-cookbook.md)
- 路线图：[`wiki/roadmap.md`](roadmap.md)
