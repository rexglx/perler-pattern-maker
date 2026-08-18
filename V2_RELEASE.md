# V2.0 发布说明（Perler Pattern Maker 2.0.0）

> 发布日：2026-08-18 ｜ 版本：2.0.0 ｜ Local First：图片/库存/进度全部在本机，无账户、无服务器数据库。

---

## 一、功能

| 环节 | 能力 |
|------|------|
| 上传 | JPG / PNG / WEBP；不透明占比统计（豆数估算用） |
| 推荐方案 | 简单 / 推荐 / 精细 三套（尺寸按图片比例、色数、估算豆数、难度），一键套用并生成 |
| 生成 | K-Means 量化（LAB）+ 色卡匹配：CIEDE2000（默认）/ CIE76 / RGB；品牌/系列/生成模式（完整色卡 / 仅我拥有的颜色） |
| 优化 | 小色块清理（含线状边缘保护）、相近颜色合并（目标最终色号数）、场景预设（自动/照片/动漫/像素画，像素画用最近邻缩放）、原始转换↔优化结果对比、质量指标 |
| 编辑 | 选择/画笔/橡皮/平移、撤销重做、批量替换色号（二次确认）、高亮同色、缩放/平移/坐标刻度、优化结果/原始转换 |
| 材料 | 材料清单（色块/色号/名称/需要/库存/缺少/状态 + 汇总）、我的拼豆库存、购物清单 CSV（仅缺货色） |
| 分板 | 29×29 / 30×30 / 50×50 / 自定义；A1/A2/B1… 编号、边缘板不足整板、板块总览卡片 |
| 制作 | 制作模式：逐色逐板、整板/当前颜色/未完成三视图、点击/拖动标记、整色完成（可撤销）、板完成提示下一板、进度双持久化（localStorage + 工程 JSON） |
| 导出 | PNG / CSV / JSON（含制作进度）/ PDF / XLSX（彩色网格 + 色卡图例页） |

---

## 二、架构

```
浏览器（前端）
├─ 纯函数内核（Node 单测）：
│   engine.js      编辑/重算/替换
│   view.js        视图/缩放/坐标
│   export.js      CSV / 工程序列化 / PDF
│   palette.js     色卡（品牌→系列→颜色，LAB 缓存）
│   inventory.js   库存（0/正整数/未知/充足 + 持久化）
│   optimize.js    CIEDE2000 / 小色块清理 / 相近色合并
│   planner.js     方案推荐（确定性）
│   splitter.js    分板（O(N)）
│   build.js       制作进度（completed 坐标 + 撤销历史）
└─ app.js（编排/DOM）：页签、画布渲染、生成/编辑/导出/制作交互、localStorage

本地服务（Flask + Pillow + numpy，Python 单测）
├─ 图片处理：缩放（lanczos/nearest）→ 取格（alpha<128 判空）→ LAB 量化（seed=42）
├─ 匹配：CIEDE2000 矩阵（O(k·P)）/ CIE76 / RGB；palette_filter / disabled_codes 收缩候选色卡
├─ /api/upload（含 opaque）、/api/generate、/api/export_xlsx、/api/palette、/api/series、/api/bead_colors、/api/brands、/api/symbols
└─ perler_xlsx_export.py（XLSX 彩色网格，纯函数）
```

设计原则：纯函数内核与 DOM 解耦、单一算法源（匹配/分板/合并/推荐均不复制）、不变量（cells=W×H、beads+empty=total、Σ图例=beads）始终成立。

---

## 三、测试

自动化 586 项全通过（0 FAIL）：

| 套件 | 类型 | 数量 |
|------|------|------|
| engine / view / export / palette / inventory / optimize / planner / splitter / build | Node 纯函数 | 515 |
| ciede2000（Sharma 2005 基准） / xlsx / stage6 / stage2 / stage4 / release（异常与路径） | Python | 71 |

- 发布验收新增 `test_release.py`：错误图片 / 超大图（5000×5000→400×400）/ 半透明 / 全透明（beads=0）/ 非法 JSON / 仅 1 色 / 400×400 校验 / 非法品牌等。
- 人工路径（上传→方案→生成→编辑→导出、动漫场景、导入色卡→材料→CSV、库存→仅用已有色、大图→分板、制作→恢复进度、旧工程打开）已在 API/纯函数层端到端验证。
- 空白环境验证：`pip install -r requirements.txt` + `python app.py` 从零可用。

---

## 四、已知问题

1. **打印版 PDF（多页：总览/材料/分板）未实现**：当前 PDF 为单页整图导出；分板打印属未开发范围（见 development-history）。
2. **画布级分板叠加视图未实现**：分板页为 HTML 板块卡片，画布内不叠加板框。
3. **库存/制作进度为浏览器本地存储**：清缓存丢失；无账户体系（属 Local First 取舍）。
4. **移动端为基础可用**：可查看与基础操作，复杂拖拽编辑体验有限。
5. **极小图放大**：推荐方案对极小图仍给 32/48/64 档（可手动调小或用像素画预设）。
6. **豆数/分板为估算口径**：豆数为 W×H×opaque 估算，实际以生成后统计为准。

---

## 五、下一步可能方向（非本次范围）

- **打印版 PDF**：多页总览 + 材料清单 + 逐板打印（A4/A3、色号/符号/网格开关）——原 Stage 5 未交付项。
- **画布级分板总览**：整图叠加板框与板号，点击直达板块。
- **CIEDE2000 前后端统一**：合并算法目前前端 JS 独立实现，可做单一来源收口。
- **工程内嵌原图**：打开工程后可"重新优化/再生成"（当前工程不含像素数据）。
- **统一测试编排脚本**：`run_tests` 一键全量（当前为逐套执行）。
- **多用户/云存储**：Local First 的天然延伸（非必须）。

---

## 六、如何运行

```bash
pip install -r requirements.txt
python app.py        # 打开 http://127.0.0.1:5000
```
Windows 可直接双击 `start.bat`。详见 README.md。
