# STAGE7_HANDOFF.md
# 拼豆图纸生成器 —— Stage 7 交接文档（画布缩放 / 平移 / 坐标刻度）

本文件说明 **Stage 7（画布缩放、平移、坐标刻度）** 的架构、文件职责、视图模型、坐标反算、交互、
测试结果、已知问题与后续建议。**本阶段已停止于 Stage 7，未执行 Stage 8 及之后任何功能。**

---

## 0. 启动与测试

```bat
pip install -r requirements.txt
python app.py            # 或双击 start.bat
# 浏览器打开 http://127.0.0.1:5000
```

自动化测试（需在服务运行后执行 HTTP 级；Node 级无需服务）：
```bat
# 后端 HTTP 级（Stage 1~5 回归，48 项）
cd <项目>/../_test_imgs && python test_api.py

# 后端 HTTP 级（全透明图专项，10 项）
cd <项目> && python test_stage6_api.py

# 编辑器内核（Node，67 项）
cd <项目> && node test_engine.js

# 视图变换内核（Node，19 项，Stage 7 新增）
cd <项目> && node test_view.js
```
当前结果：
- `test_api.py`：**48/48 PASS**
- `test_stage6_api.py`：**10/10 PASS**
- `test_engine.js`：**67/67 PASS**
- `test_view.js`：**19/19 PASS**（合计 **144/144 PASS**）

---

## 1. 为什么新增 view.js（而非全堆在 app.js）

Stage 6 的坐标反算（`canvasToGrid`）与渲染都内联在 `app.js`，且依赖全局 `cellPx`。Stage 7 引入
缩放/平移后，坐标变换变复杂（含 `viewScale` / `panX` / `panY` / 刻度尺偏移 `RULER`）。沿用 engine.js 的
「逻辑与 DOM 解耦」原则，把纯数学抽到 `view.js`（UMD，浏览器全局 `View` / Node `module.exports`），
前端与 `test_view.js` 共用同一份代码，杜绝漂移。

---

## 2. 视图模型

`editorState` 新增四个字段（不纳入历史/撤销）：

```js
editorState.baseCell;   // 基准格像素：metrics(W,H)=max(2, floor(680/max(W,H)))
editorState.viewScale;  // 缩放倍率（钳制 0.1 ~ 32），1 = 100% 基准视图
editorState.panX;       // 棋盘左上角相对“刻度尺右下角原点”的平移（CSS px）
editorState.panY;
```

派生量：
- `effCell = baseCell * viewScale`（屏幕上每格像素尺寸）。
- 棋盘某格 (gx,gy) 的**屏幕左上角**坐标：`sx = RULER + panX + gx*effCell`，`sy = RULER + panY + gy*effCell`。
- `RULER = 24`（CSS px，刻度尺宽度，见 `View.RULER`）。

进入编辑器（`enterEditor`）时：先算 `baseCell`，再调 `fitToScreen()` 把 `viewScale/panX/panY`
设为「整张棋盘恰好放入视口」并居中。

---

## 3. 坐标反算（核心公式）

屏幕（相对 canvas 左上角，CSS px）→ 网格：

```
bx = cssX - RULER - panX
by = cssY - RULER - panY
gx = floor(bx / effCell)
gy = floor(by / effCell)
```
落在刻度尺区域（bx<0 或 by<0）或棋盘外（gx/gy 越界）返回 `null`。实现见 `View.screenToGrid`，
前端 `canvasToGrid(e)` 调它并返回 `index`（命中）或 `null`（不命中，避免刻度尺上误触编辑）。

---

## 4. 渲染管线（renderBoard）

```
1. 取视口 CSS 尺寸 (cssW,cssH)，按 devicePixelRatio 设置 canvas 内部分辨率
   canvas.width = round(cssW*dpr); canvas.height = round(cssH*dpr)
2. ctx.setTransform(dpr,0,0,dpr,0,0)  —— 之后全部用 CSS px 作图
3. clearRect 整张；在 (RULER+panX, RULER+panY, W*effCell, H*effCell) 填白底
4. ctx.save(); translate(RULER+panX, RULER+panY); scale(viewScale); clip(0,0,W*baseCell,H*baseCell)
   —— 此后 drawCellAt 用 baseCell 几何作图，缩放/平移由变换统一处理
   4a. 遍历 cells 调 drawCellAt（填充 + 色号/符号文字，文字阈值按 effCell 判断）
   4b. 网格线：lineWidth = 1/viewScale（保证屏幕 1px），批量 stroke
5. ctx.restore()
6. 选中格高亮边框：用 View.gridToScreen 算屏幕坐标，lineWidth=2 画（屏幕空间，恒清晰）
7. drawRulers：屏幕空间画顶部/左侧刻度尺
8. 更新 gridInfo / zoomLabel
```

> 注：`drawCellAt(ctx, cell, index)` 已移除 `withBorder` 参数与选中边框逻辑；选中边框统一在第 6 步
> 屏幕空间绘制。画笔拖拽的增量重绘（`scheduleDragPaint`）同样需先重设变换再画（见 `app.js`）。

### 坐标刻度尺（drawRulers）
- 顶部条（y∈[0,RULER]）画列 X；左侧条（x∈[0,RULER]）画行 Y；角落填深一档灰。
- 仅遍历 `View.visibleRange(...)` 返回的可见列/行：
  - `gx % 10 == 0` → 长刻度 + 标注数字（旋转 -90° 标在左侧）。
  - `gx % 5 == 0` → 中刻度。
  - 否则 → 短刻度。
- 若选中格存在且非「查看原始」，则其所在行/列刻度染高亮色（与主题 `--accent` 一致）。

---

## 5. 交互

| 操作 | 触发 | 实现 |
| --- | --- | --- |
| 放大 | 工具条 `＋` / 滚轮上 | `zoomBy(1.25)` / `zoomBy(1.15)` |
| 缩小 | 工具条 `−` / 滚轮下 | `zoomBy(1/1.25)` / `zoomBy(1/1.15)` |
| 以光标为中心缩放 | 滚轮 | `onWheel` 先算光标下棋盘点 (bx,by)，缩放后反解 pan 使该点屏幕位置不变 |
| 适应屏幕 | 工具条 `适应` | `fitToScreen()` |
| 100% 基准视图 | 工具条 `100%` | `viewScale=1; renderBoard()` |
| 平移 | 选「平移」工具后左键拖 / 任意工具下**鼠标中键**拖 | `onCanvasMouseDown` 置 `isPanning`，`onCanvasMouseMove` 增量更新 pan，`schedulePanRender`(rAF 节流) 重绘 |
| 窗口缩放 | resize | `window resize → renderBoard()` |

- 缩放钳制：`View.clampScale` 限制 `viewScale ∈ [0.1, 32]`。
- 平移与画笔/橡皮/选择拖拽互斥：平移走独立 `isPanning` 标志与 `panStart`，不污染 `dragChanges`。
- 「查看原始」开启时禁止平移与编辑（与 Stage 6 一致，避免对隐藏编辑误操作）。

---

## 6. 文件职责

| 文件 | 职责 | 本阶段 |
| --- | --- | --- |
| `app.py` | 后端 | **未改** |
| `static/js/engine.js` | 编辑器内核 | **未改** |
| `static/js/view.js` | **新增**。视图变换纯函数（metrics/clampScale/fitScale/screenToGrid/gridToScreen/visibleRange） | 新增 |
| `static/js/app.js` | 前端交互；`renderBoard`/`drawCellAt`/`canvasToGrid` 重写；新增缩放/平移/刻度尺逻辑 | 改写 |
| `templates/index.html` | 工具条加缩放控件（−/百分比/＋/适应/100%）、编辑器加「平移」工具、版本标签→Stage 1–7、引入 view.js | 改写 |
| `static/css/style.css` | viewport 改 `overflow:hidden`，`#board` 绝对填充；新增缩放控件/刻度尺样式 | 改写 |
| `test_view.js` | **新增**。view.js Node 测试（19 项） | 新增 |

---

## 7. 测试结果

| 套件 | 范围 | 结果 |
| --- | --- | --- |
| `test_api.py` | Stage 1~5 后端回归 | **48/48 PASS** |
| `test_stage6_api.py` | 全透明图不崩溃、quantK=0 | **10/10 PASS** |
| `test_engine.js` | 单格改色/橡皮/重填/批量/撤销/重做/连续画笔单拖撤销 + 不变量 | **67/67 PASS** |
| `test_view.js` | metrics/fitScale/clampScale/screenToGrid↔gridToScreen 往返/越界/visibleRange | **19/19 PASS** |

### 覆盖的 Stage 7 关键路径
- 缩放后 `screenToGrid↔gridToScreen` 往返一致（含平移偏移）。
- 光标落在刻度尺区域 / 棋盘外 → 返回 null（不误触编辑）。
- `fitScale` 保证整张棋盘不溢出视口且落在钳制范围内。
- 平移改变屏幕坐标（`gridToScreen` 随 pan 偏移）。

---

## 8. 已知问题 / 边界
- **极小视图文字省略**：`effCell < 8`（符号）或 `< 10`（色号）时不绘制文字，仅色块；符合预期。
- **拖拽画笔网格线闪烁**：增量重绘仅填充被触碰格，会短暂遮盖网格线，松手整体重绘后恢复（继承自 Stage 6）。
- **超大网格整帧重绘**：400×400 平移时每帧重绘 16 万格，低端机可能略卡；后续可引入分层离屏 canvas + 脏矩形。
- **无缩略图（minimap）**：大图定位仍靠刻度尺；如需快速跳转可加 minimap。
- **坐标尺为屏幕空间绘制**：缩放极端时刻度密集处标签可能重叠（每 10 格才标数字，已缓解）。

---

## 9. Stage 8 后续建议（供 Codex）
- **导出（Stage 8）**：PNG（离屏高分辨率重绘含网格/色号/坐标/图例）、CSV（图例即数据）、JSON 工程、PDF（A4/A3 分页）；PNG/CSV 可纯前端，JSON/PDF 建议 jsPDF 或后端。
- **工程保存/打开（Stage 9）**：序列化 `editorState`（原图引用 + cells + 色卡 + params）为 `projects/xxx.json`。
- **背景/参数**：背景保留/透明/纯色、亮度/对比度/饱和度/锐度、分板（按拼豆板尺寸拆 A1/A2）。
- **画布增强**：minimap、按坐标「跳转至格」输入框、缩放时自动淡出密集刻度标签。
- **回归红线**：后端/引擎改动先重跑 `test_api.py`+`test_stage6_api.py`+`test_engine.js`；视图改动先重跑 `test_view.js`。任何改动不得破坏 Stage 1~6 四条不变量。
