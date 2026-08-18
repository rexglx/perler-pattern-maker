# 开发日志（DEVELOPMENT_LOG）

> 范围：Stage 1 ~ Stage 5。每阶段均通过自动化测试（48 项断言全部 PASS）。

## Stage 1 — 项目框架 + 图片上传 + 原图预览
- **完成内容**：Flask 项目骨架；`/api/upload` 接收 JPG/JPEG/PNG/WEBP，返回原图宽高与宽高比；前端显示原图预览与尺寸信息；左侧参数区 + 右侧画布 + 底部统计三栏布局。
- **修改文件**：`app.py`、`templates/index.html`、`static/css/style.css`、`static/js/app.js`、`requirements.txt`、`start.bat`。
- **测试结果**：上传 1920×1080 返回 `width=1920,height=1080,aspect=1.778` ✓。
- **已知问题**：无。
- **下一阶段**：尺寸设置与像素化。

## Stage 2 — 设置尺寸 + 图片像素化 + 生成网格
- **完成内容**：模式 A（指定宽度按比例算高度）、模式 B（指定完整尺寸 + 保持比例/居中裁剪/拉伸）。图片按目标网格缩小并做颜色平均（LANCZOS 降采样），生成 W×H 个格子，每格 = 1 颗豆。上限 400×400 防极端值。
- **修改文件**：`app.py`（新增 `downscale_to_grid`、`get_grid_cells`）、`static/js/app.js`（尺寸联动）。
- **测试结果**：50×50=2500 格 ✓；透明图按 alpha<128 标记空白；超小 100×100 正常处理。
- **已知问题**：无。
- **下一阶段**：颜色量化与色数控制。

## Stage 3 — 颜色量化 + 颜色数量控制
- **完成内容**：在 **CIELAB 空间**做 K-Means 聚类（确定性种子，numpy 向量化）。提供 8/16/24/32/48/64 色，默认 32。有效色数 = min(申请色数, 有效格数, 色卡颜色数)，自动限制“64 色但只有 400 颗豆”这类无意义情况。
- **修改文件**：`app.py`（`quantize_lab`、生成主流程中的 k 上限逻辑）。
- **测试结果**：20×20 申请 64 色 → quantK=48（受 48 色卡限制）✓；超大图 6000×4000 生成耗时 1.3s，不卡死。
- **已知问题**：K-Means 结果依赖初始中心（已固定种子，结果可复现）；非全局最优，但对拼豆用途足够稳定。
- **下一阶段**：拼豆色卡与颜色匹配。

## Stage 4 — 拼豆色卡 + 颜色匹配 + 色号系统
- **完成内容**：`data/bead_colors.json` 内置 **Custom 通用色卡（48 色）**，结构含 `brand/code/name/rgb`，可扩展多品牌（同文件不同 brand 字段即可，前端 `/api/brands` 自动列出）。匹配默认 **CIELAB Delta E（CIE76）**；提供 **RGB 欧氏距离**快速模式。每个格子输出 `x,y,rgb,code,name,empty`。
- **修改文件**：`app.py`（色卡加载与 LAB 预计算缓存、`rgb_to_lab/lab_to_rgb`、`match_bead`、rgb 模式分支）、`data/bead_colors.json`、`data/symbols.json`。
- **测试结果**：lab/rgb 两种模式均返回合法色号且校验通过 ✓。
- **已知问题**：RGB 模式初版曾误走 LAB，已修正。
- **下一阶段**：图纸渲染与统计。

## Stage 5 — 拼豆图纸 + 网格 + 色号 + 图例 + 数量统计
- **完成内容**：前端 Canvas 渲染规则网格（每格=1 豆，细网格线，空白格浅灰标识）；三种显示模式（纯彩图 / 颜色+色号 / 符号图）；底部统计（总格数、有效拼豆、空白、使用颜色、量化 k）并内置 `有效+空白=总格数` 校验；图例按数量降序，含色样、色号、名称、数量、占比、符号（取自 `symbols.json`）。
- **修改文件**：`static/js/app.js`（`renderBoard/renderStats/renderLegend`）、`app.py`（生成结果附带 `validation` 与 `legend` 符号分配）。
- **测试结果**：48 项断言全 PASS，含透明图 `有效145+空白255=400` ✓、图例求和=有效拼豆 ✓。
- **已知问题**：无。
- **下一阶段（未执行）**：Stage 6 手工改色 / 画笔 / 撤销重做。

---
## 测试总览（自动化）
脚本：`../_test_imgs/test_api.py`（HTTP 级，覆盖 6 类场景：常规/超大/超小/透明/色数上限/完整裁剪）。
结果：**48/48 PASS**。运行方式见 STAGE5_HANDOFF.md。

## Stage 5.1 — 稳定性审计（在 Stage 6 之前完成）
- **完成内容**：
  1. 修复全透明图崩溃：`generate_pattern` 在 `bead_cells==[]` 的 else 分支补 `k=0`，避免 `int(k)` 抛 `UnboundLocalError`；现 100×100 全透明 → 20×20 → total=400 / beads=0 / empty=400 / usedColors=0 / quantK=0 / 校验通过。
  2. 图例新增 `ratioOfGrid`（count/total）与 `ratioOfBeads`（count/beads，UI 默认展示），保留原 `ratio` 兼容。
  3. 修正 `beads` 计算上移到图例循环前，消除「local variable 'beads' referenced before assignment」隐患。
- **修改文件**：`app.py`（仅 Stage 5.1 修复，主链路与 Stage 1~5 功能未回归）。
- **测试结果**：`test_api.py` 仍 48/48 PASS；新增 `test_stage6_api.py` 10/10 PASS（全透明图专项）。
- **已知问题**：无。
- **下一阶段**：Stage 6 手工编辑器。

## Stage 6 — 手工编辑器（选择/画笔/橡皮/撤销重做/批量替换/色卡面板）
- **完成内容**：
  - 新增 `static/js/engine.js`（纯编辑内核，浏览器/Node 同构）：`recompute` / `buildRecolor` / `buildErase` / `buildRefill` / `buildBatchReplace` / `applyChanges` / `newlyUsedCodes`。
  - `editorState` 作为单一数据源；Canvas/统计/图例/色卡全部读 `editorState.cells`，编辑不改量化、不重跑算法。
  - 单格选中（坐标反算 + X/Y/色号/名称/RGB/状态 + 选中边框）、色卡面板（来自 `/api/bead_colors`，搜索、按用量/色号排序、实时用量）。
  - 单格改色、画笔（拖拽=单步历史，rAF 节流）、橡皮（设 empty 非白色）、空白重填。
  - Undo/Redo（diff 历史、上限 100、Ctrl+Z/Y+按钮）、重新生成清空历史。
  - 已修改/未修改状态、查看原始切换（不破坏编辑）。
  - 批量替换色号（预警告、单步可撤销）、新颜色非阻塞警告、图例点击选画笔色、高亮同色。
  - 性能：100×100 拖拽增量重绘 + 松手整体重算。
- **修改文件**：新增 `engine.js` / `test_engine.js` / `test_stage6_api.py`；重写 `app.js`、改写 `templates/index.html`、追加 `static/css/style.css`、更新 `README.md`。
- **测试结果**：`test_engine.js` 67/67 PASS（7 场景 + 不变量）；`test_api.py` 48/48；`test_stage6_api.py` 10/10。
- **已知问题**：拖拽时网格线可能轻微闪烁（松手恢复）；quantK 编辑后保持生成阶段值（冻结语义）。
- **下一阶段（未执行）**：Stage 7 画布缩放/平移/坐标刻度；Stage 8 导出；Stage 9 工程保存。

## Stage 7 — 画布缩放/平移/坐标刻度
- **完成内容**：
  - 新增 `static/js/view.js`（UMD，浏览器/Node 同构）：`metrics`（基准格像素）、`clampScale`、`fitScale`（适应屏幕）、`screenToGrid` / `gridToScreen` / `visibleRange`。视图变换数学与 DOM 解耦，前端与 `test_view.js` 共用。
  - `editorState` 增加视图状态 `baseCell / viewScale / panX / panY`；进入编辑器默认「适应屏幕」。`renderBoard` 改用 **dpr + 画布变换**（translate RULER+pan、scale viewScale、clip 到棋盘）绘制，整张棋盘按比例缩放与平移，不再受固定 `cellPx` 限制。
  - **坐标刻度尺**：在画布顶部（列 X）/ 左侧（行 Y）绘制刻度，每 5 格小刻度、每 10 格长刻度并标注数字；选中格所在行列以高亮色标出。刻度尺只绘制可见范围（`visibleRange`），性能可控。
  - **缩放**：滚轮以光标为中心缩放（钳制 0.1×~32×）；顶部工具条 `− / 百分比 / ＋ / 适应 / 100%` 按钮。
  - **平移**：「平移」工具按住左键拖动，或任意工具下按住**鼠标中键**拖动；用 rAF 节流重绘。
  - 选中格高亮边框改在**屏幕空间**绘制（恒为 2px，任意缩放下清晰）；窗口 resize 自动重绘。
- **修改文件**：新增 `view.js` / `test_view.js`；改写 `app.js`（渲染/坐标反算/交互）、`templates/index.html`（缩放控件+平移工具+版本标签+引入 view.js）、`static/css/style.css`（viewport 改为 overflow:hidden、画布绝对填充、缩放控件样式）。
- **未改后端/引擎**：`app.py`、`engine.js` 未动，Stage 1~6 主链路与回归不受影响。
- **测试结果**：`test_view.js` **19/19 PASS**；回归 `test_api.py` 48/48、`test_stage6_api.py` 10/10、`test_engine.js` 67/67，合计 **144/144 PASS**。
- **已知问题**：极小视图下（effCell<8/10）色号/符号文字不绘制（阈值保护，符合预期）；拖拽画笔时增量重绘覆盖的格子会短暂丢失网格线（松手整体重绘恢复，继承自 Stage 6）；超大网格（如 400×400）每次平移整帧重绘 16 万格，低端机可能略卡，后续可加分层/脏矩形优化；无缩略图（minimap）。
- **下一阶段（未执行）**：Stage 8 导出（PNG/CSV/JSON/PDF）；Stage 9 工程保存；背景与亮度参数；分板；minimap。

## Stage 8 & 9 — 导出（PNG/CSV/JSON/PDF）+ 工程保存/打开
- **完成内容**：
  - 新增 `static/js/export.js`（UMD，浏览器 `Export` / Node `module.exports`）：`cellsToCSV`（含 UTF-8 BOM，列 `x,y,empty,code,name,r,g,b`）、`serializeProject`（工程 JSON）、`deserializeProject`（严格校验、坏数据抛中文错误）、`buildPDF`（最小可用单页 PDF，JPEG 经 `/DCTDecode` 内嵌，精确计算 xref）。纯函数与 DOM 解耦，前端与 `test_export.js` 共用。
  - **Stage 8 导出**：PNG（离屏高分辨率重绘，可选网格线/色号/图例，白底）、CSV、JSON、PDF（JPEG 内嵌，无需第三方库）。导出均基于「当前编辑态」。
  - **Stage 9 工程**：保存工程（= JSON 导出格式，下载 `perler_WxH.json`）；打开工程（FileReader → 校验 → `enterEditorFromProject` 重建 `editorState`，`synthResult` 合成 originalResult 使「查看原始」一致，重算并刷新面板）。
  - `app.js` 新增 `renderExportCanvas`/`drawExportLegend`/`exportPNG|CSV|JSON|PDF`/`saveProject`/`onProjectFile`/`enterEditorFromProject`/`synthResult` 及下载辅助；`bindEvents` 接入导出与工程按钮。
  - `templates/index.html`：编辑器组加「导出（Stage 8）」（每格像素选择 + 网格线/色号/图例勾选 + PNG/CSV/JSON/PDF 按钮）与「工程（Stage 9）」（保存/打开 + 隐藏 file input）面板；版本标签→Stage 1–9；引入 `export.js`。`style.css` 补导出/工程面板样式。
- **未改后端/引擎/视图**：`app.py`、`engine.js`、`view.js` 未动，Stage 1~7 主链路与回归不受影响。
- **测试结果**：`test_export.js` **35/35 PASS**；回归 `test_api.py` 48/48、`test_stage6_api.py` 10/10、`test_engine.js` 67/67、`test_view.js` 19/19，合计 **179/179 PASS**。
  - 注：一次回归中后端两套房件曾失败，定位为端口 5000 被一个**残留的基础 python 3.13.12 孤儿进程**占用（其写 `uploads/current.png` 被沙箱拒）；杀掉该进程、改用 perler venv 重启服务后恢复全绿。属环境问题，非代码回归。
- **已知问题**：PDF 图像为 JPEG 内嵌标准正向（个别阅读器异常可加负缩放翻转）；PNG/PDF 空白格以浅灰绘制（非透明）；超大网格 PDF 体积偏大（可下调每格像素）；跨品牌工程缺失色卡映射的格仅能渲染、不能被画笔选中替换；导出基于编辑态（「查看原始」下仍导出已编辑内容）。
- **下一阶段（未执行）**：背景与亮度/对比度/饱和度/锐度参数、分板（按拼豆板拆 A1/A2）、minimap、按坐标跳转至格、工程云端/本地持久化与多工程切换、PDF 多页分页、PNG 透明背景选项。

## 测试总览（全部自动化）
- `../_test_imgs/test_api.py`：**48/48 PASS**（Stage 1~5 回归）。
- `test_stage6_api.py`：**10/10 PASS**（全透明图专项）。
- `test_engine.js`：**67/67 PASS**（Stage 6 编辑器内核）。
- `test_view.js`：**19/19 PASS**（Stage 7 视图变换内核）。
- `test_export.js`：**35/35 PASS**（Stage 8/9 导出与工程内核）。
运行方式见 STAGE5_HANDOFF.md / STAGE6_HANDOFF.md / STAGE7_HANDOFF.md / STAGE8_9_HANDOFF.md。
