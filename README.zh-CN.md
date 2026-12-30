# abap-cli

> **Vibe coding for ABAP.** 把 SAP 对象当作本地文件来改，一条 `push` 处理锁、激活和传输请求，让 AI agent 跑完整条循环。

<p align="center">
  <a href="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml"><img alt="verify" src="https://github.com/chunrichi/abap-cli/actions/workflows/verify.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://nodejs.org"><img alt="Node.js 22.23.4+ 或 24.22.1+" src="https://img.shields.io/badge/node-22.23.4%2B%20%7C%2024.22.1%2B-brightgreen.svg"></a>
</p>

`abap-cli` 把 SAP 的 ADT REST API，连同 ADT 覆盖不到的能力所需的捆绑 ABAP 服务，收敛成一条循环：**pull → 编辑 → check → push → run → 验证**。默认文本输出直接面向 agent（`Error [<CODE>]:` 行加上稳定退出码）；脚本需要字段时用 `--json` 与 `--schema --json`。npm 包自带 6 个 skill 与 1 个 `abap-developer` agent。

🌐 **项目主页**——带动画的功能导览、对象类型矩阵、命令浏览器、安全与限制：[chunrichi.github.io/abap-cli](https://chunrichi.github.io/abap-cli/)

📖 **English version**: [README.md](README.md)

## 快速开始

要求 **Node.js 22.23.4+**（22 LTS）或 **24.22.1+**（24 LTS）、启用 **ADT** 的 SAP 系统，以及有开发权限的用户。

```bash
npm install -g abap-cli

# 保存连接 profile（密码写入 OS keychain 或加密 vault）
abap profile add DEV --url https://sap.example.com:44300 --client 100 --username DEVELOPER --password '***'
abap init --profile DEV --yes

# 拉取、编辑、推送
abap pull ZCL_MY_CLASS
# 编辑 src/zcl_my_class.clas.abap
abap push src/zcl_my_class.clas.abap --tr DEVK900001
```

每个系统装一次 DDIC、数据与运行时端点，并给 agent 装好随包上下文：

```bash
abap deploy --yes
abap init --agent agents    # agents | copilot | claude | cursor | generic
```

第一次用？[快速开始文档](docs/getting-started.md)带你走完第一轮循环；[配置说明](docs/configuration.md)涵盖 profile、凭证与环境变量。

## 你能得到什么

- **像改代码一样改 ABAP。** 把任意对象拉成 `src/` 下的扁平 [abap-file-format](docs/supported.md) 文件，用任意编辑器修改，再交给 `abap push` 完成锁 → 写 → 激活 → 解锁。写入前可以先用 `abap check` 和 `abap diff`。
- **52 种对象类型。** 源对象、DDIC、CDS/RAP、服务、作业、安全与 AFF 基础对象——50 种可创建、48 种可写、2 种只读拉取；按类型走 ADT 或捆绑 ICF 服务。完整矩阵见[项目主页](https://chunrichi.github.io/abap-cli/#types)或 [docs/supported.md](docs/supported.md)。
- **传输请求内置。** 列出、创建、解析与分配传输请求；`abap push` 按对象自动解析，或直接传入 `--tr`。
- **为 agent 设计。** 命令自描述（`--schema`）、机器输出（`--json`）、稳定退出码、渐进加载的 skills，以及 MCP 服务器（`abap mcp`）。详见 [docs/agent-integration.md](docs/agent-integration.md)。
- **默认安全。** 密码只进 OS keychain 或加密 vault，不落项目文件；profile 挡位 `dev` / `qa` / `prod`、`--dry-run`、`--check-only` 与 `--atomic` 守住写路径。安全细节与已知限制见[项目主页](https://chunrichi.github.io/abap-cli/#trust)。

## 命令

全部 39 个顶层命令，按工作流分组：

- **setup**——`abap init` · `abap profile` · `abap doctor` · `abap session` · `abap deploy` · `abap whoami` · `abap pack` · `abap mcp`
- **source**——`abap pull` · `abap push` · `abap check` · `abap atc` · `abap project` · `abap diff` · `abap status` · `abap create` · `abap activate` · `abap delete`
- **explore**——`abap search` · `abap inspect` · `abap where-used` · `abap list` · `abap tcode` · `abap dumps` · `abap traces` · `abap screens` · `abap analyze` · `abap select` · `abap fields` · `abap types`
- **run**——`abap run` · `abap run-report` · `abap test`
- **ship**——`abap transport` · `abap publish` · `abap unpublish` · `abap mime` · `abap validate:aff` · `abap report-stuck`

每个顶层命令都发布 `--schema --json` 契约，所有命令都支持 `--json`。默认输出是紧凑文本：成功写 stdout，失败写 stderr，形如 `Error [<CODE>]: message` 并附 `Try:` / `See:` 提示与分类退出码。完整参数参考见 [docs/commands.md](docs/commands.md) 或[可浏览的命令页面](https://chunrichi.github.io/abap-cli/#commands)。

## 文档

- [项目主页](https://chunrichi.github.io/abap-cli/)——动画导览、对象类型、命令、架构、安全与限制
- [docs/getting-started.md](docs/getting-started.md)——安装、首次配置、端到端流程
- [docs/configuration.md](docs/configuration.md)——profile、`.abap.json`、凭证、环境变量
- [docs/commands.md](docs/commands.md)——生成的命令与参数参考
- [docs/supported.md](docs/supported.md)——对象类型、产物文件集、通道路由与注意事项
- [docs/agent-integration.md](docs/agent-integration.md)——输出契约、错误码、agent 循环、MCP
- [docs/architecture.md](docs/architecture.md)——三层架构与捆绑 ICF 服务
- [wiki/index.md](wiki/index.md)——知识库与设计决策
- [CHANGELOG.md](CHANGELOG.md)——版本历史与迁移说明

## 贡献与许可

一个 PR 一个交付单元，Conventional Commits，合并前 `npm run verify` 全绿——详见 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 报告。

MIT——见 [LICENSE](LICENSE)。
