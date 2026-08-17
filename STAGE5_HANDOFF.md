# STAGE5_HANDOFF.md
# 拼豆图纸生成器 —— Stage 5 交接文档（供后续开发 / Codex 续做）

本文件说明 **Stage 1~5 已完成版本** 的架构、文件职责、数据结构、已实现与未实现功能，以及 Stage 6+ 的落地建议。
**本阶段已停止于 Stage 5，未执行 Stage 6 及之后任何功能**，请勿假设这些能力已存在。

---

## 0. 启动与测试（先跑通再改）

```bat
# 安装依赖（一次性）
pip install -r requirements.txt
# 启动
python app.py        # 或双击 start.bat
# 浏览器打开
http://127.0.0.1:5000
```

自动化测试（HTTP 级，48 项断言）：
```bat
# 先启动服务，另开终端：
cd <项目>/../_test_imgs
python test_api.py
```
测试图生成：`_test_imgs/gen_images.py`（生成 1920×1080 / 6000×4000 / 100×100 / 透明 / 20×20 共 5 张）。
当前结果：**48/48 PASS**，覆盖常规、超大、超小、透明、色数上限、完整尺寸裁剪。

---

## 1. 总体架构

主链路（与需求一致）：
```
图片 → 尺寸转换 → 颜色量化(LAB K-Means) → 拼豆实体色卡匹配(LAB Delta E) → 拼豆网格 → 数量统计
```

- **后端**：`app.py`（Flask）。所有重计算（降采样、量化、匹配）都在服务端，**前端只负责展示与交互**，因此超大图不会卡死浏览器。
- **前端**：`templates/index.html` + `static/css/style.css` + `static/js/app.js`。
  - 左侧参数区 / 右侧 Canvas 画布 / 底部统计+图例 三栏栅格布局。
  - 画布用 `<canvas>` 一次性绘制网格，支持 3 种显示模式（纯彩/色号/符号）。
- **数据**：`data/bead_colors.json`（色卡）、`data/symbols.json`（符号池）。
- **运行时状态**：`uploads/current.png`（当前上传原图）、`uploads/state.json`（预留）。

---

## 2. 文件职责

| 文件 | 职责 |
| --- | --- |
| `app.py` | Flask 应用与全部 API；色彩空间转换；量化；匹配；网格生成；校验。 |
| `templates/index.html` | 页面结构（参数区、画布、统计/图例容器、显示模式切换）。 |
| `static/css/style.css` | 深色专业工具风格；三栏布局；图例/统计样式。 |
| `static/js/app.js` | 上传、参数收集、调用 `/api/generate`、Canvas 渲染、统计/图例渲染、显示模式切换。 |
| `data/bead_colors.json` | 拼豆色卡。数组，每项 `{brand, code, name, rgb:[r,g,b]}`。当前含 `Custom` 48 色。 |
| `data/symbols.json` | `{symbols:[...]}` 符号池，按图例排名分配。 |
| `requirements.txt` | Flask / Pillow / numpy。 |
| `start.bat` | Windows 双击启动（检测 python/py，装依赖，开浏览器，起服务）。 |
| `README.md` | 面向普通用户的使用说明。 |
| `DEVELOPMENT_LOG.md` | 各 Stage 开发记录。 |
| `exports/`、`projects/` | 预留目录（Stage 8/9 使用），当前为空。 |

---

## 3. 数据结构

### 3.1 色卡 `data/bead_colors.json`
```json
[
  {"brand": "Custom", "code": "A01", "name": "白色", "rgb": [245, 245, 240]},
  {"brand": "Custom", "code": "A02", "name": "黑色", "rgb": [20, 20, 20]}
]
```
- 多品牌扩展：直接在同一文件追加不同 `brand` 字段的条目；`/api/brands` 会自动列出。`BEAD_CARDS` 在 `app.py` 中按 brand 分组并**预计算 LAB**。
- 也可改为每品牌一个 JSON（需改 `load_bead_cards`）。当前单文件足够。

### 3.2 生成结果（后端 `/api/generate` 返回的 JSON）
```json
{
  "grid": {
    "width": 50, "height": 28,
    "cells": [
      {"x": 0, "y": 0, "empty": false, "rgb": [245,215,180], "code": "A09", "name": "浅肤色"},
      {"x": 1, "y": 0, "empty": true}            // 透明/空白格，不计入拼豆
    ]
  },
  "stats": {
    "total": 1400, "beads": 1372, "empty": 28,
    "usedColors": 25, "quantK": 32
  },
  "legend": [
    {"code": "A01", "name": "白色", "rgb": [245,245,240], "count": 215, "ratio": 15.4, "symbol": "●"}
  ],
  "params": {"size_mode":"width","width":50,"height":28,"fit":"keep","color_count":32,"brand":"Custom","match_mode":"lab"},
  "validation": {"sum_check_pass": true, "sum": 1400, "expected": 1400}
}
```
- **单元格顺序**：行优先（y 外层、x 内层），前端按 `width/height` 重建二维网格。
- **empty=true 的格子**：透明区域或“保持比例”留白，前端画浅灰、不计拼豆、不进图例。
- `quantK`：实际聚类数 = `min(申请色数, 有效格数, 色卡颜色数)`，用于透明展示“为什么颜色比申请少”。

---

## 4. 已实现功能（Stage 1~5）

1. **上传与预览**：JPG/JPEG/PNG/WEBP；返回并展示原图尺寸与宽高比；原图预览缩略图。
2. **尺寸设置**：
   - 模式 A 指定宽度 → 按原图比例自动算高度。
   - 模式 B 指定完整尺寸 + 比例处理（保持比例居中留白 / 居中裁剪 / 拉伸）。
   - 上限 400×400 防极端输入。
3. **网格生成**：把图缩到 W×H，每格 = 1 颗豆；透明通道 alpha<128 记为空白。
4. **颜色量化**：CIELAB 空间 K-Means（确定性种子）；8/16/24/32/48/64 色可选，默认 32；自动限制有效色数。
5. **色卡与匹配**：
   - `Custom` 48 色卡，结构可扩展多品牌。
   - 匹配默认 LAB Delta E（CIE76）；提供 RGB 欧氏快速模式。
   - 每个格子输出真实拼豆 `code/name/rgb`（**不是原始像素 RGB**）。
6. **图纸渲染**：Canvas 规则网格 + 细网格线；3 种显示模式（纯彩图 / 颜色+色号 / 符号图）。
7. **统计与图例**：总格数、有效拼豆、空白、使用颜色数、量化 k；内置 `有效+空白=总格数` 校验开关；图例按数量降序，含色样/色号/名称/数量/占比/符号。

---

## 5. 未实现功能（Stage 6~10，待续）

| Stage | 功能 | 备注 |
| --- | --- | --- |
| 6 | 手工修改单格颜色、画笔、橡皮擦、撤销/重做 | 需前端在 `currentResult.grid.cells` 上做可变状态 + 重算统计 |
| 7 | 画布滚轮缩放、拖拽平移、适应屏幕/100%、坐标刻度（每 5/10 格粗线） | 当前 Canvas 固定按容器缩放，未做交互式缩放 |
| 8 | 导出 PNG（高清，含网格/色号/坐标/图例）、PDF（A4/A3 分页）、CSV（颜色统计）、JSON（工程文件） | 后端加导出接口；前端加按钮 |
| 9 | 保存工程 / 打开工程（`project.json`：原图信息、网格、色卡、所有格子、统计、用户修改、图片参数） | 需持久化 `currentResult` + `current.png` |
| 10 | UI/性能/错误处理打磨；第 3 种显示模式（符号图）已提前实现，可继续细化 | — |
| 额外 | 背景处理（保留/简化/透明/纯色背景）、图片参数（亮度/对比度/饱和度/锐度/自动增强）、分板（按拼豆板尺寸拆 A1/A2…） | 需求第 14~17 节，尚未开始 |

---

## 6. 下一阶段落地建议（Stage 6 起，给 Codex）

### 6.1 状态管理（关键前置）
当前 `currentResult` 是**只读快照**。Stage 6 必须让它可变：
- 在 `static/js/app.js` 中把 `currentResult.grid.cells` 作为可变状态。
- 点击格子 → 弹出颜色选择器（候选 = 当前色卡所有颜色，来自 `/api/bead_colors?brand=`）。
- 修改后：更新对应 cell 的 `code/name/rgb/empty`，**重算 `stats` 与 `legend`**（`renderStats/renderLegend` 已是纯函数，直接复用），重绘 Canvas。
- 工程量：新增 `applyCellChange(x,y,newCode)`、`recomputeStats()`。
- **注意**：修改的是“匹配结果”，不应改变量化聚类。统计重算应基于当前 cells，而不是重新跑后端（除非需要重匹配）。

### 6.2 画笔 / 橡皮 / 撤销重做
- 维护 `history` 栈（每次修改前 push 快照）。撤销=pop 恢复。
- 橡皮 = 将 cell 设为 `empty:true`（用于“留白不放豆”）。
- 画笔 = 按住拖动连续设同色。Canvas 上监听 `mousedown/mousemove`，按坐标反算格 `(x,y)`：`x=floor((mouseX-canvasLeft)/cellPx)`。

### 6.3 缩放/坐标（Stage 7）
- 用一个 `viewScale` 变量 + 外层 `transform: scale()` 或重设 canvas 显示尺寸；滚轮改 `viewScale`，拖拽改 `panX/panY`。
- 坐标刻度：在 Canvas 上方/左侧另画一行/列数字，每 5 或 10 格用粗线（可在 `renderBoard` 里加，或叠加第二个 canvas/overlay）。

### 6.4 导出（Stage 8）
- **PNG**：用离屏高分辨率 Canvas（cellPx 取大值，如 16~24）重绘，含网格线、色号（可选）、顶部/左侧坐标、右侧图例，`toDataURL` 或 `canvas.toBlob` 下载。
- **CSV**：`色号,颜色名称,数量` 由 `legend` 直接生成。
- **JSON 工程**：序列化 `currentResult` + 原图 base64 或引用 `uploads/current.png`。
- **PDF**：推荐引入 `jsPDF`（前端）或服务端用 `reportlab`/图片拼版。A4/A3 分页按每页可容纳格数切分。
- 后端可新增 `/api/export/<fmt>` 也可纯前端做（PNG/CSV 前端即可）。

### 6.5 保存/打开工程（Stage 9）
- 保存：`project.json` = `{meta, params, grid, stats, legend, brand, imageRef}`。图片单独存 `projects/xxx.png`。
- 打开：读 json + 图片，回填 `currentResult` 并渲染。复用现有 `renderBoard/renderStats/renderLegend`。

### 6.6 颜色空间与算法说明（避免回归）
- `rgb_to_lab` / `lab_to_rgb` 已实现且自洽（LAB→RGB 可还原）。新增算法请保持与现有签名一致。
- 量化在 **LAB** 空间进行（感知更准）；若改 Median Cut/Octree，请保证输出仍是 `labels + centers(lab)`，下游匹配逻辑不变。
- 匹配默认 **CIE76 Delta E**（`match_bead` 已向量化）。如需 CIEDE2000，替换距离计算即可，`match_mode` 参数已预留。

### 6.7 校验约定（务必保留）
每个生成结果都带 `validation.sum_check_pass`。任何涉及 cells 的改动后，`renderStats` 都会重新校验 `beads+empty==total` 与 `Σlegend==beads`。**新增功能不得破坏这条不变量。**

---

## 7. 已知边界与已验证项

- 超大图 6000×4000 → 生成 ~1.3s，不卡死（重计算在服务端）。
- 透明 PNG 透明区 → 空白格，不计入拼豆（`empty` 标记，alpha<128）。
- 色数上限：20×20 申请 64 色 → 实际 `quantK=48`（受 48 色卡限制），无“64 色仅 400 豆”无意义情况。
- 阶段数据不与完整周期比较（当前无此场景，Stage 9 保存工程时注意版本/参数留痕）。
- 所有指标由程序算定，模型只做解读（符合本仓库方法论）。

---

## 8. 修改前检查清单（每次提交前）

1. `python app.py` 能起、`http://127.0.0.1:5000` 可访问。
2. `test_api.py` 48 项全 PASS（改了后端必须重跑）。
3. 新增/修改功能后，原有 Stage 1~5 功能未被破坏。
4. `validation.sum_check_pass` 在典型输入下为 true。
5. 色卡仍是可扩展 JSON，未写死单品牌。
6. 输出含「图纸 + 色号 + 图例 + 数量统计」四要素，未退化为“只出一张图”。
