# STAGE6_HANDOFF.md
# 拼豆图纸生成器 —— Stage 5.1 + Stage 6 交接文档（供后续开发 / Codex 续做）

本文件说明 **Stage 5.1（稳定性审计）与 Stage 6（手工编辑器）** 已完成部分的架构、文件职责、数据结构、
关键算法、测试结果、已知问题与后续建议。**本阶段已停止于 Stage 6，未执行 Stage 7 及之后任何功能。**

---

## 0. 启动与测试（先跑通再改）

```bat
pip install -r requirements.txt
python app.py            # 或双击 start.bat
# 浏览器打开 http://127.0.0.1:5000
```

自动化测试（三套，全部需在服务运行后执行）：
```bat
# 后端 HTTP 级（原 Stage 1~5 用例，48 项断言）
cd <项目>/../_test_imgs && python test_api.py

# 后端 HTTP 级（Stage 6 专项：全透明图不崩溃）
cd <项目> && python test_stage6_api.py

# 编辑器内核（Node 端，纯逻辑，67 项断言）
cd <项目> && node test_engine.js
```
当前结果：
- `test_api.py`：**48/48 PASS**
- `test_stage6_api.py`：**10/10 PASS**（含全透明图 quantK=0）
- `test_engine.js`：**67/67 PASS**（7 个编辑场景 + 不变量校验）

---

## 1. Stage 5.1 稳定性审计（修改清单）

### 1.1 全透明图崩溃修复（app.py / generate_pattern）
- **根因**：当 `bead_cells == []`（整图透明、无任何有效格）时，`else` 分支只给 `labels/centers/centroid_rgb` 赋值，
  未给 `k` 赋值，而下游 `"quantK": int(k)` 会抛 `UnboundLocalError`，整次生成失败。
- **修复**：在 `else` 分支补 `k = 0`，保证 `quantK=0`、流程正常返回。
- **验收**：100×100 全透明 PNG → 20×20 → total=400, beads=0, empty=400, usedColors=0,
  quantK=0, validation.sum_check_pass=true, 无 error。对应 `test_stage6_api.py` 全部用例。

### 1.2 颜色占比双口径（app.py / 图例）
- 图例每项新增两个字段：
  - `ratioOfGrid` = count / total（占全部网格比例）
  - `ratioOfBeads` = count / beads（占有效拼豆比例，UI 默认展示）
- 保留原 `ratio` 字段（= ratioOfGrid）以兼容旧消费方。
- **注意点**：`beads` 须在图例循环前计算，否则会触发「local variable 'beads' referenced before assignment」
  （已在 Stage 6 实现时同步修正：将 `beads = total - empty_count` 上移到图例循环之前）。

### 1.3 不变量（全程保留）
- `cells.length == width × height`
- `beads + empty == total`
- `Σ legend.count == beads`
- `usedColors == legend.length`
- 每次重算后由 `Engine.recompute` 的 `validation.sum_check_pass` 校验，UI 实时显示。

---

## 2. Stage 6 手工编辑器 —— 架构

### 2.1 设计原则
- **editorState 为单一数据源**：Canvas / 统计 / 图例 / 导出全部读取 `editorState.cells`。
- **前端只做“匹配结果”的编辑**，绝不重新跑 K-Means 或重新匹配：改色 = 直接改写 `cell.rgb/code/name/empty`，
  然后本地重算统计。重计算仍在浏览器内完成（服务端不介入编辑），保证 100×100 流畅。
- **编辑逻辑与 DOM 解耦**：所有重算/编辑构造逻辑抽到 `static/js/engine.js`（纯函数，浏览器与 Node 同构），
  前端与测试共用同一份代码，杜绝逻辑漂移。

### 2.2 文件职责

| 文件 | 职责 | 是否改动 |
| --- | --- | --- |
| `app.py` | 后端：尺寸/量化/匹配/网格/校验。**Stage 6 仅做 Stage 5.1 修复，未改主链路。** | 仅 5.1 修复 |
| `static/js/engine.js` | **新增**。纯编辑内核：recompute / buildRecolor / buildErase / buildRefill / buildBatchReplace / applyChanges / newlyUsedCodes。 | 新增 |
| `static/js/app.js` | 前端：上传/生成/编辑器全部交互（editorState、画笔、撤销重做、批量替换、色卡面板等）。 | 重写 |
| `templates/index.html` | 新增「5. 手工编辑」区：工具栏、当前颜色、高亮/查看原始、批量替换、选中信息、色卡面板。 | 改写 |
| `static/css/style.css` | 新增编辑器样式（工具栏、色卡网格、批量替换、警告横幅等）。 | 追加 |
| `test_engine.js` | **新增**。Stage 6 编辑器内核 Node 测试（7 场景 + 不变量）。 | 新增 |
| `test_stage6_api.py` | **新增**。Stage 6 后端专项（全透明图）。 | 新增 |

---

## 3. editorState 数据结构

```js
editorState = {
  originalResult,        // 生成时的原始快照（只读，供「查看原始」）
  cells,                 // 可变 cells（编辑在此发生），顺序行优先
  width, height, brand,
  colors,                // [{code,name,rgb}] 来自 /api/bead_colors
  codeMap,               // {code: {code,name,rgb}} 供反查
  symbols,               // 符号池（来自 /api/symbols）
  selectedColor,         // 当前画笔/选中颜色 code
  tool,                  // 'select' | 'brush' | 'eraser'
  history,               // [{changes:[{index,before,after}]}] 撤销栈
  redoStack,             // 重做栈
  dirty,                 // history.length > 0
  selectedIndex,         // 选中格索引（选择工具）
  highlightOn,           // 高亮同色
  viewOriginal,          // 查看原始（不破坏编辑）
  quantK,                // 冻结的量化色数（生成阶段值）
  stats, legend, usage, validation  // 当前（已编辑）结果缓存
}
```

单元格结构（与后端一致）：
```js
{ x, y, empty:false, rgb:[r,g,b], code:"A09", name:"浅肤色" }   // 有效拼豆
{ x, y, empty:true }                                            // 空白（不放豆）
```

---

## 4. Undo / Redo 结构

- **一条历史记录 = 一次“操作”** = `{changes:[{index, before, after}]}`。
- `before` / `after` 是单元格的深拷贝快照（由 `Engine.cloneCell` 生成）。
- **一次拖拽画笔 = 一条历史**：拖拽期间用 `dragChanges`（Map，键为 index）累积——
  某格**首次**被触碰时记录 `before`，**最后一次**触碰记录 `after`（中途重复触碰只更新 `after`），
  松手时对 Map 做一次 `commit`，保证「一拖 = 一步可撤销」。
- `commit(changes)`：`applyChanges(cells, changes, "after")` → 入 history → 清空 redoStack →
  置 `dirty=true` → `recomputeAll()` → 渲染。上限 100 步（超出 shift 最旧）。
- `undo()`：弹出 history 末项 → `applyChanges(cells, changes, "before")` → 入 redoStack → 重算渲染。
- `redo()`：弹出 redoStack 末项 → `applyChanges(cells, changes, "after")` → 入 history → 重算渲染。
- 快捷键：`Ctrl+Z` 撤销，`Ctrl+Y` / `Ctrl+Shift+Z` 重做。
- 重新生成：进入 `enterEditor` 重建 editorState，history/redoStack/dirty 全部清空。
- 「查看原始」开启时禁用撤销/重做按钮（避免对隐藏编辑误操作）。

---

## 5. Canvas 坐标反算

```js
const rect = canvas.getBoundingClientRect();
const sx = canvas.width / rect.width, sy = canvas.height / rect.height;  // 兼容 CSS 缩放
const cx = (e.clientX - rect.left) * sx, cy = (e.clientY - rect.top) * sy;
const gx = Math.floor(cx / cellPx), gy = Math.floor(cy / cellPx);
index = gy * width + gx;   // 行优先
```
`cellPx = max(2, floor(680 / max(W,H)))`，画布像素尺寸 = `W*cellPx × H*cellPx`。

性能策略（100×100 / 10,000 格）：
- 拖拽期间用 `requestAnimationFrame` 节流，仅增量重绘被触碰的格子（不整图重绘），松手后再整体重绘 + 重算。
- 统计/图例重算只在「一次操作完成」（鼠标松开）后触发，避免每格 mousemove 都全量计算。

---

## 6. 统计重算逻辑

`Engine.recompute(cells, width, height, codeMap, symbols, quantK)`：
1. 遍历 cells 累加 `beads`（非空）/ `empty`，构建 `usage`（code→count）。
2. 生成 `legend`：每项含 `count / ratio / ratioOfGrid / ratioOfBeads`，按 `count` 降序，
   按排名分配 `symbol`。
3. `quantK` 透传（冻结，不参与重算）。
4. 返回 `validation.sum_check_pass = (beads+empty==total) && (Σlegend==beads)`。

前端 `recomputeAll()` 把结果写入 `editorState.stats/legend/usage/validation` 后统一重渲染
（统计区、图例区、画布、色卡用量）。

### 单格改色 / 橡皮 / 画笔 / 批量替换
- **单格改色**：选择工具下点格子选中 → 点色卡 → `Engine.buildRecolor` → `commit`。不改量化、不重跑算法。
- **橡皮**：`Engine.buildErase`（设 `empty=true`，非白色覆盖）。
- **画笔**：拖拽对触碰格 `buildRecolor` 到 `selectedColor`。
- **空白重填**：空格拉画笔/选择改色 → `buildRefill`（empty=false + 赋色），beads+1、empty-1。
- **批量替换**：`buildBatchReplace(fromCode→toEntry)`，`window.confirm` 预警告「将替换 N 颗拼豆」，
  作为一条可撤销操作提交。原色号计数归零后自动移出图例。
- **新颜色警告**：`Engine.newlyUsedCodes` 对比编辑前后 usage，若引入未使用过的新色号，
  弹出非阻塞横幅提示（不阻断操作）。

---

## 7. UI 交互要点

- 工具栏（克制）：选择 | 画笔 | 橡皮；撤销 | 重做；当前颜色框；高亮同色；查看原始；批量替换。
- 色卡面板：来自 `/api/bead_colors?brand=`（无写死颜色），支持「色号/名称」搜索、按使用量/按色号排序，
  每项显示实时用量（如「132 颗」「0 颗」），点击即选为当前颜色；选择工具下点色卡直接改选中格。
- 图例点击：选为画笔色（单击优先，不做改格）。
- 选中格信息：X/Y、色号、名称、RGB、状态（有效拼豆 / 空白）。
- 高亮同色：非选中色号的格子以灰阶淡化。
- 查看原始：切换展示 `originalResult`，编辑内容保留，关闭后恢复。

### 本阶段明确未做（按需求）
PDF/PNG/CSV 导出、工程保存/打开、分板、亮度/饱和度调节、背景 AI 处理 —— 均在 Stage 7~10。

---

## 8. 测试结果

| 套件 | 范围 | 结果 |
| --- | --- | --- |
| `test_api.py` | Stage 1~5 后端回归（常规/超大/超小/透明/色数上限/完整裁剪） | **48/48 PASS** |
| `test_stage6_api.py` | 全透明图生成不崩溃、quantK=0、校验通过 | **10/10 PASS** |
| `test_engine.js` | 单格改色、→空白、空白→拼豆、批量替换、撤销、重做、连续画笔单拖撤销 + 不变量 | **67/67 PASS** |

### 覆盖的 8 项 Stage 6 验收
- Test1 单格 A01→A02 数量联动 ✓
- Test2 单格→空白 beads-1 ✓
- Test3 空白→A01 beads+1 ✓
- Test4 批量替换 ✓
- Test5 撤销 ✓
- Test6 重做 ✓
- Test7 连续画笔一次拖拽 = 单步撤销，全部还原 ✓
- Test8 全透明 PNG 不崩溃 quantK=0 ✓

---

## 9. 已知问题 / 边界

- **拖拽时网格线轻微闪烁**：增量重绘只填充格内，可能短暂遮盖网格线；松手整体重绘后恢复。属视觉细节，不影响数据。
- **符号按排名分配**：每次重算按数量降序重新分配符号；中途新引入的颜色按其新排名取符号，可能与稳定映射不同（可接受）。
- **quantK 冻结**：编辑后 `quantK` 仍显示生成阶段值，不代表当前色卡铺开情况（符合「量化色数」语义）。
- **查看原始下禁用撤销/重做**：防止对隐藏编辑误操作（设计取舍）。
- Node 测试依赖 `engine.js` 的 UMD 导出；浏览器侧通过 `<script>` 全局 `Engine` 使用。

---

## 10. Stage 7 后续建议（供 Codex）

- **画布交互（Stage 7）**：滚轮缩放、拖拽平移、适应屏幕/100%、坐标刻度（每 5/10 格粗线）。
  建议新增 `viewScale / panX / panY`，`renderBoard` 叠加坐标层（独立 canvas/overlay），坐标反算需再除以 viewScale。
- **导出（Stage 8）**：PNG（离屏高分辨率重绘含网格/色号/坐标/图例）、CSV（图例即数据）、JSON 工程、PDF（A4/A3 分页）。
  可纯前端做 PNG/CSV；JSON 工程与 PDF 建议后端或 jsPDF。
- **工程保存/打开（Stage 9）**：序列化 `editorState`（原图引用 + cells + 色卡 + params + 历史可省略）为 `projects/xxx.json`。
- **背景/参数（额外）**：背景保留/透明/纯色、亮度/对比度/饱和度/锐度、分板（按拼豆板尺寸拆 A1/A2）。
- **回归红线**：任何新增功能都不得破坏 §1.3 四条不变量；改后端先重跑 `test_api.py` + `test_stage6_api.py`，改前端先重跑 `test_engine.js`。
