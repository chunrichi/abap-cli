---
name: abap-interface-spec
description: 接口字段映射规格（可编辑 HTML/MD/CSV + 校验）—— SAP 侧字段从 DDIC/结构/函数模块元数据读（fields/inspect/pull），另一侧由顾问提议；校验必填、悬空映射、长度截断、类型族不匹配、重复字段。use when asking 接口映射 / 字段映射 / IF 规格 / 接口定义书 / source 到 target 映射。
metadata:
  version: "2.8.0"
  scope: pack
  pack: project-docs
---

# abap-interface-spec — 接口字段映射规格

一个接口一份 `if-spec.json` + 校验 + 自包含 HTML/MD/CSV。SAP 侧字段必须来自真实元数据（不编造），对端由用户/顾问给；映射规则写清楚转换（直连/转换/计算/默认）。

## 流程

1. **预检与访谈**（一轮，缺的留空由校验指出）：接口 ID/名称、方向（inbound/outbound/内部）、SAP 对象（表/结构/函数模块，至少一个）、对端系统与对象、字段清单来源（DDIC 元数据 / 用户给的清单）。
2. **取 SAP 侧字段**：
   - 表/结构：`abap fields <NAME> --json` 或 `abap pull <NAME> --type TABL|STRU` 后读 `.tabl.json`
   - 函数模块：`abap pull <FM> --type FUGR`（或本地已有源码看 `IMPORTING/EXPORTING/TABLES`）
   - 视图：`abap fields <VIEW> --json`
3. **组装 `if-spec.json`**：

```jsonc
{
  "id": "IF-SD-001", "name": "销售开票接口", "direction": "outbound",
  "sapObject": "VBRK/VBRP + ZSD_INV_SEND", "counterpart": "中间件 MQ / CRM",
  "description": "按开票头+行发送金额与客户",
  "fields": [
    { "target": "VBELN", "source": "VBRK-VBELN", "type": "CHAR", "length": 10, "required": true, "mapping": "direct" },
    { "target": "KUNNR", "source": "VBRK-KUNAG", "type": "CHAR", "length": 10, "required": true, "mapping": "direct" },
    { "target": "NETWR", "source": "VBRP-NETWR", "type": "CURR", "length": 15, "required": true, "mapping": "round 2 decimals" },
    { "target": "REMARK", "source": "custom text", "type": "CHAR", "length": 30, "required": false, "mapping": "truncate at 30" }
  ],
  "sourceFields": ["VBRK-VBELN", "VBRK-KUNAG", "VBRP-NETWR", "VBRK-BUKRS"],
  "responseFields": [{ "target": "STATUS", "source": "S", "type": "CHAR", "length": 1 }],
  "rules": ["金额按开票币种保留 2 位小数；空值发送空字符串"]
}
```
`type` 用大类：`CHAR | NUMC | DEC | CURR | QUAN | DATS | TIMS | STRING | RAW`；`length` 为字符长度（可选）。

4. **校验与渲染**（同一脚本）：

```bash
node <skill-dir>/scripts/if-spec.mjs --input if-spec.json --out .abap/docs [--out-only-missing]
```
先校验，再渲染：`.abap/docs/interfaces/<ID>/<ID>.html/.md/.csv`。校验项：
- 必填：`id/name/direction/fields`；字段缺 `target/source/type`；
- 重复 target；
- 悬空映射：`mapping` 引用了 `sourceFields` 里不存在的字段（`direct` 时 `source` 必须在 `sourceFields` 中，或形态为 `TABLE-FIELD` 且用户声明来自 SAP 元数据）；
- 截断风险：`length` 存在且 mapping 未说明截断时 `sourceLength > length`（源长度由 `sourceLength` 字段显式给）；
- 类型族不匹配：映射为 direct 的 source/target 类型族不同（如 CHAR→NUMC）且 mapping 无转换说明；
- 空名/未填 `sourceFields` 时只给 warning。
脚本退出码：`0` 校验通过、`1` 校验有 error（仍会写报告并在报告中列 checks）、`2` 输入非法。

5. **交付**：先报校验结果（error/warning 计数与逐条），再给文件路径；未确认的字段提案列「待业务确认」，不写成定稿。

## 硬约束

- 只读 SAP；不建任何对象（要建走 `abap-cli-edit` 的 create）。
- SAP 字段必须来自 `fields/inspect/pull` 的真实输出；对端映射是提议时标 `proposed` 让用户确认。
- 不读表内容（不 `select` 业务表做字段推断）。
