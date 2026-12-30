---
type: reference
title: textpool 能力按 ADT discovery 判定
description: 为什么 textpool 读写能力不再用「对临时程序试写」判定，改为看 /sap/bc/adt/discovery 是否广告 text-elements collection
tags: [abap-cli, textpool, adt, discovery, capability, design-decision]
created at: 2026-11-30 20:30:00
changed at: 2026-11-30 20:30:00
---

# textpool 能力按 ADT discovery 判定

## 决策

textpool 的读写能力由 `/sap/bc/adt/discovery` 是否广告 text-elements collection（`/sap/bc/adt/textelements/{programs,classes,functiongroups}`）决定。同一个资源同时提供 GET 与 PUT，因此「有 collection」即「可读写」。能力记录在 profile 的 `adtTextpool` 上，带 `method: discovery-v1` 标记；`abap init` 记录一次，缓存缺失或来自旧探测时由下一次 `pull`（默认附带 textpool） / `push` 用当前会话重判并覆盖。

## 上下文

- 旧探测对一个不存在的程序（`ZABAP_VIBE_PROBE`）先 GET 再发空 PUT。404 同时表示「端点不存在」和「对象不存在」，两种含义无法区分。
- 那个程序从未在任何系统创建，所以探测在所有真实系统上都返回 false；缓存之后写路由永远落到 ICF 的占位端点，连支持 ADT text-elements 的 S/4HANA 也写不了。
- ADT text-elements 服务从 SAP_BASIS 7.51 起提供（ECC EHP7 = 7.40、EHP8 = 7.50 都没有），而 discovery 是唯一与具体对象无关、又能覆盖所有 release 的信号。
- ICF `/textpool` 的 POST 是刻意保留的占位：ECC 上没有非交互写路径，返回 `TEXTPOOL_WRITE_UNSUPPORTED` 比假装成功更安全。

## 被否决方案

- **保留对象试写，换一个标准 demo 程序**：不保证存在，也不保证带 textpool；失败原因仍然混在一起。
- **每次读写前实时探测**：把能力判定从「一次性记录」改成请求级行为，与路由只读缓存的既有约定冲突，而且每次多一次 discovery 往返。
- **让 ICF 端点承担 ECC 写入（`INSERT TEXTPOOL`）**：需要新的 ABAP 路径、ICF 版本变更和真机验证；当前没有可达的 ECC，单列后续。

## 当前代价

- discovery 被授权策略挡住时无法判定，只能退回保守默认（读 ADT、写 ICF），且不落盘。
- 不校验写权限：没有 `S_DEVELOP` 时会在真正 PUT 时失败，而不是提前标记为不可写。
- 旧缓存要等下一次 pull/push 才刷新；`abap init` 不再强制重探。

## 后果

- S/4HANA 上 textpool 写恢复可用（写后激活文本池）；类与函数组使用各自的 text-elements 资源加锁，不再锁到 programs 路径。
- ECC 保持只读：读走 ICF（需 `abap deploy`），写继续返回 `TEXTPOOL_WRITE_UNSUPPORTED`。
- `SystemProfile.adtTextpool` 增加 `method` 字段，缺省视为旧记录；`routeTextpool` 接受显式 capability，调用方负责先刷新缓存。
- textpool 对象类型统一为 AFF/ADT 支持的 CLAS / PROG / FUGR；push 要求文件名语言与当前 SAP 会话语言一致，不匹配在调用 SAP 前报错。

# references

- 决策索引：[index.md](index.md)
- 能力探测与路由：`src/abap_cli/clients/textpool-capability.ts`、`src/abap_cli/clients/textpool-router.ts`
- 命令叙述：[`wiki/commands/pull.md`](../commands/pull.md)、[`wiki/commands/push.md`](../commands/push.md)
