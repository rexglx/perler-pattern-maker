// 拼豆图纸生成器 —— V2.0 Stage 3 Optimize 纯函数测试（Node）
// 运行：node test_optimize.js
"use strict";
const Optimize = require("./static/js/optimize.js");
const Palette = require("./static/js/palette.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// 测试用小色卡（字符 -> 拼豆色）
const CODE_INFO = {
  A: { code: "A01", name: "白", rgb: [245, 245, 240] },
  B: { code: "A18", name: "橙", rgb: [240, 130, 30] },
  C: { code: "A20", name: "黄", rgb: [245, 215, 40] },
  D: { code: "A15", name: "红", rgb: [200, 30, 30] },
  E: { code: "A02", name: "乳白", rgb: [235, 232, 220] },
  F: { code: "A99", name: "近白", rgb: [243, 243, 238] }, // 与白 ΔE≈0.4，可合并
};
const PALETTE = Object.keys(CODE_INFO).map((ch) => ({
  code: CODE_INFO[ch].code, name: CODE_INFO[ch].name, rgb: CODE_INFO[ch].rgb.slice(),
  lab: Palette.labOf(CODE_INFO[ch].rgb),
}));

// 由字符矩阵构造 cells（行优先，index == y*W+x，与后端一致）
function cellsFromGrid(rows) {
  const cells = [];
  const H = rows.length, W = rows[0].length;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = rows[y][x];
      if (ch === ".") { cells.push({ x: x, y: y, empty: true }); continue; }
      const ci = CODE_INFO[ch];
      cells.push({ x: x, y: y, empty: false, code: ci.code, name: ci.name, rgb: ci.rgb.slice() });
    }
  }
  return cells;
}
function codesOf(cells) {
  return cells.map((c) => (c.empty ? "." : c.code));
}

// ---- 0. CIEDE2000 基准样例（与后端同值）----
console.log("== CIEDE2000 基准样例 ==");
{
  const d1 = Optimize.ciede2000([50, 2.6772, -79.7751], [50, 0, -82.7485]);
  ok(Math.abs(d1 - 2.0425) < 1e-4, "pair1 2.0425, 实际 " + d1);
  const d2 = Optimize.ciede2000([50, 2.49, -0.001], [50, -2.49, 0.0009]);
  ok(Math.abs(d2 - 7.1792) < 1e-4, "pair9 7.1792, 实际 " + d2);
  const d3 = Optimize.ciede2000([50, 2.5, 0], [73, 25, -18]);
  ok(Math.abs(d3 - 27.1492) < 1e-4, "pair17 27.1492, 实际 " + d3);
  const d4 = Optimize.ciede2000([50, 2.5, 0], [50, 2.5, 0]);
  ok(d4 === 0, "同色 = 0");
}

// ---- 1. 孤立单格（AABAA）：B 应被识别并替换 ----
console.log("== 孤立单格 AABAA ==");
{
  const cells = cellsFromGrid(["AAAAA", "AABAA", "AAAAA"]); // B 在 (1,2)
  const r1 = Optimize.cleanupSmallPatches(cells, 5, 3, 1, PALETTE);
  eq(r1.removed, 1, "轻度：清理 1 格");
  ok(codesOf(r1.cells).every((c) => c === "A01"), "轻度：B 全部替换为 A");
  const r3 = Optimize.cleanupSmallPatches(cells, 5, 3, 3, PALETTE);
  eq(r3.removed, 1, "强度：清理 1 格");
  eq(r1.cells.length, 15, "格数不变");
}

// ---- 2. 清晰边界（AABBB/AABBB/AABBB）不可被抹掉 ----
console.log("== 清晰边界 AABBB ==");
{
  const cells = cellsFromGrid(["AABBB", "AABBB", "AABBB"]);
  const r = Optimize.cleanupSmallPatches(cells, 5, 3, 3, PALETTE);
  eq(r.removed, 0, "强度清理：边界区域不被清理");
  eq(codesOf(r.cells).join(""), "A01A01A18A18A18A01A01A18A18A18A01A01A18A18A18", "边界保持 A|B 两色");
}

// ---- 3. 边缘保护：线状 2 格（轮廓/笔画）保留 ----
console.log("== 边缘保护：线状 ==");
{
  const cells = cellsFromGrid(["AAA", "BBA", "AAA"]); // B 水平线 2 格
  const r = Optimize.cleanupSmallPatches(cells, 3, 3, 2, PALETTE);
  eq(r.removed, 0, "中度：水平 2 格线状保留");
  const cells2 = cellsFromGrid(["ABA", "ABA", "AAA"]); // B 竖直线 2 格
  const r2 = Optimize.cleanupSmallPatches(cells2, 3, 3, 3, PALETTE);
  eq(r2.removed, 0, "强度：竖直 2 格线状保留");
}

// ---- 4. 2 格斜向小块（非线状）：中度可清理 ----
console.log("== 2 格斜向小块 ==");
{
  const cells = cellsFromGrid(["AAA", "ABA", "AAB"]); // B 斜向 (1,1)(2,2)
  const r1 = Optimize.cleanupSmallPatches(cells, 3, 3, 1, PALETTE);
  eq(r1.removed, 0, "轻度（阈值1）：2 格斜向块不清");
  const r2 = Optimize.cleanupSmallPatches(cells, 3, 3, 2, PALETTE);
  eq(r2.removed, 2, "中度（阈值2）：2 格斜向块清理 2 格");
  ok(codesOf(r2.cells).every((c) => c === "A01"), "中度：斜向块替换为 A");
}

// ---- 5. 相近颜色合并（autoSimplify）----
console.log("== 相近颜色合并 ==");
{
  // A01(白) 与 A99(近白) 非常接近（ΔE≈0.4）；A15(红) 远离
  const grid = [
    ["A", "F", "A", "A", "D"],
    ["F", "A", "F", "D", "D"],
  ];
  const cells = cellsFromGrid(grid);
  const r = Optimize.mergeSimilarColors(cells, 5, 2, PALETTE, { autoSimplify: true, deltaEThreshold: 2.3 });
  eq(r.removedColors, 1, "自动简化：合并 1 个相近色");
  ok(r.mergedPairs.length === 1, "产生 1 对合并记录");
  const dropped = r.mergedPairs[0].from;
  ok(!codesOf(r.cells).includes(dropped), "被合并色已从网格消失");
  ok(r.mergedPairs[0].de < 2.3, "合并对 ΔE < 阈值（" + r.mergedPairs[0].de + "）");
}

// ---- 6. maxColors 封顶（强制合并到 ≤ N）----
console.log("== maxColors 封顶 ==");
{
  const grid = [
    ["A", "B", "C", "D"],
    ["D", "C", "B", "A"],
  ];
  const cells = cellsFromGrid(grid);
  const r = Optimize.mergeSimilarColors(cells, 4, 2, PALETTE, { maxColors: 2 });
  eq(r.removedColors, 2, "4 色 -> 强制合并到 2 色");
  eq(Optimize.ciede2000 ? new Set(codesOf(r.cells)).size : 0, 2, "剩余使用色 = 2");
  eq(r.cells.length, 8, "格数不变");
}

// ---- 7. applyOptimization 编排 + 指标 ----
console.log("== applyOptimization 编排 ==");
{
  const grid = [
    ["A", "A", "A", "A", "A"],
    ["A", "B", "A", "E", "A"],   // B 孤立 + E 孤立
    ["A", "A", "A", "A", "A"],
  ];
  const cells = cellsFromGrid(grid);
  const r = Optimize.applyOptimization(cells, 5, 3, {
    level: 2, maxColors: 0, autoSimplify: true, palette: PALETTE,
  });
  ok(r.metrics.cleanedRemoved >= 2, "清理 ≥2 格（B、E 孤立）");
  ok(r.metrics.usedInitial >= r.metrics.usedFinal, "使用色数不增（" + r.metrics.usedInitial + "->" + r.metrics.usedFinal + "）");
  ok(r.metrics.mergedColors >= 0 && Number.isInteger(r.metrics.mergedColors), "合并颜色数为整数");
  eq(r.cells.length, 15, "格数不变");
}

// ---- 8. 关闭清理 = 原样 ----
console.log("== 关闭清理 ==");
{
  const cells = cellsFromGrid(["AABAA"]);
  const r = Optimize.cleanupSmallPatches(cells, 5, 1, 0, PALETTE);
  eq(r.removed, 0, "关闭：不清理");
  eq(codesOf(r.cells).join(""), "A01A01A18A01A01", "关闭：原样保留");
}

// ---- 9. 性能冒烟：400×400 = 160,000 格 ----
console.log("== 性能：400×400 ==");
{
  const W = 400, H = 400, N = W * H;
  const codes = ["A01", "A18", "A20", "A15", "A02", "A05", "A26", "A29"];
  const cells = new Array(N);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i / W) | 0;
    let code = codes[(rnd() * codes.length) | 0];
    // 撒 200 个孤立单格
    if (i % 800 === 0) code = "A02";
    cells[i] = { x: x, y: y, empty: false, code: code, name: code, rgb: [200, 200, 200] };
  }
  const palette8 = codes.map((code) => ({
    code: code, name: code, rgb: [200, 200, 200], lab: Palette.labOf([200, 200, 200]),
  }));
  const t0 = Date.now();
  const r = Optimize.applyOptimization(cells, W, H, { level: 2, maxColors: 0, autoSimplify: false, palette: palette8 });
  const ms = Date.now() - t0;
  eq(r.cells.length, N, "160k 格数不变");
  ok(r.metrics.cleanedRemoved > 0, "清理到孤立格（" + r.metrics.cleanedRemoved + "）");
  console.log("   160k 格 中度清理耗时：" + ms + " ms");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
