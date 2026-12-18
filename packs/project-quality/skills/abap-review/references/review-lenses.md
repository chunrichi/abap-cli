# 评审四视角检查清单（abap-review）

按视角逐项扫，命中才记 finding。每条 finding = severity + file:line + rule + message + evidence；没有源码行或工具输出支撑的放 `unverified`。

## 1. Clean ABAP（可读性/可维护性）

- 命名：变量/方法/类名表意，不用 `L_`/`LT_` 无意义前缀堆叠；常量不用魔法值。
- 方法长度：> 60 行或嵌套 > 3 层 → medium；复杂分支建议拆方法。
- 重复代码：同逻辑复制粘贴 ≥ 2 处 → medium。
- 死代码：未使用的变量/方法/参数、被注释掉的代码块 → low/medium。
- 硬编码文本：面向用户的文本应走 Text Elements → medium。
- 异常处理：空 CATCH、吞异常、`OTHERS` 后继续 → high。
- 返回/出口：FORM/方法多出口混乱、用 `sy-tabix` 脆弱依赖 → medium。
- 未释放资源：动态对象/句柄未清理（如适用）→ medium。

## 2. 性能

- 循环内 `SELECT`（含 `SELECT SINGLE`）→ high；应改内表/`FOR ALL ENTRIES`/JOIN。
- `SELECT *` 或取全字段 → medium；只取需要的列。
- 内表线性扫描嵌套（`LOOP ... LOOP` 或 `READ TABLE ... BINARY SEARCH` 无排序）→ high。
- `FOR ALL ENTRIES` 未去重/驱动表为空 → high。
- 大表无 where 条件全量读 → high。
- 频繁往返：多次 `CALL FUNCTION ... DESTINATION` / 多次 RPC 循环 → medium。
- ALV/输出：每行重复格式化或取数 → medium。

## 3. 安全与权限

- 动态 SQL（`OPEN SQL` 拼接）、动态调用（`CALL METHOD (lv)`、`SUBMIT (lv)`）未做白名单校验 → critical。
- 缺少 `AUTHORITY-CHECK` 的业务入口 → high（按项目规则）。
- 直接读敏感表（`USR*`、`PA*`/`PCL*`/`HRP*`、银行表）→ high；并说明替代方式。
- 输出未转义导致注入（HTML/OData 输出）→ high。
- 硬编码凭证/主机名/口令 → critical。
- 客户端依赖未显式处理（依赖 `sy-mandt` 隐式行为）→ low/medium。

## 4. 版本与平台兼容

- 使用了超过目标 ABAP release 的语法/类/API → high；证据写 release（来自 `abap whoami --json` 的 `abapRelease` 或 profile）。
- 云端（S/4HANA Cloud）不支持的语句（如某些 `CALL FUNCTION ... DESTINATION`、经典 Dynpro 相关）→ high。
- ECC 与 S/4 数据模型/表差异（如业务对象迁移）→ 标 medium 并写差异。
- 已废弃 API（SAP Note 已弃用）→ medium。

## 严重度定义

| severity | 含义 |
|---|---|
| critical | 数据损坏、凭证泄露、可被利用的注入 |
| high | 功能错误、明显性能事故、权限缺口 |
| medium | 可维护性/中等性能问题，建议本轮修 |
| low | 风格/小改进，可不阻塞交付 |

## 回执规则

- 任一 `critical`/`high` finding 或任一 check `fail` → `FAIL`。
- 必需 check（`content`、`syntax`）缺失/`skipped`，或 ATC/Unit 被跳过（有原因）→ `PASS_WITH_GAPS`。
- 其余 → `PASS`。结论由 `scripts/gate-receipt.mjs` 计算。
