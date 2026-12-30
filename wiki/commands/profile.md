---
type: command
title: abap profile
description: 管理全局连接 profile — add / list / show / set / test / delete / export / import，并设置环境安全挡位（tier：dev / qa / prod）与只读门禁；绑定工作区用 abap init --profile。登录方式只有 basic auth
tags: [abap-cli, command, profile, connection, keychain]
created at: 2026-08-17 00:00:00
changed at: 2026-12-18 22:35:00
---

# abap profile

管理全局连接 profiles（021 — 原 `abap connection` 更名；`use` 移除，绑定工作区由 `abap init --profile <name>` 承担）。存储：`~/.abap-cli/systems.json`（mode 0600，含 `formatVersion`）+ 凭据存储（密码：OS keychain；不可用时自动用 `~/.abap-cli/vault/` 加密文件 vault）。零数据迁移。运行时 `SAP_*` 环境变量可覆盖连接字段或定义无文件的 `env` 连接（见下文“环境变量覆盖”）。

登录方式只有 **basic auth**：SAP username + 密码（HTTP Basic），密码存凭据存储（OS keychain 或 Linux 无 keychain 时的加密 vault），或由运行时环境变量 `SAP_PASSWORD` 临时提供（不落盘，优先于凭据存储）；`--ca` / `--insecure` 只影响 TLS 信任，不是独立认证方式。

## Usage

```bash
abap profile <command> [args...]
abap profile <command> --schema --json   # 子命令级机器契约
```

## Subcommands

| 子命令 | 说明 |
|---|---|
| `list` | 列出所有 profile（name / username@url / client / language / `tier`（默认 dev）/ 工作区绑定标记 `current` / 缓存的 runtime tier；历史遗留 auth 会标注） |
| `show <name>` | 详情（无 secrets；含 `tier` 与 `envOverrides`；历史遗留 auth 会带 `unsupportedAuth`） |
| `add <name>` | 新建（`--url`+`--username` 必填；`--password` 写凭据存储）；**不连接、不验证**，输出 `verified:false` 与 `nextSteps` |
| `set <name>` | 修改字段 / 密码（`--remove-password`、`--clear-ca`）；也是历史 profile 的迁移入口 |
| `test <name>` | 分层探测 tls → auth → adt → icf |
| `delete <name>` | 删除 profile + 凭据存储中的密码 + 不再被引用的 CA 文件（非 TTY 需 `--yes`） |
| `export [names...]` | 导出便携 bundle（`--file`、`--with-passwords`） |
| `import <file>` | 导入 bundle（`--overwrite` 覆盖已有） |

## 输入校验（URL / profile 名）

- **profile 名**：`1–64` 字符，`[A-Za-z0-9_.-]`，首字符必须是字母或数字。名字同时是 `systems.json` 的键与凭据存储 account，非法字符在 `add` / `set` / `import` 阶段即被拒绝（`INVALID_ARGUMENT`）。
- **URL 归一化**：`--url` 只保留 `scheme://host[:port]`。用户从浏览器粘贴的 Fiori / WebGUI / 深链接会丢掉 path / query / fragment，并在 `meta.warnings` 给出 `URL_NORMALIZED`；URL 内嵌 `user:pass@` 一律拒绝。原因：ADT 客户端在 base URL 后拼接自己的 `/sap/bc/adt/...` 路径，带 path 的 base 必然 404。旧 profile 里已存的带 path URL 可通过 `abap profile set <name> --url <origin>` 修正。
- **交互向导与非交互 path 同一套校验**：向导落盘前调用同一 `assertValidProfile`，不会写出半成品 profile。

## 登录方式（basic auth）

| 项 | 说明 |
|---|---|
| 认证 | HTTP Basic：`--username` + 凭据存储中的密码 |
| 密码来源 | `profile add/set --password` 或首次 TTY 提示；`profile delete` 清理对应条目 |
| TLS 信任 | `--ca <pem>`（导入 `~/.abap-cli/certificates/`）或 `--insecure`（仅开发环境） |
| 不支持的旧方式 | `cert`（mTLS/X.509）、`browser_sso`（cookie）、`oauth_password`（BTP UAA）、`sso`（Kerberos/SPNEGO）已全部移除 |

历史 profile 迁移：`~/.abap-cli/systems.json` 里仍声明旧 auth 的条目会以 basic 读取，并在 `list` / `show` 标注；连接类命令直接报 `CONFIG_ERROR` 并给出迁移步骤。任选其一完成迁移：

```bash
# 保留 profile：落一个密码即可（下次写入时旧 auth 字段被丢弃）
abap profile set <name> --password '<pwd>'

# 或重建
abap profile delete <name>
abap profile add <name> --url <url> --username <user> --password '<pwd>'
```

`profile export` bundle 版本为 3；旧 bundle 里带旧 auth 的条目在 `import` 时被拒绝并提示用 basic 重建。`import` 同样会归一化 URL、校验 profile 名。

## Options（add / set 共用）

- `--url <url>`: SAP 系统 URL（只保留 origin；带 path/query 会归一化并告警）
- `-c, --client <client>`: SAP 客户端号
- `-u, --username <user>`: SAP 用户名
- `-l, --language <lang>`: SAP 语言
- `--tier <dev|qa|prod>`: 环境安全挡位，默认 `dev`。`dev` 全开；`qa` 允许读与执行/测试，阻止写 SAP；`prod` 只读（阻止写与执行 ABAP 代码）。合法值大小写不敏感，非法值报 `INVALID_ARGUMENT`
- `-p, --password <password>`: 密码（写凭据存储：OS keychain 或加密 file vault；add 时建议必给）
- `--insecure`: 跳过 SSL 证书校验（开发环境）
- `--ca <path>`: PEM CA 证书路径（被导入到 `~/.abap-cli/certificates/<sha256>.pem`，profile 只保留规范路径，详见下文）
- `--schema`: 子命令参数 schema（`abap profile <command> --schema --json`；parent 的 `abap profile --schema` 仍是扁平总览）

`set` 额外支持：`--remove-password`（删凭据）、`--clear-ca`（移除 CA 设置）。

## 行为规则

- **裸 `abap profile`**（无子命令）是 `USAGE` 失败（exit 2）：`--json` 下 stdout 为空、stderr 单条错误信封（`error.details.help` 指向 `abap profile --help`）；human help 只在 `--help`
- **`add` 已存在** → `CONFIG_ERROR`（exit 3），提示 `set` 或 `delete` 后重建
- **`add`/`set` 无字段选项 + 非 TTY** → `USAGE`（exit 2）
- **`add` 不连接、不验证密码**：`data.verified: false` + `nextSteps`（`profile test` → `init --profile`）；连通性由 `profile test` 负责
- **`set` 改密码**：`--password` 与 `--remove-password` 互斥 → `INVALID_ARGUMENT`
- **`--ca` 与 `--clear-ca` 互斥** → `INVALID_ARGUMENT`；PEM 格式不对 / 源文件不存在 → `INVALID_ARGUMENT` / `CONFIG_ERROR`
- **历史 auth profile**：`show` 返回 `unsupportedAuth`；`test` 与所有连接类命令报 `CONFIG_ERROR` + 迁移 `nextSteps`（不会静默按 basic 连接）
- **`test` 分层退出码**：最差层决定退出码（TLS→4、AUTH→5、ADT/ICF→6），但各层结果都返回（部分结果，非崩溃）
- **`delete` 非 TTY 无 `--yes`** → `VALIDATION_ERROR`（exit 7）；`--json` 返回 `passwordCleaned` / `caOrphanRemoved`
- **textpool 能力探测**：由 `abap init` 针对**目标 profile** 一次性探测并缓存（`adtTextpool`，落盘 `~/.abap-cli/systems.json`）。判定依据是 `/sap/bc/adt/discovery` 是否广告 text-elements collection（`/sap/bc/adt/textelements/*`）——同一资源同时提供读写，因此「有 collection」即「可读写」；不拿具体对象试写。textpool 操作据此选路由，无运行时回退。探测未连上系统、或 discovery 本身失败时**不落盘**（避免把网络/授权故障固化成 read/write=false）。缓存带 `method` 标记；旧版探测（拿不存在的程序试写、必然 404）留下的记录没有该标记，下一次 `abap pull`（默认拉 textpool） / `push` 会用当前会话重判并覆盖。`write: false` 表示写路由到 ICF `/textpool/*`，而该 POST 在无 ADT 服务的 release 上是 stub（`TEXTPOOL_WRITE_UNSUPPORTED`，A4H 实测）；读不受影响。

- **ADT runtime cache（034）**：`profile test` 在 adt layer 成功时主动探测 ADT runtime tier + API capabilities 并缓存到 `systems[].runtime: { tier, icfSetupBlocked, source, apiCapabilities: { icf, httpService, steampunkMarkers? }, probedAt }`。`deploy` 优先读 cache，缺时再 `probeAdtRuntime`。`profile test --json` 本身不变（runtime 仍只在 adt 路径内部缓存）。
- **`use` 已移除**：绑定工作区用 `abap init --profile <name>`

## 安全挡位（profile tier）与只读门禁

每个存储 profile 可带 `tier`（缺省 `dev`）。它由根命令的 `preAction` 钩子在**任何 SAP 调用之前**检查，属于本地防误触护栏（不是访问控制边界：能修改本地 profile 或环境变量的人也能改变它）。

| tier | 允许的命令访问级别 | 典型用途 |
|---|---|---|
| `dev`（默认） | 全部（read / execute / write） | 开发、修复、推送、激活、创建/删除 |
| `qa` | read + execute；**阻止 write** | 质量验证：可 `run` / `run-report` / `test` / `project gate`、查询与检查；`push` / `create` / `activate` / `delete` / `publish` / `mime create|delete|push` / `transport create|assign|release` / `deploy` 被拒绝 |
| `prod` | 只读 read；**阻止 write 与 execute** | 生产探查：`search` / `inspect` / `where-used` / `select` / `pull` / `screens` / `traces` / `check` / `diff` / `status` / `dumps` 等；`run` / `run-report` / `test` / `project gate`（默认会跑 ABAP Unit）也被拒绝 |

- 被拒绝时返回 `TIER_BLOCKED`（`VALIDATION_ERROR`，exit 7），`error.details` 给出 `{ tier, profile, command, requiredAccess, allowedTiers }`，并提示 `abap profile set <name> --tier dev`（execute 也可用 `qa`）。
- **本地命令永远允许**（`init` / `profile` / `doctor` / `session` / `pack` / `validate:aff` / `analyze` / `types` / `report-stuck` / `mcp` 服务器本身 / `create local`）；`--schema` 永远放行（不连 SAP 的契约查询）。`mcp` 的子进程命令各自受同一门禁约束，`--allow-write` 不能绕过。
- **只读预览放行**：`push --dry-run` / `deploy --dry-run` / `run --dry-run` / `mime ... --dry-run` / `transport create|assign|release --dry-run` 按只读处理（文档承诺不发起写 SAP 调用）；`deploy --diff` 与 `deploy status` 也按只读。`push --check-only` 仍会加锁/写源码，因此仍按 write 拦截。
- 存储 profile 的非法 `tier` 或环境 `SAP_TIER` 非法时是 `CONFIG_ERROR`（exit 3），不会静默按 `dev` 放行；写/执行命令的 tier 门禁会先于命令自身的确认/参数检查报出该配置错误。
- `profile export` / `import` 保留 `tier`（bundle v3 的可选字段；导入非法值报 `INVALID_ARGUMENT`）；`profile show` 显示存储的 tier，`envOverrides` 会列出生效的 `SAP_TIER`。

## 环境变量覆盖（`SAP_*`）

连接信息可来自进程环境，不写 `systems.json` / `.abap.json` / 凭据存储：

- `SAP_URL` / `SAP_USER` / `SAP_PASSWORD` / `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` 在运行时覆盖已解析 profile 的同名字段（只覆盖实际设置的变量）；`SAP_PASSWORD` 优先于凭据存储并完全跳过它。`SAP_TIER`（`dev|qa|prod`）覆盖安全挡位并参与门禁。
- 没有绑定 profile（无 `.abap.json`，或 `system` 缺失 / 为 `"env"`）时，`SAP_URL` + `SAP_USER` 定义完整的 `env` 连接（client 默认 `100`、language 默认 `EN`）；`SAP_TRANSPORT` / `SAP_PACKAGE` 填补空的工作区默认值。
- 环境值只存在于进程环境；`profile add/set/export` 仍只管理存储 profile，`export --with-passwords` 不导出环境密码。`profile show` 列出 `envOverrides`（仅变量名），`SAP_PASSWORD` 设置时 `password` 报 `env`；`doctor` 的 `env.connection` 只列变量名。
- 非法值报 `CONFIG_ERROR` 并带 `details.env`（如 `Invalid SAP_CLIENT: expected a 3-digit client`）；只设 `SAP_URL` 不设 `SAP_USER` 报 `Incomplete environment connection` 并指明缺失变量。
- `.abap.json` 绑定到**不存在**的存储 profile 时仍报 `CONFIG_ERROR`（不会静默回退到 env）；要用环境连接可省略 `system` 或写 `"system": "env"`。`abap profile test env` 对 `env` 连接做四层探测。

## CA 证书生命周期（`--ca`）

`--ca` 触发"导入并绑定"：传入的文件被复制到 `~/.abap-cli/certificates/<sha256>.pem`（目录 0700、文件 0600，先建目录再写文件，写入走临时文件 + rename），profile 中只保存规范路径并额外记导入时间。后续 SAP 命令（`profile test`、doctor、push/pull）读这份规范路径；删掉源文件不会让 profile 失效。`profile show` 会额外显示 `ca sha256`（前 16 位）与 `ca imported`。`abap init` 建/改 profile 时走同一套逻辑。

- **幂等**：同一 PEM 从不同位置反复导入，hash 相同 → 不重写文件，时间戳保留首次导入；已指向 store 的路径直接复用。
- **格式限制**：必须是含 `-----BEGIN CERTIFICATE-----` 的 PEM；私钥等其他 PEM 一律拒绝（`INVALID_ARGUMENT`）。PKCS#12 / DER 需先转 PEM（`openssl pkcs12 -in a.p12 -nokeys -out a.ca.pem`）。
- **清理**：三种时机回收 store 文件 —— `profile delete <name>`、`profile set` 替换了 `--ca`、`--clear-ca`。回收前扫描所有 profile，sha256 仍被任何 profile 引用则保留；只有引用数归零才删。多 profile 共享同一份 PEM 时只删最后一个引用者。清理失败（例如 systems.json 不可读）不影响命令结果。
- **store 路径覆盖**：`ABAP_CLI_CERT_DIR` 环境变量可改写 store 根目录（默认 `~/.abap-cli/certificates/`）；该变量同时决定本进程信任的 CA 来源，CI / 容器里请指向受控目录。
- **回退**：profile 里旧版"绝对路径"形式的 `ca` 仍可读（直接 `fs.readFileSync`），但建议重新 `profile set <name> --ca <原路径>` 完成导入，让源文件移动不再影响后续连接。
- **导出/导入**：`profile export` 只导出 store 路径，不打包 PEM 内容，所以跨机器导入后仍需在目标机重新 `profile set --ca`。
- **诊断**：doctor 在 `tls` 失败 + profile 未配置 CA 时输出 `nextSteps: abap profile set <name> --ca <pem>`；store 文件丢失时 `readCaCertificate` 抛 `CONFIG_ERROR` 并同样提示。

## Examples

```bash
# 创建 + 绑定（basic auth）
abap profile add dev --url https://sap:44300 --username DEV --password '***'
abap init --profile dev --yes

# 自签 CA（导入 store，源文件之后可删）
abap profile set dev --ca ./sap-dev-ca.pem
abap profile test dev

# 历史 profile 迁移到 basic auth
abap profile show legacy                # 历史遗留 auth 会被标注（JSON 的 data.system.unsupportedAuth = cert）
abap profile set legacy --password '***'
abap profile test legacy

# 迁移到另一台机器
abap profile export dev qa --file profiles.json
abap profile import profiles.json

# 安全挡位：验证用 qa（可测试、不可写），生产用 prod（只读）
abap profile set qa-box --tier qa
abap profile set prod-box --tier prod
abap profile add dev-box --url https://sap:44300 --username DEV --tier dev --password '***'
```

## Expected Output

```json
{
  "status": "success",
  "data": {
    "system": { "name": "dev", "url": "https://sap:44300", "client": "100", "username": "DEV", "language": "EN", "tier": "dev" },
    "passwordUpdated": true,
    "passwordRemoved": false,
    "verified": false,
    "nextSteps": ["abap profile test dev", "abap init --profile dev"]
  }
}
```

粘贴带 path 的 URL 时 `meta.warnings` 会多一条 `URL_NORMALIZED`（`url` 只保留 origin）。

`test` 输出四层结果：

```json
{
  "status": "success",
  "data": {
    "tls": { "ok": true },
    "auth": { "ok": true },
    "adt": { "ok": true },
    "icf": { "ok": false, "error": { "code": "SAP_ERROR", "message": "404" }, "nextSteps": ["Run: abap deploy"] }
  }
}
```

# More

## gotcha

- **tier 是本地护栏而非权限系统**：真正限制谁能写 SAP 的是 SAP 授权与传输请求；tier 防止 agent 在生产 profile 上误触发写/执行。`profile set <name> --tier dev` 或 `SAP_TIER=dev` 可显式降级保护，属于有意的人工决策；若由不受信任调用方控制环境，请勿把它们作为安全边界。
- **本地 profile 管理仍可在 prod 上运行**：包括修改 tier、导出/导入 bundle；这是为了能解除误配置，不要把“prod 不能改 tier”当作安全要求。
- **写命令的 `--dry-run`**：仅当该命令文档明确承诺不发起写 SAP 调用时按只读放行；`push --check-only` 仍会加锁并写源码（仅跳过激活），因此被当作写操作。`abap project gate` 默认跑 ABAP Unit，属于 execute，prod 上被拦截；需要只读检查时用 `check content|syntax|atc`。
- **IP 地址 URL 不发 SNI**：`profile test` 的 TLS 层只对 DNS 主机名设置 `servername`；IPv4/IPv6 地址省略 SNI（RFC 6066），Node 22 的 `DEP0123` 警告与 Node 24/26 的 `options.servername ... IP address is not permitted` 错误均不再出现。

## 关联命令

- [abap init](init.md) — 绑定 profile / 脚手架 agent 上下文
- [abap doctor](doctor.md) — 本地环境诊断（含 profile 可达性）
- [abap deploy](deploy.md) — `test` 的 icf 层失败时部署 ICF 服务

# references

- 实现: [src/abap_cli/commands/profile.ts](../../src/abap_cli/commands/profile.ts) · [src/abap_cli/flows/setup/profile.ts](../../src/abap_cli/flows/setup/profile.ts) · [src/abap_cli/core/tier-policy.ts](../../src/abap_cli/core/tier-policy.ts) · [src/abap_cli/config/profile-tier.ts](../../src/abap_cli/config/profile-tier.ts)
- 设计决策：[025 — 第二批（tier 门禁 + 屏幕详情）](../design-decisions/025-phase2-core-capabilities-batch2.md)
- 认证实现: [src/abap_cli/clients/basic-auth.ts](../../src/abap_cli/clients/basic-auth.ts)
- 配置与证书: `src/abap_cli/config/user-config.ts`、`src/abap_cli/config/secrets.ts` + `secrets/file.ts`（凭据存储）、`src/abap_cli/config/ca-store.ts` + `src/abap_cli/config/profile-pems.ts`（CA store）
- 文档: [docs/commands.md](../../docs/commands.md)、[docs/configuration.md](../../docs/configuration.md)
- 相关命令页: [abap init](init.md)、[abap doctor](doctor.md)、[abap deploy](deploy.md)
