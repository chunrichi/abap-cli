---
type: reference
title: agent 默认读文本输出，`--json` 退回脚本
description: 为什么把 agent 契约从「所有命令加 --json」改成「默认读文本 + 错误行带错误码」，以及信封瘦身、被否决方案与代价
tags: [abap-cli, output, contract, agent, token, design-decision]
created at: 2026-12-01 23:20:00
changed at: 2026-12-01 23:20:00
---

# agent 默认读文本输出，`--json` 退回脚本

## 决策

agent 读命令的默认文本输出；`--json` 只服务三类消费者：脚本 / 管道（`jq`、`JSON.parse`、`.mjs`）、数据型命令 `select`、以及 `--schema`（本身即 JSON 契约）。

配套三条代码契约：

1. 文本模式失败行带错误码：`Error [<code>]: message`，其后仍是 `Try:` / `See:`。退出码与错误类别一一对应，agent 不加 `--json` 也能分支。
2. 信封瘦身：`meta` 只在有 warning 时出现且只含 `warnings`（命令名、CLI 版本、时间戳、耗时不再输出）；`error.category` 与 `code` 相同时省略；`error.example` 被某条 `nextSteps` 原样包含时省略；`--schema` 恒为 `{ status, data }`。
3. 随包分发的 agent / skill / 示例改为「默认不加 `--json`」，`--json` 的 `--help` 文案改为 for scripts and pipes。

## 上下文

- 同一批信息，文本输出比原来的 `--json` 信封小 33%–66%（2.7.0 构建实测：`whoami` 198 vs 398 字节、`profile list` 160 vs 477、`doctor` 469 vs 973、`types` 6764 vs 10099、`search` 366 vs 662）。工具输出会留在上下文里，后续每一轮都要重付，所以差距按轮次放大。
- 固定开销集中在信封骨架：一个完整 `meta` 块约 110–130 字节（command / version / timestamp / durationMs / warnings），加 `status`、`data` 包装和 JSON 标点。`types` 这类大 payload 里它只占 1%，小信封里占 25%–35%。
- JSON 的标点分词更碎（`{`、`"`、`,` 各自成 token），实际 token 差距比字节差距更大。
- human 输出原本不能直接给 agent 用：`renderError` 只打 `Error: <message>`，不带 `error.code`，而退出码只有 10 个类别，区分不了 `NO_TRANSPORT` / `LOCK_FAILED` / `OBJECT_NOT_ACTIVE`。先补错误码，才谈得上让 agent 读文本。
- rtk 这类输出压缩代理帮不上：它的 hook 只重写内置清单里的命令（git / gh / cargo / npm / pytest / docker …），`abap` 不在清单里，按官方文档 passthrough、输出原样到达模型。省 token 只能由 CLI 自己做。

## 被否决方案

- **只删文档里的 `--json` 建议，不改 human 错误行**：agent 拿不到错误码，只能从文本里猜，猜错就重跑整条命令——一次重跑的代价远大于省下的信封。
- **保留 `--json` 作为 agent 默认，只做信封瘦身**：能省 25%–35%，但放弃文本本来就小的那 33%–66%；而且 agent 仍要为每条命令付 `--json` 的解析成本（键名重复、标点碎）。
- **把压缩交给 rtk**：要求每个用户安装并写自定义 filter / pipeline，通用过滤器不知道 `data.*` 里哪些字段重要，容易压掉 agent 下游要用的信息。
- **用 rtk 的 swap / answer 把 `abap` 输出交给便宜模型总结**：多一跳延迟、有损，且错误码在总结中被改写成自然语言就失去了分支价值。
- **给 `select` 也改文本**：表格数据里 `NULL` 与空串、数值与字符串必须严格区分，文本表格会丢类型信息。

## 当前代价

- 文本格式变成契约的一部分：新增 / 改动命令的 human 摘要必须包含下游要用的字段（例如 `pull` 要把 textpool 的 `route` / `writable` 写进摘要），改格式等同于改契约。
- 两条输出路径都要测：`renderResult` / `renderError` 的 human 与 json 分支分别有单测，信封字段的增删还要同步 `cli-output.schema.json` 与生成文档。
- 依赖 `Error:` 前缀或 `error.category` 的旧脚本会失效：前者要改成 `Error [CODE]:`，后者改用退出码或 `error.code`。
- `meta` 不再携带 CLI 版本与耗时，需要这些值时必须显式调用 `abap --version` 或用 shell 计时。
- 分发物（agent / skill / 示例 / wiki 命令页）一次性搬迁量大，且这些文件是 agent 的上下文来源，改动要跟代码同批发布。

## 后果

- agent 的默认路径只有一条命令 + 一行错误，省掉信封和解析开销；脚本路径保持结构化，不受影响。
- 错误码成为唯一分类通道：文本 `Error [CODE]:`、JSON `error.code`、退出码三者一致，任何一条都能分支。
- `--json` 信封变小 25%–35%（小信封）；`--schema` introspection 跨运行稳定。
- 新增约束：写 human 摘要时要按「agent 会不会读这行做决定」检查字段完整性，`test/unit/output-contract-audit.test.ts` 与 `output-renderer.test.ts` 守住信封与错误行形状。
