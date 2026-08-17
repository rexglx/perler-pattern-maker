// -*- coding: utf-8 -*-
/*
 * test_view.js —— Stage 7 视图变换内核（Node 端，纯逻辑）
 * 验证 view.js 的 metrics / clampScale / fitScale / screenToGrid / gridToScreen / visibleRange。
 * 运行：cd <项目> && node test_view.js （无需启动服务）
 */
"use strict";
const View = require("./static/js/view.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + "  -> " + (detail != null ? detail : "")); }
}

// ---- metrics：基准格像素 ----
check("metrics 20x20 = 34", View.metrics(20, 20) === 34, View.metrics(20, 20));
check("metrics 100x100 = 6", View.metrics(100, 100) === 6, View.metrics(100, 100));
check("metrics 400x400 下限为 2", View.metrics(400, 400) === 2, View.metrics(400, 400));

// ---- clampScale ----
check("clampScale 过大 → MAX", View.clampScale(1000) === View.MAX_SCALE, View.clampScale(1000));
check("clampScale 过小 → MIN", View.clampScale(0.0001) === View.MIN_SCALE, View.clampScale(0.0001));
check("clampScale 中段不变", View.clampScale(1.5) === 1.5);
check("clampScale NaN → 1", View.clampScale(NaN) === 1);

// ---- fitScale：整张棋盘必须恰好落在可用区内 ----
(function () {
  const W = 40, H = 30, base = View.metrics(W, H);
  const s = View.fitScale(800, 600, W, H, base);
  const eff = base * s;
  check("fitScale 宽不溢出", W * eff <= 800 - View.RULER - View.PAD + 1e-6, (W * eff).toFixed(2));
  check("fitScale 高不溢出", H * eff <= 600 - View.RULER - View.PAD + 1e-6, (H * eff).toFixed(2));
  check("fitScale 在钳制范围内", s >= View.MIN_SCALE && s <= View.MAX_SCALE);
})();

// ---- screenToGrid ↔ gridToScreen 往返 + 越界 ----
(function () {
  const W = 20, H = 15, RULER = View.RULER, eff = 10, panX = 30, panY = 12;
  const p = View.gridToScreen(5, 7, panX, panY, eff);
  const g = View.screenToGrid(p.sx + eff / 2, p.sy + eff / 2, panX, panY, eff, W, H);
  check("往返 (5,7) 一致", g && g.gx === 5 && g.gy === 7 && g.index === 7 * W + 5, JSON.stringify(g));
  check("刻度尺区域返回 null", View.screenToGrid(5, 5, panX, panY, eff, W, H) === null);
  check("棋盘右侧外返回 null", View.screenToGrid(p.sx + W * eff + 50, p.sy, panX, panY, eff, W, H) === null);
  const p2 = View.gridToScreen(W - 1, H - 1, panX, panY, eff);
  const g2 = View.screenToGrid(p2.sx + eff / 2, p2.sy + eff / 2, panX, panY, eff, W, H);
  check("末格 (W-1,H-1) 命中", g2 && g2.gx === W - 1 && g2.gy === H - 1);
  // 平移后坐标应随之偏移
  const p3 = View.gridToScreen(0, 0, panX + 100, panY + 50, eff);
  check("平移改变屏幕坐标", Math.abs(p3.sx - (RULER + panX + 100)) < 1e-9);
})();

// ---- visibleRange：仅返回可见范围且受边界约束 ----
(function () {
  const W = 100, H = 80, eff = 8, panX = -40, panY = -20, vw = 600, vh = 480;
  const r = View.visibleRange(panX, panY, eff, vw, vh, W, H);
  check("visibleRange 列下界 >= 0", r.gx0 >= 0, r.gx0);
  check("visibleRange 列上界 < W", r.gx1 < W, r.gx1);
  check("visibleRange 行下界 >= 0", r.gy0 >= 0, r.gy0);
  check("visibleRange 行上界 < H", r.gy1 < H, r.gy1);
})();

console.log("\n==== Stage 7 视图内核测试结果 ====");
console.log(`总计 ${pass + fail} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
