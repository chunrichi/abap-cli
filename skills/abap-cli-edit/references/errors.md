# abap-cli-edit — 错误码全表

> 按需加载。本文件仅覆盖写路径错误码。

## 本 skill 错误码清单（8 命令范围：pull/push/check/create/activate/create local/mime/validate:aff）

| code | cat/exit | 触发命令 | 修复 |
|---|---|---|---|
| `OBJECT_NOT_FOUND` | NOT_FOUND/8 | pull / push / check / activate | `search <name>`（[abap-cli-search]）校对；`push` 不自动创建（创建走 `create`） |
| `OBJECT_EXISTS` | USAGE/2 | create | 改用 `pull` + `push`；不要重复 `create` |
| `LOCK_FAILED` | LOCKED/9 | push | `inspect <obj> --locks`（[abap-cli-search]）查持有者；SE03 手动释放 |
| `ACTIVATION_FAILED` | VALIDATION_ERROR/7 | push / create / activate | `data.errors` 含行号；修复后重推。HTTP 200 但 `activationExecuted=false`（silent no-op）在 push 路径同报此码，`details.silentNoop: true` + 三个 executed 布尔 |
| `SYNTAX_ERROR` | VALIDATION_ERROR/7 | check / push --check-only（源码对象） | `data.errors[]` 含 `{line, offset, severity, text}` |
| `NO_TRANSPORT` | VALIDATION_ERROR/7 | push / create | 跳 `abap-cli-setup`：`transport list` / `transport create` → `--tr` 重试 |
| `DDIC_NOT_SUPPORTED` | VALIDATION_ERROR/7 | pull / create / push | 类型不在白名单（DOMA/DTEL/TABL/STRU 之外）；看 `abap create --schema` |
| `TABL_DDL_INVALID` | VALIDATION_ERROR/7 | create TABL/STRU | 三件套的 `.tabl.ddic` / `.stru.ddic` 解析失败（缺 `define table|structure ... {` 或 `}`）；`error.message` 含 DDL 解析行；详见 [workflow.md 变体 2](workflow.md) |
| `FILE_EXISTS` | USAGE/2 | pull | `pull --overwrite` 或 `--skip-existing` |
| `TYPE_NOT_SUPPORTED` | VALIDATION_ERROR/7 | 任意 | `abap <cmd> --schema` 看支持列表 |
| `PUSH_FAILED` | VALIDATION_ERROR/7 | push | `data.stage` 指示失败环节（lock/write/activate/unlock） |
| `READONLY_METADATA` | VALIDATION_ERROR/7 | push | 推的是源码对象的 AFF 元数据 `.json`（`.clas.json` 等）；改推同目录的 `.abap` / `.acds` / `.abdl` 源码文件，元数据用 `validate:aff` 校验 |
| `OBJECT_NOT_ACTIVE` | SAP_ERROR/6 | inspect --activation | `activate --yes` 修复 |
| `VERSION_DESTINATION_INVALID` | USAGE/2 | pull --remote | 系统 ID 非法；看 `--remote` 参数 |
| `INVALID_FIELD` | VALIDATION_ERROR/7 | push（DDIC JSON 写） | DDIC 结构校验失败；看 `error.details` |
| `VALIDATION_ERROR` | VALIDATION_ERROR/7 | validate:aff | AFF schema 校验失败或缺少必需 companion；看 `error.details.files[]`（cwd-relative POSIX，`status: "fail"` / `missingCompanions[]`） |
| `INVALID_ARGUMENT` | USAGE/2 | 任意 | 看 `error.nextSteps` / `error.references` |
| `TIER_BLOCKED` | VALIDATION_ERROR/7 | 写命令（push/create/activate/delete/publish/unpublish/mime 写/transport 写/deploy）被 profile tier 拦截：`qa` 禁止写，`prod` 只读 | 看 `error.details`（tier/requiredAccess/allowedTiers）；确需写则 `abap profile set <name> --tier dev`；文档化 `--dry-run` 按只读放行（`push --check-only` 仍算写） |
| `USAGE` | USAGE/2 | 任意 | 缺必填参数；看 `error.nextSteps` |

## push 失败环节（`data.stage`）

| stage | 含义 | 典型错误 |
|---|---|---|
| `lock` | 获取编辑锁 | `LOCK_FAILED` |
| `write` | 写源码 | `SAP_ERROR` |
| `check` | 语法检查 | `SYNTAX_ERROR` |
| `activate` | 激活 | `ACTIVATION_FAILED` |
| `unlock` | 释放锁 | `UNLOCK_WARNING`（仅 `meta.warnings`，exit 0） |
| `ddic-icf` | 所有 ICF/通道 JSON 推送的统一进入 stage（DDIC / HTTP / TRAN / TTYP / MSAG / DDLS）；`--dry-run` 也记录 | 视类型而定（DDIC: `INVALID_FIELD` / `VALIDATION_ERROR`；HTTP: `HTTP_CREATE_FAILED`；TRAN: `TRAN_CREATE_FAILED`） |
| `textpool-adt` / `textpool-icf` | textpool 写 | ADT 分支：`LOCK_FAILED` / `ACTIVATION_FAILED` / SAP 透传；ICF 写为 stub（无 ADT 服务时 `TEXTPOOL_WRITE_UNSUPPORTED`，见 [workflow.md 变体 8](workflow.md)） |

## 写操作保护

`push` / `create` / `activate` 是写操作：

- **非 TTY**：必须 `--yes` 或 `--dry-run`，否则 `VALIDATION_ERROR` (exit 7)
- **`--dry-run`**：返回 `{ dryRun: true, ... }` 不调 SAP
- **`--atomic`** 多文件：先全量校验，任一失败零写入

## JSON 输出契约参考

- `--json` 中的路径字段统一使用 `/` 分隔（POSIX 风格），不随运行平台变化；以 `abap <cmd> --schema` 为准。