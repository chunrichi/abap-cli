# 项目数据采集查询（abap-project-dashboard）

把每次采集写成 `actuals.json`（结构见 SKILL.md），并记录 `actuals.asOf`。权限不足的项目写 `null` 并在报告标注。

## 传输

```bash
abap transport list --open --json
abap transport show DEVK900123 --json
```

若 `select` 可用（需要 `S_TABU_DIS`）：

```bash
abap select --table E070 --fields TRKORR,TRFUNCTION,TRSTATUS,TARSYSTEM,AS4USER --json
abap select --table E07T --where "TRKORR = 'DEVK900123'" --fields TRKORR,LANGU,AS4TEXT --json   # 请求短文本（E070 没有 AS4TEXT）；LANGU 在本地筛选（SAP where 不支持直接过滤 LANGU）
abap select --table E071 --where "TRKORR = 'DEVK900123'" --fields PGMID,OBJECT,OBJ_NAME --json
```

- `released`：状态为已释放（`TRSTATUS = 'R'`，或 `transport list` 里非 open 的请求）。
- `open`：未释放请求数。

## 包对象

```bash
abap list --package ZSD_DEV --json
# 或
abap select --table TADIR --where "DEVCLASS = 'ZSD_DEV'" --fields PGMID,OBJECT,OBJ_NAME --json
```

## 未激活

```bash
abap select --table DWINACTV --json   # 部分 S/4HANA 版本（如 757）无此表 → TABLE_NOT_FOUND exit 8
abap inspect <OBJ> --activation --json # 回退：逐对象确认激活状态，未采集写 null / not collected
```

## dump

```bash
abap dumps --limit 100 --json
```

取时间窗内 dump 数量与最高频 runtime error；业务表不读、`USR*` 不读。

## 权限不足时

| 报错 | 处理 |
|---|---|
| `AUTH_ERROR` / `QUERY_FAILED` | 该项写 `null` / `readable:false` + 原因，报告显示 **not collected** |
| `SENSITIVE_TABLE` | 确认表名是否属于敏感类；不重试、不绕过 |
| `WRAPPER_NOT_DEPLOYED` / ICF 版本过期 | 先 `abap deploy --yes` 再重试 |
