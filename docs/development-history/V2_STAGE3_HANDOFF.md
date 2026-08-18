# V2.0 Stage 3 —— 拼豆专用图像优化引擎（Bead-Specific Optimization）交接文档

> 阶段范围：仅实现 **Stage 3 图像优化引擎**。自动方案推荐(Stage 4)、自动分板(Stage 5)、制作模式(Stage 6) 均未开发。
> 完成日期：2026-08-18
> 内核不动原则：engine.js / view.js / export.js / perler_xlsx_export.py 未改动；`quantize_lab` / `match_bead`（CIE76）保留原样。
> 许可声明：CIEDE2000 为 Sharma et al. (2005) 公开标准公式的自行实现（Python + JS 双版本），未复制任何不明许可证代码。

---

## 一、实现内容

1. **CIEDE2000 色差**（默认）：后端新增标量版 `ciede2000()` 与向量化 `ciede2000_matrix()`、批量匹配 `match_bead_ciede2000()`；保留 CIE76(`lab`) 与 `rgb` 模式。
2. **场景模式**：自动 / 照片 / 动漫·卡通 / 像素画（前端预设，无 AI 分类）；像素画强制最近邻缩放（后端 `scale_mode=nearest`）。
3. **拼豆专用优化**（前端 `optimize.js`，作用在已匹配网格上）：
   - A 小色块清理：8 邻域连通域分析，孤立/2-3 格小块替换为邻近主色。
   - B 相近颜色合并：palette 级贪心（CIEDE2000），目标最终 bead codes 数量。
   - C 边缘保护：线状连通域（同一行/列 ≥2 格）不清理——保护眼睛、轮廓、文字笔画。
4. **前后对比**：`originalGenerated`（原始转换，只读快照）与 `optimizedGenerated`（优化结果，进入编辑器），编辑器切换查看；单一 `editorState`。
5. **质量指标**：使用颜色数（前→后）/ 清理小区域格数 / 合并颜色种数（无虚假评分）。
6. **测试**：`test_ciede2000.py`（34 项，Sharma 基准）+ `test_optimize.js`（30 项，人工矩阵/边界/合并/性能）。

---

## 二、算法流程

```
上传图 ──▶ downscale_to_grid(fit, interp)   // interp: lanczos(默认) | nearest(像素画)
        ──▶ get_grid_cells ──▶ quantize_lab(K-Means in LAB, seed=42)
        ──▶ 匹配到拼豆色（match_mode）：
              ciede2000（默认）：O(k·P) 距离矩阵预计算 → 按聚类标签查表
              lab(CIE76) / rgb：原逐格逻辑
        ──▶ 前端 Optimize.applyOptimization（对已匹配网格）：
              1. cleanupSmallPatches(cells, W, H, level, palette)   // 小色块清理 + 边缘保护
              2. mergeSimilarColors(cells, W, H, palette, {maxColors, autoSimplify}) // 相近色合并
        ──▶ optimizedGenerated 进入编辑器；originalGenerated 作为「原始转换」只读快照
```

---

## 三、参数

| 参数 | 取值 | 默认 | 说明 |
|------|------|------|------|
| `match_mode`（后端） | `ciede2000` / `lab` / `rgb` | **ciede2000** | CIEDE2000 最准；lab 原 CIE76；rgb 快速 |
| `scale_mode`（后端） | `lanczos` / `nearest` | lanczos | 像素画必须 nearest（不模糊源像素） |
| `scene`（前端预设） | auto / photo / anime / pixel | auto | 只改默认优化参数，不传后端 |
| `cleanup`（前端） | 0 关闭 / 1 轻 / 2 中 / 3 强 | 2 | 连通域尺寸阈值：1 / 2 / 3 |
| `maxColors`（前端） | 0 自动 / 12 / 16 / 24 / 32 | 24(auto 场景) | 最终 bead codes 数量上限（强制合并） |
| `autoSimplify`（前端） | bool | true | 合并 ΔE < 2.3 的相近色（JND 量级） |

**场景预设**（切换时套用，可手动覆盖）：
| 场景 | cleanup | maxColors | autoSimplify | 缩放 |
|------|---------|-----------|--------------|------|
| 自动 | 中度(2) | 24 | 开 | lanczos |
| 照片 | 轻度(1) | 自动(0) | 开 | lanczos |
| 动漫/卡通 | 强度(3) | 16 | 开 | lanczos |
| 像素画 | 关闭(0) | 自动(0) | 关 | **nearest** |

---

## 四、复杂度

| 阶段 | 复杂度 | 说明 |
|------|--------|------|
| CIEDE2000 匹配 | **O(k·P)** 预计算 + O(N) 查表 | k=量化色数≤64，P=候选拼豆色≤64，N=W×H≤160,000；不做逐格 × 逐色全量 |
| 小色块清理 | **O(N)** | 8 邻域连通域（栈式 flood fill），Uint8Array visited，Int32Array 编码格 |
| 颜色合并 | **O(P²·P)** | 贪心 ≤64 轮，每轮 O(P²) 最近对扫描；P=使用色数≤64 |
| 颜色距离 | O(P²) | palette 级预计算，非全格 |

实测（本机，Windows）：400×400（160k 格）中度清理 ≈ **118 ms**；后端 CIEDE2000 400×400 全链路 ≈ **2.7 s**（其中 K-Means 量化为主要耗时，CIE76 对照 ≈ 3.7 s）。常规 ≤100×100 场景远低于秒级。

---

## 五、模式差异

| 维度 | 照片 | 动漫/卡通 | 像素画 |
|------|------|-----------|--------|
| 目标 | 保留层次/肤色/光影 | 轮廓/大色块/高对比/少碎色 | 保留源像素结构 |
| 清理强度 | 低（只清孤立单格） | 高（含 3 格小块） | 关 |
| 颜色合并 | 仅合并极相近色 | 合并 + 16 色封顶 | 关 |
| 缩放 | lanczos | lanczos | nearest（禁止模糊） |

---

## 六、测试样例（人工矩阵）

| 用例 | 输入 | 断言 |
|------|------|------|
| 孤立单格 | `AAAAA / AABAA / AAAAA` | B（中心孤立）被识别并替换为 A，removed=1 |
| 清晰边界 | `AABBB / AABBB / AABBB` | A/B 两区域均 > 阈值，**边界不被抹掉**，removed=0 |
| 线状边缘保护 | `AAA / BBA / AAA`、`ABA/ABA/AAA` | 水平/竖直 2 格线状连通域在强度下保留 |
| 2 格斜向小块 | `AAA / ABA / AAB` | 中度（阈值2）清理 2 格；轻度（阈值1）不清 |
| 相近色合并 | 白 A01 + 近白 A99（ΔE≈0.4）+ 红 | autoSimplify 合并 1 色，被合并色从网格消失 |
| maxColors 封顶 | 4 色 + maxColors=2 | 强制合并到 2 色 |
| CIEDE2000 基准 | Sharma 2005 数据（22 对） | 全部容差 1e-4（如 pair1=2.0425、pair9=7.1792） |
| 性能冒烟 | 400×400 随机 8 色 + 孤立格 | 完成、格数不变、清理>0（实测 118ms） |

---

## 七、测试结果

| 套件 | 结果 |
|------|------|
| engine 内核 | 67/67 |
| view 内核 | 19/19 |
| export 内核 | 35/35 |
| palette（Stage 1） | 46/46 |
| inventory（Stage 2） | 55/55 |
| **optimize（新增）** | **30/30** |
| **CIEDE2000（新增，Python）** | **34/34** |
| xlsx 导出 | 2/2 |
| Stage 6 后端 API | 10/10 |
| Stage 2 后端 API | 9/9 |

**自动化合计：307 项全 PASS**（Node 252 + Python 55）。
另：端到端 HTTP 核验 8/8（默认 ciede2000、scale_mode lanczos/nearest、lab/rgb 回归、校验开关）。

---

## 八、文件变化

| 文件 | 变化 |
|------|------|
| `app.py` | 新增 `ciede2000` / `ciede2000_matrix` / `match_bead_ciede2000`；`match_mode` 默认改 `ciede2000`；新增 `scale_mode` 参数（`downscale_to_grid` 支持 interp） |
| `static/js/optimize.js` | **新建**：优化内核（CIEDE2000 JS 版 / 清理 / 合并 / 编排 / 指标） |
| `test_optimize.js` | **新建**：30 项（矩阵/边界/合并/性能） |
| `test_ciede2000.py` | **新建**：34 项（Sharma 基准） |
| `static/js/app.js` | 场景/清理/最大颜色/自动简化控件逻辑；生成后前端优化；`originalGenerated`/`optimizedGenerated`/`optimizeMetrics` 数据源；`setViewSeg` 优化结果/原始转换切换；`renderOptMetrics` |
| `templates/index.html` | 场景/匹配(CIEDE2000)/清理/最大颜色/自动简化控件；`viewSeg` 分段控件替代「查看原始」checkbox；`optMetrics` 指标条；引入 `optimize.js` |
| `static/css/style.css` | `view-seg` / `opt-metrics` 样式 |

> 内核文件 `engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py` 未改动。

---

## 九、已知限制

1. **清理阈值按连通域尺寸**：强度(3) 只清 ≤3 格连通域；更大碎块（如 4-6 格斑点）不清理。线状保护覆盖单行/单列 ≥2 格，但 L 形/折线形小连通域会被清理（保守取舍）。
2. **合并用 CIEDE2000 阈值 2.3（JND 量级）**：自动简化只合并人眼几乎分不出的色；若需更激进可提高阈值或设 maxColors 强制。
3. **合并保留数量更多者**：两色数量相等时保留 code 字典序小者（确定性，非色相优先）。
4. **「原始转换」为生成时快照**：打开工程（JSON）无原始像素，切换「原始转换」显示的是工程本身合成结果（与旧版「查看原始」一致）。
5. **CIEDE2000 匹配按聚类中心查表**：同一聚类标签的格映射同一拼豆色（与 CIE76 行为一致）；极端情况下中心间微小差异可能被合并，实际视觉无差。
6. **材料清单口径**：BOM 始终基于优化后的编辑态（`editorState.legend`）；「原始转换」视图只做视觉对比，不影响 BOM。
7. **像素画模式**：最近邻缩放会显著放大单像素（硬性保留源像素结构）；图片本身分辨率低时结果偏马赛克属预期。

---

## 十、Stage 4（自动方案推荐）注意的接口

1. **`originalGenerated` 可直接作为推荐输入**：推荐逻辑可消费“未优化”网格（更多颜色），再让用户选择优化参数，避免推荐被清理/合并污染。
2. **优化参数已独立成纯函数**：`Optimize.applyOptimization(cells, W, H, {level, maxColors, autoSimplify, deltaEThreshold, palette})` 输入输出均为纯数据，Stage 4 可对多组参数做 A/B 枚举（推荐“清理强度/最大颜色”组合）。
3. **`match_mode` / `scale_mode` 已入后端参数**：Stage 4 推荐方案可覆盖这两个参数，无需新增后端接口。
4. **指标可量化**：`optimizeMetrics` 提供清理格数/合并数/使用色数，可作为推荐方案的代价函数输入。
5. **CIEDE2000 双端一致**：Python 与 JS 实现同公式（基准对均验证），推荐方案无论在前端还是后端计算色差，口径一致。
6. **回归红线**：全部 307 项测试为硬门槛；改动 `app.py` 匹配/量化后须回归 `test_ciede2000.py` 与两个 HTTP 套件。

---

**状态：Stage 3 完成，已停止。未进入 Stage 4。**
