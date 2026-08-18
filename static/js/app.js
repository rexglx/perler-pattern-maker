// 拼豆图纸生成器 —— 前端逻辑 (Stage 1~6)
// Stage 6：editorState 为单一数据源，所有编辑在 cells 上完成，重算由 Engine 负责。
"use strict";

const $ = (id) => document.getElementById(id);

let currentResult = null;       // 最近一次生成结果（原始快照）
let currentMode = "color";      // color | code | symbol
let hasImage = false;
let SYMBOLS_GLOBAL = [];

// ---- Stage 6 编辑器状态（单一数据源）----
let editorState = null;
/*
  editorState = {
    originalResult, cells, width, height, brand,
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
let cellPx = 6;

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------
async function init() {
  await loadBrands();
  await loadSymbols();
  bindEvents();
}

async function loadSymbols() {
  try {
    const r = await fetch("/api/symbols");
    const d = await r.json();
    SYMBOLS_GLOBAL = d.symbols || [];
  } catch (e) { SYMBOLS_GLOBAL = []; }
}

async function loadBrands() {
  try {
    const r = await fetch("/api/brands");
    const data = await r.json();
    const sel = $("brand");
    sel.innerHTML = "";
    (data.brands || []).forEach((b) => {
      const o = document.createElement("option");
      o.value = b; o.textContent = b;
      sel.appendChild(o);
    });
  } catch (e) {
    setStatus("色卡加载失败");
  }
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
  $("viewOrigChk").addEventListener("change", (e) => {
    if (!editorState) return;
    editorState.viewOriginal = e.target.checked;
    renderBoard(); renderStats(); renderLegend(); updateEditorControls();
  });

  // 批量替换
  $("batchBtn").addEventListener("click", openBatch);
  $("batchCancel").addEventListener("click", () => $("batchArea").classList.add("hidden"));
  $("batchApply").addEventListener("click", applyBatch);

  // 色卡面板
  $("paletteSearch").addEventListener("input", renderPalette);
  $("paletteSort").addEventListener("change", renderPalette);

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

  // 画布交互
  const canvas = $("board");
  canvas.addEventListener("mousedown", onCanvasMouseDown);
  window.addEventListener("mousemove", onCanvasMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  $("zoomInBtn").addEventListener("click", () => zoomBy(1.25));
  $("zoomOutBtn").addEventListener("click", () => zoomBy(1 / 1.25));
  $("fitBtn").addEventListener("click", fitToScreen);
  $("resetBtn").addEventListener("click", () => { if (editorState) { editorState.viewScale = 1; renderBoard(); } });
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
  const fd = new FormData();
  fd.append("image", file);
  try {
    const r = await fetch("/api/upload", { method: "POST", body: fd });
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || "上传失败");
    hasImage = true;
    $("imgMeta").classList.remove("hidden");
    $("thumb").src = URL.createObjectURL(file);
    $("metaText").innerHTML =
      `原图尺寸：<b>${data.width} × ${data.height}</b><br>` +
      `宽高比：<b>${data.aspect}</b>`;
    $("genBtn").disabled = false;
    updateHeightHint();
    setStatus("已上传，可生成");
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
  try {
    const r = await fetch("/api/generate", { method: "POST", body: fd });
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || "生成失败");
    await enterEditor(data);
  } catch (err) {
    setStatus("生成失败：" + err.message);
  }
}

async function enterEditor(result) {
  currentResult = result;
  const W = result.grid.width, H = result.grid.height;
  const cells = result.grid.cells.map((c) => Engine.cloneCell(c));
  editorState = {
    originalResult: result,
    cells: cells,
    width: W, height: H,
    brand: result.params.brand,
    colors: [], codeMap: {}, symbols: SYMBOLS_GLOBAL,
    selectedColor: null, tool: "select",
    history: [], redoStack: [],
    dirty: false, selectedIndex: null,
    highlightOn: false, viewOriginal: false,
    quantK: result.stats.quantK,
    stats: result.stats, legend: result.legend, usage: {}, validation: result.validation,
    baseCell: 0, viewScale: 1, panX: 0, panY: 0,   // Stage 7 视图状态
  };
  await loadColors(editorState.brand);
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
  $("viewOrigChk").checked = false;
  $("editorGroup").classList.remove("hidden");
  $("emptyState").classList.add("hidden");

  recomputeAll();
  fitToScreen();
  renderStats();
  renderLegend();
  renderPalette();
  renderSelectedInfo();
  updateEditorControls();
  setStatus(result.validation.sum_check_pass ? "生成完成 ✓ 校验通过" : "生成完成 ✗ 校验失败");
}

async function loadColors(brand) {
  try {
    const r = await fetch("/api/bead_colors?brand=" + encodeURIComponent(brand));
    const d = await r.json();
    editorState.colors = d.colors || [];
    editorState.codeMap = Engine.buildCodeMap(editorState.colors);
  } catch (e) {
    editorState.colors = [];
    editorState.codeMap = {};
  }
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
  if (editorState.viewOriginal) info += " ｜ 查看原始";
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
}

function undo() {
  if (!editorState || !editorState.history.length || editorState.viewOriginal) return;
  const entry = editorState.history.pop();
  Engine.applyChanges(editorState.cells, entry.changes, "before");
  editorState.redoStack.push(entry);
  editorState.dirty = editorState.history.length > 0;
  recomputeAll();
  renderBoard(); renderStats(); renderLegend(); renderPalette(); updateEditorControls();
}

function redo() {
  if (!editorState || !editorState.redoStack.length || editorState.viewOriginal) return;
  const entry = editorState.redoStack.pop();
  Engine.applyChanges(editorState.cells, entry.changes, "after");
  editorState.history.push(entry);
  if (editorState.history.length > 100) editorState.history.shift();
  editorState.dirty = true;
  recomputeAll();
  renderBoard(); renderStats(); renderLegend(); renderPalette(); updateEditorControls();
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

function onCanvasMouseDown(e) {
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
  if (!isDragging) return;
  const idx = canvasToGrid(e);
  if (idx == null) return;
  applyDragPaint(idx);
  scheduleDragPaint();
}

function onWindowMouseUp() {
  if (isPanning) { isPanning = false; panStart = null; return; }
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
  requestAnimationFrame(() => { panRaf = false; renderBoard(); });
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
  renderBoard();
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

function applyBatch() {
  if (!editorState) return;
  const fromCode = $("batchFrom").value;
  const toCode = $("batchTo").value;
  if (!fromCode || !toCode) return;
  if (fromCode === toCode) { $("batchHint").textContent = "原色号与替换色号相同。"; return; }
  const toEntry = editorState.codeMap[toCode];
  const n = editorState.usage[fromCode] || 0;
  if (n === 0) { $("batchHint").textContent = `原色号 ${fromCode} 当前使用 0 颗，无需替换。`; return; }
  if (!window.confirm(`将替换 ${n} 颗拼豆（${fromCode} → ${toCode}）？此操作可撤销。`)) return;
  const changes = Engine.buildBatchReplace(editorState.cells, fromCode, toEntry);
  commit(changes);
  $("batchArea").classList.add("hidden");
}

// ---------------------------------------------------------------------------
// 警告横幅（非阻塞）
// ---------------------------------------------------------------------------
let warnTimer = null;
function showWarn(msg) {
  const b = $("warnBanner");
  b.textContent = msg;
  b.classList.remove("hidden");
  if (warnTimer) clearTimeout(warnTimer);
  warnTimer = setTimeout(() => b.classList.add("hidden"), 4000);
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
      const proj = Export.deserializeProject(String(reader.result));
      enterEditorFromProject(proj);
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
async function enterEditorFromProject(proj) {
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
    colors: [], codeMap: {}, symbols: SYMBOLS_GLOBAL,
    selectedColor: null, tool: "select",
    history: [], redoStack: [],
    dirty: false, selectedIndex: null,
    highlightOn: false, viewOriginal: false,
    quantK: proj.params ? proj.params.quantK || 0 : 0,
    stats: proj.stats, legend: proj.legend, usage: {}, validation: { sum_check_pass: true, sum: W * H, expected: W * H },
    baseCell: View.metrics(W, H), viewScale: 1, panX: 0, panY: 0,
  };
  await loadColors(editorState.brand);
  editorState.selectedColor = editorState.colors.length ? editorState.colors[0].code : null;
  document.querySelectorAll(".tool-seg .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.tool === "select"));
  $("highlightChk").checked = false;
  $("viewOrigChk").checked = false;
  $("editorGroup").classList.remove("hidden");
  $("emptyState").classList.add("hidden");
  recomputeAll();
  fitToScreen();
  renderStats();
  renderLegend();
  renderPalette();
  renderSelectedInfo();
  updateEditorControls();
  setStatus("工程已载入：" + W + "×" + H);
}

init();
