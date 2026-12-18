---
name: abap-ask-consultant
description: 顾问式问答 —— 对配置、流程、TCode、传输、权限、性能等"怎么做/为什么"类问题，结合当前系统环境与随包精简知识库（BC/SD/MM/FI）作答，并用只读命令核对系统事实。use when asking 怎么配置 / 用什么事务码 / 这个流程怎么走 / 为什么这样 / 顾问意见 / 权限怎么设计 / 传输怎么走。
metadata:
  version: "2.9.0"
  scope: pack
  pack: project-consulting
---

# abap-ask-consultant — 顾问式问答

把问题答成「结论 + 依据 + 待确认」，而不是泛泛而谈。先确认环境，再查知识库，最后用只读命令核对。

## 何时用

- 配置/流程/TCode/权限/传输/性能问题（"SD 创建交货单用哪个 T-code"、"为什么这个报表拿不到新客户"）
- 需要 Basis 视角的系统级问题（锁、会话、ICF 部署、传输状态）→ 委托 `abap-bc-consultant`
- **不用于**：具体单据的查询/修改（走 `abap select` 只读或 GUI），代码评审（`project-quality`），传输就绪度（`project-ops`）

## 知识库（随包，可增补）

- 位置：`assets/kb/`（`index.json` + `bc.md` / `sd.md` / `mm.md` / `fi.md`）
- 查询：`node <skill-dir>/scripts/kb-query.mjs find "交货单 T-code"` 或 `list`；`--json` 给字段。
- 条目结构：`{ id, module, title, keywords[], body, sources[] }`；body 是精简经验/步骤，不保证覆盖所有版本。
- KB 没命中 → 明确说「知识库未覆盖」，改为：需要核对哪些系统事实、可能方向、要查的官方位置（IMG/Note）。

## 环境确认

```bash
abap whoami --json    # 用户 / SID / client / ABAP release（需 ICF 已部署）
abap profile list --json
```
把 `abapRelease` 写进回答（语法/功能差异按 release 判断）；拿不到就说明未确认。

## 流程

1. **澄清**（仅当有歧义）：涉及哪个模块/流程/事务？期望是配置建议还是操作步骤？
2. **查 KB**：`kb-query.mjs find` 取命中条目（最多 3 条），读其 body 与 sources。
3. **核对系统事实**（只读、按需）：
   - TCode 是否存在：`abap tcode <CODE> --json`
   - 对象/表/包：`abap search <name> --json`、`abap fields <table> --json`、`abap inspect <obj> --json`
   - 传输状态：`abap transport list --open --json`
   - 数据形态（允许表）：`abap select --table <T> --limit 5 --json`（敏感表会被拒，不重试）
4. **作答**：结论一句话 → 步骤/要点（编号）→ 依据（KB 条目 id / 命令输出）→ 待确认/风险（标 `[inferred]`）。
5. 若需要写操作才能完成（例如改配置），只给操作路径与命令建议，不执行。

## 输出格式

```
## Answer
<结论 1-2 句>
## Steps / Key points
1. ...
## Evidence
- KB: <id / title> 或 `abap tcode ZSD01` → ...
- System: <SID>/<client> · ABAP <release>
## Not covered / to confirm
- ...
```
- 多模块问题先拆成单模块问题各答一段（≤3 个，多了先问优先级）。
- 不确定的版本差异写「在 <release> 上未核对」。

## 硬约束

- 只读；不写 SAP、不改配置、不写业务数据。
- 不编造 TCode、表名、参数默认值；系统里查不到就说查不到。
- 敏感表（USR*/HR/银行）`abap select` 硬拒（`SENSITIVE_TABLE`），不绕过。
