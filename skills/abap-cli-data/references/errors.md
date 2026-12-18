# abap-cli-data — 错误码全表

> 按需加载。本文件仅覆盖运行时消费错误码。

## 本 skill 错误码清单（5 命令范围）

### run

| code | cat/exit | 触发 | 修复 |
|---|---|---|---|
| `WRAPPER_NOT_DEPLOYED` | NOT_FOUND/8 | run --method 缺失 wrapper | 跳 `abap-cli-setup`：`deploy --yes` 安装 `ZCL_ABAP_VIBE_RUNNER` |
| `WRAPPER_INPUT_UNAVAILABLE` | SAP_ERROR/6 | run --method（ADT classrun 不注入） | 改用直接 classrun 路径 |
| `METHOD_NOT_SUPPORTED` | VALIDATION_ERROR/7 | run --method（签名不可反射） | 改 wrapper 类签名（避免 CHANGING/TABLES/instance/private/deep） |
| `METHOD_FAILED` | VALIDATION_ERROR/7 | run（目标方法抛 `cx_root`） | 读 `data.parsed` 看异常 |
| `CLASS_NOT_RUNNABLE` | VALIDATION_ERROR/7 | run（类未实现 `if_oo_adt_classrun~main`） | 改用 `--method` 路径 |
| `OBJECT_NOT_ACTIVE` | SAP_ERROR/6 | run（类未激活） | 本 skill 直接 `activate <obj> --yes`（[abap-cli-edit]） |
| `LOCAL_CLASS_NOT_RUNNABLE` | SAP_ERROR/6 | run（类名含 `~`） | 用外部类 |
| `TIMEOUT` | SAP_ERROR/6 | run（classrun 超时） | `--timeout` 增大；或拆小循环 |
| `INVALID_ARGUMENT` | USAGE/2 | run | 看 `error.nextSteps` |

### select

| code | cat/exit | 触发 | 修复 |
|---|---|---|---|
| `TABLE_NOT_FOUND` | NOT_FOUND/8 | select | `search <name>`（[abap-cli-search]）校对 |
| `TABLE_TYPE_NOT_SUPPORTED` | VALIDATION_ERROR/7 | select | v1 仅 TABL+VIEW；pool/cluster/结构/表类型不支持 |
| `INVALID_FIELD` | VALIDATION_ERROR/7 | select | `error.details.validFields` 取合法字段 |
| `INVALID_WHERE` | VALIDATION_ERROR/7 | select | `error.details.offset` 指向解析失败位置 |
| `LIMIT_EXCEEDED` | VALIDATION_ERROR/7 | select | `--limit` ∈ `[1, 10000]` |
| `OFFSET_EXCEEDED` | VALIDATION_ERROR/7 | select | `--offset` ∈ `[0, 100000]` |
| `QUERY_FAILED` | SAP_ERROR/6 | select（动态 SQL 运行时异常） | 本 skill 直接 `activate <table>`（[abap-cli-edit]） |
| `AUTH_ERROR` | AUTH_ERROR/5 | select | 跳 `abap-cli-setup`：`profile test`；检查 `S_TABU_DIS` |
| `ICF_CHECK_DEGRADED` | **select 不报此码**；仅 `init` 与 `deploy status` 探测时可能落入 `meta.warnings`（详见 [abap-cli-setup] 错误码全表）| 不适用；agent 不应假设 select 报此码 |

### test

| code | cat/exit | 触发 | 修复 |
|---|---|---|---|
| `TEST_FAILED` | VALIDATION_ERROR/7 | test（failedAssertion / exception；`--strict` 时含 warning） | 读 `error.details.failures` 定位 class/method/alert；`method` 为空是类级 alert |
| `OBJECT_NOT_FOUND` | NOT_FOUND/8 | test（对象名解析不到） | `search <name>`（[abap-cli-search]）校对 |
| `AMBIGUOUS_OBJECT` | NOT_FOUND/8 | test（同名多类型） | 补 `--type CLAS`（或 PROG） |
| `INVALID_ARGUMENT` | USAGE/2 | test（`--risk` / `--duration` 等级非法，或 `--all` 与等级混用） | 看 `error.details.allowedValues` |
| `USAGE` | USAGE/2 | test（缺 object 位置参数） | 传对象名，如 `abap test ZCL_FOO` |
| `SAP_ERROR` | SAP_ERROR/6 | test（ADT ABAP Unit 端点不可用 / 系统未暴露） | `abap doctor` 排查连接；读 `error.nextSteps` |

## 安全挡位门禁（跨 run / test）

| code | cat/exit | 触发 | 修复 |
|---|---|---|---|
| `TIER_BLOCKED` | VALIDATION_ERROR/7 | 当前 profile 为 `qa`（阻止写）或 `prod`（阻止执行 ABAP 代码）；`run` / `run-report` / `test` 在 `prod` 被拦截 | 确需执行则 `abap profile set <name> --tier qa`（或 `dev`）；只读命令与 `--schema` 不受限；`run --dry-run` 按只读放行 |

## JSON 输出契约参考

- `--json` 中的路径字段统一使用 `/` 分隔（POSIX 风格），不随运行平台变化；以 `abap <cmd> --schema` 为准。