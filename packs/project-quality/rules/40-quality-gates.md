# 40-quality-gates (rule template — project-quality pack)

把本文件内容当作用户侧团队规则：任何"交付/推送前"的评审都按这里执行。可自由增删，新增规则写在后面的小节即可。

## 门禁口径

1. 本地 `abap check content` 与 SAP `abap check syntax` 都必须通过；缺一即为 `PASS_WITH_GAPS`，任一 fail 即 `FAIL`。
2. 有 ATC 变体时跑 `abap check atc --variant <V> --out`；没有用户给的变体就不跑，并在回执里写 `skipped` 原因。
3. 对象自带 ABAP Unit 时跑 `abap test`；失败记 high finding。
4. 回执由 `gate-receipt.mjs` 生成，不允许手改结论。

## 评审四视角（要点）

- Clean ABAP：命名、方法长度、嵌套深度、魔法数字、死代码、异常处理、Text Elements。
- 性能：循环内查询、内表全扫、SELECT *、FOR ALL ENTRIES 缺驱动、重复取数。
- 安全：动态 SQL/动态调用未校验、权限检查缺失、敏感表直读（USR*/HR/银行）。
- 版本兼容：目标 ABAP release 不支持的语法、S/4 与 ECC 差异、云端禁用语句。

## 证据要求

每条 finding 必须带 `file:line` 与可复核的证据；无法复核的放 `unverified`，不计入结论。
