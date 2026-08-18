// 拼豆图纸生成器 —— 前端逻辑 (Stage 1~6)
// Stage 6：editorState 为单一数据源，所有编辑在 cells 上完成，重算由 Engine 负责。
"use strict";

const $ = (id) => document.getElementById(id);

let currentResult = null;       // 最近一次生成结果（原始快照）
let currentMode = "color";      // color | code | symbol
let hasImage = false;
let SYMBOLS_GLOBAL = [];
let paletteModel = null;        // V2 Stage 1：色卡模型（品牌->系列->颜色，含禁用态）
let inventory = {};             // V2 Stage 2：库存模型 {brand|series|code: qty}（null=未知/0/N/充足）
let originalGenerated = null;   // V2 Stage 3：原始转换（后端返回，未优化）
let optimizedGenerated = null;  // V2 Stage 3：优化结果（进入编辑器的数据源）
let optimizeMetrics = null;     // V2 Stage 3：{cleanedRemoved, mergedColors, usedInitial, usedFinal}
let imageMetadata = null;       // V2 Stage 4：{width, height, aspect, opaque}（/api/upload 返回）
// V2 Stage 6：制作模式状态（与 editorState 完全独立）
let buildState = null;          // 完成进度（Build 内核状态）
let buildMode = false;          // 是否处于制作模式
let buildSplit = null;          // 当前分板结果（Splitter）
let buildActive = 0;            // 当前板下标
let buildColor = null;          // 逐色制作：当前颜色 code
let buildView = "full";         // full(整板) | color(当前颜色) | todo(未完成)
let buildKey = null;            // 进度持久化键（写入工程 JSON）
let buildDrag = null;           // 拖动批量标记临时态
// V2 Stage 7：分板页签
let boardsSplit = null;         // 分板页签的分板结果
let boardsSize = { w: 29, h: 29 };

// ---- Stage 6 编辑器状态（单一数据源）----
let editorState = null;
/*
  editorState = {
    originalResult, cells, width, height, brand, series,
    colors, codeMap, symbols,
    selectedColor, tool,            // select | brush | eraser
    history, redoStack,             // 历史：每条 = {changes:[{index,before,after}]}
    dirty, selectedIndex,
    highlightOn, viewOriginal,
    quantK, stats, legend, usage, validation
  }
*/

// 拖拽画笔的临时状态
let isDragging = false;
let dragChanges = null;   // Map index -> {index, before, after}
let dragTouched = null;   // Set index（供 rAF 增量重绘）
let rafPending = false;
let isPanning = false;
let panStart = null;
let panRaf = false;

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------
async function init() {
  await loadPalette();
  await loadSymbols();
  bindEvents();
  loadInventory();
  renderInventoryManage(); // 材料页签库存面板
}

async function loadSymbols() {
  try {
    const r = await fetch("/api/symbols");
    const d = await r.json();
    SYMBOLS_GLOBAL = d.symbols || [];
  } catch (e) { SYMBOLS_GLOBAL = []; }
}

// ---------------------------------------------------------------------------
// 色卡系统（V2 Stage 1）：从 /api/palette 加载嵌套结构，构建 Palette 模型
// ---------------------------------------------------------------------------
async function loadPalette() {
  try {
    const r = await fetch("/api/palette");
    const data = await r.json();
    paletteModel = Palette.normalize(data);
  } catch (e) {
    paletteModel = Palette.normalize({ version: 2, brands: { Custom: { series: { Default: [] } } } });
    setStatus("色卡加载失败，已回退空色卡");
  }
  populateBrands();
  const brands = Palette.getBrands(paletteModel);
  const brand = brands.includes("Custom") ? "Custom" : (brands[0] || "Custom");
  if (brand) $("brand").value = brand;
  populateSeries(brand);
}

function populateBrands() {
  const sel = $("brand");
  sel.innerHTML = "";
  Palette.getBrands(paletteModel).forEach((b) => {
    const o = document.createElement("option");
    o.value = b; o.textContent = b;
    sel.appendChild(o);
  });
}

function populateSeries(brand) {
  const sel = $("series");
  sel.innerHTML = "";
  const series = Palette.getSeries(paletteModel, brand);
  series.forEach((s) => {
    const o = document.createElement("option");
    o.value = s; o.textContent = s;
    sel.appendChild(o);
  });
  // 仅一个系列时简化显示（隐藏系列选择器）
  $("seriesField").classList.toggle("hidden", series.length <= 1);
  if (series.length) sel.value = series[0];
}

function getActiveBrand() { return $("brand").value || "Custom"; }
function getActiveSeries() {
  const s = $("series").value;
  return s || Palette.defaultSeries(paletteModel, getActiveBrand());
}

async function onBrandChange() {
  populateSeries(getActiveBrand());
  if (editorState) {
    await loadColors(getActiveBrand(), getActiveSeries());
    renderPalette();
  }
  if (!$("inventoryManage").classList.contains("hidden")) renderInventoryManage();
  if (imageMetadata) renderPlans(); // 品牌色数变化 -> 方案色数上限刷新
}

async function onSeriesChange() {
  if (editorState) {
    await loadColors(getActiveBrand(), getActiveSeries());
    renderPalette();
  }
  if (!$("paletteManage").classList.contains("hidden")) renderPaletteManage();
  if (!$("inventoryManage").classList.contains("hidden")) renderInventoryManage();
}

function bindEvents() {
  $("pickBtn").addEventListener("click", () => $("fileInput").click());
  $("fileInput").addEventListener("change", onFile);
  $("sizeMode").addEventListener("change", onSizeModeChange);
  $("width").addEventListener("input", updateHeightHint);
  $("colorCount").addEventListener("change", updateKHint);
  $("genBtn").addEventListener("click", onGenerate);

  // 显示模式切换
  document.querySelectorAll(".seg-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn[data-mode]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentMode = btn.dataset.mode;
      if (editorState) renderBoard();
    });
  });

  // 编辑工具栏
  const toolLabels = { select: "选择", brush: "画笔", eraser: "橡皮", pan: "平移" };
  document.querySelectorAll(".tool-seg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tool-seg .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      editorState.tool = btn.dataset.tool;
      $("board").style.cursor = (btn.dataset.tool === "pan") ? "grab" : "crosshair";
      setStatus("工具：" + toolLabels[btn.dataset.tool]);
    });
  });
  $("undoBtn").addEventListener("click", undo);
  $("redoBtn").addEventListener("click", redo);
  $("highlightChk").addEventListener("change", (e) => {
    if (!editorState) return;
    editorState.highlightOn = e.target.checked;
    renderBoard();
  });
  // V2 Stage 3：优化结果 / 原始转换 切换
  document.querySelectorAll("#viewSeg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => setViewSeg(btn.dataset.view === "raw" ? "raw" : "opt"));
  });

  // 批量替换
  $("batchBtn").addEventListener("click", openBatch);
  $("batchCancel").addEventListener("click", () => { batchConfirmPending = null; $("batchApply").textContent = "替换"; $("batchArea").classList.add("hidden"); });
  $("batchApply").addEventListener("click", applyBatch);

  // 色卡面板
  $("paletteSearch").addEventListener("input", renderPalette);
  $("paletteSort").addEventListener("change", renderPalette);

  // 色卡系统（V2 Stage 1）
  $("brand").addEventListener("change", onBrandChange);
  $("series").addEventListener("change", onSeriesChange);
  $("paletteManageBtn").addEventListener("click", togglePaletteManage);
  $("importPaletteBtn").addEventListener("click", () => $("paletteImportInput").click());
  $("exportPaletteBtn").addEventListener("click", exportPalette);
  $("paletteImportInput").addEventListener("change", onPaletteFile);

  // V2 Stage 2：我的拼豆 / 材料清单
  $("invManageBtn").addEventListener("click", () => { switchTab("material"); renderInventoryManage(); });
  $("invSearch").addEventListener("input", renderInventoryManage);
  $("invImportBtn").addEventListener("click", () => $("invImportInput").click());
  $("invImportInput").addEventListener("change", onInventoryFile);
  $("invExportBtn").addEventListener("click", onInventoryExport);
  $("shopCsvBtn").addEventListener("click", exportShoppingCSV);

  // V2 Stage 3：场景模式预设
  $("scene").addEventListener("change", onSceneChange);

  // V2 Stage 6：制作模式
  $("startBuildBtn").addEventListener("click", enterBuildMode);
  $("buildExitBtn").addEventListener("click", exitBuildMode);
  $("buildPrevBtn").addEventListener("click", () => { if (buildActive > 0) { buildActive--; buildColor = firstUsedColorOfBoard(buildActive); buildView = "full"; syncBuildViewSeg(); fitToBoard(); renderBuildPanel(); } });
  $("buildNextBtn").addEventListener("click", () => { if (buildSplit && buildActive < buildSplit.boards.length - 1) { buildActive++; buildColor = firstUsedColorOfBoard(buildActive); buildView = "full"; syncBuildViewSeg(); fitToBoard(); renderBuildPanel(); } });
  $("buildNextDoneBtn").addEventListener("click", () => { if (buildSplit && buildActive < buildSplit.boards.length - 1) { buildActive++; buildColor = firstUsedColorOfBoard(buildActive); buildView = "full"; syncBuildViewSeg(); fitToBoard(); renderBuildPanel(); } });
  $("buildUndoBtn").addEventListener("click", () => { buildState = Build.undo(buildState); persistBuild(); renderBuildBoard(); renderBuildPanel(); });
  $("completeColorBtn").addEventListener("click", () => {
    if (!buildMode || !buildColor || !buildSplit) return;
    buildState = Build.completeColor(buildState, buildSplit.boards[buildActive].cells, buildColor);
    persistBuild(); renderBuildBoard(); renderBuildPanel();
  });
  $("buildBoardSize").addEventListener("change", () => {
    $("buildCustomField").classList.toggle("hidden", $("buildBoardSize").value !== "custom");
    applyBuildBoardSize();
  });
  $("buildBoardW").addEventListener("change", () => { if ($("buildBoardSize").value === "custom") applyBuildBoardSize(); });
  $("buildBoardH").addEventListener("change", () => { if ($("buildBoardSize").value === "custom") applyBuildBoardSize(); });
  document.querySelectorAll("#buildViewSeg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      buildView = btn.dataset.bv;
      syncBuildViewSeg();
      renderBuildBoard();
      renderBuildPanel();
    });
  });

  // ---- Stage 8：导出（PNG / CSV / JSON / PDF）----
  $("expPngBtn").addEventListener("click", exportPNG);
  $("expCsvBtn").addEventListener("click", exportCSV);
  $("expJsonBtn").addEventListener("click", exportJSON);
  $("expPdfBtn").addEventListener("click", exportPDF);
  $("expXlsxBtn").addEventListener("click", exportXLSX);

  // ---- Stage 9：工程保存 / 打开 ----
  $("saveProjBtn").addEventListener("click", saveProject);
  $("openProjBtn").addEventListener("click", () => $("projectInput").click());
  $("projectInput").addEventListener("change", onProjectFile);

  // V2 Stage 7：顶部导航 + 欢迎区 + 分板页签
  document.querySelectorAll("#mainTabs .tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  $("welcomeBtn").addEventListener("click", () => $("fileInput").click());
  $("boardsSize").addEventListener("change", () => {
    $("boardsCustomField").classList.toggle("hidden", $("boardsSize").value !== "custom");
    boardsSplit = null;
  });
  $("applyBoardsBtn").addEventListener("click", applyBoardsSplit);

  // 画布交互
  const canvas = $("board");
  canvas.addEventListener("mousedown", onCanvasMouseDown);
  window.addEventListener("mousemove", onCanvasMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  $("zoomInBtn").addEventListener("click", () => zoomBy(1.25));
  $("zoomOutBtn").addEventListener("click", () => zoomBy(1 / 1.25));
  $("fitBtn").addEventListener("click", () => { if (buildMode) fitToBoard(); else fitToScreen(); });
  $("resetBtn").addEventListener("click", () => {
    if (editorState) {
      editorState.viewScale = 1;
      if (buildMode) { fitToBoard(); } else { renderBoard(); }
    }
  });
  window.addEventListener("resize", () => { if (editorState) renderBoard(); });

  // 快捷键
  window.addEventListener("keydown", (e) => {
    if (!editorState) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (ctrl && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) { e.preventDefault(); redo(); }
  });
}

// ---------------------------------------------------------------------------
// 上传
// ---------------------------------------------------------------------------
async function onFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  setStatus("上传中…");
  // 持久化原图 dataURL：缩略图、推荐方案卡片都用它；不依赖 File 对象生命周期，
  // 页面刷新 / 切换图前重新上传前都有效。
  let thumbDataUrl = null;
  try {
    thumbDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("FileReader 失败"));
      reader.readAsDataURL(file);
    });
  } catch (err) {
    thumbDataUrl = null;
  }
  const fd = new FormData();
  fd.append("image", file);
  try {
    const r = await fetch("/api/upload", { method: "POST", body: fd });
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || "上传失败");
    hasImage = true;
    $("imgMeta").classList.remove("hidden");
    if (thumbDataUrl) $("thumb").src = thumbDataUrl;
    else $("thumb").src = URL.createObjectURL(file);
    $("metaText").innerHTML =
      `原图尺寸：<b>${data.width} × ${data.height}</b><br>` +
      `宽高比：<b>${data.aspect}</b>`;
    $("genBtn").disabled = false;
    updateHeightHint();
    // Stage 4：记录图片元数据并推荐方案
    imageMetadata = {
      width: data.width, height: data.height, aspect: data.aspect,
      opaque: data.opaque != null ? data.opaque : 1,
      thumbDataUrl: thumbDataUrl,
    };
    renderPlans();
    setStatus("已上传，请选择图纸方案");
  } catch (err) {
    setStatus("上传失败：" + err.message);
  }
}

// ---------------------------------------------------------------------------
// 尺寸参数
// ---------------------------------------------------------------------------
function onSizeModeChange() {
  const mode = $("sizeMode").value;
  if (mode === "width") {
    $("widthField").classList.remove("hidden");
    $("heightField").classList.add("hidden");
    $("heightHint").classList.remove("hidden");
  } else {
    $("widthField").classList.add("hidden");
    $("heightField").classList.remove("hidden");
    $("heightHint").classList.add("hidden");
  }
  updateHeightHint();
}

function updateHeightHint() {
  if ($("sizeMode").value !== "width") return;
  const w = parseInt($("width").value || "50", 10);
  const meta = $("metaText").textContent;
  const m = meta.match(/(\d+) × (\d+)/);
  if (m) {
    const ow = +m[1], oh = +m[2];
    const h = Math.max(1, Math.round(w * oh / ow));
    $("heightHint").textContent = `自动高度：${h} 颗（共 ${w * h} 格）`;
  }
}

function updateKHint() {
  $("kHint").textContent = `注：有效色数受「色数 / 总格数 / 色卡数量」三者下限约束`;
}

// ---------------------------------------------------------------------------
// 生成 -> 进入编辑器
// ---------------------------------------------------------------------------
async function onGenerate() {
  if (!hasImage) return;
  setStatus("生成中…");
  const fd = new FormData();
  fd.append("size_mode", $("sizeMode").value);
  fd.append("width", $("width").value);
  fd.append("height", $("height").value);
  fd.append("fit", $("fit").value);
  fd.append("color_count", $("colorCount").value);
  fd.append("brand", $("brand").value);
  fd.append("match_mode", $("matchMode").value);
  // Stage 3：像素画模式强制最近邻缩放（不模糊源像素）
  fd.append("scale_mode", $("scene").value === "pixel" ? "nearest" : "lanczos");
  // 当前品牌下被禁用的色号（逗号分隔）；缺省为空，行为与原版一致
  const disabled = Array.from(paletteModel.disabled).filter(
    (code) => Palette.getColorByCode(paletteModel, code, getActiveBrand()) !== null
  );
  fd.append("disabled_codes", disabled.join(","));
  // Stage 2 生成模式：仅我拥有的颜色 -> 下发可用颜色集合（palette_filter），后端只收缩候选色卡
  if ($("genMode").value === "owned") {
    const brand = getActiveBrand();
    const owned = Inventory.availableCodes(inventory, paletteModel, brand);
    if (!owned.length) {
      showWarn("当前没有可用拼豆颜色：请先在「我的拼豆」中标记“有”或输入库存");
      setStatus("没有可用拼豆颜色");
      return;
    }
    fd.append("palette_filter", owned.join(","));
  }
  try {
    const r = await fetch("/api/generate", { method: "POST", body: fd });
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || "生成失败");
    // Stage 3：拼豆专用优化（小色块清理 + 相近颜色合并），在「已匹配」网格上做
    originalGenerated = data;
    const opt = Optimize.applyOptimization(
      data.grid.cells, data.grid.width, data.grid.height,
      {
        level: parseInt($("cleanupLevel").value, 10) || 0,
        maxColors: parseInt($("maxColors").value, 10) || 0,
        autoSimplify: $("autoSimplifyChk").checked,
        palette: enabledColorsWithLab(),
      }
    );
    optimizeMetrics = opt.metrics;
    optimizedGenerated = Object.assign({}, data, {
      grid: { width: data.grid.width, height: data.grid.height, cells: opt.cells },
    });
    await enterEditor(optimizedGenerated, originalGenerated);
  } catch (err) {
    setStatus("生成失败：" + err.message);
  }
}

// 当前品牌启用色的 palette（code/name/rgb/lab），供优化内核替换/合并用
function enabledColorsWithLab() {
  if (!paletteModel) return [];
  const brand = getActiveBrand();
  return Palette.getEnabledColors(paletteModel, brand, null).map((c) => ({
    code: c.code, name: c.name, rgb: c.rgb.slice(), lab: Palette.labOf(c.rgb),
  }));
}

// V2 Stage 3：场景模式预设（自动/照片/动漫/像素画）——只改默认参数，用户可再手动覆盖
function onSceneChange() {
  const presets = {
    auto:  { cleanup: 2, maxColors: 24, auto: true },   // 适中默认
    photo: { cleanup: 1, maxColors: 0,  auto: true },   // 保留层次/肤色/光影，低清理
    anime: { cleanup: 3, maxColors: 16, auto: true },   // 轮廓/大色块/高对比，高清理
    pixel: { cleanup: 0, maxColors: 0,  auto: false },  // 保留源像素，最近邻缩放（后端）
  };
  const p = presets[$("scene").value] || presets.auto;
  $("cleanupLevel").value = p.cleanup;
  $("maxColors").value = p.maxColors;
  $("autoSimplifyChk").checked = p.auto;
  if (imageMetadata) renderPlans(); // 方案卡跟随场景刷新
  setStatus("场景模式：" + $("scene").selectedOptions[0].textContent);
}

// ---------------------------------------------------------------------------
// V2 Stage 4：智能方案推荐
// ---------------------------------------------------------------------------
function enabledColorsForPlan() {
  if (!paletteModel) return 0;
  return Palette.getEnabledColors(paletteModel, getActiveBrand(), null).length;
}

function renderPlans() {
  const box = $("planCards");
  if (!imageMetadata || !paletteModel) { box.innerHTML = ""; return; }
  const plans = Planner.recommendPlans(imageMetadata, enabledColorsForPlan(), $("scene").value);
  box.innerHTML = "";
  // 原图 dataURL 用作方案卡内示意图（持久化，不依赖 File 生命周期）
  const thumb = imageMetadata.thumbDataUrl;
  plans.forEach((p) => {
    const ratio = p.height / p.width; // 卡片预览盒纵横比（宽/高 > 1 为横）
    // 有原图时覆盖 CSS 棋盘格 fallback：内联 background 简写特异性最高
    const aspectStyle = thumb
      ? `aspect-ratio:${p.width} / ${p.height};`
        + `background:url('${thumb.replace(/'/g, "%27")}') center/contain no-repeat #fbfaf8;`
      : `aspect-ratio:${p.width} / ${p.height};`;
    const card = document.createElement("div");
    card.className = "plan-card" + (p.id === "recommended" ? " recommended" : "");
    card.innerHTML =
      `<div class="plan-preview"><div class="plan-aspect" style="${aspectStyle}"></div></div>` +
      `<div class="plan-name">${p.name}</div>` +
      `<div class="plan-meta">${p.width} × ${p.height} ｜ ${p.requestedColors} 色 ｜ 约 ${p.estimatedBeads.toLocaleString()} 颗</div>` +
      `<div class="plan-diff diff-${p.id}">难度：${p.difficulty}</div>` +
      `<button class="btn sm primary plan-use" data-id="${p.id}">使用此方案</button>`;
    box.appendChild(card);
  });
  box.querySelectorAll(".plan-use").forEach((btn) => {
    btn.addEventListener("click", () => {
      const plan = plans.find((p) => p.id === btn.getAttribute("data-id"));
      if (plan) usePlan(plan);
    });
  });
}

// 应用方案：写入手动参数（高级设置同步可见），然后直接生成
function usePlan(plan) {
  if (!hasImage) return;
  $("sizeMode").value = "width";
  $("width").value = plan.width;
  $("colorCount").value = String(plan.requestedColors);
  $("scene").value = plan.scene;
  onSceneChange();
  updateHeightHint();
  setStatus("已采用方案「" + plan.name + "」，正在生成…");
  onGenerate();
}

async function enterEditor(result, originalSnapshot) {
  currentResult = result;
  // V2 Stage 6：新生成 -> 新建制作进度（独立于 editorState）
  buildKey = generateBuildKey();
  buildState = Build.createBuildState(29, 29);
  buildMode = false; buildSplit = null; buildDrag = null;
  $("buildPanel").classList.add("hidden");
  const W = result.grid.width, H = result.grid.height;
  const cells = result.grid.cells.map((c) => Engine.cloneCell(c));
  editorState = {
    originalResult: originalSnapshot || result,   // Stage 3：原始转换快照（只读）
    cells: cells,
    width: W, height: H,
    brand: result.params.brand,
    series: Palette.defaultSeries(paletteModel, result.params.brand),
    colors: [], codeMap: {}, symbols: SYMBOLS_GLOBAL,
    selectedColor: null, tool: "select",
    history: [], redoStack: [],
    dirty: false, selectedIndex: null,
    highlightOn: false, viewOriginal: false,
    quantK: result.stats.quantK,
    stats: result.stats, legend: result.legend, usage: {}, validation: result.validation,
    baseCell: 0, viewScale: 1, panX: 0, panY: 0,   // Stage 7 视图状态
  };
  await loadColors(editorState.brand, editorState.series);
  editorState.selectedColor = editorState.colors.length ? editorState.colors[0].code : null;
  // 视图初始化：基准格像素（100% 视图下的格像素），默认从适应屏幕开始
  editorState.baseCell = View.metrics(W, H);
  editorState.viewScale = 1;
  editorState.panX = 0;
  editorState.panY = 0;

  // 重置工具栏到默认
  document.querySelectorAll(".tool-seg .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.tool === "select"));
  $("highlightChk").checked = false;
  $("editorGroup").classList.remove("hidden");
  $("emptyState").classList.add("hidden");

  recomputeAll();
  fitToScreen();
  renderStats();
  renderLegend();
  renderPalette();
  renderSelectedInfo();
  updateEditorControls();
  renderMaterialList();          // V2 Stage 2：材料清单
  renderOptMetrics();            // V2 Stage 3：优化指标
  setViewSeg("opt");             // 默认显示「优化结果」
  setStatus(result.validation.sum_check_pass ? "生成完成 ✓ 校验通过" : "生成完成 ✗ 校验失败");
}

// V2 Stage 3：优化指标（使用颜色数 / 清理小区域 / 合并颜色数）
function renderOptMetrics() {
  const box = $("optMetrics");
  if (!optimizeMetrics || !editorState) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  box.innerHTML =
    `<span class="om-item">使用颜色数：<b>${optimizeMetrics.usedInitial} → ${optimizeMetrics.usedFinal}</b></span>` +
    `<span class="om-item">清理小区域：<b>${optimizeMetrics.cleanedRemoved} 格</b></span>` +
    `<span class="om-item">合并颜色：<b>${optimizeMetrics.mergedColors} 种</b></span>`;
}

// 视图切换：优化结果 / 原始转换（viewOriginal 复用现有只读机制）
function setViewSeg(mode) {
  const raw = mode === "raw";
  document.querySelectorAll("#viewSeg .seg-btn").forEach((b) =>
    b.classList.toggle("active", (b.dataset.view === "raw") === raw));
  if (editorState) {
    editorState.viewOriginal = raw;
    renderBoard(); renderStats(); renderLegend(); updateEditorControls();
  }
}

// ---------------------------------------------------------------------------
// V2 Stage 6：制作模式（Build Mode）
// ---------------------------------------------------------------------------
function generateBuildKey() {
  return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function buildStorageKey() { return "perler_build_v1_" + buildKey; }
function persistBuild() {
  if (!buildState) return;
  try { localStorage.setItem(buildStorageKey(), JSON.stringify(Build.serialize(buildState))); } catch (e) {}
  if (buildMode) renderBuildPanel();
}
function firstUsedColorOfBoard(idx) {
  const board = buildSplit.boards[idx];
  const usage = {};
  for (const c of board.cells) if (!c.empty) usage[c.code] = (usage[c.code] || 0) + 1;
  const codes = Object.keys(usage);
  if (!codes.length) return null;
  codes.sort((a, b) => usage[b] - usage[a] || (a < b ? -1 : 1));
  return codes[0];
}
function applyBuildBoardSize() {
  if (!buildState || !editorState) return;
  const sel = $("buildBoardSize").value;
  let w = parseInt(sel, 10), h = parseInt(sel, 10);
  if (sel === "custom") {
    w = Math.max(1, parseInt($("buildBoardW").value, 10) || 29);
    h = Math.max(1, parseInt($("buildBoardH").value, 10) || 29);
    $("buildCustomField").classList.remove("hidden");
  } else {
    $("buildCustomField").classList.add("hidden");
  }
  buildState = Build.deserialize(
    Object.assign({}, Build.serialize(buildState), { boardWidth: w, boardHeight: h }),
    w, h
  );
  if (buildMode) {
    buildSplit = Splitter.splitPattern(
      { width: editorState.width, height: editorState.height, cells: editorState.cells }, w, h);
    buildActive = Math.min(buildActive, buildSplit.boards.length - 1);
    buildColor = firstUsedColorOfBoard(buildActive);
    fitToBoard();
    renderBuildBoard();
  }
  persistBuild();
  setStatus("板尺寸：" + w + "×" + h);
}
function enterBuildMode() {
  if (!editorState) return;
  if (!buildState) buildState = Build.createBuildState(29, 29);
  buildMode = true;
  buildSplit = Splitter.splitPattern(
    { width: editorState.width, height: editorState.height, cells: editorState.cells },
    buildState.boardWidth, buildState.boardHeight);
  buildActive = Math.min(buildActive, buildSplit.boards.length - 1);
  buildColor = firstUsedColorOfBoard(buildActive);
  buildView = "full";
  const preset = [29, 30, 50].includes(buildState.boardWidth) ? String(buildState.boardWidth) : "custom";
  $("buildBoardSize").value = preset;
  if (preset === "custom") {
    $("buildBoardW").value = buildState.boardWidth;
    $("buildBoardH").value = buildState.boardHeight;
    $("buildCustomField").classList.remove("hidden");
  }
  applyBuildBoardSize(); // 同步分板（幂等）
  $("buildPanel").classList.remove("hidden");
  $("editorGroup").classList.add("hidden");
  syncBuildViewSeg();
  fitToBoard();
  renderBuildBoard();
  renderBuildPanel();
  switchTab("build");
  setStatus("制作模式：" + buildSplit.boards[buildActive].id + " / " + buildSplit.boards.length);
}
function exitBuildMode() {
  buildMode = false;
  $("buildPanel").classList.add("hidden");
  $("editorGroup").classList.remove("hidden");
  renderBoard();
  switchTab("workspace");
  setStatus("已返回编辑模式（图纸未被修改）");
}
function syncBuildViewSeg() {
  document.querySelectorAll("#buildViewSeg .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.bv === buildView));
}
function fitToBoard() {
  if (!buildMode || !buildSplit) return;
  const board = buildSplit.boards[buildActive];
  const vp = $("viewport");
  const cssW = vp.clientWidth || 600, cssH = vp.clientHeight || 600;
  editorState.baseCell = View.metrics(editorState.width, editorState.height);
  editorState.viewScale = View.fitScale(cssW, cssH, board.width, board.height, editorState.baseCell);
  const eff = editorState.baseCell * editorState.viewScale;
  editorState.panX = (cssW - View.RULER - board.width * eff) / 2 - board.startX * eff;
  editorState.panY = (cssH - View.RULER - board.height * eff) / 2 - board.startY * eff;
  renderBuildBoard();
}
function renderBuildBoard() {
  if (!buildMode || !buildSplit || !editorState) return;
  const board = buildSplit.boards[buildActive];
  const canvas = $("board");
  const vp = $("viewport");
  const cssW = vp.clientWidth || 600, cssH = vp.clientHeight || 600;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = cssW + "px";
  canvas.style.height = cssH + "px";
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const baseCell = editorState.baseCell;
  const eff = baseCell * editorState.viewScale;
  const RULER = View.RULER;
  const bx0 = RULER + editorState.panX + board.startX * eff;
  const by0 = RULER + editorState.panY + board.startY * eff;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(bx0, by0, board.width * eff, board.height * eff);
  ctx.save();
  ctx.translate(RULER + editorState.panX, RULER + editorState.panY);
  ctx.scale(editorState.viewScale, editorState.viewScale);
  ctx.beginPath();
  ctx.rect(board.startX * baseCell, board.startY * baseCell, board.width * baseCell, board.height * baseCell);
  ctx.clip();
  for (const cell of board.cells) drawBuildCell(ctx, cell, baseCell);
  ctx.strokeStyle = "rgba(80,80,80,0.45)";
  ctx.lineWidth = 1 / editorState.viewScale;
  ctx.beginPath();
  for (let gx = board.startX; gx <= board.startX + board.width; gx++) {
    ctx.moveTo(gx * baseCell + 0.5, board.startY * baseCell);
    ctx.lineTo(gx * baseCell + 0.5, (board.startY + board.height) * baseCell);
  }
  for (let gy = board.startY; gy <= board.startY + board.height; gy++) {
    ctx.moveTo(board.startX * baseCell, gy * baseCell + 0.5);
    ctx.lineTo((board.startX + board.width) * baseCell, gy * baseCell + 0.5);
  }
  ctx.stroke();
  ctx.restore();
  drawRulers(ctx, cssW, cssH, editorState.width, editorState.height, eff, editorState.panX, editorState.panY);
  // 板号角标（屏幕空间）
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(bx0 + 2, by0 + 2, 28, 18);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 12px monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(board.id, bx0 + 6, by0 + 12);
  const pct = Math.round(editorState.viewScale * 100);
  $("gridInfo").textContent = `板 ${board.id} ${board.width}×${board.height} ｜ 全图 ${editorState.width}×${editorState.height} ｜ ${pct}%`;
}
function drawBuildCell(ctx, cell, baseCell) {
  const done = Build.isCompleted(buildState, cell.x, cell.y);
  const x = cell.x * baseCell, y = cell.y * baseCell;
  if (cell.empty) { ctx.fillStyle = "#e3e3e3"; ctx.fillRect(x, y, baseCell, baseCell); return; }
  let dim = false;
  if (buildView === "color" && buildColor && cell.code !== buildColor) dim = true;
  if (buildView === "todo" && done) dim = true;
  let r = cell.rgb[0], g = cell.rgb[1], b = cell.rgb[2];
  if (dim) { r = Math.round(r * 0.3 + 200 * 0.7); g = Math.round(g * 0.3 + 200 * 0.7); b = Math.round(b * 0.3 + 200 * 0.7); }
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(x, y, baseCell, baseCell);
  const eff = baseCell * editorState.viewScale;
  if (currentMode === "code" && eff >= 10) {
    ctx.fillStyle = luminance(r, g, b) > 140 ? "#000" : "#fff";
    ctx.font = `${Math.floor(baseCell * 0.42)}px monospace`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(cell.code, x + baseCell / 2, y + baseCell / 2);
  } else if (currentMode === "symbol" && eff >= 8) {
    ctx.fillStyle = luminance(r, g, b) > 140 ? "rgba(0,0,0,.7)" : "rgba(255,255,255,.85)";
    ctx.font = `${Math.floor(baseCell * 0.7)}px sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(symbolForCode(cell.code), x + baseCell / 2, y + baseCell / 2);
  }
  if (done) {
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    ctx.font = `bold ${Math.max(9, baseCell * 0.55)}px sans-serif`;
    ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    ctx.fillText("✓", x + baseCell - 2, y + baseCell - 2);
  }
}
function renderBuildPanel() {
  if (!buildMode || !buildSplit) return;
  const board = buildSplit.boards[buildActive];
  const all = Build.progress(buildState, editorState.cells);
  const bd = Build.progress(buildState, board.cells);
  $("buildBoardPos").textContent = board.id;
  $("buildBoardTotal").textContent = " / " + buildSplit.boards.length;
  $("buildOverallPct").textContent = all.percent + "%";
  $("buildPrevBtn").disabled = buildActive <= 0;
  $("buildNextBtn").disabled = buildActive >= buildSplit.boards.length - 1;
  $("buildUndoBtn").disabled = !Build.canUndo(buildState);
  const colorList = $("buildColorList");
  colorList.innerHTML = "";
  const usage = {};
  for (const c of board.cells) if (!c.empty) usage[c.code] = (usage[c.code] || 0) + 1;
  const codes = Object.keys(usage).sort((a, b) => usage[b] - usage[a] || (a < b ? -1 : 1));
  codes.forEach((code) => {
    const colorCells = board.cells.filter((c) => c.code === code);
    const pr = Build.progress(buildState, colorCells);
    const entry = editorState.codeMap[code];
    const rgb = entry ? entry.rgb : [128, 128, 128];
    const item = document.createElement("div");
    item.className = "build-color-item" + (code === buildColor ? " active" : "");
    item.innerHTML =
      `<span class="bc-swatch" style="background:rgb(${rgb[0]},${rgb[1]},${rgb[2]})"></span>` +
      `<span class="bc-code">${code}</span>` +
      `<span class="bc-name">${entry ? entry.name : ""}</span>` +
      `<span class="bc-meta">${pr.completed}/${pr.total}</span>`;
    item.addEventListener("click", () => {
      buildColor = code;
      buildView = "color";
      syncBuildViewSeg();
      renderBuildBoard();
      renderBuildPanel();
    });
    colorList.appendChild(item);
  });
  let statsHtml =
    `<div class="bs-row">作品拼豆：<b>${all.completed} / ${all.total}</b>（剩余 ${all.remaining}）</div>` +
    `<div class="bs-row">当前板 <b>${board.id}</b>：${bd.completed}/${bd.total}（${bd.percent}%）</div>`;
  if (buildColor) {
    const colorCells = board.cells.filter((c) => c.code === buildColor);
    const pr = Build.progress(buildState, colorCells);
    statsHtml += `<div class="bs-row">颜色 <b>${buildColor}</b>：需要 ${pr.total} 已完成 ${pr.completed} 剩余 ${pr.remaining}（${pr.percent}%）</div>`;
  }
  $("buildStats").innerHTML = statsHtml;
  const doneBox = $("buildBoardDone");
  if (bd.total > 0 && bd.remaining === 0) {
    $("buildDoneBoard").textContent = board.id;
    const next = buildSplit.boards[buildActive + 1];
    $("buildNextName").textContent = next ? next.id : "全部完成";
    $("buildNextDoneBtn").disabled = !next;
    doneBox.classList.remove("hidden");
  } else {
    doneBox.classList.add("hidden");
  }
  $("buildHint").textContent = buildView === "color" && buildColor
    ? "正在制作 " + buildColor + "：点击/拖动标记完成，未选颜色弱化显示"
    : (buildView === "todo" ? "仅显示未完成格；已完成格弱化" : "点击或拖动格子标记完成；「标记当前颜色全部完成」可撤销");
}

async function loadColors(brand, series) {
  // 优先用本地 palette 模型（含导入色卡与禁用状态），按品牌+系列取「启用」颜色
  const colors = Palette.getEnabledColors(paletteModel, brand, series || null).map((c) => ({
    code: c.code, name: c.name, rgb: c.rgb.slice(),
  }));
  editorState.colors = colors;
  editorState.codeMap = Engine.buildCodeMap(colors);
}

// ---------------------------------------------------------------------------
// 色卡管理 / 导入 / 导出（V2 Stage 1）
// ---------------------------------------------------------------------------
function togglePaletteManage() {
  const box = $("paletteManage");
  box.classList.toggle("hidden");
  if (!box.classList.contains("hidden")) renderPaletteManage();
}

function renderPaletteManage() {
  const box = $("paletteManage");
  if (!paletteModel) return;
  const brand = getActiveBrand();
  const series = getActiveSeries();
  const colors = Palette.getColors(paletteModel, brand, series);
  box.innerHTML = "";
  if (!colors.length) {
    box.innerHTML = `<div class="palette-manage-empty">该品牌/系列暂无颜色，可点击「导入色卡」添加真实色卡。</div>`;
    return;
  }
  colors.forEach((c) => {
    const enabled = Palette.isEnabled(paletteModel, c.code);
    const rgb = c.rgb;
    const item = document.createElement("div");
    item.className = "palette-manage-item" + (enabled ? "" : " disabled");
    item.innerHTML =
      `<span class="pm-swatch" style="background:rgb(${rgb[0]},${rgb[1]},${rgb[2]})"></span>` +
      `<span class="pm-code">${c.code}</span>` +
      `<span class="pm-name">${c.name}</span>` +
      `<span class="pm-rgb">rgb(${rgb[0]},${rgb[1]},${rgb[2]})</span>` +
      `<label class="pm-toggle"><input type="checkbox" data-code="${c.code}" ${enabled ? "checked" : ""}/> 启用</label>`;
    box.appendChild(item);
  });
  box.querySelectorAll("input[data-code]").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const code = e.target.getAttribute("data-code");
      Palette.setEnabled(paletteModel, code, e.target.checked);
      const brand = getActiveBrand(), series = getActiveSeries();
      await loadColors(brand, series);
      renderPalette();
      renderPaletteManage();
    });
  });
}

async function onPaletteFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(String(reader.result));
      const res = Palette.validatePalette(obj);
      if (!res.valid) {
        const msg = res.errors[0] + (res.errors.length > 1 ? ` 等 ${res.errors.length} 处错误` : "");
        showWarn("导入失败：" + msg);
        setStatus("色卡导入失败");
        return;
      }
      paletteModel = Palette.mergeModel(paletteModel, res.model);
      populateBrands();
      if (editorState) loadColors(getActiveBrand(), getActiveSeries()).then(() => renderPalette());
      if (!$("paletteManage").classList.contains("hidden")) renderPaletteManage();
      setStatus("色卡导入成功");
    } catch (err) {
      showWarn("导入失败：文件不是合法 JSON（" + err.message + "）");
      setStatus("色卡导入失败");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
}

function exportPalette() {
  if (!paletteModel) return;
  const obj = Palette.exportModel(paletteModel, getActiveBrand());
  const text = JSON.stringify(obj, null, 2);
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `palette_${getActiveBrand()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus("已导出色卡：" + getActiveBrand());
}

// ---------------------------------------------------------------------------
// 我的拼豆 / 库存（V2 Stage 2）
// ---------------------------------------------------------------------------
function loadInventory() {
  try { inventory = Inventory.load(); } catch (e) { inventory = {}; }
}
function persistInventory() {
  try { Inventory.save(null, inventory); } catch (e) {}
}
function renderInventoryManage() {
  const list = $("invList");
  if (!paletteModel) return;
  const brand = getActiveBrand();
  const colors = Palette.getColors(paletteModel, brand, null); // 全系列
  const q = ($("invSearch").value || "").trim().toLowerCase();
  list.innerHTML = "";
  if (!colors.length) {
    list.innerHTML = `<div class="palette-manage-empty">该品牌暂无颜色，可先「导入色卡」。</div>`;
    return;
  }
  colors
    .filter((c) => !q || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
    .forEach((c) => {
      const qty = Inventory.getQty(inventory, c.brand, c.series, c.code);
      const show = qty === null ? "" : (Inventory.isAbundant(inventory, c.brand, c.series, c.code) ? "充足" : qty);
      const item = document.createElement("div");
      item.className = "inv-item";
      item.innerHTML =
        `<span class="inv-swatch" style="background:rgb(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]})"></span>` +
        `<span class="inv-code">${c.code}</span>` +
        `<span class="inv-name" title="${c.name}">${c.name}</span>` +
        `<input class="inv-input" type="text" inputmode="numeric" data-brand="${c.brand}" data-series="${c.series}" data-code="${c.code}" value="${show}" placeholder="${qty === null ? "未记录" : "数量"}" />` +
        `<span class="inv-actions">` +
        `<button class="btn sm inv-own" data-brand="${c.brand}" data-series="${c.series}" data-code="${c.code}" title="标记为拥有（数量充足）">有</button>` +
        `<button class="btn sm inv-clear" data-brand="${c.brand}" data-series="${c.series}" data-code="${c.code}" title="清空（回到未记录）">清空</button>` +
        `</span>`;
      list.appendChild(item);
    });
  list.querySelectorAll(".inv-input").forEach((inp) => {
    inp.addEventListener("change", (e) => {
      const brand = e.target.getAttribute("data-brand");
      const series = e.target.getAttribute("data-series");
      const code = e.target.getAttribute("data-code");
      const v = e.target.value.trim();
      if (v === "") inventory = Inventory.clear(inventory, brand, series, code);
      else if (v === "充足") { /* 保持 ABUNDANT */ }
      else if (/^\d+$/.test(v)) inventory = Inventory.setQty(inventory, brand, series, code, parseInt(v, 10));
      /* 其他非法输入：不修改，re-render 回退 */
      persistInventory();
      renderInventoryManage();
      if (editorState) renderMaterialList();
    });
  });
  list.querySelectorAll(".inv-own").forEach((btn) => {
    btn.addEventListener("click", () => {
      const brand = btn.getAttribute("data-brand");
      const series = btn.getAttribute("data-series");
      const code = btn.getAttribute("data-code");
      inventory = Inventory.setOwned(inventory, brand, series, code);
      persistInventory();
      renderInventoryManage();
      if (editorState) renderMaterialList();
    });
  });
  list.querySelectorAll(".inv-clear").forEach((btn) => {
    btn.addEventListener("click", () => {
      const brand = btn.getAttribute("data-brand");
      const series = btn.getAttribute("data-series");
      const code = btn.getAttribute("data-code");
      inventory = Inventory.clear(inventory, brand, series, code);
      persistInventory();
      renderInventoryManage();
      if (editorState) renderMaterialList();
    });
  });
}
function onInventoryFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(String(reader.result));
      const res = Inventory.validateInventory(obj);
      if (!res.valid) {
        const msg = res.errors[0] + (res.errors.length > 1 ? ` 等 ${res.errors.length} 处错误` : "");
        showWarn("库存导入失败：" + msg);
        setStatus("库存导入失败");
        return;
      }
      inventory = Inventory.setBulk(inventory, Inventory.serialize(res.inv).entries);
      persistInventory();
      renderInventoryManage();
      if (editorState) renderMaterialList();
      setStatus("库存导入成功");
    } catch (err) {
      showWarn("库存导入失败：文件不是合法 JSON（" + err.message + "）");
      setStatus("库存导入失败");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
}
function onInventoryExport() {
  const brand = getActiveBrand();
  const obj = Inventory.serialize(inventory, brand);
  const text = JSON.stringify(obj, null, 2);
  downloadBlob(new Blob([text], { type: "application/json;charset=utf-8" }), "inventory_" + brand + ".json");
  setStatus("已导出库存：" + brand);
}

// ---------------------------------------------------------------------------
// 材料清单 + 购物清单（V2 Stage 2）
// ---------------------------------------------------------------------------
function renderMaterialList() {
  if (!editorState) return;
  const bom = Inventory.computeBOM(editorState.legend, inventory, editorState.brand, paletteModel);
  const list = $("materialList");
  if (!bom.rows.length) { $("materialGroup").classList.add("hidden"); return; }
  $("materialGroup").classList.remove("hidden");
  const rowsHtml = bom.rows.map((r) => {
    const rgb = r.rgb;
    const stClass = r.status === "库存充足" ? "st-ok" : (r.status === "需要购买" ? "st-warn" : "st-unk");
    return `<tr${r.missing > 0 ? ' class="row-missing"' : ""}>` +
      `<td><span class="bom-swatch" style="background:rgb(${rgb[0]},${rgb[1]},${rgb[2]})"></span></td>` +
      `<td>${r.code}</td><td>${r.name}</td><td>${r.required}</td><td>${r.owned}</td>` +
      `<td>${r.missing}</td><td class="${stClass}">${r.status}</td></tr>`;
  }).join("");
  list.innerHTML =
    `<table class="bom-table"><thead><tr><th></th><th>色号</th><th>名称</th><th>需要</th><th>库存</th><th>缺少</th><th>状态</th></tr></thead>` +
    `<tbody>${rowsHtml}</tbody></table>`;
  const t = bom.totals;
  $("materialTotals").innerHTML =
    `<div class="mt-row">总拼豆：<b>${t.required}</b></div>` +
    `<div class="mt-row">已有覆盖：<b>${t.covered}</b></div>` +
    `<div class="mt-row ${t.missing > 0 ? "mt-miss" : "mt-ok"}">缺少：<b>${t.missing}</b></div>` +
    `<div class="mt-row ${t.missingColors > 0 ? "mt-miss" : "mt-ok"}">缺少颜色数：<b>${t.missingColors}</b></div>`;
}
function exportShoppingCSV() {
  if (!editorState) return;
  const bom = Inventory.computeBOM(editorState.legend, inventory, editorState.brand, paletteModel);
  const csv = "\uFEFF" + Inventory.toShoppingCSV(bom); // UTF-8 BOM 便于 Excel 打开
  downloadText(csv, "shopping_list_" + editorState.brand + ".csv", "text/csv;charset=utf-8");
  setStatus("已导出购物清单 CSV");
}

// ---------------------------------------------------------------------------
// V2 Stage 7：顶部导航（图纸 / 材料 / 分板 / 制作）
// ---------------------------------------------------------------------------
function switchTab(name) {
  document.querySelectorAll("#mainTabs .tab").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === name));
  const panes = { workspace: "pane-workspace", material: "pane-material", boards: "pane-boards", build: "pane-build" };
  Object.keys(panes).forEach((k) => $(panes[k]).classList.toggle("hidden", k !== name));
  const showCanvas = name === "workspace" || name === "build";
  $("canvasPanel").classList.toggle("hidden", !showCanvas);
  $("contentArea").classList.toggle("hidden", showCanvas);
  $("statsBar").classList.toggle("hidden", name !== "workspace");
  if (name === "material") {
    renderInventoryManage();
    $("materialEmpty").classList.toggle("hidden", !!editorState);
    if (editorState) renderMaterialList();
    else $("materialGroup").classList.add("hidden");
  }
  if (name === "boards") renderBoardsTab();
  if (name === "build") {
    if (!editorState) showToast("请先在「图纸」页上传并生成图纸", "info");
    else if (!buildMode) enterBuildMode();
  }
}

// 分板页签
function applyBoardsSplit() {
  if (!editorState) { showToast("请先在「图纸」页上传并生成图纸", "info"); return; }
  const sel = $("boardsSize").value;
  let w = parseInt(sel, 10), h = parseInt(sel, 10);
  if (sel === "custom") {
    w = Math.max(1, parseInt($("boardsW").value, 10) || 29);
    h = Math.max(1, parseInt($("boardsH").value, 10) || 29);
    $("boardsCustomField").classList.remove("hidden");
  } else {
    $("boardsCustomField").classList.add("hidden");
  }
  boardsSize = { w: w, h: h };
  boardsSplit = Splitter.splitPattern(
    { width: editorState.width, height: editorState.height, cells: editorState.cells }, w, h);
  renderBoardsTab();
  showToast("已分成 " + boardsSplit.rows + "×" + boardsSplit.cols + " = " + boardsSplit.boards.length + " 块", "success");
}
function renderBoardsTab() {
  const hint = $("boardsHint");
  const list = $("boardsList");
  const overview = $("boardsOverview");
  if (!editorState) {
    list.innerHTML = "";
    overview.innerHTML = `<div class="empty-note">尚未生成图纸。请先到「图纸」页上传图片并生成。</div>`;
    hint.textContent = "生成图纸后可在此按板尺寸分板";
    return;
  }
  if (!boardsSplit) {
    boardsSplit = Splitter.splitPattern(
      { width: editorState.width, height: editorState.height, cells: editorState.cells }, boardsSize.w, boardsSize.h);
  }
  hint.textContent = `${boardsSplit.rows} 行 × ${boardsSplit.cols} 列，共 ${boardsSplit.boards.length} 块（板 ${boardsSize.w}×${boardsSize.h}，边缘板可不足整板）`;
  list.innerHTML = "";
  boardsSplit.boards.forEach((b) => {
    const item = document.createElement("div");
    item.className = "board-list-item";
    item.innerHTML =
      `<span class="bl-id">${b.id}</span>` +
      `<span class="bl-size">${b.width}×${b.height}</span>` +
      `<span class="bl-pos">(${b.startX}, ${b.startY})</span>`;
    list.appendChild(item);
  });
  overview.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "boards-grid";
  boardsSplit.boards.forEach((b, i) => {
    const pr = buildState ? Build.progress(buildState, b.cells) : null;
    const card = document.createElement("div");
    card.className = "board-card";
    card.innerHTML =
      `<div class="bc-title">${b.id}</div>` +
      `<div class="bc-meta">${b.width}×${b.height} ｜ 起点 (${b.startX}, ${b.startY})</div>` +
      (pr ? `<div class="bc-progress">制作进度 ${pr.completed}/${pr.total}（${pr.percent}%）</div>` : "") +
      `<button class="btn sm primary" data-go="${i}">去制作</button>`;
    card.querySelector("[data-go]").addEventListener("click", () => gotoBuildBoard(i));
    wrap.appendChild(card);
  });
  overview.appendChild(wrap);
}
function gotoBuildBoard(index) {
  if (!editorState || !boardsSplit) return;
  buildState = Build.deserialize(
    Object.assign({}, Build.serialize(buildState), { boardWidth: boardsSize.w, boardHeight: boardsSize.h }),
    boardsSize.w, boardsSize.h);
  buildActive = Math.min(index, boardsSplit.boards.length - 1);
  enterBuildMode();   // 内部按 buildState 板尺寸重分，index 对应
  switchTab("build");
}

// ---------------------------------------------------------------------------
// 重算 + 渲染
// ---------------------------------------------------------------------------
function recomputeAll() {
  const r = Engine.recompute(
    editorState.cells, editorState.width, editorState.height,
    editorState.codeMap, editorState.symbols, editorState.quantK
  );
  editorState.stats = r.stats;
  editorState.legend = r.legend;
  editorState.usage = r.usage;
  editorState.validation = r.validation;
}

function getSourceCells() {
  if (editorState && editorState.viewOriginal) return editorState.originalResult.grid.cells;
  return editorState ? editorState.cells : (currentResult ? currentResult.grid.cells : []);
}
function activeStats() { return editorState.viewOriginal ? editorState.originalResult.stats : editorState.stats; }
function activeLegend() { return editorState.viewOriginal ? editorState.originalResult.legend : editorState.legend; }
function activeValidation() { return editorState.viewOriginal ? editorState.originalResult.validation : editorState.validation; }

function renderBoard() {
  if (!editorState) return;
  const W = editorState.width, H = editorState.height;
  const cells = getSourceCells();
  const canvas = $("board");
  const vp = $("viewport");
  const cssW = vp.clientWidth || 600;
  const cssH = vp.clientHeight || 600;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = cssW + "px";
  canvas.style.height = cssH + "px";
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const RULER = View.RULER;
  const baseCell = editorState.baseCell;
  const effCell = baseCell * editorState.viewScale;
  const panX = editorState.panX, panY = editorState.panY;

  // 棋盘白底
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(RULER + panX, RULER + panY, W * effCell, H * effCell);

  // 棋盘内容（变换坐标系：基准格像素 + 缩放 + 平移）
  ctx.save();
  ctx.translate(RULER + panX, RULER + panY);
  ctx.scale(editorState.viewScale, editorState.viewScale);
  ctx.beginPath();
  ctx.rect(0, 0, W * baseCell, H * baseCell);
  ctx.clip();
  for (let i = 0; i < cells.length; i++) drawCellAt(ctx, cells[i], i);

  // 网格线（批量绘制，线宽按缩放反比，保持屏幕 1px）
  ctx.strokeStyle = "rgba(80,80,80,0.45)";
  ctx.lineWidth = 1 / editorState.viewScale;
  ctx.beginPath();
  for (let i = 0; i <= W; i++) { ctx.moveTo(i * baseCell + 0.5, 0); ctx.lineTo(i * baseCell + 0.5, H * baseCell); }
  for (let j = 0; j <= H; j++) { ctx.moveTo(0, j * baseCell + 0.5); ctx.lineTo(W * baseCell, j * baseCell + 0.5); }
  ctx.stroke();
  ctx.restore();

  // 选中格高亮边框（屏幕空间，保证 2px 清晰）
  if (editorState.selectedIndex != null && !editorState.viewOriginal) {
    const c = editorState.cells[editorState.selectedIndex];
    const p = View.gridToScreen(c.x, c.y, panX, panY, effCell);
    ctx.strokeStyle = "#ffd24d";
    ctx.lineWidth = 2;
    ctx.strokeRect(p.sx + 1, p.sy + 1, effCell - 2, effCell - 2);
  }

  // 坐标刻度尺
  drawRulers(ctx, cssW, cssH, W, H, effCell, panX, panY);

  // 信息条
  const pct = Math.round(editorState.viewScale * 100);
  let info = `图纸 ${W} × ${H} ｜ 总格数 ${W * H} ｜ ${pct}%`;
  if (editorState.viewOriginal) info += " ｜ 原始转换";
  else if (editorState.dirty) info += ` ｜ 已修改（${editorState.history.length} 步）`;
  $("gridInfo").textContent = info;
}

function drawCellAt(ctx, cell, index) {
  const baseCell = editorState.baseCell;
  const x = cell.x * baseCell, y = cell.y * baseCell;
  const dim = editorState.highlightOn && editorState.selectedColor &&
    (!cell.empty && cell.code !== editorState.selectedColor);
  if (cell.empty) {
    ctx.fillStyle = "#e3e3e3";
    ctx.fillRect(x, y, baseCell, baseCell);
  } else {
    let r = cell.rgb[0], g = cell.rgb[1], b = cell.rgb[2];
    if (dim) {
      r = Math.round(r * 0.35 + 200 * 0.65);
      g = Math.round(g * 0.35 + 200 * 0.65);
      b = Math.round(b * 0.35 + 200 * 0.65);
    }
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, y, baseCell, baseCell);
    const effCell = baseCell * editorState.viewScale;
    if (currentMode === "code" && effCell >= 10) {
      ctx.fillStyle = luminance(r, g, b) > 140 ? "#000" : "#fff";
      ctx.font = `${Math.floor(baseCell * 0.42)}px monospace`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(cell.code, x + baseCell / 2, y + baseCell / 2);
    } else if (currentMode === "symbol" && effCell >= 8) {
      ctx.fillStyle = luminance(r, g, b) > 140 ? "rgba(0,0,0,.7)" : "rgba(255,255,255,.85)";
      ctx.font = `${Math.floor(baseCell * 0.7)}px sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(symbolForCode(cell.code), x + baseCell / 2, y + baseCell / 2);
    }
  }
}

function luminance(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
function symbolForCode(code) {
  const leg = editorState ? editorState.legend.find((l) => l.code === code) : null;
  return leg ? leg.symbol : "●";
}

function renderStats() {
  const s = activeStats();
  const v = activeValidation();
  let html = `
    <div class="row"><span>图纸尺寸</span><b>${editorState.width} × ${editorState.height}</b></div>
    <div class="row"><span>总格数</span><b>${s.total}</b></div>
    <div class="row"><span>有效拼豆</span><b>${s.beads}</b></div>
    <div class="row"><span>空白/透明</span><b>${s.empty}</b></div>
    <div class="row"><span>使用颜色</span><b>${s.usedColors} 种</b></div>
    <div class="row"><span>量化色数 k</span><b>${s.quantK}</b></div>`;
  if (editorState.dirty && !editorState.viewOriginal) {
    html += `<div class="row" style="border:none;margin-top:4px;color:var(--accent)"><span>状态</span><b>已修改（${editorState.history.length} 步）</b></div>`;
  } else if (!editorState.viewOriginal) {
    html += `<div class="row" style="border:none;margin-top:4px;color:var(--text-dim)"><span>状态</span><b>未修改</b></div>`;
  }
  if (!v.sum_check_pass) {
    html += `<div class="warn">⚠ 校验失败：Σ=${v.sum} ≠ 期望 ${v.expected}</div>`;
  } else {
    html += `<div class="row" style="border:none;margin-top:4px;color:var(--accent-2)"><span>校验</span><b>Σ 数量 = 总格数 ✓</b></div>`;
  }
  $("stats").innerHTML = html;
}

function renderLegend() {
  const box = $("legend");
  box.innerHTML = "";
  activeLegend().forEach((l) => {
    const [r, g, b] = l.rgb;
    const item = document.createElement("div");
    item.className = "legend-item";
    const sym = l.symbol || "●";
    item.innerHTML =
      `<span class="legend-sym" style="color:rgb(${r},${g},${b})">${sym}</span>` +
      `<span class="legend-swatch" style="background:rgb(${r},${g},${b})"></span>` +
      `<span><b>${l.code}</b> ${l.name}</span>` +
      `<span class="legend-meta">${l.count} 颗 · 拼豆占比 ${l.ratioOfBeads}%</span>`;
    item.title = "点击：选为画笔颜色";
    item.addEventListener("click", () => pickBrushColor(l.code));
    box.appendChild(item);
  });
}

// ---------------------------------------------------------------------------
// 色卡面板
// ---------------------------------------------------------------------------
function renderPalette() {
  if (!editorState) return;
  const box = $("palette");
  box.innerHTML = "";
  const q = ($("paletteSearch").value || "").trim().toLowerCase();
  const sort = $("paletteSort").value;
  let list = editorState.colors.slice();
  if (q) list = list.filter((c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
  if (sort === "usage") {
    list.sort((a, b) => (editorState.usage[b.code] || 0) - (editorState.usage[a.code] || 0) || (a.code < b.code ? -1 : 1));
  } else {
    list.sort((a, b) => (a.code < b.code ? -1 : 1));
  }
  list.forEach((c) => {
    const cnt = editorState.usage[c.code] || 0;
    const item = document.createElement("div");
    item.className = "palette-item" + (c.code === editorState.selectedColor ? " selected" : "");
    item.innerHTML =
      `<span class="p-swatch" style="background:rgb(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]})"></span>` +
      `<span class="p-info"><span class="p-code">${c.code}</span><span class="p-name">${c.name}</span></span>` +
      `<span class="p-count">${cnt} 颗</span>`;
    item.addEventListener("click", () => setSelectedColor(c.code));
    box.appendChild(item);
  });
}

function updateCurrentColorBox() {
  const code = editorState.selectedColor;
  const entry = code ? editorState.codeMap[code] : null;
  if (entry) {
    $("ccSwatch").style.background = `rgb(${entry.rgb[0]},${entry.rgb[1]},${entry.rgb[2]})`;
    $("ccCode").textContent = entry.code;
    $("ccName").textContent = entry.name;
  } else {
    $("ccSwatch").style.background = "#555";
    $("ccCode").textContent = "—";
    $("ccName").textContent = "";
  }
}

// 选色：设置当前颜色；若在“选择”工具下且已选中某格，则直接改该格颜色
function setSelectedColor(code) {
  if (!editorState) return;
  editorState.selectedColor = code;
  updateCurrentColorBox();
  if (editorState.tool === "select" && editorState.selectedIndex != null && !editorState.viewOriginal) {
    const idx = editorState.selectedIndex;
    const cell = editorState.cells[idx];
    const entry = editorState.codeMap[code];
    if (entry && (cell.empty || cell.code !== code)) {
      commit(Engine.buildRecolor(editorState.cells, idx, entry));
      renderBoard();
    }
  }
  renderPalette();
}

// 图例点击：仅选为画笔色（不触发改格）
function pickBrushColor(code) {
  if (!editorState) return;
  editorState.selectedColor = code;
  updateCurrentColorBox();
  renderPalette();
}

// ---------------------------------------------------------------------------
// 选中格信息
// ---------------------------------------------------------------------------
function renderSelectedInfo() {
  if (!editorState) return;
  const idx = editorState.selectedIndex;
  if (idx == null) { $("selInfo").textContent = "未选中格子（选择工具下点击画布）"; return; }
  const c = editorState.cells[idx];
  const rgb = c.empty ? "—" : `rgb(${c.rgb[0]}, ${c.rgb[1]}, ${c.rgb[2]})`;
  const status = c.empty ? "空白（不放豆）" : "有效拼豆";
  $("selInfo").innerHTML =
    `坐标：X ${c.x} ｜ Y ${c.y}\n色号：${c.empty ? "—" : c.code} ｜ ${c.empty ? "—" : c.name}\nRGB：${rgb}\n状态：${status}`;
}

// ---------------------------------------------------------------------------
// 编辑：提交 / 撤销 / 重做
// ---------------------------------------------------------------------------
function commit(changes) {
  if (!changes || !changes.length) return;
  const usageBefore = Object.assign({}, editorState.usage);
  Engine.applyChanges(editorState.cells, changes, "after");
  editorState.history.push({ changes: changes });
  if (editorState.history.length > 100) editorState.history.shift();
  editorState.redoStack = [];
  editorState.dirty = true;
  recomputeAll();
  const newCodes = Engine.newlyUsedCodes(usageBefore, editorState.usage);
  if (newCodes.length) {
    showWarn("新增颜色：" + newCodes.join("、") + "（拼豆种类 +" + newCodes.length + "）");
  }
  renderBoard();
  renderStats();
  renderLegend();
  renderPalette();
  updateEditorControls();
  renderMaterialList();          // V2 Stage 2：编辑后刷新材料清单
}

function undo() {
  if (!editorState || !editorState.history.length || editorState.viewOriginal) return;
  const entry = editorState.history.pop();
  Engine.applyChanges(editorState.cells, entry.changes, "before");
  editorState.redoStack.push(entry);
  editorState.dirty = editorState.history.length > 0;
  recomputeAll();
  renderBoard(); renderStats(); renderLegend(); renderPalette(); updateEditorControls(); renderMaterialList();
}

function redo() {
  if (!editorState || !editorState.redoStack.length || editorState.viewOriginal) return;
  const entry = editorState.redoStack.pop();
  Engine.applyChanges(editorState.cells, entry.changes, "after");
  editorState.history.push(entry);
  if (editorState.history.length > 100) editorState.history.shift();
  editorState.dirty = true;
  recomputeAll();
  renderBoard(); renderStats(); renderLegend(); renderPalette(); updateEditorControls(); renderMaterialList();
}

function refreshDirty() { editorState.dirty = editorState.history.length > 0; }

function updateEditorControls() {
  if (!editorState) return;
  const viewing = editorState.viewOriginal;
  $("undoBtn").disabled = viewing || editorState.history.length === 0;
  $("redoBtn").disabled = viewing || editorState.redoStack.length === 0;
  updateCurrentColorBox();
}

// ---------------------------------------------------------------------------
// 画布交互（选择 / 画笔 / 橡皮）
// ---------------------------------------------------------------------------
function canvasToGrid(e) {
  const canvas = $("board");
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const cssX = e.clientX - rect.left;
  const cssY = e.clientY - rect.top;
  // 光标优先落在棋盘范围内才算命中（避免刻度尺区域误触发编辑）
  const res = View.screenToGrid(
    cssX, cssY,
    editorState.panX, editorState.panY,
    editorState.baseCell * editorState.viewScale,
    editorState.width, editorState.height
  );
  return res ? res.index : null;
}

// 制作模式：点击切换完成态；拖动批量标记
function buildMouseDown(e) {
  if (!editorState) return;
  if (e.button === 1) {
    isPanning = true;
    panStart = { mx: e.clientX, my: e.clientY, px: editorState.panX, py: editorState.panY };
    e.preventDefault();
    return;
  }
  const idx = canvasToGrid(e);
  if (idx == null) return;
  const cell = editorState.cells[idx];
  if (cell.empty) return;
  if (buildView === "color" && buildColor && cell.code !== buildColor) return;
  buildDrag = { startX: e.clientX, startY: e.clientY, idx: idx, coords: new Set(), moved: false };
  buildDrag.coords.add(idx);
}

function onCanvasMouseDown(e) {
  if (buildMode) return buildMouseDown(e);
  if (!editorState || editorState.viewOriginal) return;
  // 平移：平移工具 或 鼠标中键
  if (editorState.tool === "pan" || e.button === 1) {
    isPanning = true;
    panStart = { mx: e.clientX, my: e.clientY, px: editorState.panX, py: editorState.panY };
    e.preventDefault();
    return;
  }
  const idx = canvasToGrid(e);
  if (idx == null) return;
  const tool = editorState.tool;
  if (tool === "select") {
    editorState.selectedIndex = idx;
    renderSelectedInfo();
    renderBoard();
    return;
  }
  // brush / eraser：开始拖拽
  isDragging = true;
  dragChanges = new Map();
  dragTouched = new Set();
  applyDragPaint(idx);
  scheduleDragPaint();
}

function onCanvasMouseMove(e) {
  if (isPanning) {
    const dx = e.clientX - panStart.mx;
    const dy = e.clientY - panStart.my;
    editorState.panX = panStart.px + dx;
    editorState.panY = panStart.py + dy;
    schedulePanRender();
    return;
  }
  if (buildMode) {
    if (buildDrag) {
      if (Math.abs(e.clientX - buildDrag.startX) + Math.abs(e.clientY - buildDrag.startY) > 4) buildDrag.moved = true;
      const idx = canvasToGrid(e);
      if (idx != null) buildDrag.coords.add(idx);
    }
    return;
  }
  if (!isDragging) return;
  const idx = canvasToGrid(e);
  if (idx == null) return;
  applyDragPaint(idx);
  scheduleDragPaint();
}

function onWindowMouseUp() {
  if (isPanning) { isPanning = false; panStart = null; return; }
  if (buildMode) {
    if (!buildDrag) return;
    const d = buildDrag;
    buildDrag = null;
    const coords = [];
    d.coords.forEach((i) => {
      const c = editorState.cells[i];
      if (c.empty) return;
      if (buildView === "color" && buildColor && c.code !== buildColor) return;
      coords.push([c.x, c.y]);
    });
    if (!coords.length) return;
    if (!d.moved) {
      buildState = Build.toggleComplete(buildState, coords[0][0], coords[0][1]);
    } else {
      buildState = Build.markCompleted(buildState, coords);
    }
    persistBuild();
    renderBuildBoard();
    renderBuildPanel();
    return;
  }
  if (!isDragging) return;
  isDragging = false;
  const changes = [];
  dragChanges.forEach((v) => changes.push(v));
  dragChanges = null;
  dragTouched = null;
  if (changes.length) commit(changes);
}

// 在拖拽中处理单格：仅在“首次接触”记录 before，“最后一次”记录 after
function applyDragPaint(idx) {
  if (idx == null) return;
  const cell = editorState.cells[idx];
  const tool = editorState.tool;
  let after;
  if (tool === "eraser") {
    if (cell.empty) return;             // 已是空白，无变化
    after = Engine.cloneCell(cell); after.empty = true;
  } else { // brush
    const entry = editorState.codeMap[editorState.selectedColor];
    if (!entry) return;
    if (!cell.empty && cell.code === editorState.selectedColor) return; // 同色，跳过
    after = { x: cell.x, y: cell.y, empty: false, rgb: entry.rgb.slice(), code: entry.code, name: entry.name };
  }
  if (!dragChanges.has(idx)) {
    dragChanges.set(idx, { index: idx, before: Engine.cloneCell(cell), after: after });
  } else {
    dragChanges.get(idx).after = after;
  }
  dragTouched.add(idx);
}

function scheduleDragPaint() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    if (!dragTouched) return;
    const canvas = $("board");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.translate(View.RULER + editorState.panX, View.RULER + editorState.panY);
    ctx.scale(editorState.viewScale, editorState.viewScale);
    ctx.beginPath();
    ctx.rect(0, 0, editorState.width * editorState.baseCell, editorState.height * editorState.baseCell);
    ctx.clip();
    dragTouched.forEach((idx) => {
      const ch = dragChanges.get(idx);
      if (ch) drawCellAt(ctx, ch.after, idx);
    });
    ctx.restore();
    dragTouched.clear();
  });
}

// ---- Stage 7 缩放 / 平移 ----
function schedulePanRender() {
  if (panRaf) return;
  panRaf = true;
  requestAnimationFrame(() => { panRaf = false; if (buildMode) renderBuildBoard(); else renderBoard(); });
}

function zoomBy(factor, clientX, clientY) {
  if (!editorState) return;
  const canvas = $("board");
  const rect = canvas.getBoundingClientRect();
  const mx = (clientX != null ? clientX : rect.left + rect.width / 2) - rect.left;
  const my = (clientY != null ? clientY : rect.top + rect.height / 2) - rect.top;
  const before = editorState.baseCell * editorState.viewScale;
  const newScale = View.clampScale(editorState.viewScale * factor);
  if (newScale === editorState.viewScale) return;
  const after = editorState.baseCell * newScale;
  // 保持光标下的棋盘点不动
  const bx = mx - View.RULER - editorState.panX;
  const by = my - View.RULER - editorState.panY;
  editorState.panX = mx - View.RULER - bx * (after / before);
  editorState.panY = my - View.RULER - by * (after / before);
  editorState.viewScale = newScale;
  if (buildMode) renderBuildBoard(); else renderBoard();
}

function onWheel(e) {
  if (!editorState) return;
  e.preventDefault();
  zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
}

function fitToScreen() {
  if (!editorState) return;
  const vp = $("viewport");
  const cssW = vp.clientWidth || 600;
  const cssH = vp.clientHeight || 600;
  const W = editorState.width, H = editorState.height;
  const scale = View.fitScale(cssW, cssH, W, H, editorState.baseCell);
  editorState.viewScale = scale;
  const eff = editorState.baseCell * scale;
  editorState.panX = (cssW - View.RULER - W * eff) / 2;
  editorState.panY = (cssH - View.RULER - H * eff) / 2;
  renderBoard();
}

// 坐标刻度尺（屏幕空间绘制，只画可见范围）
function drawRulers(ctx, cssW, cssH, W, H, effCell, panX, panY) {
  const RULER = View.RULER;
  ctx.fillStyle = "#e9edf3";
  ctx.fillRect(0, 0, cssW, RULER);
  ctx.fillRect(0, 0, RULER, cssH);
  ctx.fillStyle = "#d7dde6";
  ctx.fillRect(0, 0, RULER, RULER);
  ctx.fillStyle = "#5a6373";
  ctx.font = "10px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const sel = (editorState.selectedIndex != null && !editorState.viewOriginal)
    ? editorState.cells[editorState.selectedIndex] : null;
  const range = View.visibleRange(panX, panY, effCell, cssW, cssH, W, H);
  // 顶部：列 X
  for (let gx = range.gx0; gx <= range.gx1; gx++) {
    const sx = RULER + panX + gx * effCell;
    const major = (gx % 10 === 0), mid = (gx % 5 === 0);
    const len = major ? RULER - 4 : (mid ? RULER - 10 : RULER - 14);
    const hot = sel && sel.x === gx;
    ctx.strokeStyle = hot ? "#4f8cff" : "#9aa3b2";
    ctx.lineWidth = hot ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(sx + 0.5, RULER);
    ctx.lineTo(sx + 0.5, RULER - len);
    ctx.stroke();
    if (major) ctx.fillText(String(gx), sx, RULER / 2);
  }
  // 左侧：行 Y
  for (let gy = range.gy0; gy <= range.gy1; gy++) {
    const sy = RULER + panY + gy * effCell;
    const major = (gy % 10 === 0), mid = (gy % 5 === 0);
    const len = major ? RULER - 4 : (mid ? RULER - 10 : RULER - 14);
    const hot = sel && sel.y === gy;
    ctx.strokeStyle = hot ? "#4f8cff" : "#9aa3b2";
    ctx.lineWidth = hot ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(RULER, sy + 0.5);
    ctx.lineTo(RULER - len, sy + 0.5);
    ctx.stroke();
    if (major) {
      ctx.save();
      ctx.translate(RULER / 2, sy);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(String(gy), 0, 0);
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------------------
// 批量替换色号
// ---------------------------------------------------------------------------
function openBatch() {
  if (!editorState || editorState.viewOriginal) return;
  // 原色号：当前使用中的色号
  const fromSel = $("batchFrom");
  fromSel.innerHTML = "";
  Object.keys(editorState.usage).sort().forEach((code) => {
    const o = document.createElement("option");
    o.value = code; o.textContent = `${code}（${editorState.usage[code]} 颗）`;
    fromSel.appendChild(o);
  });
  // 替换为：全部色卡色
  const toSel = $("batchTo");
  toSel.innerHTML = "";
  editorState.colors.slice().sort((a, b) => (a.code < b.code ? -1 : 1)).forEach((c) => {
    const o = document.createElement("option");
    o.value = c.code; o.textContent = `${c.code} ${c.name}`;
    toSel.appendChild(o);
  });
  $("batchHint").textContent = "";
  $("batchArea").classList.remove("hidden");
}

let batchConfirmPending = null; // 批量替换：按钮二次确认（无 alert 弹窗）
function applyBatch() {
  if (!editorState) return;
  const fromCode = $("batchFrom").value;
  const toCode = $("batchTo").value;
  if (!fromCode || !toCode) return;
  if (fromCode === toCode) { $("batchHint").textContent = "原色号与替换色号相同。"; return; }
  const toEntry = editorState.codeMap[toCode];
  const n = editorState.usage[fromCode] || 0;
  if (n === 0) { $("batchHint").textContent = `原色号 ${fromCode} 当前使用 0 颗，无需替换。`; return; }
  const btn = $("batchApply");
  if (!batchConfirmPending || batchConfirmPending.from !== fromCode || batchConfirmPending.to !== toCode) {
    batchConfirmPending = { from: fromCode, to: toCode };
    btn.textContent = `确认替换 ${n} 颗？再点一次`;
    $("batchHint").textContent = `将把 ${fromCode} 替换为 ${toCode}（共 ${n} 颗，可撤销）。再点一次确认。`;
    setTimeout(() => { if (batchConfirmPending) { batchConfirmPending = null; btn.textContent = "替换"; } }, 4000);
    return;
  }
  batchConfirmPending = null;
  btn.textContent = "替换";
  const changes = Engine.buildBatchReplace(editorState.cells, fromCode, toEntry);
  commit(changes);
  $("batchArea").classList.add("hidden");
}

// ---------------------------------------------------------------------------
// 警告横幅（非阻塞）
// ---------------------------------------------------------------------------
function showWarn(msg) { showToast(msg, "warn"); }

// 统一状态提示：success / warn / error / info（非 alert 弹窗）
function showToast(msg, type) {
  const box = $("toasts");
  const t = document.createElement("div");
  t.className = "toast toast-" + (type || "info");
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 300); }, 3200);
}

function setStatus(t) { $("status").textContent = t; }

// ---------------------------------------------------------------------------
// Stage 8 / 9：导出与工程（纯前端，下载经 Blob；工程打开经 FileReader）
// ---------------------------------------------------------------------------
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function downloadText(text, filename, mime) {
  downloadBlob(new Blob([text], { type: mime || "text/plain;charset=utf-8" }), filename);
}
function exportFileName(ext) {
  return `perler_${editorState.width}x${editorState.height}.${ext}`;
}

// 离屏重绘：始终基于「当前编辑态」(editorState.cells)，无标尺 / 无平移 / 无缩放。
function renderExportCanvas(cellPx, opts) {
  const W = editorState.width, H = editorState.height;
  const cells = editorState.cells;
  const legend = editorState.legend || [];
  const boardW = W * cellPx;

  // ---- 图例布局（先测量确定行数，再设画布高度）----
  let legendH = 0;
  let legendItems = null;
  if (opts.legend && legend.length > 0) {
    legendItems = _layoutLegend(legend, boardW, cellPx);
    const lineH = Math.max(18, cellPx * 1.1);
    const rows = legendItems.length > 0 ? legendItems[legendItems.length - 1].row + 1 : 0;
    legendH = Math.max(36, rows * lineH + 12);
  }

  const canvas = document.createElement("canvas");
  canvas.width = boardW;
  canvas.height = H * cellPx + legendH;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (const c of cells) {
    const x = c.x * cellPx, y = c.y * cellPx;
    if (c.empty) {
      ctx.fillStyle = "#e3e3e3";
    } else {
      ctx.fillStyle = `rgb(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]})`;
    }
    ctx.fillRect(x, y, cellPx, cellPx);
    if (!c.empty && opts.colorCodes && cellPx >= 10) {
      ctx.fillStyle = luminance(c.rgb[0], c.rgb[1], c.rgb[2]) > 140 ? "#000" : "#fff";
      ctx.font = `${Math.floor(cellPx * 0.42)}px monospace`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(c.code, x + cellPx / 2, y + cellPx / 2);
    }
  }

  if (opts.gridLines) {
    ctx.strokeStyle = "rgba(80,80,80,0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= W; i++) { ctx.moveTo(i * cellPx + 0.5, 0); ctx.lineTo(i * cellPx + 0.5, H * cellPx); }
    for (let j = 0; j <= H; j++) { ctx.moveTo(0, j * cellPx + 0.5); ctx.lineTo(W * cellPx, j * cellPx + 0.5); }
    ctx.stroke();
  }

  if (opts.legend && legendItems) _drawLegend(ctx, boardW, H * cellPx, legendH, legendItems);
  return canvas;
}

// 测量图例布局（纯计算，不画），返回每项位置数组（支持自动换行，不截断）
function _layoutLegend(legend, boardW, cellPx) {
  const meas = document.createElement("canvas").getContext("2d");
  const sw = Math.min(20, cellPx - 6);
  const fontPx = Math.max(9, Math.floor(cellPx * 0.32));
  meas.font = `${fontPx}px monospace`;
  const gap = 16, pad = 6;
  let x = pad, row = 0;
  const items = [];
  for (const l of legend) {
    const label = `${l.code} ${l.name} \u00d7${l.count}`;
    const tw = meas.measureText(label).width;
    const itemW = sw + 6 + tw + gap;
    if (x + itemW > boardW - pad && items.length > 0) { row++; x = pad; }
    items.push({ x, row, l, label });
    x += itemW;
  }
  return items;
}

// 绘制图例（使用预计算的布局位置，多行换行全部渲染）
function _drawLegend(ctx, boardW, top, legendH, items) {
  if (!items.length) return;
  const lineH = Math.max(18, legendH / ((items[items.length - 1].row || 0) + 1));
  const sw = Math.min(20, lineH - 6);
  ctx.textBaseline = "middle";
  ctx.font = `${Math.max(9, Math.floor(lineH * 0.55))}px monospace`;
  for (const it of items) {
    const px = it.x;
    const py = top + 6 + it.row * lineH;
    ctx.fillStyle = `rgb(${it.l.rgb[0]},${it.l.rgb[1]},${it.l.rgb[2]})`;
    ctx.fillRect(px, py, sw, sw);
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, sw, sw);
    ctx.fillStyle = "#222";
    ctx.fillText(it.label, px + sw + 6, py + sw / 2);
  }
}

function currentExportOpts() {
  return {
    gridLines: $("expGrid").checked,
    colorCodes: $("expCodes").checked,
    legend: $("expLegend").checked,
  };
}

function exportPNG() {
  if (!editorState) return;
  const cellPx = parseInt($("expRes").value, 10) || 16;
  const canvas = renderExportCanvas(cellPx, currentExportOpts());
  canvas.toBlob((blob) => {
    downloadBlob(blob, exportFileName("png"));
    setStatus("已导出 PNG");
  }, "image/png");
}
function exportCSV() {
  if (!editorState) return;
  const csv = Export.cellsToCSV(editorState.cells, editorState.width, editorState.height);
  downloadText(csv, exportFileName("csv"), "text/csv;charset=utf-8");
  setStatus("已导出 CSV");
}
function exportJSON() {
  if (!editorState) return;
  const obj = Export.serializeProject(editorState);
  // V2 Stage 6：工程 JSON 升级——附带制作进度（旧版无此字段，兼容）
  if (buildKey) obj.buildKey = buildKey;
  if (buildState) obj.build = Build.serialize(buildState);
  downloadText(JSON.stringify(obj, null, 2), exportFileName("json"), "application/json");
  setStatus("已导出 JSON");
}
function exportPDF() {
  if (!editorState) return;
  const cellPx = parseInt($("expRes").value, 10) || 16;
  const canvas = renderExportCanvas(cellPx, currentExportOpts());
  const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
  const b64 = dataUrl.split(",")[1];
  const pdf = Export.buildPDF(canvas.width, canvas.height, b64, {});
  const bytes = Uint8Array.from(pdf, (c) => c.charCodeAt(0) & 0xff);
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), exportFileName("pdf"));
  setStatus("已导出 PDF");
}
function exportXLSX() {
  if (!editorState) return;
  const payload = {
    grid: { width: editorState.width, height: editorState.height, cells: editorState.cells },
    legend: editorState.legend,
  };
  fetch("/api/export_xlsx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  .then((r) => {
    if (!r.ok) return r.json().then((d) => { throw new Error(d.error || "导出失败"); });
    return r.blob();
  })
  .then((blob) => { downloadBlob(blob, exportFileName("xlsx")); setStatus("已导出 XLSX（彩色网格）"); })
  .catch((err) => { showWarn("导出 XLSX 失败：" + err.message); setStatus("导出 XLSX 失败"); });
}

// ---- Stage 9：工程保存 / 打开 ----
function saveProject() {
  if (!editorState) return;
  exportJSON(); // 工程格式 == JSON 导出格式
  setStatus("已保存工程（JSON）");
}
function onProjectFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      let raw = String(reader.result);
      let buildOpts = { buildKey: null, build: null };
      try {
        const parsed = JSON.parse(raw);
        buildOpts.buildKey = parsed.buildKey || null;
        buildOpts.build = parsed.build || null;
      } catch (e) { /* 交给 deserializeProject 报错 */ }
      const proj = Export.deserializeProject(raw);
      enterEditorFromProject(proj, buildOpts);
    } catch (err) {
      showWarn("打开失败：" + err.message);
      setStatus("工程打开失败");
    }
  };
  reader.readAsText(file);
  e.target.value = ""; // 允许重复选择同一文件
}
function synthResult(proj, cells) {
  const total = proj.width * proj.height;
  return {
    grid: { width: proj.width, height: proj.height, cells: cells.map((c) => Engine.cloneCell(c)) },
    stats: proj.stats || { total, beads: cells.filter((c) => !c.empty).length, empty: cells.filter((c) => c.empty).length, usedColors: proj.legend ? proj.legend.length : 0, quantK: proj.params ? proj.params.quantK || 0 : 0 },
    legend: proj.legend || [],
    validation: { sum_check_pass: true, sum: total, expected: total },
    params: { brand: proj.brand, quantK: proj.params ? proj.params.quantK || 0 : 0 },
  };
}
async function enterEditorFromProject(proj, buildOpts) {
  // V2 Stage 6：恢复制作进度（优先 localStorage 最新进度，其次工程内嵌 build；旧工程为空态）
  const opts = buildOpts || {};
  buildKey = opts.buildKey || generateBuildKey();
  buildState = Build.createBuildState(29, 29);
  try {
    const saved = localStorage.getItem("perler_build_v1_" + buildKey);
    if (saved) buildState = Build.deserialize(JSON.parse(saved), 29, 29);
    else if (opts.build) buildState = Build.deserialize(opts.build, 29, 29);
  } catch (e) {}
  buildMode = false; buildSplit = null; buildDrag = null;
  $("buildPanel").classList.add("hidden");
  const W = proj.width, H = proj.height;
  const cells = proj.cells.map((c) => {
    const cell = { x: c.x, y: c.y, empty: !!c.empty };
    if (!cell.empty) { cell.code = c.code; cell.name = c.name; cell.rgb = c.rgb.slice(); }
    return cell;
  });
  editorState = {
    originalResult: synthResult(proj, cells),
    cells: cells,
    width: W, height: H,
    brand: proj.brand,
    series: Palette.defaultSeries(paletteModel, proj.brand),
    colors: [], codeMap: {}, symbols: SYMBOLS_GLOBAL,
    selectedColor: null, tool: "select",
    history: [], redoStack: [],
    dirty: false, selectedIndex: null,
    highlightOn: false, viewOriginal: false,
    quantK: proj.params ? proj.params.quantK || 0 : 0,
    stats: proj.stats, legend: proj.legend, usage: {}, validation: { sum_check_pass: true, sum: W * H, expected: W * H },
    baseCell: View.metrics(W, H), viewScale: 1, panX: 0, panY: 0,
  };
  await loadColors(editorState.brand, editorState.series);
  editorState.selectedColor = editorState.colors.length ? editorState.colors[0].code : null;
  document.querySelectorAll(".tool-seg .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.tool === "select"));
  $("highlightChk").checked = false;
  $("editorGroup").classList.remove("hidden");
  $("emptyState").classList.add("hidden");
  recomputeAll();
  fitToScreen();
  renderStats();
  renderLegend();
  renderPalette();
  renderSelectedInfo();
  updateEditorControls();
  renderMaterialList();          // V2 Stage 2：材料清单
  $("optMetrics").classList.add("hidden");   // 工程无优化指标
  setViewSeg("opt");
  setStatus("工程已载入：" + W + "×" + H);
}

init();
