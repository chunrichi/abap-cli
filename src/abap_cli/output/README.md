# CLI Output Layer (`src/abap_cli/output/`)

Unified output + error contract. Every command renders through this layer so
`--json` envelopes, exit codes, and human text stay consistent.

Agents read the default text output; `--json` is for scripts and pipes. Both
modes carry the same decision inputs: the error code (`Error [<code>]:` in
text, `error.code` in JSON) and the exit code.

## 渲染链路（一个错误从抛出到退出码）

```mermaid
graph LR
    A[命令层 action] -->|throw CliError| B[printError<br/>output/json.ts]
    B --> C{json?}
    C -->|yes| D[JSON 信封<br/>status=error + error + meta?]
    C -->|no| E[human 错误文本<br/>Error [code]: … stderr]
    B --> F[exitCodeFor<br/>output/exit-codes.ts]
    A -->|printResult| G[成功信封<br/>status=success + data + meta?]
    D --> H[stdout 空<br/>错误走 stderr]
```

Top-level commander 错误（unknown command / missing arg / unknown option）不经过
`printError`，而是由 [../top-error.ts](../top-error.ts) 的 `handleTopLevelError`
统一处理，再路由到 `renderError`。

## 文件职责

| 文件 | 职责 |
|------|------|
| [error-codes.ts](error-codes.ts) | `ErrorCode` 枚举 + `ErrorCategory` 分类（单一事实来源） |
| [exit-codes.ts](exit-codes.ts) | 分类 → 退出码映射（0–9，稳定契约，改码需扩展合同文档） |
| [json.ts](json.ts) | `OutputMode` / `isJsonMode`、`CliError` 类、`printResult` / `printError` / `renderError`、`printSchema`、`jsonFromCommand`、`CommandSchema` 类型 + `stripEmpty` token-efficient helper |
| [meta.ts](meta.ts) | 结构化 warning（`collectWarning` / `getWarnings`）+ `buildMeta`（只含 `warnings`）+ `getOriginalArgv` |

## 关键约定

- **`CliError` 是唯一用户可见错误类型**：命令边界（`commands/`、`flows/`、
  `config/`、`formats/`、`clients/`、`core/`、`textpool/`）抛出的必须构造 `CliError`，由 `test/unit/cli-error-boundary.test.ts` 强制。
- **退出码稳定性**：`EXIT_CODES` 的值跨版本不变；新增分类只能占用保留区间
  （≥10）或走合同扩展。`EXIT_CODES` 的表与分类枚举保持同步。
- **warning ≠ error**：非致命问题（如解锁失败、ICF 探测降级）走
  `meta.warnings`（`collectWarning`），永不出现在错误信封里。
- **stdout/stderr 分离**：`--json` 失败时 stdout 必须为空，信封 + 帮助体走
  stderr（详见 `../top-error.ts` 注释与 `test/unit/output-streams.test.ts`）。
- **三种输出模式**（025-abap-output-merge）：`OutputMode = 'human' | 'json'
  | 'pretty-json'`。`--json` 默认**紧凑**，`--pretty-json` 缩进 2（人看/调试）。
  `isJsonMode()` 判断是否 JSON 模式，`jsonFromCommand(cmd)` 统一解析两者（pretty 优先）。
- **human 错误带错误码**：`renderError` 的 human 分支输出
  `Error [<code>]: <message>`（随后 `Try:` / `See:`），agent 不加 `--json`
  也能按错误码分支；退出码同时给出分类。
- **信封只带 warning**：`meta` 仅在有 warning 时出现，形如
  `"meta":{"warnings":[...]}`；不再输出 command / version / timestamp /
  durationMs（agent 知道自己跑了什么，耗时由 shell 提供）。`--schema` 恒无
  `meta`，introspection 跨运行稳定。
- **错误信封去冗余**：`category` 与 `code` 相同时省略（退出码已表达分类）；
  `example` 被某条 `nextSteps` 原样包含时省略。
- **Token-efficient `stripEmpty()`**（025）：`renderResult` 的 json 分支递归
  删除 `data` 中的空 `{}` / 空 `[]`（保留 `null`、`false`、`0`、`''`）。Agent
  永远不会消费空集合，可节省 ~5–20% token。human 模式不调用。
- **契约字段豁免 `preserveEmpty`**：`renderResult` / `printResult` 接受可选的
  `RenderOptions { preserveEmpty?: string[] }`，只豁免列出的**顶层** `data` key。
  仅用于"字段存在性本身是契约"的情况（如 `doctor --fix` 的 `fixesApplied: []`
  与 `validate:aff` 的 `files: []`）；普通业务字段不要用它。
- **`printSchema` 不带 meta**：`--schema` 响应恒为
  `{ status: 'success', data }`，让 schema introspection 跨运行稳定且最小。
- **`getOriginalArgv()` 懒加载**（025）：首次调用时再读
  `process.argv.slice(2)`。
- **变更提示**：改错误码表时同时更新 `error-codes.ts`、`exit-codes.ts`、
  以及 `src/abap_cli/output/cli-output.schema.json` 与 `cli-output-codes.schema.json`。
