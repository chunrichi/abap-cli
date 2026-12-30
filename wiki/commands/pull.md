---
type: command
title: abap pull
description: 从 SAP 下载对象到本地文件 — 支持源码对象、包批量、DDIC JSON（含 DOMA/DTEL 长文本伴生）、SM59 HTTP 目标、UCON RFC service / OAuth 2.0 client profile、应用作业定义（JOBD）、默认附带 textpool 文本元素与远程版本拉取
tags: [abap-cli, command, pull, download, abap-file-format, ddic, docu, sm59, textpool, version-management]
created at: 2026-08-06 23:21:15
changed at: 2026-12-01 22:40:00
---

# abap pull

从 SAP 系统下载 ABAP 对象到本地文件，遵循 abap-file-format（AFF）原生扁平布局。支持单对象（CLAS/PROG/INTF/FUGR 等）、包批量下载、DDIC 对象（DOMA/DTEL/TABL/STRU/ENQU/VIEW/SHLP/NROB，其中 DOMA/DTEL 会附带拉取长文本伴生 `.docu.json`）、远程系统版本源码；**textpool 文本元素默认随对象一起拉取**（CLAS/PROG/FUGR，`--no-textpool` 可关闭）。`push` 侧保持分开：推源码不会自动推 textpool，需要单独推送 `.properties` 文件。裸 `abap pull`（无对象名、无 `--package`、无 `--tr`）是 `USAGE` 失败（exit 2）：`--json` 下 stdout 为空、stderr 只有单条错误信封；人类 help 只在 `abap pull --help`。

## Usage

```bash
abap pull [options] [object-name]

# 裸命令 = USAGE（exit 2），不打印 help；要看参数用 --help
abap pull --help
```

## Options

- `[object-name]`: 要下载的对象名（如 `ZCL_MY_CLASS`）
- `--type <type>`: 对象类型（CLAS、PROG、INTF、FUGR、DOMA、DTEL、TABL、STRU、VIEW、SHLP、TRAN、XSLT、SM59、JOBD 等）
- `--package <package>`: 下载某包下的所有对象（分页，默认 limit 20）
- `--limit <n>`: `--package` 的批量页大小（默认 `SEARCH_RESULT_LIMIT`）
- `--page <n>`: `--package` 的批量页码（1 起，默认 1）
- `--dir <path>`: 输出目录（默认 `src/`）
- `--overwrite`: 允许覆盖内容不同的本地文件
- `--skip-existing`: 跳过已存在的本地文件
- `--include-tests`: 包含 testclasses 源码部分
- `--include-all-parts`: 包含所有源码部分（含 testclasses）
- `--no-textpool`: 跳过默认随对象拉取的 textpool `.properties` 文件（`.texts`/`.selections`/`.headings.<lang>.properties`）
- `--active`: 拉取对象的 **active** 版本源码（默认拉 latest/工作区版本——即未激活的最新改动）；配合 `abap inspect --activation` 判断是否需要先看激活态
- `--remote <remoteid>`: 拉取对象在远程系统的 active 版本源码（Version Management，`/version-source` 端点）
- `--tr <request>`: T4.2 — 拉取 transport 请求内全部对象（直接对象 + 嵌套 task 对象，去重），与对象名/`--package` **互斥**；空字符串 → `INVALID_ARGUMENT`
- `--user <sap-user>`: PR2 — 与 `--tr` 配合使用，按 transport task owner 过滤对象（不区分大小写）；无 `--tr` 时单独使用 → `INVALID_ARGUMENT`（exit 2）。直接对象继承 transport 顶层 owner；task 内对象继承 task 自身 owner；owner 缺失的对象保留（避免静默丢失）。
- `--schema`: 打印本命令参数 schema（unified envelope，无 SAP 调用）

## 路由与布局

按优先级分派以下路线：

   - **PR2 `--user <sap-user>`**：可选过滤 — 仅保留 owner 匹配的对象（直接对象用 transport 顶层 owner；task 内对象用 task owner）。`TransportObjectInfo.owner` 字段在 `showTransport` 里填入；过滤在 `pull-tr.ts` dedup 之前进行，不匹配的对象静默丢弃，不影响其他对象的拉取。`--user` 单独使用 → `INVALID_ARGUMENT`（exit 2）。响应 `data` 增加 `filtered`（被过滤数）与 `user`（归一化后的大写用户名）字段，便于 agent 解释"为什么 N 个对象没出现"。
1. **`--tr <request>`**（T4.2）— 调 `transportDetails` 取请求下**所有对象引用**：直接对象（`objects`）+ 嵌套 task 对象（`tasks[].objects`）；按 `type::name` 去重得到有序对象列表，再逐个走下面第 3-5 条路由。单对象失败不中断整体（记为 `failed`），部分失败时 `data.partial: true`；响应额外含 `transport` / `requested` / `deduplicated`（来自 transport `tasks` 的 `TransportRequestInfo.deduplicated`）。HTTP/DDIC 路由走 ICF、其余走 ADT。
2. **`--package`** — `searchObject` 全量搜索 + 按 `adtcore:packageName` 过滤，分页（`limit × page`）逐对象拉取；单对象失败不中断整体（记为 `failed`），截断时提示 `--page N+1`。**分页的原因**：SAP quickSearch 端点的 `maxResults` 有上限（默认 `SEARCH_RESULT_LIMIT` = 20），一次请求拿不全整个包。实现上每次请求 `limit × page` 条结果、按包名过滤后取 `(page-1)*limit` 到 `page*limit` 的窗口——所以 `--limit` 越大单轮拉得越多，`--page` 递增继续拉下一批。单对象 pull（`abap pull ZCL_X`）无分页。
3. **`--remote <id>`** — 走 ICF `/version-source`（TMS RFC destination `TMSADM@<id>.DOMAIN_<id>`）。CLI 类型 → VRSD 类型映射：`PROG → REPS`、`INTF → INTF`、`CLAS → CLSD`（类定义）。源码写入 AFF 标准文件名 `src/<name>.<type>.abap`（扁平布局，见下文）。对象从未传输到远端时后端返回空 `source`（成功）。
4. **textpool（默认附带）** — 对 CLAS/PROG/FUGR 的单对象、`--package` 与 `--tr` 拉取，主文件完成后自动拉取 texts/selections/headings 三个 `.properties` 文件（`--no-textpool` 关闭）；FM（`FUGR/FF`）、include（`PROG/I`）、INTF/TABL/STRU 没有 AFF/ADT textpool 支持。走混合模式路由（profile 缓存的能力决定走 ADT `getTextElements` 还是 ICF `/textpool/*`）；能力缺失或来自旧探测时先用本系统的 ADT discovery 重判一次再路由。单对象 JSON 结果含 `data.textpool: { route: 'adt' | 'icf', writable: boolean }`（`writable` 表示能否用 `push` 回写）；文件落为 `src/<name>.<type>.<category>.<lang>.properties`，`<lang>` 取 profile 会话语言的小写形式（中文 profile → `.zh.properties`）；本地文件按内容比较，相同则 `skipped`，不同且无 `--overwrite`/`--skip-existing` 时抛 `OVERWRITE_REQUIRED`。
5. **DDIC 类型**（DOMA/DTEL/TABL/STRU/ENQU/VIEW/SHLP/NROB）— 走 ICF `GET /ddic/<type>/<name>`，`wireToLocal` 转成本地 JSON，写为 `src/<name>.<type>.json`（TABL/STRU 为三件套；VIEW/SHLP 为单文件本地扩展 `view-v1` / `shlp-v1`）。DOMA/DTEL 随后再 GET `/ddic/<type>/<name>/docu`，有长文本时写 `<name>.<type>.docu.json`（见「DOMA/DTEL 长文本伴生」）。
6. **通道路由类型**（TTYP/MSAG/DDLS）— 见下节。
7. **包（DEVC）** — 见下节「Package（DEVC）」：`GET /sap/bc/adt/packages/<name>`，单文件落盘，无批量选择器差异。
8. **SM59（HTTP 目标）** — 见下节「SM59（HTTP 目标）」：ICF `GET /sm59/<name>`，单文件 `src/<name>.sm59.json`。
9. **SRFC / OA2P / UCON_HTTP（UCON 对象）** — ICF `GET /srfc/<name>` / `GET /oa2p/<name>` / `GET /ucon_http/<name>`，单文件 `src/<name>.srfc.json` / `src/<name>.oa2p.json` / `src/<name>.ucon_http.json`（本地扩展 schema；不含 `name` / `package` / admin 字段，可直接作为 create / push 模板）。
10. **JOBD（应用作业定义，SM36）** — ICF `GET /jobd/<name>`，单文件 `src/<name>.jobd.json`（本地扩展 `jobd-v1`；`package` 是只读元数据，包含报表 / 变式与调度参数）。
11. **AFF 对象**（APLO/CHDO/EVTB/SMBC/ENHO/ENHS）— 按通道分流（`data.channel` 为 `adt-blue` 或 `icf`）：
   - `APLO` / `CHDO` / `EVTB` / `SMBC` 走 **ADT blueSource**：读 `source/main`（就是官方 AFF JSON）原样写成 `src/<token>.<type>.json`，包信息取自 ADT 元数据（`data.package`）；对象不存在 → `OBJECT_NOT_FOUND`（exit 8）。
   - `ENHO` / `ENHS` 走 **ICF 只读端点** `GET /aff/<TYPE>/<name>`（需 `abap deploy`）：端点返回 `data.files[]`（AFF 原生文件），每个文件按 `data.files[].name` 原样写入输出目录（AFF 小写 token、命名空间括号形式）；对象不存在 → `AFF_NOT_FOUND`（exit 8），目标 release 没有该类型 handler → `AFF_UNSUPPORTED`。这两类只能 pull，不能 push（见 push 页）。


### 新增 TTYP / MSAG / DDLS（双通道）

这三类在 `pull` / `push` / `create` 三个命令上都先经 `flows/edit/channel-detect.ts` 判定通道，再选路：

| 类型 | 主通道（kernel ≥ 753） | 兜底（kernel < 753） | 落盘 |
|---|---|---|---|
| TTYP | ADT `/sap/bc/adt/ddic/tabletypes/<name>` | ICF `/ddic/ttyp/<name>` | `<name>.ttyp.json` |
| MSAG | ADT `/sap/bc/adt/messageclass/<name>` | ICF `/ddic/msag/<name>` | `<name>.msag.json` |
| DDLS | ADT `/sap/bc/adt/ddic/ddl/sources/<name>` | **无兜底** → 硬错 | `<name>.ddls.json` + `<name>.ddls.acds` |

envelope 附加字段：

- `data.channel`: `"adt"` | `"icf"` — 实际使用的通道
- `data.fallbackReason`: `"ECC_EHP6_NO_ADT_TABLETYPE"` | `"ECC_EHP6_NO_ADT_MESSAGECLASS"`（ECC 旧内核）| `"ADT_ENDPOINT_UNAVAILABLE"`（现代内核但 ADT 端点未路由，运行时降级）— 仅走 ICF 时出现

错误码映射：

| 错误码 | exit | 触发条件 |
|---|---|---|
| `DDLS_NOT_SUPPORTED_ON_ECC` | 64 | DDLS + 旧内核；不发起任何 SAP 调用 |
| `CHANNEL_DETECTION_FAILED` | 65 | system profile 缺 `kernelRelease` 且缺 `ddlsSupported` |
| `OBJECT_NOT_FOUND` | 8 | 对象不存在（ADT 与 ICF 通道统一映射） |
| `LOCK_FAILED` | 9 | ICF 兜底写路径拿不到 enqueue 锁 |
| `AFF_FIXTURE_INVALID` | 7 | 落盘前 / push 前 schema 校验失败 |

源码对象（CLAS/PROG/INTF）布局：`<name>.<type>.json` 元数据 + 每个 include part 一个 `.abap`；`--include-all-parts` 控制是否包含 testclasses。FUGR 为多文件布局（`.fugr.json`、`sapl<name>.reps.*`、`l<name>top.reps.*`、每个 FM 一个 `.func.*`）。这些文件全部平铺在输出目录下，没有类型或对象子目录。

### XSLT（两件套）

`--type XSLT` 走 ICF `GET /sap/abap_cli/xslt/<name>`，写 **两个文件**：

```
src/<name>.xslt.json   # AFF 元数据：formatVersion + header{description, originalLanguage}
src/<name>.xslt.xml    # 源码，LF 行尾 + 单个结尾换行
```

- SAP 读回源码是 CRLF 拼接且**末尾多一个 CRLF**（`get_source_string()` 的行为）；CLI 统一 `normalizeXsltSource()` 规范化，因此 pull 两次不会产生 diff。
- 两件套任一已存在又没给 `--overwrite` → `OVERWRITE_REQUIRED`（exit 2）；`--skip-existing` 在**两件都齐全**时跳过。
- 转换不存在 → `OBJECT_NOT_FOUND`（exit 8）。`--type XSLT` 也接受 `--dir` 输出目录。

```bash
abap pull ZMY_XSLT --type XSLT            # 首次
abap pull ZMY_XSLT --type XSLT --overwrite  # 覆盖本地修改前请确认
```

### SM59（HTTP 目标）

`--type SM59` 走 ICF `GET /sap/abap_cli/sm59/<name>`，写**单文件**本地扩展文档 `src/<name>.sm59.json`（`sm59-v1.json`）：

```json
{
  "formatVersion": "1",
  "description": "HTTPS Destination for SAP Note Download",
  "targetHost": "notesdownloads.sap.com",
  "port": 443,
  "protocol": "HTTPS",
  "pathPrefix": ""
}
```

- 只支持 `RFCTYPE='G'`（HTTP connection to external server）；其它 SM59 连接类型返回 `SM59_TYPE_NOT_SUPPORTED`（exit 7），不会输出文件。
- 目标不存在 → NOT_FOUND（exit 8）。`--overwrite` / `--skip-existing` 与其它单文件类型语义一致。
- 描述按语言存 `RFCDOC`：读会话语言行，为空时回退到任意已有语言行，因此 pull SAP 自带的英文目标仍能拿到文本。
- `port` 由 handler 返回整数；SAP 条目没有 service number 时可能缺省。
- SM59 没有 package / transport 概念：pull 是纯只读，不需要 `--tr`。

## Function modules（FUGR/FF）— PR4 归一化

`abap pull <fm>` 时若 `<fm>` 解析为 `FUGR/FF`（function module），`runPull` 在 `resolveObject` 之后调用 [`normalizeFugrFunctionModule`](../../src/abap_cli/flows/edit/pull-fugr-ff.ts)：

- FM 的 `objectUrl`（`.../fmodules/<fm>`）重写为父函数组（`.../groups/<group>`），name 也改为父组名（`FUGR/F`）；
- 原 FM 身份以 `requestedFunctionModule` 传给 `pullObject`，fugr 策略据此只输出这一个 FM 的 `<group>.<fm>.func.abap` + `<group>.<fm>.func.json`，避免拉下整个组里所有 FM；
- URL 解析复用 [`parentFunctionGroupFromUri`](../../src/abap_cli/formats/fugr-layout.ts)，与 push 侧同一份 parser；
- `data.object` / `data.type` / human 摘要保持原 FM 名（用户请求的对象）；
- 不在 FUGR/FF 路径上零开销直通。

`abap pull <group>`（直接拉父组）走 `fugrStrategy` 的全量路径，与本节无关。

### 扁平写入 `src/`

所有 pull 产物直接写入输出目录（`--dir`，默认 `src/`）的**同一层**，没有类型目录、也没有对象目录。文件名遵循 abap-file-format 规范：

```
<name>.<type>[.<sub_type>][.<content_type>][.<language>].<ext>
```

- **源码对象（CLAS/INTF/PROG）**：`src/zcl_demo.clas.json` + `src/zcl_demo.clas.abap`；类 include 各一个文件（`src/zcl_demo.clas.definitions.abap` / `.clas.implementations.abap` / `.clas.macros.abap` / `.clas.testclasses.abap`）；include 程序落 `src/zinc.prog.include.abap`。
- **FUGR**：`src/<group>.fugr.json` + `src/<group>.fugr.sapl<group>.reps.abap` + `src/<group>.fugr.l<group>top.reps.abap` + 每个 FM 的 `src/<group>.fugr.<fm>.func.abap`（元数据同名 `.json`）。
- **DDIC**：TABL/STRU 三件套 `src/ztabl_demo.tabl.json` + `.tabl.ddic` + `.tabl.settings.json`（STRU 为 `.stru.*`）；DOMA/DTEL/ENQU/VIEW/SHLP/NROB 单文件 `src/zmy_doma.doma.json` / `src/zcl_tc_view.view.json` / `src/zcl_tc_shlp.shlp.json` 等；DOMA/DTEL 有长文本时另有 0..1 伴生 `src/zmy_doma.doma.docu.json` / `src/zmy_dtel.dtel.docu.json`。
- **textpool**：`src/zprog.prog.texts.en.properties`（另有 `.selections.<lang>.properties` / `.headings.<lang>.properties`）。
- **命名空间**：AFF 规范把命名空间转为括号——`/UI2/CL_JSON` → `src/(ui2)cl_json.clas.abap`。旧 abapGit 风格 `#ui2#cl_json` 不再识别；旧文件需重新 `abap pull` 后才能 push。

文件名由 `file-resolver.ts#buildFilename` 组装（`(nmspc)name` token + 小写 type + subtype + 扩展名）；pull 路径上不再有类型 → 子目录映射（`folderFor` 已删除）。目录层级与文件名分开：`--dir` 决定写到哪一层，文件名自身编码对象名/类型。这是 AFF 原生形态，与 abapGit / AFF examples 一致（见 [design-decisions/010](../design-decisions/010-aff-flat-layout.md)）。

写文件前的冲突处理采用**保守拒绝**策略 —— `--overwrite` 与 `--skip-existing` **都不是默认**，默认遇到本地文件与 SAP 内容不同时报错，绝不静默覆盖或丢弃本地未推送的改动：

| 本地文件状态 | 无任何 flag（默认） | `--skip-existing` | `--overwrite` |
|---|---|---|---|
| 文件不存在 | 写入 | 写入 | 写入 |
| 内容与 SAP 一致 | `skipped`（`already matches`） | `skipped` | `skipped` |
| 内容不同 | **抛 `OVERWRITE_REQUIRED`（exit 2）** | `skipped` | 覆盖写入 |

注意差异：源码对象主路由（`pullObject`）与 textpool 文件会**先比较内容**再决定；DDIC / `--remote` 路由**不比较内容**，只要文件存在且两个 flag 都没给就直接抛 `OVERWRITE_REQUIRED`。

### DOMA/DTEL 长文本伴生（`.docu.json`）

DOMA/DTEL 的长文本不在对象 JSON 里，而是 0..1 伴生文件 `<name>.<type>.docu.json`（AFF `docu-v1.json`，`{formatVersion, lines:[{format,line}]}`）：

| 远端状态 | 本地已有伴生 | 行为 |
|---|---|---|
| 有长文本 | 任意 | 写/覆盖伴生，`data.entries[]` 追加 `{file, status:'written', kind:'docu'}`，`written[]` 同步追加 |
| `DOCU_NOT_FOUND` | 无 | 不写伴生（0..1，缺失不是错误） |
| `DOCU_NOT_FOUND` | 有 | 默认**不动**本地陈旧伴生；`--overwrite` 时删除并在 `meta.warnings` 记 `DOCU_LOCAL_STALE_REMOVED`，`data.deleted[]` 列出被删路径 |
| 端点 5xx / 网络错误 | 任意 | `meta.warnings` 记 `DOCU_PULL_FAILED`，**主对象文件照常写入、退出码不变** |
| 旧 ICF 部署（无 docu 路由，回 `DDIC_OBJECT_NOT_FOUND` / `NOT_FOUND` / `METHOD_NOT_ALLOWED`） | 任意 | 静默视为无长文本（不告警），`abap deploy --yes` 刷新 handler 后恢复 |
| 远端长文本过不了 `docu-v1.json` | 任意 | `meta.warnings` 记 `DOCU_PULL_INVALID`，不写伴生 |

- 单语言：服务端按对象 TADIR 主语言读写；`line` ≤72、`format` ≤2，SAPscript 标记原样保留。
- `--skip-existing` 且主文件已存在时整对象跳过，伴生同样不拉取。
- 真机证据（S/4HANA profile `test`）：主文件 + 伴生 pull、push 后逐字节比对 EQUAL、`lines: []` 删除后 pull 不落盘并清理陈旧伴生、`validate:aff` PASS；详见 [doma](../objects/doma.md) / [dtel](../objects/dtel.md) 页。对象删除清理因 SAP 端 stateful 会话枯竭（`400`/stateful 错误）阻塞，恢复后补跑，证据在 `tests/261031004-realsap-docu/`（本地，不入库）。

### Package（DEVC）

`abap pull <package> --type DEVC` 读 ADT 的 `pak:package` 资源，映射成 AFF `devc-v1.json`：

```
src/<name>.devc.json        # 如 src/$tmp.devc.json、src/(accgo)acmcm_bw.devc.json
```

| 落盘字段 | 说明 |
|---|---|
| `header.description` / `header.originalLanguage` | 包的描述 / 主语言（小写） |
| `generalInformation.type` | `development` / `main` / `structure` |
| `generalInformation.superPackage` | 父包名 |
| `generalInformation.switch` | 包开关（无则省略） |
| `generalInformation.applicationComponent` | 应用组件（空则省略） |
| `generalInformation.softwareComponent` / `transportLayer` | 软件组件 / 传输层 |
| `generalInformation.supportsRecordChanges` / `isAddingObjectsNotAllowed` / `isEncapsulated` | 包属性布尔值 |
| `generalInformation.defaultAbapLanguageVersion` | `standard` / `keyUser` / `cloudDevelopment`（wire 键 `0`/`2`/`5`） |
| `useAccesses[]` | 使用访问（packageInterface + severity） |

`<name>` 大小写不敏感；命名空间包（`/ACCGO/ACMCM_BW`）落成 AFF 括号 token `(accgo)acmcm_bw.devc.json`。
包不存在 → `OBJECT_NOT_FOUND`（exit 8）。`--overwrite` / `--skip-existing` 与其他类型语义一致。

## Examples

```bash
# 拉取一个包（DEVC）
abap pull ZLOCAL --type DEVC

# 拉取单个类（含所有 include parts）
abap pull ZCL_MY_CLASS

# 指定类型
abap pull ZPROG --type PROG

# 整包批量下载（分页）
abap pull --package Z_MY_PACKAGE --limit 50 --page 1

# 拉取 DDIC 对象为本地 JSON（DOMA/DTEL 有长文本时连带 .docu.json；VIEW 走 /ddic/view）
abap pull ZCLI_TC_VIEW --type VIEW --overwrite
abap pull ZCLI_TC_SHLP --type SHLP --overwrite
abap pull ZDOMA_TEST --type DOMA

# 默认同时拉取源码与 textpool 文本元素（--no-textpool 可只拉源码）
abap pull ZPROG --type PROG

# 覆盖本地不同内容
abap pull ZCL_MY_CLASS --overwrite

# 拉取远程（PRD）系统的 active 版本源码
abap pull ZPROG --remote PRD
abap pull ZCL_DEMO --type CLAS --remote PRD --overwrite

# T4.2: 拉取某 transport 请求下全部对象（直接 + 嵌套 task 去重）
abap pull --tr NDK123456
```

## Expected Output

```json
{
  "status": "success",
  "data": {
    "object": "ZPROG",
    "type": "PROG",
    "remote": "PRD",
    "version": "00000",
    "entries": [
      { "file": "src/zprog.prog.abap", "status": "written" }
    ],
    "written": ["src/zprog.prog.abap"],
    "skipped": [],
    "failed": []
  }
}
```

DOMA/DTEL 提示：有长文本时 `data.entries[]` 额外出现 `{file:'src/<name>.<type>.docu.json', status:'written', kind:'docu'}` 且 `written[]` 计入该文件；`--overwrite` 清掉陈旧伴生时 `data.deleted[]` 列出路径。长文本拉取失败不改退出码，只进 `meta.warnings`（`DOCU_PULL_FAILED` / `DOCU_PULL_INVALID` / `DOCU_LOCAL_STALE_REMOVED`）。

`--package` 模式下 `data` 额外含 `package`/`page`/`limit`/`truncated`（截断时含 `hint`）；单对象模式含 `object`/`type`/`entries`/`written`/`skipped`/`failed`，拉取了 textpool 时额外含 `data.textpool: { route, writable }`；`--tr` 模式含 `transport` / `requested` / `pulled` / `failed` / `deduplicated` / `entries[]`（`{object, type, status, [code, detail]}`）/ `written[]` / `skipped[]`，部分失败时 `partial: true`；`--user` 启用时额外含 `filtered` / `user`。

`--tr` 模式输出示例：

```json
{
  "status": "success",
  "data": {
    "transport": "NDK123456",
    "requested": 3,
    "pulled": 3,
    "failed": 0,
    "deduplicated": 0,
    "entries": [
      { "object": "ZCL_A", "type": "CLAS", "status": "written" },
      { "object": "ZCL_B", "type": "CLAS", "status": "written" },
      { "object": "ZPROG", "type": "PROG", "status": "written" }
    ],
    "written": ["src/zcl_a.clas.abap", "src/zcl_b.clas.abap", "src/zprog.prog.abap"],
    "skipped": [],
    "failed": []
  }
}
```

## 与 abap-file-format 规范符合性

对照官方规范 [docs/specification.md](https://github.com/SAP/abap-file-formats/blob/main/docs/specification.md) 的 README / json schema / 示例核验（2026-08-06）：

**已符合**：AFF 原生扁平目录（所有产物直接落输出目录，无类型/对象子目录）；CLAS/PROG/INTF 元数据（`formatVersion: "1"` + `header{description, originalLanguage}`，PROG 额外 `generalInformation.programType`）；文件命名与 subtype 用规范名（`definitions`/`implementations`/`macros`/`testclasses`/`main`）；命名空间括号 token（`(ui2)cl_json`）；FUGR `reps.json` 的 `includeType`；FUGR 布局（`sapl<name>.reps.*`、`l<name>top.reps.*`、每 FM 一个 `.func.*`，UXX include 正确跳过）；textpool `.properties` 命名（`<name>.<type>.<category>.<lang>.properties`）。

**已修复（2026-08-06）**：`<name>.fugr.<fm>.func.json` 缺 `includeNumber`（fugr/func-v1.json required）。现在从 UXX include 源码解析（每行 `INCLUDE L<group>U01.  "<funcname>`），解析不到时回退到 FM 在组内序号（补零两位）。

# More

## fixme

- [x] **B** — `<name>.fugr.json` 的 `fixPointArithmetic` 是条件写入（fugr-v1.json required）。真实 SAP 返回该字段，但 mock 等缺少该元数据的来源下 pull 出的 fugr.json 缺字段、过不了 schema 校验。已实现：缺失时默认 `false` 兜底（commit `185252b`）。
- [x] **C** — TABL/STRU 现已遵循 abap-file-format 三件套（pull 路径原已就绪；create 路径 0.5.0 起通过 `readDdicObjectForCreate` 自动解析 `.tabl.ddic` + `.tabl.settings.json`）。DDIC JSON 仍为自定义结构（DOMA/DTEL：`{name, description, dataType, …}`；TABL/STRU 走三件套，main JSON 仅含 `formatVersion` + `header.description`），与规范嵌套结构 `{formatVersion, header, format:{dataType,length}}` 不一致 — 这是配合自建 ICF round-trip 的设计决策，CLI 在 `formats/ddic/wire.ts` 内部做 wire ↔ local 双向映射。
- [x] **D** — `abap create FUGR` 的 create-then-pull 骨架曾留一个 `<name>.fugr.abap`（规范无此文件，主程序应为 `sapl<name>.reps.abap`）。已修复：create 走 `pullObject()`，不再产生该残留文件（commit `ad007c8`）。

## todo

- [x] **pull 未激活版本** — 已实现 `--active`：默认拉 latest（工作区，含未激活改动），`--active` 拉 active 版本；依据 `formats/pull-strategy.ts` 的 `versionKind` 传给 `fetchPullSource`。

# references

- 实现：`src/abap_cli/commands/pull.ts`、`src/abap_cli/flows/edit/pull.ts`、`src/abap_cli/flows/edit/routing.ts`（`TYPE_ROUTES` 单一路由表）、`src/abap_cli/formats/pull-strategy.ts`、`pull-fugr.ts`、`pull-xslt.ts`、`fugr-layout.ts`、`src/abap_cli/clients/icf-client.ts`
- SAP 后端：`abap/src/zcl_abap_vibe_icf_ddic.clas.abap`（`dispatch_ddic`）· `abap/src/zcl_abap_vibe_icf_textpool.clas.abap`（`dispatch_textpool`）· `abap/src/zcl_abap_vibe_icf_version.clas.abap`（`dispatch_version_management`）· `abap/src/zcl_abap_vibe_icf_xslt.clas.abap`（`dispatch_xslt`）
- 文档：`docs/commands.md`（`abap pull` 一节）；规范参考：[abap-file-formats specification](https://github.com/SAP/abap-file-formats/blob/main/docs/specification.md)
- 设计决策：[010 — AFF 原生扁平布局](../design-decisions/010-aff-flat-layout.md)
