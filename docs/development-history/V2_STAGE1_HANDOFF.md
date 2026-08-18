# V2.0 Stage 1 —— 正式拼豆色卡系统（Palette System）交接文档

> 阶段范围：仅实现 **Stage 1 色卡系统**。库存(Stage 2)、自动分板(Stage 5)、制作模式(Stage 6)、图像优化(Stage 3/D) 均未开发。
> 完成日期：2026-08-18
> 内核不动原则：engine.js / view.js / export.js / perler_xlsx_export.py 未改动任何逻辑，仅测试与后端/前端/数据适配新格式。

---

## 一、实现内容

1. **数据层重构**：`data/bead_colors.json` 由旧版扁平数组改为 **嵌套结构** `{version, brands:{品牌:{series:{系列名:[颜色]}}} `，支持「品牌 → 多系列 → 多颜色」三级体系。
2. **新色卡内核模块** `static/js/palette.js`：纯函数为主（UMD，浏览器全局 `Palette` 与 Node `module.exports` 共用），负责加载/规范化/查询/校验/搜索/启用禁用/导入导出/旧版兼容。
3. **后端适配** `app.py`：重写 `load_bead_cards()` 跨系列展平；新增 `load_palette_raw()` 下发原始嵌套；新增 `/api/palette`、`/api/series`，扩展 `/api/bead_colors` 支持 `series` 参数；`/api/generate` 支持 `disabled_codes` 过滤。
4. **前端适配** `static/js/app.js` + `templates/index.html` + `static/css/style.css`：品牌/系列二级选择、色卡管理（看色号/名称/颜色/RGB + 启用开关）、导入/导出自定色卡。
5. **测试**：新增 `test_palette.js`（46 项），全部既有测试（179 项）保持通过。

---

## 二、文件变化

| 文件 | 变化类型 | 说明 |
|------|----------|------|
| `data/bead_colors.json` | 重写 | 扁平数组 → 嵌套结构；保留全部 48 个 Custom/Default 色（RGB 不变），新增 MARD/5mm、Artkal/S、Perler/Standard 三个**空系列占位**（无编造真实色号）；顶层 `version:2`。 |
| `static/js/palette.js` | 新建 | 色卡系统内核模块（~347 行），纯函数 + LAB 缓存。 |
| `app.py` | 修改 | `load_bead_cards()` 嵌套展平；新增 `load_palette_raw()`、`/api/palette`、`/api/series`、`/api/bead_colors?series=`；`generate_pattern` 加 `disabled_codes` 过滤。 |
| `static/js/app.js` | 修改 | 新增 `paletteModel` 全局态；`loadPalette/populateBrands/populateSeries/onBrandChange/onSeriesChange`；`loadColors` 改为本地取色；色卡管理/导入/导出 UI 逻辑；`onGenerate` 追加 `disabled_codes`。 |
| `templates/index.html` | 修改 | 第 4 节「拼豆色卡」：品牌 + 系列双下拉 + 色卡管理/导入/导出按钮；`</body>` 前引入 `palette.js`（在 export.js 之后、app.js 之前）。 |
| `static/css/style.css` | 修改 | 新增 `.palette-admin` / `.palette-manage-item` / `.pm-swatch` 等色卡管理样式。 |
| `test_engine.js` | 修改 | 第 14-15 行包 `flattenPalette()` 适配新旧格式，内核 67 项测试不变。 |
| `test_palette.js` | 新建 | Palette 模块测试，46 项。 |

> 内核文件 `engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py` 未改动。

---

## 三、Schema

### 3.1 数据文件 `data/bead_colors.json`
```json
{
  "version": 2,
  "brands": {
    "Custom": {
      "series": {
        "Default": [
          {"brand":"Custom","series":"Default","code":"A01","name":"白色","rgb":[245,245,240],"enabled":true}
        ]
      }
    },
    "MARD":   { "series": { "5mm": [] } },
    "Artkal": { "series": { "S": [] } },
    "Perler": { "series": { "Standard": [] } }
  }
}
```
- 颜色字段：`brand` / `series` / `code`(字符串) / `name`(字符串) / `rgb`([r,g,b] 整数 0-255) / `enabled`(布尔，缺省 true)。
- `lab` **不落盘**，运行时由 `Palette.labOf` 计算并缓存（前端展示/校验用，不影响后端匹配）。
- 严禁编造真实品牌色号：MARD/Artkal/Perler 仅建空系列占位，真实色号待后续导入。

### 3.2 前端内部 model（Palette.normalize 产物）
```
model = {
  brandOrder: [brand],
  brands: { brand: { seriesOrder:[s], series:{ s:{ colorOrder:[code], colors:{code:color} } } } },
  disabled: Set<code>
}
color = { brand, series, code, name, rgb:[r,g,b], enabled, lab:[L,a,b] }
```

---

## 四、API（后端 `app.py`）

| 方法 | 路由 | 参数 | 返回 | 说明 |
|------|------|------|------|------|
| GET | `/api/palette` | — | 原始嵌套 JSON（`PALETTE_RAW`） | 前端加载全部色卡用。 |
| GET | `/api/series` | `brand`(默认 Custom) | `{brand, series:[...]}` | 返回该品牌下系列列表。 |
| GET | `/api/bead_colors` | `brand`(默认 Custom)，可选 `series` | `{brand, series, colors:[{code,name,rgb,enabled}]}` | 兼容旧字段；传 `series` 时只返回该系列颜色。 |
| GET | `/api/brands` | — | `{brands:[...]}` | 保留旧端点，向后兼容。 |
| POST | `/api/generate` | 原参数 + 可选 `disabled_codes`(逗号分隔) | 原结果结构 | `disabled_codes` 缺省不过滤（行为与原版一致）；全禁用则报 `未找到可用色卡`。 |

> `disabled_codes` 说明：仅过滤本次生成使用的色卡；若为空或全禁用时无可⽤色，抛出中文错误，不崩溃。旧工程不传此字段，行为与旧版完全一致。

---

## 五、兼容策略

1. **旧工程（brand:Custom，无 series 字段）**：后端 `generate` 仅按 `brand` 取色，`series` 对后端透明；前端 `enterEditorFromProject` 与 `enterEditor` 统一用 `Palette.defaultSeries(model, brand)` 在缺省时回退 `"Default"`。已验证旧工程（仅 brand）可正常生成。
2. **旧版扁平数组色卡**：`Palette.validatePalette` 与 `test_engine.js` 的 `flattenPalette` 均能识别旧版 `[{brand,series,code,name,rgb}]` 并自动归并到 `brands` 结构。
3. **`rgbToLab` 公式**：与 `app.py` 后端同源（sRGB→linear→XYZ→LAB，D65 白点），前端展示/校验用。
4. **启用/禁用**：禁用态存于 `paletteModel.disabled`(前端 Set)，生成时通过 `disabled_codes` 下发后端；旧工程无禁用态，集合为空，不影响。

---

## 六、测试结果

| 套件 | 命令 / 环境 | 结果 |
|------|-------------|------|
| engine 内核 | `node test_engine.js` | **67/67 PASS** |
| view 内核 | `node test_view.js` | **19/19 PASS** |
| export 内核 | `node test_export.js` | **35/35 PASS** |
| **palette（新增）** | `node test_palette.js` | **46/46 PASS** |
| xlsx 导出 | `python test_xlsx_export.py` (venv: perler) | **2/2 PASS** |
| Stage 6 后端 API | `python test_stage6_api.py`（需起 Flask） | **10/10 PASS** |
| Stage 1 端点核验 | 临时 HTTP 脚本（palette/series/bead_colors/disabled_codes/旧契约） | **18/18 PASS** |

**自动化合计：179 项全 PASS**（Node 167 + Python 12）。
> 注：原始需求草案提到“181 项既有测试”，但仓库中实际存在且可运行的测试为上述 133 项既有 + 新增 46 项 = 179 项（无 `test_api.py` 文件）。所有测试绿。

---

## 七、已知问题 / 风险

1. **真实品牌色号缺失**：MARD/Artkal/Perler 为空系列占位，导入前「品牌」下拉会显示空系列（UI 已对空系列做隐藏/降级，但系列名仍列出）。真实色号数据源（官方色卡 PDF/CSV）需后续由用户提供后导入。
2. **单系列品牌隐藏系列选择**：Custom/Default、MARD/5mm 等仅一个系列时，前端 `#seriesField` 自动隐藏，不会让用户选择；多系列品牌（如未来某品牌有 S/5mm 两系列）会正常展示。
3. **禁用态不持久化**：`paletteModel.disabled` 为前端内存态，刷新页面后重置；导入的自定义色卡通过 `enabled:false` 落盘，但运行期手动禁用不写回文件（符合 Stage 1 范围，持久化可纳入 Stage 2/库存）。
4. **`disabled_codes` 为增强项**：需求未强制后端过滤，但已实现且向后兼容（缺省不过滤）；若后续不需要可移除。
5. **`rgbToLab` 浮点误差**：白 L=100.0000038…（因 `cbrt(1.0)` 浮点非严格 1.0），测试容差放宽至 `1e-3`，不影响任何实际用途。

---

## 八、Stage 2（库存）注意事项

1. **色卡数据已分层**：Stage 2 库存可复用 `model.brands[brand].series[s].colors[code]`，为每个颜色挂 `stock` 字段（数量/位置），无需改 Schema 主结构，建议在颜色对象内加 `stock` 或在独立 `stock.json` 以 `brand/series/code` 为键映射，避免污染色卡真值。
2. **导入链路复用**：`Palette.validatePalette` 已支持导入校验，Stage 2 库存导入可复用同一入口，仅在通过后追加库存字段。
3. **禁用即缺货语义**：Stage 2 可将 `enabled:false` 与“库存为 0”联动——缺货颜色自动进入 `disabled` 集合，生成时 `disabled_codes` 可直接复用。
4. **UI 入口预留**：色卡管理面板（`renderPaletteManage`）已渲染 code/name/rgb，Stage 2 可在每项追加“库存”输入列。
5. **后端数据落地**：Stage 2 若需服务端库存，建议在 `load_bead_cards` 之后合并 `stock.json`；保持 `BEAD_CARDS` 形状不变，避免影响 `generate_pattern` 及内核测试。
6. **勿破内核**：继续沿用内核不动原则；库存逻辑放在 `app.py` 组装层与前端，勿侵入 engine/view/export。

---

**状态：Stage 1 完成，已停止。未进入 Stage 2。**
