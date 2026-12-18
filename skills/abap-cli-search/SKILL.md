---
name: abap-cli-search
description: abap-cli 元数据与只读探查 — `search` 定位 / `where-used` 评估重构冲击 / `inspect` 查 metadata+activation+locks / `tcode` 查业务码 / `diff` 比较本地与 SAP / `status` 工作区对账 / `dumps` 列近期 ST22 ABAP runtime dump / `traces` 看 SAT 性能跟踪摘要 / `screens` 列程序 Dynpro 屏幕清单与标题（`--detail --number` 读 D021S 字段与 D022S 流逻辑） / `analyze` 离线解析 ABAP 源码结构、表访问、调用、消息、权限检查与选择参数。use when asking where an object lives / what uses an object / what state is an object in / what is the business code behind a tcode / what differs between local and SAP / what objects are in the workspace / what runtime dumps happened recently / what screens does this program have / what traces exist or what took time in a trace / analyze what a local ABAP source does.
metadata:
  version: "2.9.0"
  scope: sap
  commands: [search, where-used, inspect, tcode, diff, status, dumps, traces, screens, analyze]
  tags: [read-only, no-lock, no-transport]
---

# abap-cli-search — 元数据探查（纯只读）

`sap scope` — 10 个只读探查命令集合（其中 `analyze` 纯本地离线，其余走 SAP/ICF 只读接口）。**不改对象、不加锁、不写 transport**，可反复调用。`pull`（虽写本地文件）是写路径的一部分，归 `abap-cli-edit`。

## 何时用

- 不知道对象在哪个包 → `search <name>`
- 改对象前评估冲击面 → `where-used <name>`
- 对象激活状态对不上 → `inspect <obj> --activation`（诊断线索；**修复**走 `abap-cli-edit` 的 `activate`）
- 谁持锁 / transport 归属 → `inspect <obj> --locks`；对象元数据（名称/类型/描述/包名）→ `inspect <obj> [--package]`
- 业务码入口解析 → `tcode <code>`
- 推送前对账 → `status` 看本地 vs SAP 差异
- 局部小对比 → `diff <obj>` 看本地与 SAP 的具体行差
- 排查运行时错误 / 看近期 ST22 dump → `dumps [--limit N] [--user <name>]`（走 `/sap/bc/adt/runtime/dumps` Atom feed；只列稳定 ID + runtime error + 分类 + 用户 + 摘要，不含详情 URL）
- 看 ABAP Profiler (SAT) 跟踪 → `traces [list] [--user <name>]` 列当前用户 trace runs（空列表是正常结果）；`traces show <id> --view statements|db|hitlist [--limit N] [--with-system-events]` 看聚合语句 / 数据库访问 / 命中列表（只读，`id` 取 `runs[].id` 或完整 ADT trace 路径）
- 看程序有哪些 Dynpro 屏幕 → `screens <program> [--number <dynnr>] [--language <lang>]`（D020S 屏幕头 + D020T 标题）；看单屏字段与流逻辑 → `screens <program> --number <dynnr> --detail`（经 ICF 2.9.0 `/screen` 调 RPY_DYNPRO_READ 返回 D021S 字段 + D022S 流逻辑；D021S/D022S 直接 `select` 仍是 INTTAB 不可查，GUI Status 不含）
- 离线读懂一份 ABAP 源码 → `analyze <file-or-object> [--only tables,calls,messages]`（纯本地；结构 / 表读写 / 调用 / 消息 / AUTHORITY-CHECK / INCLUDE / 选择参数，均带行号证据；是源码启发式扫描，不是 SAP 编译器 AST）

## 决策树

```
查 SAP 对象元数据 / 系统状态？
├── 定位 → search [--package ...] [--type ...] <pattern>
├── 影响 → where-used <obj>          # 别名 references；--ref-type 过滤子集
├── 详情 → inspect <obj>
│         ├── 默认输出 → 名称 / 类型 / 描述；加 --package 得包名
│         ├── --activation → method / OSI 激活状态
│         └── --locks → 谁持锁（**修复**走 abap-cli-edit 的 push/unlock）
├── 业务码 → tcode <code>
├── 推送前对账 → status
├── 单文件差异 → diff <obj>
├── ST22 dump 调查 → dumps [--limit 20] [--user <name>]   # 只读
├── SAT trace → traces [list] → traces show <id> --view statements|db|hitlist --limit 20
├── Dynpro 屏幕清单 → screens <program> [--number 100] [--language EN]
│         └── 单屏字段/流逻辑 → screens <program> --number 60 --detail [--json]   # 需 ICF 2.9.0
└── 本地源码事实 → analyze <file-or-object> [--only tables,calls,messages]
```

## 错误恢复（本 skill 专属错误码）

| 错误 | 动作 |
|---|---|
| `OBJECT_NOT_FOUND` (exit 8) | `search <name>` 校对；缩写 / 包名 / 大小写重试 |
| `AUTH_ERROR` (exit 5) | 用户无 `S_TCODE` / `S_ADT_RES` 等权限；跳 `abap-cli-setup` 跑 `profile test` |
| `TCODE_NOT_FOUND` (exit 8) | 业务码未在 TSTC；校对拼写 |
| `TCODE_NOT_AUTHORIZED` (exit 5) | 用户无 `S_TCODE`；换有权限用户 |
| `INVALID_ARGUMENT` (exit 2) | 参数不合法（如 `dumps --limit` 不在 [1, 100]、`traces show --view` 不在 statements/db/hitlist、`screens --language` 超 2 位、`screens --detail` 缺 `--number`、`analyze --only` 含未知 section）；看 `error.nextSteps` / `error.references` |
| `NOT_FOUND` (exit 8) | `screens --detail` 的屏幕不存在（ICF `SCREEN_NOT_FOUND`）/ 表不存在 / `analyze` 本地文件或对象未找到；`traces list` 空 runs 是成功结果不是错误 |
| `SAP_ERROR` (exit 6) | `screens --detail` 报 `/screen` 未知/缺失路由时通常 ICF 服务过旧：`abap deploy status` → `abap deploy --yes`（需 2.9.0） |
| `USAGE` (exit 2) | 缺必填参数；看 `error.nextSteps` |
| `SAP_ERROR` (exit 6) | `data.objects[]` 看哪个失败；ICF 端未知错码时跳 `abap-cli-setup` 跑 `deploy status` |

## 通用规则

1. **默认不加 `--json`**：读文本输出，失败时 stderr 首行是 `Error [<code>]: ...`；脚本 / 管道需要字段时才加 `--json`
2. **可放心反复调用**：无副作用
3. **`inspect --activation` 是诊断，不修复**：发现 INACTIVE 跳 `abap-cli-edit` 的 `activate --yes`
4. **`inspect --locks` 是只读**：解锁 / 抢锁走 `abap-cli-edit`
5. **`diff` 与 `status` 关系**：`status` 列所有差异文件，`diff <obj>` 看单文件具体行差
6. **`dumps` 列摘要不列详情**：要看单 dump 详情走 ST22 GUI；agent 仅靠 `data.dumps[].id` 关联
7. **`traces` 只读且不创建跟踪**：当前用户没有 trace 时 `runs: []`；`show` 默认 `--view statements --limit 20`，`total` 是 SAP 总数、`returned` 是截断后的行数（`truncated: true`）；trace id 可直接取 list 的 `runs[].id`
8. **`screens` 清单 + 可选单屏详情**：读 D020S（`DNUM/TYPE/FNUM/DGRP`）+ D020T（`DYNR/LANG/DTXT`），`--number` 支持 1–4 位数字自动补零；标题优先 `--language`，否则 profile 语言，再回退 E / 首个非空；缺少标题时 `title: ''`；D020S/D020T 查询失败会走 `QUERY_FAILED` / `TABLE_NOT_FOUND`。`--detail` 必须配合 `--number`：经 ICF 2.9.0 `/screen`（RPY_DYNPRO_READ）返回 `data.detail.header/fields[]/flowLogic[]`（字段 name/line/column/length/dataType/typeCode/color/label；label 保留存储 `_` 填充，其它 D021S 标志未展开；流逻辑保留缩进去行尾空白）；错误映射 `SCREEN_NOT_FOUND`→`NOT_FOUND`、`SCREEN_PERMISSION_ERROR`→`AUTH_ERROR`、其余→`SAP_ERROR`
9. **`analyze` 不等同编译器**：启发式 token 扫描（注释/字符串内关键字忽略）；动态 SQL/CALL 名不解析，`MODIFY`/`DELETE` 目标可能是内表；结论永远以证据行号回查源码；`--only` 可减少输出 token

## references（按需加载）

- [references/commands-quick.md](./references/commands-quick.md) — 10 命令完整速查
