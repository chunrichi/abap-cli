---
type: command
title: abap traces
description: 只读查看 ABAP Profiler（SAT）跟踪 — `traces [list]` 列当前用户 trace 运行，`traces show <id>` 查看聚合语句 / DB 访问 / 命中列表，按 `--limit` 截断输出。
tags: [abap-cli, command, traces, sat, profiler, runtime, read-only]
created at: 2026-12-18 21:53:00
changed at: 2026-12-18 21:53:00
---

# abap traces

通过 ADT `/sap/bc/adt/runtime/traces/abaptraces` 只读接口查看 ABAP Profiler（SAT）跟踪：`traces list`（或裸 `abap traces`）列出当前 SAP 用户可见的 trace runs；`traces show <id>` 拉取单条跟踪并归一化为三个视图之一——聚合语句（`statements`，默认）、数据库访问与涉及表（`db`）、聚合命中列表（`hitlist`）。

只读：不创建、不修改、不删除跟踪配置，也不启动新的 SAT 记录；不写对象、不加锁、不写 transport。

## Usage

```bash
abap traces [list] [--user <name>] [--json]
abap traces show <id> [--view statements|db|hitlist] [--limit <n>] [--with-system-events] [--json]
abap traces --schema [--json]
abap traces show --schema [--json]
```

## Options

- `--user <name>`（`list` / 裸命令）：列出指定 SAP 用户的 trace runs；省略时使用当前 profile 的 SAP 用户名。`show` 不接受 `--user`，trace id 自带归属。
- `--view <view>`（`show`）：`statements`（默认，聚合语句耗时与命中）、`db`（DB 访问聚合 + 涉及表元数据）、`hitlist`（调用命中列表）。允许值 `statements`、`db`、`hitlist`；大小写不敏感。
- `--limit <n>`（`show`）：只保留前 `n` 行输出，整数 `[1, 1000]`，默认 `20`。SAP 端仍返回完整视图，归一化结果给出 `total`、`returned` 与 `truncated`；`db` 视图对 `tables` 也应用同一上限（另有 `totalTables` / `tablesTruncated`）。
- `--with-system-events`（`show`）：在 ADT 请求中带上系统内核事件（默认 `false`）。
- `--schema`：打印机器可读 schema 并退出，不连 SAP；裸 `traces --schema` 打印父命令 schema，`traces show --schema` / `traces list --schema` 打印子命令 schema。
- `--json`：全局开关；错误时 stdout 为空，stderr 输出统一错误信封。

`<id>` 取 `traces list` 的 `data.runs[].id`，或直接传 ADT 路径 `/sap/bc/adt/runtime/traces/abaptraces/...`；提供空 id 报 `USAGE`，超长（>1024）报 `INVALID_ARGUMENT`。

## Examples

```bash
abap traces --json
abap traces list --json
abap traces list --user SAP103 --json
abap traces show <trace-id> --view statements --limit 30 --json
abap traces show <trace-id> --view db --limit 50 --json
abap traces show <trace-id> --view hitlist --with-system-events --json
```

## Expected Output

空列表（当前用户没有 trace runs 是正常成功结果）——注意紧凑 JSON 会省略空的 `runs` 数组：

```json
{
  "status": "success",
  "data": {
    "user": "SAP103",
    "title": "S4H 中的 ABAP 跟踪",
    "author": "SAP AG",
    "contributor": "S4H",
    "updated": "2026-12-18T21:58:34.000Z",
    "count": 0
  }
}
```

默认文本输出：

```text
ABAP Profiler traces for SAP103: 0 run(s)
  (no trace runs)
```

有 runs 时每行给出 `id`、状态码、对象名、发布时间与标题；`show --view statements` 的数据形如：

```json
{
  "status": "success",
  "data": {
    "id": "/sap/bc/adt/runtime/traces/abaptraces/ABC",
    "view": "statements",
    "withSystemEvents": false,
    "limit": 2,
    "parentLink": "/sap/bc/adt/runtime/traces/abaptraces/ABC/statements",
    "total": 3,
    "returned": 2,
    "truncated": true,
    "statements": [
      {
        "index": 1,
        "id": 11,
        "description": "ZCL_DEMO~MAIN",
        "hitCount": 4,
        "callLevel": 1,
        "callingProgram": { "name": "ZCL_DEMO", "type": "CLAS/OC" },
        "grossTime": { "time": 10, "percentage": 65.5 },
        "proceduralNetTime": { "time": 8, "percentage": 50.2 },
        "traceEventNetTime": { "time": 7, "percentage": 40.1 }
      }
    ]
  }
}
```

`db` 视图返回 `dbAccesses[]`（`tableName` / `type` / `statement` / `totalCount` / `bufferedCount` / `accessTime` / `callingProgram`）与 `tables[]`（`name` / `type` / `description` / `bufferMode` / `storageType` / `package`）；`hitlist` 视图返回 `entries[]`（`index` / `topDownIndex` / `hitCount` / `description` / `calledProgram` / `callingProgram` / 时间字段）。

# More

## 前置条件

- 已配置并能登录 SAP profile（默认 `test`）；需要该用户有读取 ADT runtime traces 的权限（`S_ADT_RES` 等）。
- 当前用户或指定用户在 SAP 中实际产生过 SAT trace；CLI 只能读取，**不能创建 trace**（在 SAT GUI / 后端开启记录）。`list` 返回空 runs 不是失败。
- 无新增 SAP 端部署要求（沿用现有 ADT）。

## 归一化与 gotcha

- ADT 返回的是较大 XML 派生树；本命令只保留排障常用字段（时间、命中数、调用层级、程序名、命中描述、DB 访问/表元数据），不直出原始 XML/links/statement 详情节点。
- `traces` 用 `abap-adt-api` 的 `tracesList` / `tracesStatements` / `tracesDbAccess` / `tracesHitList`；`traces show` 的 `--limit` 是**输出截断**，不改变 SAP 端聚合结果，`total` 反映 SAP 报告的总数。
- 命中列表的 `calledProgram` 为原始上下文字符串；`callingProgram` 只保留 name/type/context/uri/packageName 等非空字段。时间字段保留 SAP 原始数值与百分比，不做单位换算。
- 常见错误：`USAGE`（缺 trace id）、`INVALID_ARGUMENT`（非法 `--view` / `--limit` 不在 `[1,1000]`）、`AUTH_ERROR`（exit 5，无权限/会话失败）、`SAP_ERROR`（exit 6，ADT 端点/系统错误）。
- 性能：ADT 端没有为 `show` 视图提供 `$top`；请求会取完整视图后在本地按 `--limit` 截断。超大 trace 可能耗时较长，必要时先用较小的 `--limit` 或先用 `statements` 定位热点。

## 真机证据

- 在 S/4HANA 757（client 100，用户 SAP103）验证 `abap traces list --json` 与裸 `abap traces`：`list` 成功返回 `user: SAP103`、`count: 0`（`runs` 为空，紧凑 JSON 省略），默认文本输出 `0 run(s)`；没有用 CLI 创建 trace。
- 非空列表、`statements` / `db` / `hitlist` 三个视图的响应解析与截断由 `test/unit/traces.test.ts` 用固定数据覆盖。该测试系统用户当前没有可用的 trace run，因此 **`show` 未在本环境做真机端到端验证**；有真实 trace 时预期输出字段以 ADT 解析类型为准。A4H（ECC）未验证。

# references

- 参数与错误码全表：[docs/commands.md](../../docs/commands.md)
- 设计决策：[024 — 二期核心能力（第一批）](../design-decisions/024-phase2-core-capabilities.md)
- 实现：[src/abap_cli/commands/traces.ts](../../src/abap_cli/commands/traces.ts) · [src/abap_cli/flows/search/traces.ts](../../src/abap_cli/flows/search/traces.ts) · [src/abap_cli/clients/adt-client.ts](../../src/abap_cli/clients/adt-client.ts)
- 相关命令页：[abap dumps](dumps.md)、[abap check](check.md)
