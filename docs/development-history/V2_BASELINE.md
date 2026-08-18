# V2_BASELINE.md — V2.0 开始前基准状态

> 本文件记录 Perler Pattern Maker 进入 V2.0 开发前的**冻结基准**：当前功能、测试结果、文件结构、已知问题。
> 作用：任何 V2 改动之后，都能对照本文件确认"旧能力是否被破坏"。
> 审计阶段（本任务）仅做分析/规划/文档，**未改动任何代码**。

---

## 1. 当前版本功能（已具备，2026-08-18 基准）

| # | 能力 | 现状核实 |
| --- | --- | --- |
| 1 | 上传 JPG / PNG / WEBP | `/api/upload`，前端 `accept="image/jpeg,image/png,image/webp,image/jpg"`（index.html） |
| 2 | 图片转拼豆网格 | `app.py downscale_to_grid` + `get_grid_cells`，每格 = 1 颗 |
| 3 | 指定宽度 / 完整尺寸 | `size_mode=width\|full`，宽度上限 400（`app.py` line 245） |
| 4 | keep / crop / stretch | `fit` 参数三模式（app.py 135-157） |
| 5 | LAB / RGB 色差匹配 | `match_mode=lab\|rgb`；LAB 用 CIE76 Delta E（`match_bead` app.py 213-217） |
| 6 | K-Means 颜色量化 | `quantize_lab`，LAB 空间，种子固定 42（app.py 180-206） |
| 7 | 内置 Custom 48 色色卡 | `data/bead_colors.json`，单品牌，A01–A48 |
| 8 | 纯彩图 / 色号图 / 符号图 | `currentMode=color\|code\|symbol`（app.js drawCellAt 397-407） |
| 9 | 拼豆数量统计 | `Engine.recompute` → stats（engine.js 52-106） |
| 10 | 图例 | 按数量降序，含色样/色号/名称/数量/占比/符号 |
| 11 | 单格改色 | `Engine.buildRecolor` + `commit` |
| 12 | 画笔 | 拖拽连续上色，`dragChanges` 合并为单步历史（app.js 668-688） |
| 13 | 橡皮 | `Engine.buildErase`（设 empty） |
| 14 | 平移缩放 | `view.js` + `zoomBy`/`fitToScreen`（app.js 715-759） |
| 15 | 撤销 / 重做 | `history`/`redoStack`，上限 100（engine 提交在 app.js 544-583） |
| 16 | 批量替换颜色 | `Engine.buildBatchReplace`（engine.js 147-167） |
| 17 | 同色高亮 | `editorState.highlightOn`（drawCellAt 382-393） |
| 18 | PNG / CSV / JSON / PDF / XLSX 导出 | PNG/CSV/JSON/PDF 前端（export.js + app.js）；XLSX 服务端（perler_xlsx_export.py + `/api/export_xlsx`） |
| 19 | 保存 / 打开工程 | `Export.serializeProject` / `deserializeProject` + `enterEditorFromProject` |
| 20 | 自动化测试 | 6 套，共 181 断言（见 §2） |

---

## 2. 当前测试结果（2026-08-18 实跑）

| 套件 | 运行方式 | 范围 | 结果 |
| --- | --- | --- | --- |
| `test_api.py` | 服务运行 + requests | Stage 1–5 后端回归（常规/超大/超小/透明/色数上限/完整裁剪） | **48 / 48 PASS** |
| `test_stage6_api.py` | 服务运行 | 全透明图专项（quantK=0、不崩溃） | **10 / 10 PASS** |
| `test_engine.js` | `node` | 编辑器内核（改色/空白/批量/撤销/重做/连续画笔 + 不变量） | **67 / 67 PASS** |
| `test_view.js` | `node` | 视图变换（metrics/clamp/fit/screen↔grid/visibleRange） | **19 / 19 PASS** |
| `test_export.js` | `node` | CSV/序列化往返/坏数据抛错/PDF 结构 | **35 / 35 PASS** |
| `test_xlsx_export.py` | `python`（openpyxl） | XLSX 模块（2×2 + 真实示例） | **2 / 2 PASS** |
| **合计** | | | **181 / 181 PASS** |

运行入口分散：HTTP 级需先 `python app.py` 起服务；Node 级直接 `node test_*.js`；XLSX 用 `python test_xlsx_export.py`。**无统一测试编排脚本 / 无 CI。**

---

## 3. 当前文件结构

```
PerlerPatternMaker/
├─ app.py                      # 后端 Flask：色空间/量化/匹配/网格/校验 + XLSX 路由（~463 行）
├─ perler_xlsx_export.py       # XLSX 独立模块（纯函数，openpyxl）~155 行
├─ templates/index.html        # 页面结构（参数区/画布/统计图例/编辑/导出/工程面板）
├─ static/
│  ├─ css/style.css            # 深色主题，三栏布局 + 编辑/导出/工程样式
│  └─ js/
│     ├─ engine.js             # 纯函数编辑内核（recompute/build*/applyChanges）~203 行
│     ├─ view.js               # 纯函数视图变换（metrics/clamp/fit/screenToGrid）~77 行
│     ├─ export.js             # 纯函数导出（cellsToCSV/serialize/deserialize/buildPDF）~159 行
│     └─ app.js                # 前端主逻辑（上传/生成/编辑器/渲染/导出/工程/缩放平移）~1107 行  ← 最大文件
├─ data/
│  ├─ bead_colors.json         # 内置色卡，Custom 48 色（A01–A48）
│  └─ symbols.json             # 50 个符号池
├─ examples/                   # 牛头示例：cow_48x49.{png,csv,json,xlsx}
├─ uploads/                    # 运行期：current.png（全局当前图）※ 见 §4-1
├─ exports/ projects/          # 运行期输出目录
├─ test_api.py                 # 位于 ../_test_imgs（HTTP 级，48 项）
├─ test_stage6_api.py          # 后端专项（10 项）
├─ test_engine.js test_view.js test_export.js test_xlsx_export.py
├─ start.bat                   # Windows 双击启动
├─ requirements.txt            # Flask/Pillow/numpy/openpyxl
├─ README.md                   # 产品化首页
├─ DEVELOPMENT_LOG.md          # Stage 1–9 开发记录
├─ STAGE5/6/7/8_9_HANDOFF.md   # 各阶段交接文档
└─ V2_ROADMAP.md V2_BASELINE.md # 本审计产物
```

**纯内核（单一来源、测试齐全、V2 应保持不动）**：`engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py`。
**耦合热点**：`app.js`（DOM 渲染 + 事件绑定 + 画布绘制 + 导出编排 + 工程读写 + 缩放平移 全部在此）。

---

## 4. 当前已知问题（含本审计新发现）

编号按严重度。

1. **【高】全局 `uploads/current.png` 单槽，无会话隔离。**
   `app.py` line 24 定义 `CURRENT_IMG = uploads/current.png`；`generate_pattern`（line 225）通过 `load_current_image()` 读取这一个全局文件；`onGenerate`（app.js 216-235）**不携带图片**，完全依赖先前上传写下的 `current.png`。
   - 影响：本地开两个标签页、或多用户并发访问时，上传互相覆盖，后上传者的图会被先到者的 `generate` 误用 → 串图 / 竞态。Flask `threaded=True` 下非线程安全。
   - 这是进入 V2（即使是"本地优先"）前最该处理的正确性债。

2. **【低】`STATE_FILE = uploads/state.json`（app.py line 25）已定义但从未使用**（死代码）。

3. **【中】`app.js` 单体过大（~1107 行）**，纯逻辑、DOM 渲染、事件、画布、导出、工程、缩放平移全混一处；模块级全局变量（`currentResult`/`editorState`/拖拽态/平移态）无命名空间封装。

4. **【中】工程文件不含原图。**
   `Export.serializeProject`（export.js 28-49）只序列化 cells/stats/legend，无像素数据。打开工程时 `synthResult`（app.js 1057-1066）**合成** `originalResult`，因此"查看原始"在打开工程后是假的；且无法基于原图"重新优化 / 再生成" —— 这会直接阻塞 V2 的"自动方案推荐"（E，需原图）。

5. **【低】图例 symbol 不稳定。** 每次 `recompute` 按数量降序重新分配符号（app.py 316 / engine.js 82-84）；编辑后符号可能漂移，符号图与图例口径不一致。

6. **【低】导出语义取舍。** "查看原始"开启时仍导出已编辑内容（app.js 883 注释明确）；V2 需明确"导出的是哪一态"。

7. **【低】XLSX 服务端生成，其余四种前端生成** —— 不一致但可接受；XLSX 依赖 `openpyxl`（已在 requirements）。

8. **【低】`app.py` 中段 `import perler_xlsx_export`（line 440）写在函数区而非顶部 import 区**，风格略乱（非缺陷）。

9. **【已知】超大网格（400×400）平移/整帧重绘未优化**（handoff 已记：缺 minimap / 脏矩形分层）。

10. **【中】无 CI / 无统一测试入口。** HTTP 测试需手动起服务；V2 应补 `run_tests` 编排。

---

## 5. V2 开始前基准状态（冻结点）

- **代码基线**：commit `2086d87`（「docs: refresh README with clearer product story」）为本次审计起点 HEAD；功能上 = Stage 1–9 + XLSX 2.0 模块。
- **测试基线**：181 / 181 全 PASS（见 §2）。
- **约束**：本审计阶段（用户明确要求）**禁止修改产品功能 / 重写 app.py / 重构 app.js / 改 UI / 改算法 / 加色卡 / 加新功能**；仅产出本文档与 `V2_ROADMAP.md`。
- **下一步动作边界**：V2 Stage 1 启动后，第一项工程动作建议即为"生成携带图片、解除对全局 current.png 的依赖"（§4-1），属代码改动，不在本审计范围内。
