# V2_ROADMAP.md — Perler Pattern Maker V2.0 架构规划与开发路线图

> 配套 `V2_BASELINE.md`（当前冻结基准）。本文件定义 V2 架构、模块边界、8 个 Stage 的开发顺序、回归红线、风险与验收标准。
> 适用范围：V2.0 开发期。所有新增能力不得破坏 §5 回归红线与既有不变量。

---

## 1. 当前架构（梳理）

### 1.1 主数据流

```
图片 ──/api/upload──▶ uploads/current.png（全局单槽）
                              │
用户参数 + 全局图 ──/api/generate──▶ generate_pattern()
                                          │
                              downscale_to_grid (fit) → get_grid_cells (RGBA+alpha)
                                          │
                              quantize_lab (K-Means, LAB, seed=42)
                                          │
                              match_bead (LAB DeltaE CIE76 / RGB 距离)
                                          │
                              out_cells + stats + legend + validation ──JSON──▶ 前端
                                                                              │
                                                          enterEditor → editorState（单一数据源）
                                                                              │
                              ┌─────────────── 编辑 ───────────────┐
                              │ Engine.*（纯函数）+ history/redo  │
                              │ recompute() 重算 stats/legend       │
                              └─────────────────────────────────────┘
                                          │
                              ┌──── 导出 ────┐
                              │ PNG/CSV/JSON/PDF：浏览器（renderExportCanvas + Export.*）
                              │ XLSX：POST /api/export_xlsx → perler_xlsx_export（Python）
                              └──────────────┘
                                          │
                              工程：serializeProject → JSON 下载；打开 → deserialize → enterEditorFromProject
```

### 1.2 逻辑归属

| 位置 | 文件 | 职责 | 纯函数 / DOM 耦合 |
| --- | --- | --- | --- |
| Python 后端 | `app.py` | 色空间转换、K-Means 量化、匹配、网格生成、stats/legend/validation；5 个 API；XLSX 路由 | 后端纯逻辑 + Flask 路由 |
| Python 后端 | `perler_xlsx_export.py` | XLSX 彩色网格生成（按坐标落位） | **纯函数** |
| JS 纯内核 | `engine.js` | recompute / buildRecolor/Erase/Refill/BatchReplace / applyChanges / newlyUsedCodes | **纯函数，DOM 无关** |
| JS 纯内核 | `view.js` | metrics / clampScale / fitScale / screenToGrid / gridToScreen / visibleRange | **纯函数，DOM 无关** |
| JS 纯内核 | `export.js` | cellsToCSV / serializeProject / deserializeProject / buildPDF（返回二进制串） | **纯函数**（buildPDF 输出由浏览器转字节） |
| JS 耦合层 | `app.js` | 上传/生成编排、Canvas 渲染、统计/图例/色卡 DOM、事件绑定、导出编排、工程读写、缩放平移 | **DOM 强耦合**（最大文件 ~1107 行） |
| 模板/样式 | `index.html` / `style.css` | 结构 / 深色主题 | DOM |

### 1.3 共享状态

- **服务端全局文件**：`uploads/current.png`（`CURRENT_IMG`）—— 唯一的当前原图槽位；`generate_pattern` 读取它。无会话隔离（见 `V2_BASELINE §4-1`）。
- **服务端全局内存**：`BEAD_CARDS`（import 时预计算 LAB 的色卡）、`SYMBOLS`。
- **客户端全局**：`editorState`（单一数据源：cells/width/height/brand/colors/codeMap/symbols/history/redoStack/view*）；`app.js` 内还有 `currentResult`/`currentMode`/`hasImage`/`SYMBOLS_GLOBAL`/拖拽态/平移态等模块级变量。
- **未使用**：`STATE_FILE = uploads/state.json`（死代码）。

### 1.4 工程 JSON 数据结构（由 `Export.serializeProject` 产出，Stage 9 工程格式）

```json
{
  "app": "perler-pattern-maker",
  "version": 1,
  "exportedAt": "ISO8601",
  "width": 48, "height": 49,
  "brand": "Custom",
  "params": { "quantK": 32 },
  "stats": { "total": 2352, "beads": 2352, "empty": 0, "usedColors": 15, "quantK": 32 },
  "legend": [ { "code":"A18","name":"橙色","rgb":[240,130,30],"count":367,
               "ratio":15.6,"ratioOfGrid":15.6,"ratioOfBeads":15.6,"symbol":"●" } ],
  "cells": [
    { "x":0,"y":0,"empty":false,"code":"A18","name":"橙色","rgb":[240,130,30] },
    { "x":1,"y":0,"empty":true }
  ]
}
```
- 单元格顺序行优先；`empty=true` 无颜色字段。
- **不含原图像素**（已知缺口，见 `V2_BASELINE §4-4`）→ 打开后 `originalResult` 为合成，无法重优化。

### 1.5 色卡数据结构（`data/bead_colors.json`）

```json
[ { "brand":"Custom", "code":"A01", "name":"白色", "rgb":[245,245,240] }, ... ]
```
- 当前仅 `Custom` 一品牌，48 色，A01–A48。
- 后端 `load_bead_cards` 已按 `brand` 分组并预计算 LAB；`/api/brands`、`/api/bead_colors?brand=` 已支持多品牌 —— **多品牌扩展只需扩数据，无需改路由**。

### 1.6 导出依赖的数据

| 格式 | 数据来源 | 生成位置 |
| --- | --- | --- |
| PNG | `editorState.cells` + 选项(cellPx/gridLines/colorCodes/legend) | 浏览器 `renderExportCanvas` |
| CSV | `editorState.cells` + W/H | `Export.cellsToCSV`（纯） |
| JSON | `editorState` | `Export.serializeProject`（纯） |
| PDF | `renderExportCanvas` + `Export.buildPDF`（纯） | 浏览器 |
| XLSX | `editorState.cells` + `legend`（按 x,y 落位） | 服务端 `perler_xlsx_export` |

---

## 2. 关键审计发现：全局 `uploads/current.png` 架构问题

**现状**：`/api/upload` 把图写死到 `uploads/current.png`；`onGenerate` 不传图；`generate_pattern` 通过 `load_current_image()` 读该全局文件。

**多人 / 多标签页访问的后果**：
1. A 上传图 α → 写入 `current.png`；B 上传图 β → 覆盖同一文件。
2. A 点"生成"时，`generate_pattern` 读到的是 β（B 的图）→ A 拿到 B 的图纸。
3. 并发下 `threaded=True` 产生读写竞态，结果不可预测；无会话/锁隔离。
4. 即便单机，开两个标签页也会触发同样的串图。

**V2 处理建议（属 Stage 1 启动后的第一项代码动作，不在本审计范围）**：
- 方案甲（推荐）：`onGenerate` 每次携带图片（FormData 追加 file），`/api/generate` 优先用内联图、不再依赖全局文件。`/api/upload` 可保留用于"先预览后生成"体验，但 generate 必须自带图。
- 方案乙：图按会话/UUID 落临时文件，generate 带 session id。较重，仅在真多用户部署时需要。
- 至少：本地"单用户双标签"场景下，方案甲即可消除竞态。

---

## 3. V2 模块架构（A–I 模块边界）

设计原则：**保持四个纯内核（`engine.js`/`view.js`/`export.js`/`perler_xlsx_export.py`）不动**；`app.js` 只保留"编排 + DOM 绑定 + 画布渲染"，其余切块外移。不机械照搬清单，按现有代码决定。

| 能力（来信） | 推荐模块 | 文件 | 纯/DOM | 从 app.js 抽出的职责 |
| --- | --- | --- | --- | --- |
| A 色卡系统 | 色卡内核 | `static/js/palette.js`（新） | 纯+轻 DOM | `loadColors`/`renderPalette`/`pickBrushColor`/`setSelectedColor`/色卡搜索排序 |
| B 用户库存 | 库存内核 | `static/js/inventory.js`（新） | 纯（持久化 localStorage/projects/inventory.json） | 新增，零侵入 |
| C CIEDE2000 | 匹配算法 | `app.py` 新增 `match_bead_ciede2000` | 后端纯函数 | `match_mode="ciede2000"` 接入（参数已预留） |
| D 图像优化 | 预处理 | `app.py` 新增预处理函数 + 新参数/路由 | 后端（PIL） | 前端加参数面板 |
| E 自动方案推荐 | 推荐逻辑 | `app.py` 新增 `recommend_scheme`（或 `optimizer.js`） | 纯（输入已量化结果） | 前端加推荐面板 |
| F 自动分板 | 分板内核 | `static/js/splitter.js`（新） | 纯函数 | 新增，零侵入 |
| G 制作模式 | 分步 UI | `static/js/build-mode.js`（新） | DOM 耦合 | 新增，零侵入 |
| H 材料清单 | BOM | `static/js/material-list.js`（新） | 纯函数（legend+inventory→BOM） | 新增，零侵入 |
| I UI 产品化 | 外观重组 | `style.css` 重写 + `index.html` 重组 + 可选 `ui.js` | DOM | `app.js` 最终瘦身 |

**不在 V2 重写**：`engine.js`/`view.js`/`export.js`/`perler_xlsx_export.py`（已验证单一来源、测试齐全）。`app.py` 仅在 C/D/E 阶段按需**新增函数与路由**，不整体重写。

---

## 4. 版本规划（Stage 1–8）

> 每阶段都须保持 `V2_BASELINE §2` 的 181 测试全绿 + 不变量成立，方可进入下一阶段。

### Stage 1 — 色卡系统（A）
- **输入**：`data/bead_colors.json`（可扩多品牌）、既有的 `/api/brands`、`/api/bead_colors`。
- **输出**：`palette.js` + 多品牌/色卡管理 UI（搜索、排序、选色、可选"管理/新增色卡"）。
- **涉及文件**：新建 `palette.js`；改 `app.js`（抽离色卡逻辑）、`index.html`（色卡区）、`data/`（扩品牌）。
- **风险**：不得改 `/api/bead_colors` 契约；`legend.code` 引用须保持；不得碰 `engine.js`。
- **测试**：既有 181 绿 + 新增 `palette.js` 单测（搜索/排序/选色）。
- **与旧关系**：扩展，不改既有生成/匹配。

### Stage 2 — 我的拼豆 / 库存（B）
- **输入**：用户库存（手动录入或 BOM 导入）。
- **输出**：`inventory.js` + 持久化（localStorage 或 `projects/inventory.json`）+ 库存面板。
- **涉及文件**：新建 `inventory.js`；`index.html` 加面板。
- **风险**：持久化格式须 V2 内向后兼容；不影响生成链路。
- **测试**：`inventory.js` 纯逻辑单测（增删/扣减/序列化）。
- **与旧关系**：纯新增，零侵入。

### Stage 3 — 图像算法升级（C + D）
- **输入**：原图 + 参数（`match_mode=ciede2000`、亮度/对比度/背景移除/锐度）。
- **输出**：更准的色卡匹配 + 优化后预览。
- **涉及文件**：`app.py` 新增 `match_bead_ciede2000` 与预处理函数 + 新参数/路由；`index.html` 加参数面板；`app.js` 传参。
- **风险**：改动后端主链路（match_mode 已预留，但预处理为新增）；**必须回归 `test_api.py` 并新增算法单测**；**建议本阶段一并落地 §2 的"generate 自带图片"修复**以消除竞态。
- **测试**：后端 HTTP 测试（48+10）+ CIEDE2000 已知色对单测。
- **与旧关系**：扩展 `match_mode`；原 LAB/RGB 模式保留。

### Stage 4 — 自动方案推荐（E）
- **输入**：原图 + 库存 + 色卡。
- **输出**：推荐 `color_count` / 品牌子集 / 分板策略。
- **涉及文件**：后端 `recommend_scheme`（或 `optimizer.js`）；前端推荐面板。
- **风险**：推荐与量化耦合（需生成中间结果）；`quantK` 冻结语义受挑战，需重新定义。
- **测试**：推荐结果合理性断言 + 单测。
- **与旧关系**：增强，不改既有生成。

### Stage 5 — 自动分板（F）
- **输入**：W×H + 板尺寸（如 29×29）。
- **输出**：子板列表 + 装配图 + 每板色卡子集。
- **涉及文件**：新建 `splitter.js`（纯）；前端分板视图。
- **风险**：跨板颜色连续性；与 G 制作模式衔接。
- **测试**：`splitter.js` 单测（全覆盖/无重叠/边界）。
- **与旧关系**：纯新增。

### Stage 6 — 制作模式（G）
- **输入**：分板结果 + 用户进度。
- **输出**：分步制作引导 UI（当前板、坐标、勾选、进度）。
- **涉及文件**：新建 `build-mode.js`（DOM）；`index.html` 加制作区。
- **风险**：进度状态持久化（刷新不丢）。
- **测试**：交互/状态单测（jsdom 或等效）。
- **与旧关系**：纯新增。

### Stage 7 — UI 产品化 + 材料清单（H + I）
- **输入**：全部既有能力。
- **输出**：产品化界面 + BOM 材料清单（`material-list.js`）。
- **涉及文件**：`style.css` 重写、`index.html` 重组、新建 `material-list.js`、`app.js` 最终瘦身。
- **风险**：大改 UI 易回归；须保护 §5 功能红线。
- **测试**：回归 181 + 视觉/交互冒烟。
- **与旧关系**：重构外观，不动逻辑内核。

### Stage 8 — 全量测试与发布
- **输入**：Stage 1–7 全部。
- **输出**：统一测试编排脚本（一次跑 6 套）+ 发布。
- **涉及文件**：新增 `run_tests`（或 Makefile）；可选 CI。
- **风险**：集成回归。
- **测试**：全量 181 + 各阶段新增。
- **与旧关系**：汇总收口。

---

## 5. 回归红线（Regression Checklist）

V2 开发期间，以下能力**绝对不可破坏**（对应 `V2_BASELINE §1`）：

- [ ] 原图上传（JPG/PNG/WEBP，`/api/upload`）
- [ ] 网格生成（downscale + get_grid_cells，alpha<128 判空）
- [ ] LAB 匹配（`match_mode=lab`，CIE76 Delta E）—— CIEDE2000 为**新增模式**，原模式保留
- [ ] 透明区域 → 空白格（`empty` 标记）
- [ ] 编辑器：选择/画笔/橡皮/单格改色/空白重填
- [ ] Undo / Redo（history/redoStack，单拖=单步）
- [ ] 批量替换色号
- [ ] 同色高亮
- [ ] PNG 导出
- [ ] CSV 导出（UTF-8 BOM，列 x,y,empty,code,name,r,g,b）
- [ ] JSON 导出（工程格式）
- [ ] PDF 导出（单页，JPEG 内嵌）
- [ ] XLSX 导出（1:1 彩色网格 + 色卡图例页）
- [ ] 工程保存 / 打开（`serializeProject`/`deserializeProject` 往返 + 坏数据抛错）
- [ ] 不变量始终成立：
  - `cells.length == W * H`
  - `beads + empty == total`
  - `Σ legend.count == beads`
  - `usedColors == legend.length`
  - `validation.sum_check_pass == true`
- [ ] 测试全绿：181/181（Stage 8 后含新增）

破坏任一条 = 该次提交不达标，须回退或修复后再合入。

---

## 6. 风险点

1. **全局 `current.png` 竞态**（高）：见 §2；Stage 3 前建议先修。
2. **`app.js` 单体过大**（中）：切块外移需小步增量，避免一次重构引入回归。
3. **匹配/量化锁在后端**（中）：C/D/E 都需改 `app.py`；`match_mode` 已预留但预处理为新增面，须补算法单测。
4. **工程文件缺原图**（中）：阻塞 E（需原图重优化）与"打开后真·查看原始"；Stage 4 前需决定是否在工程里内嵌缩略原图。
5. **图例 symbol 非稳定映射**（低）：编辑后符号漂移，影响符号图/制作模式一致性；必要时改为按 code 稳定分配。
6. **导出语义歧义**（低）："查看原始"下导出已编辑内容；V2 须明确导出态口径。
7. **无 CI / 无统一测试入口**（中）：Stage 8 必须补 `run_tests` 编排，否则回归成本随阶段上升。
8. **XLSX 服务端、其余前端**（低）：不一致但可接受；若未来统一可迁到前端，但非必须。

---

## 7. 每阶段验收标准

| Stage | 准入 | 完成准出 |
| --- | --- | --- |
| 1 色卡 | 181 测试绿；纯内核未动 | palette.js 抽出；多品牌可选；181 绿 + palette 单测绿；`/api/bead_colors` 契约不变 |
| 2 库存 | Stage 1 绿 | inventory.js + 持久化；单测绿；生成链路 0 回归 |
| 3 算法 | Stage 2 绿 | CIEDE2000 模式 + 预处理；后端算法单测绿；48+10 HTTP 绿；**顺带消除 current.png 竞态** |
| 4 推荐 | Stage 3 绿 | recommend_scheme 单测绿；推荐可复现；既有生成 0 回归 |
| 5 分板 | Stage 4 绿 | splitter.js 单测绿（无重叠/全覆盖）；UI 可预览 |
| 6 制作 | Stage 5 绿 | build-mode.js 状态单测绿；进度可持久化 |
| 7 产品化+BOM | Stage 6 绿 | 181 回归绿 + 冒烟；material-list 单测绿；逻辑内核未改 |
| 8 发布 | Stage 7 绿 | 统一 `run_tests` 跑通全量（181+新增）；发布说明更新 |

---

## 8. 与现有约束的关系

- 本 Roadmap 不要求重写 `app.py` 或 `app.js`；仅 Stage 3 对 `app.py` 做**受控增量**，Stage 7 对 `app.js` 做**瘦身**（切块，非重写）。
- 四个纯内核（engine/view/export/xlsx）是 V2 的稳定基座，任何上层模块都通过其接口交互，禁止在 app.js 里重复实现 recompute/匹配/导出逻辑。
- 所有数据口径（不变量、CSV 列序、工程 JSON schema）为硬约束，新增字段须向后兼容旧工程文件。
