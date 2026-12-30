---
type: command
title: abap push
description: 推送本地 ABAP 文件到 SAP — lock → set source → syntax check → activate → unlock，支持源码对象、FUGR、textpool、DDIC/HTTP/TRAN/XSLT/SM59/SRFC/OA2P/UCON_HTTP/JOBD JSON 与 DOMA/DTEL 长文本伴生，按对象解析 transport（textpool 写受系统限制）
tags: [abap-cli, command, push, upload, abap-file-format, ddic, docu, xslt, sm59, textpool, transport]
created at: 2026-08-07 00:11:03
changed at: 2026-12-01 22:40:00
---

# abap push

把本地 ABAP 文件推送到 SAP 系统，核心流程是 **lock → set source → syntax check → activate → unlock**。支持：普通源码对象（CLAS/PROG/INTF）、FUGR 子对象、textpool `.properties`，以及 ICF 路由的 `.json`（DDIC / HTTP / TRAN / VIEW / SHLP / XSLT / SM59 / SRFC / OA2P / UCON_HTTP / JOBD，其中 DOMA/DTEL 同目录的 `<name>.<type>.docu.json` 长文本伴生会随主文件自动推送，XSLT 的 `<name>.xslt.xml` 源码随 `.xslt.json` 一起推送）与通道路由的 TTYP / MSAG / DDLS。文件级编排在 `flows/edit/push.ts`（`runPush` / `preparePushTarget` / `dispatchPushFile`；`preparePushTarget` 只做本地判定，失败时不创建 ADT client），单对象核心在 `flows/edit/push-object.ts`（`pushObject`）。

> ⚠️ **textpool 写限制**：textpool `.properties` 仅支持 CLAS / PROG / FUGR（与 AFF/ADT 对齐；FM、include、INTF、TABL、STRU 在 push 前报 `TYPE_NOT_SUPPORTED`）。**读**（`abap pull` 默认拉取，`--no-textpool` 可关闭）在 ADT / ICF 两种路由都可用；**写**需要 ADT text-elements 服务。文件名必须是 `<name>.<type>.<category>.<lang>.properties`，且 `<lang>` 必须与当前 SAP 会话语言一致（否则在调用 SAP 前报 `INVALID_ARGUMENT`；切换 profile 语言 / `SAP_LANGUAGE` 后再推）。系统是否具备 ADT text-elements 服务由 `/sap/bc/adt/discovery` 判定（S/4HANA、SAP_BASIS 7.51 及以上有；ECC EHP7/EHP8 没有）。没有该服务的系统上，写路由落到 ICF `/textpool/*`，而自带 ICF handler 对 POST **无条件**返回 `TEXTPOOL_WRITE_UNSUPPORTED`（SAP_ERROR / exit 6）。此时选择屏幕标签改用 `SELECTION-SCREEN COMMENT <pos>(<len>) lbl_xxx` + `INITIALIZATION` 赋值，不要依赖 `push` 文本元素。`abap push` 与源码分开：推 `.clas.abap` / `.prog.abap` 不会自动推同目录 `.properties`，需要单独 `abap push <file>.properties`。旧版 CLI 缓存的 `adtTextpool.write: false` 会在下次 push/pull 时自动重判，无需重跑 `abap init`。从空文本池新增文本符号时，`.properties` 中必须写 `@MaxLength:<n>` 指令；缺少它 ADT 激活会被 SAP 拒绝（`SAP_ERROR` / exit 6，「文本元素包含错误；请更正所有不一致」），`pull` 带回的已有符号会自动带该指令。文本符号按 SAP 会话语言维护：`abap run-report` 默认在 EN 会话执行，只能在对应语言的会话里看到该语言的文本（可用带 `sap-language` 的 ICF `/run/report` 请求核对）。

## Usage

```bash
abap push [options] [files...]
```

## Options

- `[files...]`: 要推送的**文件**路径（一个或多个）。参数不做目录展开——传目录会 `EISDIR`；批量推送用 `--all`
- `--all`: 递归扫描并推送扫描根下的 `.abap` / `.xml` 文件（遵循 `.abapignore`）——扫描根为 `.abap.json::sourceDir`（配置了时，相对配置文件所在目录解析），否则为当前工作目录；不遵循 `<name>.<type>.abap|xml` 布局的杂散文件会被跳过（显式 `[files...]` 路径永不跳过）。**不含 DDIC 的 `.json` / `.ddic`**：DDIC 对象请显式给路径（如 `abap push src/ztabl_demo.tabl.json`）
- `--tr <transport>`: 传输请求号（按对象解析，见下文；多数场景不再必输）
- `--check-only`: 只做语法检查不激活（与 `--no-activate` 互斥）
- `--no-activate`: lock + write + 跳过 check + 跳过 activate + unlock
- `--dry-run`: 只记录计划，零变更 ADT 调用
- `--fail-fast`: 第一个失败文件即停（默认 keep-going）
- `--schema`: 打印本命令参数 schema（unified envelope，无 SAP 调用；`data` 即 schema 对象）
- `--atomic`: 先结构校验所有文件，任一失败则零写入（`VALIDATION_ERROR`）
- `--yes`: 非交互确认写操作；非 TTY 且无 `--yes`/`--dry-run` → `VALIDATION_ERROR`（exit 7）

无 `[files...]` 且无 `--all` 时抛 `USAGE`（exit 2）。`--check-only` 与 `--no-activate` 同时给时抛 `USAGE`（exit 2）。

## 依赖顺序（`--all` 与多文件）

`push --all` 与显式给出多个 `[files...]` 时，按对象类型依赖顺序推送，让 prerequisites 先激活：

| 优先级 | 对象类型 | 说明 |
|---|---|---|
| 10 | `DOMA` | 域 |
| 20 | `DTEL` | 数据元素 |
| 30 | `TABL` / `STRU` | 表 / 结构（`.tabl.*` / `.stru.*` 三件套按整体 priority=30 排序） |
| 40 | `ENQU` | 锁对象 |
| 45 | `MSAG` / `NROB` | 消息类 / 编号范围对象 |
| 50 | `INTF` | 接口 |
| 60 | `CLAS` | 类 |
| 70 | `FUGR` | 函数组（含 FM / include 子对象） |
| 80 | `PROG` | 程序 |
| 90 | `HTTP` | SICF 节点 |
| 100 | （其它 / 解析失败） | 落到底，仍会推 |

实现：[flows/edit/push-order.ts](../../src/abap_cli/flows/edit/push-order.ts) 提供 `orderTargetsByDependency(files: string[]): string[]`；`flows/edit/push.ts#runPush` 在 `resolveLocalTargets` 之后调用一次。同优先级保留输入顺序（稳定排序）。

## Tabl/Stru 与 XSLT 两件套去重（`--all` / 显式多文件）

`abap push --all` 扫描会把 `.tabl.json` / `.tabl.ddic` / `.tabl.settings.json`（`.stru.*` 同理）三件套全部枚举出来，但它们描述**同一个 SAP 对象**——push 三次会写同一张表。PR3 引入去重：

- [flows/edit/push-dedup.ts](../../src/abap_cli/flows/edit/push-dedup.ts) 提供 `deduplicateTablArtifactTargets(files: string[]): string[]`，在 `runPush` 的 `resolveLocalTargets` 之后、依赖排序之前接入；
- 复用 [formats/ddic/tabl-artifact.ts](../../src/abap_cli/formats/ddic/tabl-artifact.ts) 的 `isTablArtifactFile` / `tablArtifactPaths` 判定 artifact 组与解析 main 路径；
- key 以 main 路径的 `toLowerCase()` 计算（同组 `.JSON` / `.json` 等视为一组），迭代顺序中首次出现的文件保留；非 artifact 文件直通；
- XSLT 的 AFF 两件套（`<name>.xslt.json` + `<name>.xslt.xml`）同样归并到 `.xslt.json` 一条（`deduplicateXsltArtifactTargets`）：显式 `abap push a.xslt.json a.xslt.xml` 只写一次 SAP；`--all` 扫描器只收 `.abap` / `.xml`，工作区里的 `.xslt.xml` 会被扫到并作为 pair 入口读取同名 JSON。
- dedup 后再走 PR1 的依赖排序，所以 priority=30 的 canonical `.tabl.json`（保留者）会和其他 TABL 一起前移，但同表其它件套已经 drop 掉，不会重复写。

## 按对象 transport 解析（核心设计）

`runPush` **不再**在顶层统一解析一个 transport；改为每个文件 dispatch 时逐对象解析（`resolveObjectTransport`）：

1. **对象已绑定请求**（`client.transportInfo(objectUrl)` → `TRANSPORTS[0].TRKORR`）— 直接复用该请求，**无需 `--tr`**；若显式传了不同的 `--tr` → 抛 `VALIDATION_ERROR`（exit 7），提示去掉 `--tr` 或先用 `abap transport assign` 换请求。push 不允许顺手改对象的请求归属。
2. **本地包对象**（search 命中 `adtcore:packageName` 为 `$` 前缀，如 `$TMP`、`$CRW`，经 `ResolvedObject.packageName` 携带）— transport-free，空 transport 推送，无需 `--tr`（与 `abap deploy` 的本地包规则一致）。显式传了非空 `--tr` → **告警 + 忽略**（`meta.warnings` 的 `PUSH_TR_IGNORED_TMP`，exit 不变），不会真的绑定到任何请求。
3. 其余未绑定非本地包对象：`--tr` > 项目 config `transport` > 用户第一个可修改请求（`userTransports`）> `NO_TRANSPORT`（exit 7）。

AFF `.json` 工件（DDIC / VIEW / SHLP / TRAN）不经过 `resolveObjectTransport`：`abap pull` 产物遵循 AFF，文件里没有 `package` 字段。因此这类 push 在本地文件未声明 package 时，先用 ADT repository search 读回目标对象的现有 package，再套用同一套规则：

- 文件里显式写了 `package`（手写 / 旧格式）→ 以文件为准，不做搜索；
- 目标对象在 `$` 前缀本地包 → transport-free，`transportRequest` 不写入 wire（本地对象不应被记录进任何请求）；
- 目标对象在可传输包 → `--tr` > config > 文件里记录的值 > 用户第一个可修改请求 > `NO_TRANSPORT`；
- 目标对象搜索不到（例如该类型的搜索端点不可用）→ 退回旧规则：给了 `--tr` 照常写，否则 `NO_TRANSPORT`。

解析出的 package 会写回 ICF wire，SAP 侧按它落 TADIR / DDIF 记录，避免“更新已有对象”退回服务端 `$TMP` 默认值。

> **ICF 服务端**：ENQU / NROB 创建、XSLT 创建、VIEW / SHLP / TRAN 删除同样按 `$` 前缀判定本地包（旧 ICF 部署只认 `$TMP`，升级后执行一次 `abap deploy`）。`TEST...` 这类非 `$` 开头的包不视为本地，仍需 `--tr`。

`--dry-run` 不查真实请求，用 `--tr` > config > `'DRY_RUN'` 占位。每文件 JSON 结果带该文件实际解析到的 `transport`。

## push 只更新已存在对象（035 设计收敛）

push 是「把本地文件写进 SAP 的**已存在**对象」，不是创建入口。创建走 `abap create`（`--package` + `--tr`），改归属走 `abap transport assign`（独立 link），push 不承担这两者：

- **ADT 源对象**（CLAS/INTF/PROG/FUGR）：对象不存在 → `OBJECT_NOT_FOUND`，`nextSteps` 引导 `abap create`（不自动创建）。
- **DDIC**（DOMA/DTEL/TABL/STRU/ENQU/VIEW/NROB）与 **TRAN**：push 前先 ICF GET 探测存在性（`GET /ddic/<type>/<name>` / `GET /tran/<code>`，与 pull 同一端点）。对象不存在 → `OBJECT_NOT_FOUND`（`nextSteps` 引导 `abap create <TYPE> <name> --file ...`），**不再**让 ICF POST 隐式 upsert 创建。
- **HTTP**（SICF 节点）：**明确例外，保留 push 即创建**。`abap create HTTP` 现在也要求 `--file`（032 US10 的"无 `--file` 落本地骨架"路径已按重构决策 1A 删除），所以 SICF 节点的两条建法都保留：`abap create HTTP <name> --file <path>` 走真实 create，或直接 `abap push <file>.http.json` 由 ICF POST 创建；因此 HTTP 不做存在性探测。HTTP 写入**只支持 `$` 前缀本地包**：可传输包在本地预检即返回 `HTTP_PACKAGE_NOT_SUPPORTED`（exit 7）；pulled 文件不带 `package` 时保留节点现有的本地包，`--tr` 对 HTTP 不生效。
- **SM59**（HTTP 目标）：push 先 ICF `GET /sm59/<name>` 探测，只更新已存在的目标（不存在 → NOT_FOUND / exit 8，提示改用 `abap create`）；非 `RFCTYPE='G'` 的目标 → `SM59_TYPE_NOT_SUPPORTED`（exit 7）。目标是 client-independent 系统表条目，没有 package / transport：`--tr` 显式拒绝（`TYPE_NOT_SUPPORTED`，exit 7）。写入是整份 v1 定义覆盖（`targetHost` / `port` / `protocol` / `pathPrefix` / `description`）；维护 API 会在 save 时重建 `RFCOPTIONS`，对 SAP 自带目标会丢掉 API 不认识的 legacy option 代码。
- **JOBD**（应用作业定义，SM36）：push 先 ICF `GET /jobd/<name>` 探测，只更新已存在的定义（不存在 → NOT_FOUND / exit 8，提示改用 `abap create`）。package 取自探测响应，`$` 前缀本地包不需要 transport，其它包按 `--tr` 解析；写入即保存并激活，`--no-activate` 会被拒绝（VALIDATION_ERROR）。可传输 delete 无法写 CTS 删除条目，见 [delete](delete.md)。
- **SRFC / OA2P / UCON_HTTP**（UCON 对象）：push 先 ICF `GET /srfc|oa2p|ucon_http/<name>` 探测，只更新已存在的对象（不存在 → NOT_FOUND / exit 8，提示改用 `abap create`）。目标 package 取自探测响应，`$` 前缀本地包不需要 transport，其它包按 `--tr` > 项目配置 > 打开的请求解析。写入是整份 v1 定义覆盖；SRFC 写入后刷新 UCON 运行时缓存，OA2P 无描述字段，UCON_HTTP 按有序 handler 列表整份覆盖并激活；都没有 `--no-activate`（写入即生效）。

DDIC/TRAN 的探测在 `--dry-run` 之后（plan-only 不做多余 round-trip）；探测的 not-found 之外的错误（网络/权限）按原错误码传播。

## 对象路由（`preparePushTarget` / `dispatchPushFile`）

按 `resolveFile` 的 `route` 分派：

| 路由 | 入口 | 行为 |
|------|------|------|
| 普通源码（adt） | `pushObject` | 锁对象 → 写每个 part 源码 → check/activate → 解锁（`finally` 保证） |
| FUGR | `push-fugr.ts` | 子对象（FM/include）是独立 ADT 锁对象，逐文件锁自己的目标、写源，最后激活整个 function group |
| Textpool | `push-textpool.ts` | 混合模式：profile 缓存能力决定走 ADT `setTextElements` 还是 ICF `/textpool/*`；缓存缺失或来自旧探测时，先用 ADT discovery 重判一次再路由。ADT 分支对同一 text-elements 资源执行 lock → write → unlock → activate（类/函数组不再锁到 programs 路径；不激活则运行时仍是旧文本）。`--check-only` 不支持（`VALIDATION_ERROR`）。**ICF 写为 stub**——`write: false` 的系统上 POST 无条件报 `TEXTPOOL_WRITE_UNSUPPORTED`（见上方限制说明） |
| ICF JSON（`route: 'icf'`） | `TYPE_ROUTES`（`icf-json`）→ `push-icf.ts` / `ucon-object-flows.ts` | DDIC（`.doma/.dtel/.tabl/.stru/.enqu/.view/.shlp/.nrob.json`）、JOBD（`.jobd.json`）、HTTP（`.http.json`）、TRAN（`.tran.json`）、SM59（`.sm59.json`）、SRFC（`.srfc.json`）、OA2P（`.oa2p.json`）、UCON_HTTP（`.ucon_http.json`）。`dispatchPushFile` 查 `routing.ts` 的 `TYPE_ROUTES[objectType]` 取到具体 handler，不再有 per-type `if` 分支。DOMA/DTEL 额外处理同目录长文本伴生（见下节） |
| TTYP / MSAG / DDLS / NROB（`route: 'adt'` 或 `icf`） | `TYPE_ROUTES`（`aff-json`）→ `push-{ttyp,msag,ddls,nrob}.ts` | 路由表里这几类 `channel: 'auto'`（NROB 为 `icf`），`resolveFile` 给的是 `route: 'adt'`，但文件是 AFF `.json` 而非 ABAP 源码，所以 dispatch 必须在通用源码分支**之前**拦截；每个 flow 自己跑 `channel-detect` |

**JSON 文件的两类拦截**（都由 `routing.ts` 的 `TYPE_ROUTES` 声明，在 `readAbapFile` 之前）：

- **ICF JSON**（`.doma/.dtel/.tabl/.stru/.enqu/.jobd/.http/.tran/.sm59.json`）：`kind: 'icf-json'`，`resolveFile` 直接给 `route: 'icf'`。
- **通道路由 JSON**（`.ttyp/.msag/.ddls/.nrob.json`）：`kind: 'aff-json'`，`route` 是 `'adt'`（NROB 为 `'icf'`），但文件是 AFF 文档，dispatch 在通用源码分支之前命中。

两类共用同一套闸门语义：`--check-only` 抛 `VALIDATION_ERROR`（`--check-only is not supported for AFF JSON artifact files`）；`--dry-run` 返回 `status: dry-run` / `stage: ddic-icf` 且**零 SAP 调用**（通道路由类同样不会去连 ADT/ICF，也不会记录 `channel-*`）。

DDIC 的存在性探测（`GET /ddic/<type>/<name>`）与 TRAN 的探测（`GET /tran/<code>`）在各自 ICF handler 内；HTTP 不探测（push 即创建）。`--atomic` 阶段对 ICF JSON 走各自 format 模块的结构校验，对通道路由四类走 AFF schema 校验（`validateAffFile` / `validate{Ttyp,Msag,Ddls,Nrob}Object`）——都不是只读文本。

### DOMA/DTEL 长文本伴生（`.docu.json`）

DOMA/DTEL 主文件 push 时，若同目录存在 `<name>.doma.docu.json` / `<name>.dtel.docu.json`，CLI 把它作为第二次 ICF 调用推送：

1. **先校验、后写主对象**：伴生必须满足 AFF `docu-v1.json`（`formatVersion: "1"`，`line` ≤72、`format` ≤2、无额外字段）。非法 → `AFF_FIXTURE_INVALID`（exit 7），主对象**不写**（不留下半推送状态）；`--atomic` 也把伴生纳入 phase-1 校验。
2. **主对象成功后** POST `/ddic/<type>/<name>/docu`：非空 `lines` → 写入（SAP 端按对象 TADIR 主语言落 DOKIL/DOKTL）；`lines: []`（或省略 `lines`）→ **删除**远端长文本。
3. 结果：`data.results[].docu = "saved" | "deleted"`（无伴生时不出现该字段）；伴生推送失败 → `DOCU_PUSH_FAILED`（SAP_ERROR / exit 6），错误信息注明主对象已写入。
4. `--dry-run` 只出计划：主文件 plan 为 `["ddic-icf"]`，有伴生时为 `["ddic-icf", "docu-icf"]`（零 SAP 调用）。
5. **不要直接 push 伴生文件**：`abap push src/zmy.doma.docu.json` → `INVALID_ARGUMENT`（exit 2），提示推送主文件；伴生没有 `name` / `format` 等对象字段，不属于对象路由。

```bash
# 主文件 + 同目录伴生（有则推 / 空 lines 则删）
abap push src/zmy_dom.doma.json --yes

# 只看计划（有伴生时 plan 追加 docu-icf）
abap push src/zmy_dom.doma.json --dry-run
```

真机证据（S/4HANA profile `test`）：伴生 save / 改文本 / `lines: []` 删除、非法伴生先于主对象拒绝、`--dry-run` plan 均按上述行为；详见 [doma](../objects/doma.md) / [dtel](../objects/dtel.md)。

### TTYP / MSAG / DDLS（双通道）

这三类先经 `flows/edit/channel-detect.ts` 判定通道，再走各自的 `push-{ttyp,msag,ddls}.ts`：

| 类型 | 主通道（kernel ≥ 753） | 兜底（kernel < 753） | stage |
|---|---|---|---|
| TTYP | ADT PUT `/sap/bc/adt/ddic/tabletypes/<name>`（lock → PUT → unlock） | ICF PUT `/ddic/ttyp/<name>` | `channel-adt` / `channel-icf` |
| MSAG | ADT PUT `/sap/bc/adt/messageclass/<name>`（lock → PUT → unlock） | ICF PUT `/ddic/msag/<name>` | `channel-adt` / `channel-icf` |
| DDLS | ADT PUT `/sap/bc/adt/ddic/ddl/sources/<name>` | **无兜底** → 硬错 | `channel-adt` |

沿用 035 语义：对象不存在时报 `OBJECT_NOT_FOUND` 并提示改用 `abap create`，push **绝不隐式创建**。

错误码映射：

| 错误码 | exit | 触发条件 |
|---|---|---|
| `DDLS_NOT_SUPPORTED_ON_ECC` | 64 | DDLS + 旧内核；不发起任何 SAP 调用 |
| `CHANNEL_DETECTION_FAILED` | 65 | system profile 缺 `kernelRelease` 且缺 `ddlsSupported` |
| `OBJECT_NOT_FOUND` | 8 | 对象不存在（引导 `abap create`） |
| `LOCK_FAILED` | 9 | ICF 兜底写路径拿不到 enqueue 锁（ICF handler 的错误码原样透传） |
| `VALIDATION_ERROR` | 7 | DDLS 缺 `.ddls.acds`，或 `sourceType` 与 `.acds` 顶部 `define` 不一致 |
| `AFF_FIXTURE_INVALID` | 7 | push 前 AFF schema 校验失败 |

### XSLT（两件套，只更新）

`.xslt.json` / `.xslt.xml` 都命中 `TYPE_ROUTES.XSLT` 的 `icf-json` 路由（`push-xslt.ts`）：

1. 从传入文件解析出 pair，读 `.xslt.json` 并做 `xslt-v1.json` schema 校验、读 `.xslt.xml` 作为源码（缺伴生 / 空源码 → 本地 `VALIDATION_ERROR`，exit 7）；
2. `GET /xslt/<name>` 探测存在性，不存在 → `OBJECT_NOT_FOUND`（exit 8，`nextSteps` 指向 `abap create XSLT`）；push 不会隐式创建；
3. `POST /xslt/<name>`（SAP 侧是删除后重建的 upsert），`transportRequest` 取 `--tr`；返回 `status: 'written'`。

```bash
abap push src/zmy_xslt.xslt.json --tr NDK900123 --yes
abap push src/zmy_xslt.xslt.json src/zmy_xslt.xslt.xml --yes   # 两件一起给也只推一次
```

### 支持的文件类型

按 [file-resolver.ts](../../src/abap_cli/formats/file-resolver.ts) 的文件名解析规则，push 可处理的文件：

| 文件 | 路由 | 说明 |
|------|------|------|
| `zcl_foo.clas.abap` / `.clas.definitions.abap` / `.clas.implementations.abap` / `.clas.macros.abap` / `.clas.testclasses.abap` | adt | 类及各类 include part，按 subtype 精确匹配对象的 include |
| `zif_foo.intf.abap` / `.intf.definitions.abap` / `.intf.implementations.abap` | adt | 接口及各 part |
| `zprog.prog.abap` | adt | 程序 main |
| `zfg.fugr.saplzfg.reps.abap` / `.fugr.lzfgtop.reps.abap` / `.fugr.<include>.reps.abap` / `.fugr.<fm>.func.abap` | adt | 函数组（含 include 与 FM 子对象，各自独立加锁） |
| `zmy_table.tabl.json` / `.doma.json` / `.dtel.json` / `.stru.json` / `.enqu.json` / `.view.json` / `.shlp.json` | icf | DDIC 对象（含本地扩展 view-v1 / shlp-v1）（`TYPE_ROUTES` 的 `icf-json` 行，POST `/ddic/<type>`，push 前 GET 探测存在性） |
| `zmy_dom.doma.docu.json` / `zmy_dom.dtel.docu.json` | icf（随主文件） | DOMA/DTEL 长文本伴生：不单独 push；主文件 push 成功后自动 POST/删除长文本（`lines: []` 删除） |
| `zmy_service.http.json` | icf | HTTP 服务（SICF 节点），POST `/http/<name>`；**不探测存在性**（push 即创建/更新） |
| `zmy_tran.tran.json` | icf | 事务码（SE93），POST `/tran/<code>`；push 前 GET 探测存在性。**SAP 侧写端点当前返回 501（`TRAN_WRITE_NOT_IMPLEMENTED`），写路径端到端不可用** |
| `zmy_xslt.xslt.json` / `zmy_xslt.xslt.xml` | icf | XSLT 转换程序，POST `/xslt/<name>`；两件套任一文件都可作为入口（自动读同名伴生），push 前 GET 探测存在性；**push 只更新**，不创建 |
| `zmy_ttyp.ttyp.json` / `zmy_msag.msag.json` / `zmy_view.ddls.json` / `zmy_nrob.nrob.json` | 通道路由（adt 或 icf 分支） | 双通道类型，`channel-detect` 决定 ADT / ICF；NROB 固定走 ICF |
| `zmy_log.aplo.json` / `.chdo.json` / `.evtb.json` / `.smbc.json` | adt（blueSource） | AFF 对象：`source/main` 就是官方 AFF JSON，lock → PUT → 保存即激活 → unlock；非 `$` 前缀本地包需要 `--tr`；`--dry-run` 只出计划不写 SAP |
| `zmy_impl.enho.json` / `zmy_spot.enhs.json` | — | **被拒绝**：`ENHO` / `ENHS` 是只读类型（SAP AFF handler 的 save/delete 不完整），push 不支持，本地即报 `TYPE_NOT_SUPPORTED`（exit 7）；它们的文件只能由 `abap pull` 生成，维护请在 Eclipse ADT / SE80 / SEEF |
| `zprog.prog.texts.en.properties`（`texts`/`selections`/`headings`） | textpool | 文本元素，混合模式路由；写仅在 ADT text-elements 写端点可用时成功 |
| `zmy_pkg.devc.json` | — | **被拒绝**：DEVC 是只读类型（ADT 资源控制器拒绝 `PUT /sap/bc/adt/packages/<name>`），`TYPE_NOT_SUPPORTED`（exit 7）。改包用 SAP GUI，或 `delete` 后重建 |

**源码对象的元数据 `.json` 被拒绝**：`<name>.clas.json` / `.intf.json` / `.prog.json` / `.fugr.json` 等是 `abap pull` 写出的 AFF 元数据文档，不是 ABAP 源码。push 在创建 ADT client 之前就抛 `READONLY_METADATA`（VALIDATION_ERROR / exit 7），`nextSteps` 指向同目录的源码文件（`.clas.abap` / `.acds` / `.abdl`，`example` 可直接粘贴）与 `abap validate:aff`；`--no-activate` / `--dry-run` 同样报错，不会假成功，也不产生任何 ADT 写调用。`--all` 只扫 `.abap` / `.xml`，本来就不会枚举这些 `.json`，行为不变。真正的 AFF 工件（`.ttyp/.msag/.ddls/.nrob.json` 及 ICF 路由的 DDIC/HTTP/TRAN/VIEW/SHLP/XSLT）仍按各自路由推送。

```bash
# ✗ 元数据 JSON → READONLY_METADATA
abap push src/zcl_foo.clas.json

# ✓ 推源码文件（元数据只用于本地校验/版本管理）
abap push src/zcl_foo.clas.abap --tr NDK123456
abap validate:aff src/zcl_foo.clas.json
```

**文件位置约定（与 pull / create local 对齐）**：`file-resolver.ts#resolveFile` 只看 `path.basename`，所以文件放在哪一层目录不影响路由与解析——push 可以推 `src/` 下的 AFF 文件名，也可以推子目录里的同名文件。pull / create local 默认把产物平铺写入 `src/`（`--dir` 只对这两条命令生效），push 直接读文件名即可。但文件名本身必须是 AFF 命名 `<name>.<type>[.<sub_type>].<ext>`：旧 `#ns#name` 命名空间 token 会被拒绝（`FILE_PARSE_ERROR`，提示重新 `abap pull`）。

**目录不是参数**：`[files...]` 只接受文件；`resolveLocalTargets` 不做目录展开，传目录会报 `EISDIR`。批量推送用 `abap push --all`，它只递归收 `.abap` / `.xml`——DDIC 的 `.json` / `.tabl.ddic` / `.tabl.settings.json` 不在 `--all` 的扫描范围，必须显式给路径（如 `abap push src/ztabl_demo.tabl.json`）。

**part 精确匹配**：`.clas.macros.abap` 只有在对象确实有 `macros` include 时才推送；对象没有该 include 时**报错**（`SAP_ERROR`，exit 6，`nextSteps` 指引 `abap inspect <obj> --includes`），不会静默回退把 macros 内容写进 main。只有 `main` 文件映射到对象的 main part。

## 失败处理

| 场景 | 错误码 | 类别 / exit | 附带信息 |
|------|--------|-------------|----------|
| 对象被他人锁定 | `LOCK_FAILED` | LOCKED / 9 | `nextSteps`：`abap inspect <obj> --locks` 查锁 + SE03 手动释放；FUGR 额外带 `subtype` |
| 对象不存在（ADT 源对象 / DDIC / TRAN / XSLT） | `OBJECT_NOT_FOUND` | NOT_FOUND / 8 | `nextSteps`：`abap search <name>` 验证；**引导 `abap create <TYPE> <name> --file <path> --package ... --tr ...`**。push 不自动创建（创建走 `abap create`；HTTP 例外——push 会创建 SICF 节点） |
| push DEVC（`.devc.json`） | `TYPE_NOT_SUPPORTED` | VALIDATION_ERROR / 7 | `details.results[].code` 同为 `TYPE_NOT_SUPPORTED`；`nextSteps` 建议 `delete` 后重建或改用 SAP GUI |
| 命名的 include part 不存在（如 `.macros.abap` 而对象无 macros） | `SAP_ERROR` | SAP_ERROR / 6 | `subtype` + `nextSteps`：`abap inspect <obj> --includes` 列出可用 include |
| 激活失败 | `ACTIVATION_FAILED` | VALIDATION_ERROR / 7 | `stage: 'activate'` + SAP 消息/`lineScope`；HTTP 200 但 `activationExecuted=false` 且仍有 pending inactive 版本（silent no-op）同样报 `ACTIVATION_FAILED`，`details` 带 `checkExecuted`/`activationExecuted`/`generationExecuted` 与 `silentNoop: true` |
| 无变更重推（源码未变） | 成功 + warning `ACTIVATION_NOT_EXECUTED` | 0 | SAP 对"没有 pending 变更"同样回 `activationExecuted=false`，但不是失败：CLI 探测 inactive-objects 列表，确认没有 pending inactive 版本后以 warning 放行（`details.pendingInactiveVersion=false`）；无法探测时也只 warning，提示用 `abap inspect <obj> --activation` 复核 |
| 写源码失败 | `SAP_ERROR` | SAP_ERROR / 6 | `stage: 'write'` + `subtype`；ADT `<exc:exception>` 的 `type`/`namespace`/`properties` 进 `details.sapErrorType`/`sapErrorNamespace`/`sapErrorProperties` |
| push 源码对象的元数据 `.json` | `READONLY_METADATA` | VALIDATION_ERROR / 7 | 零 ADT 调用；`details.results[].file` + `nextSteps` 指向 `<name>.<type>.abap` 与 `abap validate:aff` |
| 语法检查失败（`--check-only`） | `SYNTAX_ERROR` | VALIDATION_ERROR / 7 | `errors` 数组（`{line, offset, severity, text, uri}`，仅 `E`） |
| 无可用 transport | `NO_TRANSPORT` | VALIDATION_ERROR / 7 | 提示 `--tr` 或 `abap transport create` |
| 长文本伴生非法（行 >72 / format >2 / 非 docu-v1） | `AFF_FIXTURE_INVALID` | VALIDATION_ERROR / 7 | 主对象不写入；`details.results[].file` 为主文件，消息指明伴生路径与 schema 错误 |
| 长文本 POST 失败 | `DOCU_PUSH_FAILED` | SAP_ERROR / 6 | 主对象已写入；`details.serverCode` 带服务端错误码，`nextSteps` 提示修因后重推主文件 |
| XSLT 两件套缺失/为空 | `VALIDATION_ERROR` | VALIDATION_ERROR / 7 | `.xslt.xml` 伴生缺失或源码为空时在本地拒绝，不发 SAP |
| XSLT 激活失败 | `XSLT_ACTIVATION_FAILED` | VALIDATION_ERROR / 7 | `details` 为 `O2XSLTERR` 行（行号 + 文本）；对象保留 inactive，修正后重推 |
| XSLT 写/删除 API 失败 | `XSLT_PUSH_FAILED` / `XSLT_WRITE_CANCELLED` / `XSLT_DELETE_FAILED` | SAP_ERROR / 6 | `CL_O2_API_XSLTDESC` 调用错误原样透出 |

**收尾保证**：lock 在任何路径（成功 / check-only / write-only / 激活失败）都会在 `finally` 释放；释放失败不报错，降级为 `UNLOCK_WARNING`（`meta.warnings`，exit 不变）。

**按文件隔离**：每个文件独立 try/catch，失败进 `results`（`status: 'failed'` + `code`/`stage`/`message`/`nextSteps`），不中断其他文件（默认 keep-going）；`--fail-fast` 可选提前停。聚合错误以首个失败文件的错误码作为聚合 `code`；**单文件失败时透出原始 `message` 与 `nextSteps`**（不再笼统 "N file(s) failed"），多文件时给通用指引。

**写保护**：与 `create` / `transport create|assign` / `deploy` 共用 `core/confirmation.ts#requireWriteConfirmation`，非 TTY 必须 `--yes` 或 `--dry-run`，否则 `VALIDATION_ERROR`（exit 7）并附 `nextSteps` + `example`（如 `abap push <files...> --tr <transport> --yes`）。

## Examples

```bash
# 推送单个文件（对象已绑定请求或 $TMP 时无需 --tr）
abap push src/zcl_my_class.clas.abap --yes

# 显式指定 transport
abap push src/zprog.prog.abap --tr NDK123456 --yes

# 只做语法检查
abap push src/zcl_foo.clas.abap --tr NDK123456 --check-only

# 只写不激活
abap push src/zcl_foo.clas.abap --tr NDK123456 --no-activate

# 推送整个目录（遵循 .abapignore）
abap push --all --tr NDK123456

# 计划模式（零变更；DOMA/DTEL 有伴生时 plan 追加 docu-icf）
abap push src/zcl_foo.clas.abap --tr NDK123456 --dry-run

# DOMA 主文件 + 同目录长文本伴生（有则写 / lines: [] 则删）
abap push src/zmy_dom.doma.json --yes

# 原子推送：任一文件校验失败则零写入
abap push src/a.clas.abap src/b.clas.abap --tr NDK123456 --atomic

# 推送 DDIC 对象（$TMP 无需 --tr；VIEW 走 /ddic/view 全量覆盖）
abap push src/zcli_tc_view.view.json --yes
abap push src/zcli_tc_shlp.shlp.json --yes
abap push src/ztest_e2e.tabl.json

# 推送 TABL 三件套：main 即可；同目录 .tabl.ddic / .tabl.settings.json 自动一起推
abap push src/zthree.tabl.json --tr NDK900001 --yes
# 等价于：abap push src/zthree.tabl.json src/zthree.tabl.ddic src/zthree.tabl.settings.json --tr NDK900001 --yes

# 推送 textpool（ADT text-elements 服务可用时；写后自动激活文本池。无该服务的系统上报 TEXTPOOL_WRITE_UNSUPPORTED）
abap push src/zprog.prog.texts.en.properties
```


```bash
# 更新转换程序源码（push 只更新已存在的 XSLT）
abap push src/zmy_xslt.xslt.json --tr NDK900123 --yes

# 本地校验 AFF 两件套（--atomic 也支持）
abap push src/zmy_xslt.xslt.json --atomic --yes
```

## Expected Output

```json
{
  "status": "success",
  "data": {
    "results": [
      {
        "file": "src/zprog.prog.abap",
        "status": "activated",
        "transport": "NDK123456",
        "stage": "unlock"
      }
    ],
    "failed": 0
  }
}
```

每文件 `status`：`activated`（默认全流程）/ `checked-only`（`--check-only`，仅源码对象）/ `written`（`--no-activate` 或 ICF/通道 JSON）/ `dry-run`（`--dry-run`，含 `plan` 数组）/ `failed`。`stage` 取值：`lock`/`write`/`check`/`activate`/`unlock`/`read`/`textpool-adt`/`textpool-icf`/`ddic-icf`（ICF/通道 JSON 的进入 stage）/`channel-adt`/`channel-icf`（TTYP/MSAG/DDLS 实际落到的通道）。

失败时错误 envelope（单文件透出原始 message）：

```json
{
  "status": "error",
  "error": {
    "code": "LOCK_FAILED",
    "category": "LOCKED",
    "message": "Cannot lock ZCL_TR: Object ZCL_TR is locked by user OTHER",
    "details": { "results": [{ "file": "src/zcl_tr.clas.abap", "status": "failed", "code": "LOCK_FAILED", "nextSteps": ["Check who holds the lock: abap inspect ZCL_TR --locks", "Wait for the lock to be released, or release it manually in SE03."] }] }
  }
}
```

# More

## fixme

- [ ] **B** — `src/abap_cli/commands/push.ts` 的 `--tr` help 文案仍写 "required in non-TTY mode"，与新的按对象解析行为不符（已绑定请求或 `$TMP` 对象不再必输）。应改为描述解析规则。
- [ ] **C** — textpool 的 ADT 路由在 lock 失败时走通用 HTTP 分类（`SAP_ERROR`），不是精确的 `LOCK_FAILED`（无 `inspect --locks` 指引）。与源码对象/FUGR 的锁错误体验不一致。

## todo

- [x] **DDIC/TRAN push 前校验对象是否已存在** — 已实现（035）：DDIC / TRAN 的 ICF handler 在 POST 前 GET 探测，不存在 → `OBJECT_NOT_FOUND` 引导 `abap create`，不再让 ICF upsert 隐式创建；HTTP 例外保留 push 即创建（手写/拉取的 `.http.json` 直接推即可建 SICF 节点；`abap create HTTP` 也要求 `--file`，两侧都是显式创建）。
- [ ] **多文件失败聚合的 `nextSteps`** — 多文件失败目前给通用指引（看 `code`/`stage`、keep-going/--fail-fast）；可考虑按失败类别（LOCK_FAILED / ACTIVATION_FAILED / NO_TRANSPORT）分组聚合更具体的下一步。
- [ ] **不可编辑态分类** — 非 `$TMP` 对象因 tr 已 release（游离）而不可编辑时，lock/写失败的错误签名尚未与「他人持锁」区分（FR-2，需真实 SAP 验证）；目标：游离 → 引导 `abap transport assign <obj> --tr <new>`。

# references

- 实现：`src/abap_cli/commands/push.ts`、`src/abap_cli/flows/edit/routing.ts`（`TYPE_ROUTES` 单一路由表）、`src/abap_cli/flows/edit/push.ts`（`runPush`/`preparePushTarget`/`dispatchPushFile`/`resolveObjectTransport`）、`push-icf.ts`（DDIC/HTTP/TRAN 的 ICF 写与校验）、`push-xslt.ts`（XSLT 两件套）、`push-object.ts`、`push-fugr.ts`、`push-textpool.ts`、`push-{ttyp,msag,ddls,nrob}.ts`、`src/abap_cli/core/confirmation.ts`
- transport 解析：`src/abap_cli/core/transport.ts`（`resolveTransport`）、`src/abap_cli/core/resolve.ts`（`ResolvedObject.packageName`）
- SAP 后端：`abap/src/zcl_abap_vibe_icf_ddic.clas.abap`（`dispatch_ddic`）· `abap/src/zcl_abap_vibe_icf_textpool.clas.abap`（`dispatch_textpool`）
- 文档：`docs/commands.md`（`abap push` 一节）、`docs/configuration.md`（Transport Resolution Order）
- 设计决策：[010 — AFF 原生扁平布局](../design-decisions/010-aff-flat-layout.md)
