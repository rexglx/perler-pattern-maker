# V2.0 Stage 6 —— Build Mode / 制作模式 交接文档

> 阶段范围：仅实现 **Stage 6 制作模式**。自动分板(Stage 5)其余范围（分板总览视图、打印版 PDF、导出设置）未开发。
> 范围说明：Stage 5 按最新指令搁置；其分板内核 `splitter.js` 因制作模式依赖（"当前板 / A2 / 9 / 下一板"）作为**必要依赖**一并实现并测试。
> 完成日期：2026-08-18
> 内核不动原则：engine.js / view.js / export.js / perler_xlsx_export.py 未改动逻辑；`editorState` 未被制作模式触碰。

---

## 一、实现内容

1. **分板内核** `static/js/splitter.js`（Stage 5 依赖）：`splitPattern(grid, boardW, boardH)` 行优先分板，输出 `{id, row, column, startX, startY, width, height, cells(全局坐标), neighbors}`；边缘板允许不足整板；id 命名 A1/A2/B1…（行字母+列数字）；单次遍历 O(N) 分桶。
2. **制作状态内核** `static/js/build.js`（纯函数）：`buildState = {boardWidth, boardHeight, completed:[[x,y]], history, redo}`，与 `editorState` **完全独立**——只记录完成坐标，绝不改 cell 颜色/网格。
3. **制作模式 UI**：编辑器内新增「开始制作」→ 进入独立制作面板（板号/整体进度/板尺寸/上一块·下一块/三种视图/颜色列表/整色完成/撤销/板完成横幅/统计/返回编辑）。
4. **三种查看方式**：整板 / 当前颜色（未选颜色弱化）/ 未完成（已完成格弱化）。
5. **完成标记**：点击切换完成态；拖动批量标记；「标记当前颜色全部完成」支持撤销（历史 200 步）。
6. **板完成判定**：当前板有效拼豆全部完成 → 显示 "✓ A2 已完成" + 推荐下一板。
7. **进度保存**：localStorage（`perler_build_v1_<buildKey>`）；工程 JSON 升级携带 `buildKey` + `build`，旧工程（无该字段）兼容为空态。
8. **统计**：作品总拼豆/已完成/剩余；当前板完成%；当前颜色 需要/已完成/剩余。

---

## 二、模块接口

### 2.1 `Splitter.splitPattern(grid, boardWidth, boardHeight)`
```js
返回 { boards, rows, cols, boardWidth, boardHeight, width, height }
每块 board = {
  id: "A1", row: 0, column: 0, startX: 0, startY: 0,
  width, height,                       // 边缘板可能 < 整板
  cells: [全局坐标子集，行优先],
  neighbors: { up, down, left, right } // null=边界
}
```
复杂度 O(N)。验证：29×29+29=1；30×30+29=4；58×58=4；59×59=9；80×60+29=9；Σ cells=总格数。

### 2.2 `Build.*`（制作状态纯函数）
| 接口 | 说明 |
|------|------|
| `createBuildState(w,h)` | 空态（板 29×29 默认） |
| `toggleComplete(state,x,y)` | 切换单格完成态（不可变） |
| `markCompleted(state,coords)` | 批量标记（拖动），去重 |
| `completeColor(state,cells,code)` | 当前板某色全部完成 |
| `completeBoard(state,cells)` | 整板全部完成 |
| `undo(state)` / `redo(state)` / `canUndo` / `canRedo` | 历史（200 步） |
| `progress(state,cells)` | `{total, completed, remaining, percent}`（任意子集：作品/板/颜色） |
| `isCompleted(state,x,y)` | 单格查询 |
| `serialize(state)` | `{version:1, boardWidth, boardHeight, completed}` |
| `deserialize(obj,fallbackW,fallbackH)` | 兼容缺失/旧版/非法数据 → 空态 |

---

## 三、UI

| 元素 | 说明 |
|------|------|
| 「开始制作」 | 编辑器区按钮；点击进入制作模式（隐藏编辑器面板，防误改图纸） |
| 制作面板 | 板号 `A1` / 总数；整体完成 %；板尺寸（29/30/50/自定义）；← 上一块 · 下一块 → |
| 视图切换 | 整板 / 当前颜色 / 未完成（seg） |
| 颜色列表 | 当前板使用色（按量降序）：色块/色号/名称/完成数；点击选中为「当前颜色」 |
| 操作 | 「标记当前颜色全部完成」「撤销」「返回编辑」 |
| 板完成横幅 | ✓ A1 已完成 + 「下一板 A2」按钮（末板显示"全部完成"） |
| 统计区 | 作品拼豆 X/Y（剩余 Z）、当前板 A1：n/m（p%）、当前颜色：需要/已完成/剩余 |

**画布渲染**：制作模式下画布仅显示当前板区域（自动适配/可缩放平移），格子绘制复用工具栏的 纯彩图/色号/符号 模式；已完成格带 ✓ 角标；未完成视图下已完成格弱化。

---

## 四、进度保存与工程 JSON 升级

1. **localStorage**：键 `perler_build_v1_<buildKey>`，值 `Build.serialize(buildState)`；每次完成标记/整色/整板/撤销后自动保存。
2. **工程 JSON 升级**（导出 JSON/保存工程时，在 `export.js` 之外由 app.js 附加，内核未改）：
   ```json
   { "...原有字段...", "buildKey": "p...", "build": { "version":1, "boardWidth":29, "boardHeight":29, "completed":[[x,y],...] } }
   ```
3. **打开工程恢复**：优先读取 localStorage（本会话最新进度），其次工程内嵌 `build`；都没有 → 空态。
4. **兼容**：旧 V1/V2 工程无 `buildKey`/`build` → 自动生成新 buildKey 并空态开始，不报错；`deserializeProject` 校验逻辑未变。

---

## 五、测试结果

| 套件 | 结果 |
|------|------|
| engine / view / export / palette / inventory / optimize / planner | 67 / 19 / 35 / 46 / 55 / 30 / 174 |
| **splitter（Stage 5 依赖，新增）** | **44/44** |
| **build（新增）** | **45/45** |
| ciede2000 / xlsx / stage6 / stage2 / stage4（Python） | 34 / 2 / 10 / 9 / 5 |

**自动化合计：575 项全 PASS**（Node 515 + Python 60），旧 486 项零回归。

- build 测试覆盖：toggleComplete / markCompleted（拖动批量）/ completeColor / completeBoard / undo·redo / progress（作品/板/颜色）/ serialize·deserialize 往返 / 旧工程（null/空对象/非法坐标）兼容。
- splitter 测试覆盖：需求 4 个必测用例（29→1、30→4、58→4、59→9）+ 80×60=9 + 边缘板 cells 数 + id 命名 + neighbors + 400×400 性能（13ms）。

---

## 六、文件变化

| 文件 | 变化 |
|------|------|
| `static/js/splitter.js` | **新建**（Stage 5 依赖）：分板内核 |
| `static/js/build.js` | **新建**：制作状态内核（纯函数） |
| `test_splitter.js` | **新建**：44 项 |
| `test_build.js` | **新建**：45 项 |
| `static/js/app.js` | 制作模式全局态/进入退出/渲染/交互（点击切换+拖拽批量）/整色完成/撤销/上下一板/板尺寸/localStorage 持久化/工程 JSON 升级与恢复 |
| `templates/index.html` | 「开始制作」按钮；制作面板（buildPanel）；splitter.js/build.js 引入 |
| `static/css/style.css` | 制作面板样式（header/颜色列表/完成横幅/统计/板尺寸） |

> 内核文件 `engine.js` / `view.js` / `export.js` / `perler_xlsx_export.py` 未改动。

---

## 七、已知限制

1. **完成态不随编辑联动**：制作模式要求"编辑颜色必须回编辑模式"——若用户退出制作后编辑图纸（改色/批量替换），已完成坐标仍基于旧格（改色后该格仍算完成）。属设计取舍：进度按坐标记录，与颜色解耦。
2. **拖动只标记（不取消）**：批量拖动=标记完成；取消单个完成用点击。需求原文"拖动批量标记"。
3. **板尺寸持久化在 buildState 内**：切板尺寸会重算分板并保留完成坐标（坐标是全局的，不受影响）。
4. **localStorage 按 buildKey 关联工程**：同一工程 JSON 重新打开可恢复；若文件被复制改名再打开，仍带 buildKey/build 可恢复。清空浏览器 localStorage 后仅剩工程内嵌快照。
5. **历史上限 200 步**：超出后最早操作不可撤销（防内存膨胀）。
6. **「未完成」视图仅弱化已完成格**：不隐藏空格（空格始终浅灰）。

---

## 八、Stage 7（UI 产品化 / 材料清单完善）注意的接口

1. **buildState 独立可序列化**：Stage 7 若做"制作 + 材料"联动（按当前板过滤 BOM），可复用 `Build.progress(buildState, board.cells)` 与 `Splitter` 分板结果。
2. **分板内核已就绪**：Stage 5 剩余范围（总览视图/打印 PDF/导出设置）可直接复用 `splitPattern` 的 `boards/neighbors` 与全局坐标 cells。
3. **工程格式升级点**：`buildKey`/`build` 为可选字段，Stage 7 扩展工程格式时保持"旧版可开、新版字段可选"原则。
4. **回归红线**：全部 575 项测试为硬门槛；新增分板/打印功能需覆盖 `test_splitter.js` 与新 PDF 结构测试。

---

**状态：Stage 6 完成，已停止。Stage 5 其余范围（打印系统）待后续指令。**
