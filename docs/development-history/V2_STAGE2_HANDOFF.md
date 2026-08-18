# V2.0 Stage 2 —— 我的拼豆 / Inventory（库存系统）交接文档

> 阶段范围：仅实现 **Stage 2 库存系统**。图像算法(Stage 3)、自动方案推荐(Stage 4)、自动分板(Stage 5)、制作模式(Stage 6) 均未开发。
> 完成日期：2026-08-18
> 内核不动原则：engine.js / view.js / export.js / perler_xlsx_export.py 未改动任何逻辑；`match_bead` 单一算法源未被复制。

---

## 一、实现内容

1. **Inventory 数据模型**：按 `brand|series|code` 为键记录数量；数量取值 `null`（未知/未记录）、`0`、正整数、`ABUNDANT`（"拥有且数量充足" 哨兵，内部编码 1000000，属合法正整数）。
2. **新内核模块** `static/js/inventory.js`（UMD 纯函数）：查询/修改/批量/可用集合/材料清单 BOM/购物清单 CSV/持久化/导入导出校验。
3. **"我的拼豆" 面板**：搜索、查看色号/色块、输入库存、快速"有"、清空、导入/导出库存 JSON（Local First，localStorage，无账户无服务端库）。
4. **生成两种模式**：模式 A 完整色卡（原行为）；模式 B 仅我拥有的颜色（`palette_filter` 收缩候选色卡，不改匹配算法）。
5. **材料清单 + 购物清单**：生成/编辑后自动出 BOM 表与底部汇总；购物清单 CSV 仅含 missing>0。
6. **后端增强** `app.py`：`generate_pattern` 新增 `palette_filter` 参数（向后兼容，缺省不过滤；空交集明确报错）。
7. **测试**：新增 `test_inventory.js`（55 项）+ `test_stage2_api.py`（9 项），既有全部测试保持通过。

---

## 二、Inventory Schema 与 localStorage

### 2.1 内存模型（纯对象）
```js
inv = {
  "Custom|Default|A01": 200,          // 200 颗
  "Custom|Default|A02": 0,            // 0 颗（已记录，仍视为拥有）
  "Custom|Default|A18": 1000000,      // ABUNDANT：拥有且数量充足（「有」按钮）
  // 未出现的键 = null（未知/未记录）
}
```
数量归一化规则（`Inventory._normQty`）：`null/undefined → null`（删除键）；`负数 → 0`；`> ABUNDANT → ABUNDANT`；浮点 → 四舍五入。

### 2.2 持久化
- **localStorage key**：`perler_inventory_v1`
- 存储内容为 `serialize(inv)` 产物：
```json
{
  "version": 1,
  "brand": "Custom",
  "entries": [
    { "brand": "Custom", "series": "Default", "code": "A01", "qty": 200 },
    { "brand": "Custom", "series": "Default", "code": "A18", "qty": 1000000 }
  ]
}
```
- 导入文件格式与上相同；`validateInventory` 校验：缺 brand/series/code、qty 非 0/正整数 → 中文报错，不崩溃、不部分应用。
- 导出文件：`inventory_<brand>.json`（`serialize(inv, brand)`，仅当前品牌）。

### 2.3 "拥有" 语义（关键口径）
- **拥有 ≠ 库存 > 0**：`qty !== null`（含 0 与 ABUNDANT）即视为已拥有。
- 模式 B 可用颜色集合 = 当前品牌下所有 `qty !== null` 的颜色。
- 因此"库存 0"的颜色在模式 B 中仍参与生成，材料清单会标记"需要购买"（符合"库存 20 需 80 → 仍可用，标记缺 60"的需求）。

---

## 三、模块接口（`static/js/inventory.js`，UMD：浏览器 `Inventory` / Node `module.exports`）

| 接口 | 说明 |
|------|------|
| `ABUNDANT` / `STORAGE_KEY` | 哨兵常量 / localStorage key |
| `key(brand,series,code)` / `parseKey(k)` | 键构造/解析 |
| `getQty(inv,b,s,c)` / `getQtyByCode(inv,brand,code)` | 精确查 / 按 brand+code 扫描系列查（BOM 场景用） |
| `isRecorded` / `isAbundant` | 已记录 / 充足判断 |
| `setQty` / `setOwned` / `clear` / `clearBrand` / `setBulk` | 修改（均返回新对象，不可变） |
| `availableCodes(inv,paletteModel,brand)` | 模式 B 可用颜色集合（qty !== null） |
| `resolveSeries(inv,paletteModel,brand,code)` | 由库存或色卡解析 series（legend 无 series 时用） |
| `displayQty` / `statusOf` | 展示：未记录/充足/N；状态：未记录库存/库存充足/需要购买 |
| `computeBOM(legend,inv,brand,paletteModel)` | 材料清单 → `{rows:[{brand,series,code,name,rgb,required,ownedQty,owned,missing,status}], totals:{required,covered,missing,missingColors}}` |
| `toShoppingCSV(bom)` | CSV：`brand,series,code,name,required,owned,missing`，仅 missing>0（name 做引号转义） |
| `filterCard(card,allowedCodes)` | 候选色卡过滤（与后端 palette_filter 同语义，供单测验证） |
| `load(storage?)` / `save(storage?,inv)` | localStorage 读写（可注入 storage 便于测试） |
| `normalize(obj)` / `serialize(inv,brand?)` | 导入解析 / 导出结构 |
| `validateInventory(obj)` | 导入校验 → `{valid,errors:[中文],inv}` |

---

## 四、后端 API 变化（`app.py`）

| 参数 | 说明 |
|------|------|
| `palette_filter`（POST /api/generate，可选） | 逗号分隔的可用颜色 code 列表。缺省不过滤（原行为）；提供时在 `disabled_codes` 之后取交集收缩 `card`；交集为空 → `400 生成失败：当前没有可用拼豆颜色：<brand>（库存为空或未标记"拥有"）` |

> 实现位置：`generate_pattern` 内 `disabled` 过滤之后、尺寸计算之前。**未触碰 `match_bead` / `quantize_lab`**，单一算法源保持不变；`card` 仅被收缩。

---

## 五、UI

1. **生成模式**（第 4 节"拼豆色卡"）：`#genMode` 下拉 —— 完整色卡 / 仅我拥有的颜色。
   - 模式 B 无任何可用色 → 前端立即提示"当前没有可用拼豆颜色：请先在「我的拼豆」中标记"有"或输入库存"并中止（不请求后端）。
2. **我的拼豆**（第 4 节按钮区"我的拼豆"）：`#inventoryManage` 面板
   - 每行：色块 / 色号 / 名称 / 数量输入框（空=未记录、数字=颗数、显示"充足"）/「有」/「清空」。
   - 顶部搜索框 `#invSearch`（按色号/名称过滤当前品牌全部系列）。
   - 导入库存 `#invImportBtn` / 导出库存 `#invExportBtn`（JSON）。
3. **材料清单**（编辑器区底部"材料清单（Stage 2）"）：`#materialGroup`（生成/打开工程/编辑后自动刷新）
   - 表格列：色块 / 色号 / 名称 / 需要 / 库存 / 缺少 / 状态（库存充足=绿、需要购买=红、未记录库存=灰；缺货行底色微红）。
   - 底部汇总：总拼豆 / 已有覆盖 / 缺少 / 缺少颜色数。
   - 按钮「导出购物清单 CSV」（UTF-8 BOM，便于 Excel）。

---

## 六、材料计算逻辑

```
对 legend 每一色：
  required = count（图例数量）
  qty      = getQtyByCode(inv, brand, code)
  eff      = qty===null ? 0 : (qty===ABUNDANT ? required : qty)   // 充足视为恰好满足
  covered  = min(required, eff)
  missing  = required - covered
  status   = qty===null ? 未记录库存
           : qty===ABUNDANT ? 库存充足
           : qty>=required ? 库存充足 : 需要购买

汇总：
  required   = Σ required            （总拼豆）
  covered    = Σ covered             （已有覆盖）
  missing    = Σ missing             （缺少）
  missingColors = 缺少>0 的颜色数
```
购物清单 CSV：仅 `missing > 0` 的行；`owned` 列输出 0 / 数字 / "充足"。

---

## 七、极端情况（已验证）

| 场景 | 行为 |
|------|------|
| 无任何库存 + 模式 B | 前端提示"当前没有可用拼豆颜色"并中止；后端兜底（空交集报错），不崩溃 |
| 只剩 1 种可用颜色 | 正常生成（card 长度 1，全部格映射到该色）；HTTP 测试验证 legend 仅含该色 |
| 库存 0 | 模式 B 仍可用（拥有≠库存>0）；BOM 标记"需要购买"、缺少=需要量 |
| 库存 20 需 80 | 仍用该色生成，BOM 标记缺少 60（`缺少=60`） |
| 未记录库存 | BOM 显示"未记录库存"，缺少=需要量（保守按需购买） |

---

## 八、测试结果

| 套件 | 结果 |
|------|------|
| engine 内核 | 67/67 PASS |
| view 内核 | 19/19 PASS |
| export 内核 | 35/35 PASS |
| palette（Stage 1） | 46/46 PASS |
| **inventory（新增）** | **55/55 PASS** |
| xlsx 导出 | 2/2 PASS |
| Stage 6 后端 API | 10/10 PASS |
| **Stage 2 后端 API（新增）** | **9/9 PASS** |

**自动化合计：243 项全 PASS**（Node 222 + Python 21）。
- inventory 单测覆盖：保存/读取/库存修改/缺货计算/完整库存/部分库存/零库存/充足/shopping list/palette filtering/极端空库存/导入校验/序列化往返/clearBrand。
- Stage 2 HTTP 覆盖：palette_filter 收缩、legend 落在可用集合、无匹配报错、disabled_codes 回归、filter+disabled 交集（非空正常/空报错）。

---

## 九、文件变化

| 文件 | 变化 |
|------|------|
| `static/js/inventory.js` | **新建**：库存内核（UMD 纯函数） |
| `test_inventory.js` | **新建**：55 项测试 |
| `test_stage2_api.py` | **新建**：9 项 HTTP 测试 |
| `app.py` | `generate_pattern` 增加 `palette_filter` 参数（向后兼容） |
| `static/js/app.js` | 库存加载/持久化、生成模式、palette_filter 下发、我的拼豆面板、材料清单、购物清单导出 |
| `templates/index.html` | 生成模式下拉、我的拼豆面板、材料清单区、`inventory.js` 脚本引入 |
| `static/css/style.css` | 库存面板 / 材料清单 / 状态色样式 |

> 内核文件 `engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py` 未改动。

---

## 十、已知问题 / 风险

1. **"充足"为内部哨兵**：`ABUNDANT=1000000` 是合法正整数，导入/导出均按数字往返；UI 显示为"充足"。若第三方工具导入超大数字会被 cap 到 1000000（视为充足）。
2. **库存仅前端持久化**：localStorage 单浏览器本地；换浏览器/清缓存即丢失（符合 Local First，无账户）。工程 JSON 不携带库存。
3. **BOM 与编辑态联动**：编辑/撤销/重做后材料清单随 `editorState.legend` 刷新；"查看原始"态下 BOM 基于原始快照 legend。
4. **模式 B 与禁用的关系**：palette_filter 在 disabled_codes 之后取交集——用户在色卡管理中禁用的色即使有库存也不会出现在模式 B 可用集合。
5. **未记录库存的购物清单按需全量**：`qty=null` 时 `owned=0、missing=required`（保守上界），可能虚高；如需"未记录不出现在购物清单"可后续调整。

---

## 十一、Stage 3 需要注意的接口

1. **`palette_filter` 是新增可选参数**：Stage 3 若重写/增强 `generate_pattern`（CIEDE2000、预处理），必须保留该参数与语义（缺省不过滤；空交集报错），否则模式 B 失效。
2. **匹配算法仍单一**：`match_bead`（LAB）/RGB 分支保持唯一；Stage 3 加 CIEDE2000 只需新增分支函数，`card` 候选集收缩逻辑不变。
3. **前端可用集合来源**：模式 B 的 `owned` 集合由 `Inventory.availableCodes(inventory, paletteModel, brand)` 计算并作为 `palette_filter` 下发——Stage 3 若改生成入参格式，保持该参数名与逗号分隔格式。
4. **BOM 依赖 legend 口径**：材料清单基于生成返回的 `legend[].count`；Stage 3 若调整量化/匹配导致 count 口径变化，BOM 自动跟随（无需改代码），但测试断言需同步。
5. **库存不参与服务端**：库存纯前端，`app.py` 不需要也不应读取库存；服务端只收 `palette_filter` 白名单。
6. **回归红线**：所有旧测试（243 项）为硬门槛；`test_stage2_api.py` 需随后端改动回归。

---

**状态：Stage 2 完成，已停止。未进入 Stage 3。**
