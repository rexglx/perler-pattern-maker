# CHANGELOG

## [2.0.1] — 2026-08-18

Bugfix：修复 CIEDE2000（默认匹配模式）下整图只匹配出一种颜色的严重问题。

### 修复

- **生成链路双重索引错位**：`app.py` 的 `generate_pattern` 在 CIEDE2000 分支中，对 `match_bead_ciede2000()` 已按格展开的结果又用聚类标签二次索引（`label_best[labels[bi]]`），导致所有格子错位取到前 k 个格子的匹配色号。当图片前部区域为同一色系时，整图退化为单色。改为按格序号直接索引（`label_best[bi]`），量化、聚类、色卡数据均无问题，RGB / CIE76 模式不受影响。
- **缩略图与推荐方案示意图**：`onFile` 把上传图读成 dataURL 存入 `imageMetadata.thumbDataUrl`，`renderPlans` 把 dataURL 作为 `plan-aspect` 背景图。`URL.createObjectURL` 不再使用（避免 blob 引用失效 / 内存泄漏）。方案卡原图预览按方案宽高比例显示。
- **画布大面积空白（Flexbox 高度塌陷）**：`#canvasPanel` 没有 CSS，子项 `#board` / `#emptyState` 都是 absolute 不撑开文档流，导致 canvasPanel 在 `.right` flex column 中高度为 0、其内部 `.canvas-viewport` 也为 0，最后 `overflow: hidden` 把 canvas 全部裁掉——renderBoard 仍正常绘制（gridInfo 更新），但屏幕上看不到任何网格。补 `#canvasPanel { flex:1; min-height:0; display:flex; flex-direction:column; position:relative; }`，同时 `.right` 与 `.canvas-viewport` 加 `min-height: 0`，保证 flex 链路可正确收缩到 0、剩余空间分配给 canvasPanel。**用户看到「生成成功 + gridInfo 正常 + 画布整片白」就是这个 bug**，缓存与浏览器无关。
- **静态资源 no-cache**：Flask `/static/*` 路由改为 `Cache-Control: no-cache, no-store, must-revalidate` + `Pragma` / `Expires`，刷新即拿新版，不再依赖强刷（前端还在迭代期）。
- 版本号 2.0.0 → 2.0.1（`app.py`、`templates/index.html`）。

### 验证

- 修复前：32 色量化正常（quantK=32），但 usedColors=1、全部格子同色；画布被裁掉，整片白色。
- 修复后：同一图片 usedColors 恢复为多色（测试图 12/17/18 色），`sum_check` 与「Σ图例 = beads」不变式通过；画布完整渲染网格（50×49, viewScale 69%, 非白像素 23 万+）。
- 既有测试全量通过：Python 71 项（ciede2000 34 + release 11 + stage2 9 + stage4 5 + stage6 10 + xlsx 2）+ Node 内核（optimize 30、engine 67）0 失败。
- 静态资源响应头 `Cache-Control: no-cache` 已确认生效；运行中服务 `/api/generate` 实测 17 色。
- 无头浏览器（Edge + Puppeteer 23）端到端复现 + 修复后验证：上传 → 生成 → 截图 → canvas getImageData 像素统计 + console 错误捕获均通过。

---

## [2.0.0] — 2026-08-18

V2.0 正式发布。功能主体：从"上传出图"升级为"照片 → 图纸 → 材料 → 分板 → 制作"的完整拼豆工作流，全程本地运行（Local First）。

### 新增能力

- **推荐方案**：上传后自动推荐 简单 / 推荐 / 精细 三套方案（尺寸 / 色数 / 豆数 / 难度），一键生成；高级参数默认折叠。
- **真实色卡体系**：品牌 → 系列 → 颜色 三级结构；内置 48 色 Custom 调色板（A01–A48）；支持导入 / 导出 JSON 自定义色卡（可对接真实品牌色号）。
- **我的拼豆（库存）**：按品牌/系列/色号记录库存（未知 / 0 / 数量 / 充足）；生成可选「仅用我拥有的颜色」；localStorage 持久化。
- **材料清单**：生成后自动列出 色块/色号/名称/需要/库存/缺少/状态 + 总拼豆/覆盖/缺少/缺少颜色数；购物清单 CSV 仅导出缺货色。
- **拼豆专用图像优化**：
  - CIEDE2000 色差（默认），保留 CIE76 / RGB；
  - 小色块清理（孤立格/小块，线状边缘自动保护）；
  - 相近颜色合并（针对最终色号数量，而非仅 K-Means 的 K）；
  - 场景预设：自动 / 照片 / 动漫·卡通 / 像素画（最近邻缩放，不模糊源像素）；
  - 原始转换 / 优化结果 前后对比 + 质量指标（使用色数/清理格数/合并色数）。
- **分板**：按真实拼豆板（29×29 / 30×30 / 50×50 / 自定义）切成 A1/A2/B1…；边缘板可不足整板；板块总览与一键进入制作。
- **制作模式（Build Mode）**：逐色逐板制作；整板/当前颜色/未完成 三视图；点击/拖动标记完成；整色完成可撤销；板完成自动提示下一板；进度 localStorage + 工程 JSON 双持久化。
- **产品化界面**：顶部 图纸/材料/分板/制作 四页签；清爽中性浅色主题；统一 Toast 提示（无 alert）；首屏欢迎空状态；响应式（1920/1440/1366 优先，移动端基础可用）。

### 导出

- PNG / CSV / JSON（工程，含制作进度）/ PDF / XLSX（1:1 彩色网格 + 色卡图例页）。

### 工程质量

- 纯函数内核与 DOM 解耦：engine / view / export / palette / inventory / optimize / planner / splitter / build，Node 单测齐全。
- 后端：Flask + Pillow + numpy，CIEDE2000 基准样例（Sharma 2005）验证。
- 自动化测试 586 项全通过（Node 515 + Python 71）。

### 已知限制

- 打印版 PDF（多页分板打印）未包含在本版，见 `docs/development-history/V2_ROADMAP.md` 与 `V2_RELEASE.md`。
- 库存与制作进度为浏览器本地存储（无账户）；清缓存会丢失。
- 移动端为基础可用（查看与基础操作）。
