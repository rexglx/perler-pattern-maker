// 拼豆图纸生成器 —— 视图变换内核 (Stage 7)
// 纯函数，浏览器（全局 View）与 Node（module.exports）同构。
// 负责：基准格像素、缩放钳制、适应屏幕、屏幕坐标 ↔ 网格坐标。
"use strict";

(function (global) {
  const RULER = 24;          // 坐标刻度尺宽度（CSS px）
  const MIN_SCALE = 0.1;     // 最小缩放倍率
  const MAX_SCALE = 32;      // 最大缩放倍率
  const PAD = 8;             // 棋盘四周留白（CSS px）

  // 基准格像素：使棋盘在 ~680px 内完整显示，下限 2px 保证可见
  function metrics(W, H) {
    return Math.max(2, Math.floor(680 / Math.max(W, H)));
  }

  function clampScale(s) {
    if (!isFinite(s)) return 1;
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
  }

  // 在给定视口内把整张棋盘缩放到恰好容纳（含刻度尺与留白）
  function fitScale(viewportW, viewportH, W, H, baseCell) {
    const availW = Math.max(1, viewportW - RULER - PAD);
    const availH = Math.max(1, viewportH - RULER - PAD);
    const scale = Math.min(availW / (W * baseCell), availH / (H * baseCell));
    return clampScale(scale);
  }

  // 屏幕（CSS px，相对 canvas 左上角） → 网格坐标
  // 返回 { gx, gy, index }；落在棋盘外（含刻度尺区域）返回 null
  function screenToGrid(cssX, cssY, panX, panY, effCell, W, H) {
    const bx = cssX - RULER - panX;
    const by = cssY - RULER - panY;
    if (bx < 0 || by < 0) return null;
    const gx = Math.floor(bx / effCell);
    const gy = Math.floor(by / effCell);
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return null;
    return { gx: gx, gy: gy, index: gy * W + gx };
  }

  // 网格坐标 → 屏幕（CSS px，单元格左上角，相对 canvas 左上角）
  function gridToScreen(gx, gy, panX, panY, effCell) {
    return {
      sx: RULER + panX + gx * effCell,
      sy: RULER + panY + gy * effCell,
    };
  }

  // 当前可见列/行范围（用于刻度尺只画可见部分）
  function visibleRange(panX, panY, effCell, viewportW, viewportH, W, H) {
    const x0 = Math.floor((-panX) / effCell);
    const x1 = Math.ceil((viewportW - RULER - panX) / effCell);
    const y0 = Math.floor((-panY) / effCell);
    const y1 = Math.ceil((viewportH - RULER - panY) / effCell);
    return {
      gx0: Math.max(0, x0), gx1: Math.min(W - 1, x1),
      gy0: Math.max(0, y0), gy1: Math.min(H - 1, y1),
    };
  }

  const View = {
    RULER: RULER,
    MIN_SCALE: MIN_SCALE,
    MAX_SCALE: MAX_SCALE,
    PAD: PAD,
    metrics: metrics,
    clampScale: clampScale,
    fitScale: fitScale,
    screenToGrid: screenToGrid,
    gridToScreen: gridToScreen,
    visibleRange: visibleRange,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = View;
  else global.View = View;
})(typeof window !== "undefined" ? window : this);
