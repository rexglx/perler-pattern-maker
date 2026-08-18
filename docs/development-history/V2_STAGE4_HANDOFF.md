# V2.0 Stage 4 —— 智能方案推荐（Plan Recommendation）交接文档

> 阶段范围：仅实现 **Stage 4 智能方案推荐**。自动分板(Stage 5)、制作模式(Stage 6) 均未开发。
> 完成日期：2026-08-18
> 内核不动原则：engine.js / view.js / export.js / perler_xlsx_export.py 未改动；全部既有手动参数保留可用。

---

## 一、实现内容

1. **方案生成器**（纯函数 `static/js/planner.js` 的 `recommendPlans(imageMetadata, palette, mode)`）：
   - 确定性输出 3 套方案：简单 / 推荐 / 精细（无随机）。
   - 尺寸按图片宽高比推导：`H = round(W × ih / iw)`；高度超 400 时按比例收窄宽度，**永不超过 400×400**。
   - 每套：`id / name / width / height / requestedColors / estimatedBeads / difficulty / scene`。
   - 豆数估算：`estimatedBeads = round(W × H × opaque)`，`opaque` 来自 `/api/upload` 返回的不透明像素占比（透明图豆数自动下调）。
   - 色数上限收敛：`requestedColors = min(档位基数, 可用色卡数, W×H)` 且 ≥1、≤64（针对真实可用色数，不只是 K 值）。
2. **方案预览**：上传后渲染三张方案卡（比例预览盒 / 尺寸 / 色数 / 豆数 / 难度 / 「使用此方案」按钮）；推荐档高亮。
3. **高级设置折叠**：原「拼豆尺寸 / 颜色数量 / 拼豆色卡」整体收进 `<details>`「高级设置（尺寸 / 颜色 / 色卡）」，默认折叠；初学者默认看不到 LAB/RGB 等技术参数。
4. **主流程改造**：上传图片 → 选图纸方案（一键套参数并生成）→ 微调 → 制作。
5. **兼容**：全部手动参数（尺寸/模式/fit/match mode/场景/清理/最大颜色/生成模式/色卡管理/库存）原样保留；色数下拉补充 12/18 档以匹配方案值。
6. **测试**：`test_planner.js`（174 项，六类图型）+ `test_stage4_api.py`（5 项，upload opaque）。

---

## 二、方案生成器

### 2.1 接口
```js
Planner.recommendPlans(imageMetadata, palette, mode)
// imageMetadata: { width, height, opaque? }   opaque: 0~1，缺省 1
// palette: 颜色数组（取 length）或颜色数量数字
// mode: "auto"|"photo"|"anime"|"pixel"（场景，写入每套方案 scene）
// 返回 3 套：{ id, name, width, height, requestedColors, estimatedBeads, difficulty, scene }
```

### 2.2 算法（确定性，无随机）
```
档位基线：简单{width:32, colors:12} / 推荐{48,18} / 精细{64,24}
对每档：
  W = 档位宽度
  H = max(1, round(W / aspect))            // aspect = iw / ih，保持图片比例
  若 H > 400：W = round(400×iw/ih), H = 400   // 超高图按比例收窄
  requestedColors = clamp(min(colors, paletteCount, W×H), 1, 64)
  estimatedBeads = round(W×H×opaque)
  difficulty = 简单/中等/精细（按档位）
```

### 2.3 复杂度
O(1)：固定 3 档，纯算术，无像素级计算。

---

## 三、后端变化

`/api/upload` 新增返回字段 `opaque`（不透明像素占比）：
```json
{ "width": 80, "height": 60, "aspect": 1.333, "opaque": 0.983, "ok": true }
```
- 实现：`_opaque_ratio(img, threshold=128, max_dim=64)`——缩到 ≤64×64 后统计 `alpha>=128` 的格子占比；阈值与生成判空（`ALPHA_EMPTY_THRESHOLD=128`）一致，确定性、极快。
- 兼容：`save_current_image` 未改；旧客户端忽略新字段即可。

---

## 四、UI

| 区域 | 内容 |
|------|------|
| 「2. 图纸方案」 | 上传后显示 3 张方案卡：比例预览盒 + `W×H ｜ N 色 ｜ 约 M 颗` + 难度 + 「使用此方案」。推荐档（推荐）边框高亮 |
| 「高级设置」`<details>` | 默认折叠；内含原「拼豆尺寸」「颜色数量」「拼豆色卡」全部控件（尺寸模式/宽高/fit、量化色数(8~64 含 12/18)、品牌/系列/场景/匹配/清理/最大颜色/自动简化/生成模式/色卡管理/我的拼豆） |
| 生成按钮 | 保持在高级设置外，始终可见（手动流程可用） |
| 「3. 手工编辑」 | 原编辑区（更名自「5. 手工编辑」，因中间两节并入高级设置） |

**「使用此方案」动作**：`sizeMode=width`、`width=plan.width`、`colorCount=plan.requestedColors`、`scene=plan.scene` + 场景预设，然后直接 `onGenerate()`。手动参数同步写入，展开高级设置可见一致值。

---

## 五、体验流（默认主流程）

```
上传图片 → 三张方案卡（简单/推荐/精细）
        → 点「使用此方案」 → 生成（套用该档尺寸/色数/场景预设）
        → 编辑器微调（清理/合并/材料清单/前后对比）
        → 导出/制作
```
新手路径不再需要先填 10 个技术参数；老手可展开「高级设置」全量控制。

---

## 六、测试结果

### 6.1 图型覆盖（`test_planner.js`，174/174）

| 图型 | 输入 | 关键断言 |
|------|------|----------|
| 横图 | 1600×900 | 三档尺寸/豆数/比例合法 |
| 竖图 | 900×1600 | 同上 |
| 正方形 | 1000×1000 | H=W |
| 超长图 | 100×2000 | H 被 400 钳制且 W 按比例收窄，比例仍正确 |
| 透明图 | opaque=0.3 | `豆数 = round(W×H×0.3)` |
| 极小图片 | 8×8 | 尺寸合法、色数 ≤ 格数 |
| 色卡 5 色 | palette=5 | 方案色数 ∈ [1,5] |
| 确定性 | 同输入两次 | JSON 完全一致（无随机） |
| 缺省 opaque | 无 opaque | 豆数 = W×H |

### 6.2 汇总

| 套件 | 结果 |
|------|------|
| engine / view / export / palette / inventory / optimize | 67 / 19 / 35 / 46 / 55 / 30 |
| **planner（新增）** | **174/174** |
| ciede2000 / xlsx / stage6 / stage2 / **stage4**（Python） | 34 / 2 / 10 / 9 / **5** |

**自动化合计：486 项全 PASS**（Node 426 + Python 60），旧 307 项零回归。

---

## 七、文件变化

| 文件 | 变化 |
|------|------|
| `static/js/planner.js` | **新建**：方案推荐纯函数内核 |
| `test_planner.js` | **新建**：174 项测试 |
| `test_stage4_api.py` | **新建**：5 项 upload opaque 测试 |
| `app.py` | `/api/upload` 增加 `opaque`（`_opaque_ratio` 纯函数） |
| `static/js/app.js` | `imageMetadata` 记录、`renderPlans`/`usePlan`/`enabledColorsForPlan`；场景/品牌变化刷新方案卡 |
| `templates/index.html` | 新增「2. 图纸方案」区；原尺寸/颜色/色卡收进折叠「高级设置」；色数下拉加 12/18；引入 planner.js |
| `static/css/style.css` | 方案卡 / 预览盒 / 高级设置折叠样式 |

> 内核文件 `engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py` 未改动。

---

## 八、已知限制

1. **豆数是估算**：`W×H×opaque` 为期望值（fit=keep 且 W:H 与图片一致时较准）；实际以生成后统计为准。极端 fit（stretch/crop）或带大量半透明边缘时偏差略大。
2. **方案档位固定 32/48/64**：极小图（如 8×8）仍推荐 32/48/64（放大），属设计取舍；像素画场景可再手动调小或选 pixel 预设（NEAREST）。
3. **难度为档位推导**（简单/中等/精细），非像素复杂度统计——避免"虚假评分"。
4. **opaque 为缩略采样**（≤64×64），极细半透明纹理可能有 ±0.02 级误差，不影响方案选择。
5. **高级设置折叠**：`<details>` 默认收起；老用户需展开一次（浏览器会记住部分状态，但本工具未持久化该展开态）。
6. **方案卡依赖 palette 加载完成**：若色卡加载失败（回退空色卡），方案色数会被压到 1；恢复正常色卡后重传图即可。

---

## 九、Stage 5（自动分板）注意的接口

1. **方案结构可直接喂给分板**：`plan.width × plan.height` 是分板输入；`estimatedBeads` 可作板数预估（`ceil(beads / 每板容量)`）。
2. **「使用此方案」链路**：`usePlan` → `onGenerate` → `enterEditor`；Stage 5 可在「使用此方案」后追加"自动分板"入口（编辑器已就绪，cells/legend 可用）。
3. **opaque 口径**：分板估算容量如需按透明度校正，复用 `imageMetadata.opaque`（upload 已回传）。
4. **回归红线**：全部 486 项测试为硬门槛；改动 `app.py` 上传/生成链路须回归 `test_stage4_api.py` 与两个 HTTP 套件。

---

**状态：Stage 4 完成，已停止。未进入 Stage 5。**
