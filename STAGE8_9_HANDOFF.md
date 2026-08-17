# STAGE8_9_HANDOFF.md
# 拼豆图纸生成器 —— Stage 8/9 交接文档（导出 + 工程保存/打开）

本文件说明 **Stage 8（PNG/CSV/JSON/PDF 导出）** 与 **Stage 9（工程保存/打开）** 的架构、文件职责、序列化格式、
导出管线、测试结果、已知问题与后续建议。**本阶段停止于 Stage 9，未执行后续阶段（背景/参数/分板等）。**

---

## 0. 启动与测试

```bat
pip install -r requirements.txt
python app.py
# 浏览器打开 http://127.0.0.1:5000
```
自动化测试（HTTP 级需服务运行；Node 级无需服务）：
```bat
# 后端 HTTP 级（Stage 1~5 回归，48 项）
cd <项目>/../_test_imgs && python test_api.py

# 后端 HTTP 级（全透明图专项，10 项）
cd <项目> && python test_stage6_api.py

# 编辑器内核（Node，67 项）
cd <项目> && node test_engine.js

# 视图变换内核（Node，19 项）
cd <项目> && node test_view.js

# 导出/工程内核（Node，35 项，Stage 8/9 新增）
cd <项目> && node test_export.js
```
当前结果：
- `test_api.py`：**48/48 PASS**
- `test_stage6_api.py`：**10/10 PASS**
- `test_engine.js`：**67/67 PASS**
- `test_view.js`：**19/19 PASS**
- `test_export.js`：**35/35 PASS**（合计 **179/179 PASS**）

---

## 1. 设计原则

沿用 engine.js / view.js 的「逻辑与 DOM 解耦」准则：把导出/序列化的**纯计算**抽到 `export.js`
（UMD：浏览器全局 `Export` / Node `module.exports`），前端 `app.js` 与 `test_export.js` 共用同一份代码，
杜绝实现漂移。Canvas 像素绘制（PNG/PDF 依赖 `canvas`、`toBlob`、`toDataURL`）只能发生在浏览器，留在 `app.js`。

`app.py` 与 `engine.js` 本阶段**未改动** —— Stage 1~7 的全部不变量与回归线保持零影响。

---

## 2. 文件职责

| 文件 | 职责 | 本阶段 |
| --- | --- | --- |
| `app.py` | 后端 | **未改** |
| `static/js/engine.js` | 编辑器内核 | **未改** |
| `static/js/view.js` | 视图变换内核 | **未改** |
| `static/js/export.js` | **新增**。纯函数：`cellsToCSV` / `serializeProject` / `deserializeProject` / `buildPDF` | 新增 |
| `static/js/app.js` | **改写**。新增离屏重绘、四种导出、工程保存/打开、进入工程态 | 改写 |
| `templates/index.html` | 编辑器组加「导出（Stage 8）」「工程（Stage 9）」面板；版本标签→Stage 1–9；引入 export.js | 改写 |
| `static/css/style.css` | 导出/工程面板样式 | 改写 |
| `test_export.js` | **新增**。export.js Node 测试（35 项） | 新增 |

---

## 3. 导出格式（Stage 8）

所有导出均基于「**当前编辑态**」`editorState.cells`（即用户改过后的结果；「查看原始」状态下仍导出已编辑内容，
不混入原始生成态）。

### 3.1 PNG（`exportPNG`）
- 离屏 canvas，每格像素由 `expRes`（8/12/16/20/24，默认 16）决定，分辨率 = `W*cellPx × (H*cellPx + 图例高)`。
- 白色底；逐格填充色块；`expCodes` 勾选且 `cellPx≥10` 时叠加色号文字（亮度自适应黑白字）；`expGrid` 勾选时画网格线；`expLegend` 勾选时在底部画色卡图例条（含 code+名称+数量，超宽截断）。
- 经 `canvas.toBlob('image/png')` → Blob → 下载 `perler_WxH.png`。

### 3.2 CSV（`exportCSV`）
- 由 `Export.cellsToCSV(cells, W, H)` 生成，**UTF-8 BOM 开头**（保证 WPS/Excel 中文不乱码）。
- 列：`x, y, empty, code, name, r, g, b`；每行一格（含空白格，empty=1 且颜色字段为空）。
- 直接下载 `perler_WxH.csv`。

### 3.3 JSON（`exportJSON`）
- 由 `Export.serializeProject(state)` 生成结构化工程 JSON，下载 `perler_WxH.json`。
- 该格式即为 Stage 9 工程格式（见 §4），二者同源。

### 3.4 PDF（`exportPDF`）
- 复用与 PNG 相同的离屏 canvas，`toDataURL('image/jpeg', 0.92)` 取 JPEG base64。
- `Export.buildPDF(iw, ih, jpegB64, {})` 组装**最小可用单页 PDF**：图像以 `/DCTDecode` 内嵌（JPEG 原生受 PDF 支持，无需额外库），页面尺寸默认 `图像像素 × 0.75pt`。
- 返回「二进制字符串」（ASCII 文本 + 内嵌 JPEG 原始字节），浏览器侧 `Uint8Array.from(pdf, c=>c.charCodeAt(0)&0xff)` 转字节后 `Blob({type:'application/pdf'})` 下载 `perler_WxH.pdf`。
- 不依赖任何第三方 PDF 库，保持单文件、免安装。

> PDF 结构要点：`buildPDF` 用运行字符偏移精确计算 xref 表；`atob` 得到 JPEG 原始字节并直接作为流内容，
> 因此整个 PDF 为单字节字符串，`charCodeAt(0)&0xff` 可无损还原为字节数组。`test_export.js` 已验证
> `%PDF-1.4` 头、`%%EOF` 尾、`/DCTDecode`、`/Im0` 引用、`/Length` 与 xref 偏移正确性。

---

## 4. 工程保存/打开（Stage 9）

- **保存工程（`saveProject`）**：同 `exportJSON`，下载工程 JSON（含 `app:"perler-pattern-maker"` 标识、尺寸、品牌、`params.quantK`、`stats`、`legend`、`cells`）。空白格仅存 `{x,y,empty:true}`，不写颜色字段。
- **打开工程（`onProjectFile` → `deserializeProject` → `enterEditorFromProject`）**：
  - `deserializeProject(input)` 严格校验：`app` 标识、正整数尺寸、`cells.length === W*H`、每格含坐标、有效格含完整 `code/rgb`（否则抛中文错误，前端用非阻塞横幅提示）。
  - `enterEditorFromProject(proj)`：重建 `editorState.cells`（空白格去色），`synthResult()` 合成 `originalResult`（使「查看原始」显示与当前一致，避免对不存在的原始图引用），重新 `loadColors(brand)` 取色卡、重算、适应屏幕、刷新全部面板。
  - 跨品牌打开：若某格 `code` 不在当前品牌色卡 `codeMap` 内，cell 仍携带 `rgb` 可直接渲染；画笔/批量替换等需 `codeMap` 的功能对该色不可用（属预期边界，见 §6）。

---

## 5. 测试结果

| 套件 | 范围 | 结果 |
| --- | --- | --- |
| `test_api.py` | Stage 1~5 后端回归 | **48/48 PASS** |
| `test_stage6_api.py` | 全透明图不崩溃、quantK=0 | **10/10 PASS** |
| `test_engine.js` | 编辑器内核 + 不变量 | **67/67 PASS** |
| `test_view.js` | 视图变换内核 | **19/19 PASS** |
| `test_export.js` | CSV/序列化往返/坏数据抛错/PDF 结构 | **35/35 PASS** |

### test_export.js 覆盖的关键路径
- `cellsToCSV`：BOM 开头、表头、空白格字段、有效格字段完整。
- `serialize ↔ deserialize` 往返：尺寸/格数/code/name/rgb/空白 全部还原；支持直接传对象。
- `deserializeProject` 坏数据：非法 JSON、`app` 不符、`cells` 数量不符、负宽度、rgb 不足 3 通道均抛错。
- `buildPDF`：结构头尾、滤镜、图像引用、流长度、xref 偏移、自定义页尺寸。

---

## 6. 已知问题 / 边界
- **PDF 图像朝向**：JPEG 直接内嵌，按 PDF 单位矩形映射显示，方向为标准正向（非翻转）；如个别阅读器异常可后续加负缩放翻转。
- **PNG/PDF 背景**：空白格以浅灰 `#e3e3e3` 绘制（与屏幕一致），非透明；如需透明 PNG 需另加选项。
- **超大网格 PDF 体积**：400×400 @ 16px → 6400×6400 JPEG，文件较大但可正常生成；如需可下调 `expRes`。
- **跨品牌工程**：打开非当前品牌的工程时，缺失色卡映射的格仅能渲染、不能被画笔选中替换（见 §4）。
- **导出基于编辑态**：「查看原始」开启时导出的是已编辑内容（设计取舍，保持单一数据源语义）。

---

## 7. Stage 10 后续建议（供后续）
- **背景/参数**：背景保留/透明/纯色、亮度/对比度/饱和度/锐度、分板（按拼豆板尺寸拆 A1/A2）。
- **画布增强**：minimap、按坐标「跳转至格」、缩放时自动淡出密集刻度标签。
- **工程增强**：云端/本地持久化保存（后端 `projects/` 目录 + 列表）、多工程切换、缩略图预览。
- **导出增强**：PNG 可选透明背景、PDF 多页（超大图分页 A4/A3）、CSV 追加统计汇总行。
- **回归红线**：后端/引擎改动先重跑 `test_api.py`+`test_stage6_api.py`+`test_engine.js`；视图改动重跑 `test_view.js`；导出/工程改动重跑 `test_export.js`。任何改动不得破坏 Stage 1~6 四条不变量。
