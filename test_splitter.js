// 拼豆图纸生成器 —— V2.0 Splitter 分板纯函数测试（Node）
// 运行：node test_splitter.js
"use strict";
const Splitter = require("./static/js/splitter.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// 构造 W×H 网格（全部非空，行优先）
function gridOf(W, H) {
  const cells = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      cells.push({ x: x, y: y, empty: (x + y) % 7 === 0, code: "A01", name: "白", rgb: [245, 245, 240] });
    }
  }
  return { width: W, height: H, cells: cells };
}
function beadsOf(g) { return g.cells.filter((c) => !c.empty).length; }
function boardSum(s) { return s.boards.reduce((n, b) => n + b.cells.length, 0); }

// ---- 1. 29×29 图 + 29×29 板 = 1 ----
console.log("== 29×29 + 29×29 = 1 ==");
{
  const s = Splitter.splitPattern(gridOf(29, 29), 29, 29);
  eq(s.boards.length, 1, "1 块板");
  eq(s.rows, 1, "1 行");
  eq(s.cols, 1, "1 列");
  eq(s.boards[0].id, "A1", "id = A1");
  eq(s.boards[0].width, 29, "板宽 29");
  eq(s.boards[0].height, 29, "板高 29");
  eq(s.boards[0].cells.length, 841, "cells = 841");
}

// ---- 2. 30×30 + 29×29 = 4 ----
console.log("== 30×30 + 29×29 = 4 ==");
{
  const s = Splitter.splitPattern(gridOf(30, 30), 29, 29);
  eq(s.boards.length, 4, "4 块板");
  eq(s.rows, 2, "2 行");
  eq(s.cols, 2, "2 列");
  const sizes = s.boards.map((b) => `${b.width}x${b.height}`).sort();
  ok(sizes.includes("29x29") && sizes.includes("1x29") && sizes.includes("29x1") && sizes.includes("1x1"),
     "边缘板尺寸正确：" + sizes.join(","));
  eq(boardSum(s), 900, "Σ cells = 900（全格）");
}

// ---- 3. 58×58 + 29 = 4 ----
console.log("== 58×58 + 29×29 = 4 ==");
{
  const s = Splitter.splitPattern(gridOf(58, 58), 29, 29);
  eq(s.boards.length, 4, "4 块板");
  ok(s.boards.every((b) => b.width === 29 && b.height === 29), "全部 29×29");
  eq(boardSum(s), 3364, "Σ cells = 3364");
}

// ---- 4. 59×59 + 29 = 9 ----
console.log("== 59×59 + 29×29 = 9 ==");
{
  const s = Splitter.splitPattern(gridOf(59, 59), 29, 29);
  eq(s.boards.length, 9, "9 块板");
  eq(s.rows, 3, "3 行");
  eq(s.cols, 3, "3 列");
  eq(s.boards[0].id, "A1", "A1");
  eq(s.boards[2].id, "A3", "A3（右边缘 1 列）");
  eq(s.boards[6].id, "C1", "C1（下边缘 1 行）");
  eq(s.boards[8].id, "C3", "C3");
  eq(boardSum(s), 3481, "Σ cells = 3481（含边缘小板）");
  // 边缘板 cells 数
  const b = (r, c) => s.boards.find((x) => x.row === r && x.column === c);
  eq(b(0, 0).cells.length, 841, "(0,0) 29×29 = 841");
  eq(b(0, 2).cells.length, 29, "(0,2) 1×29 = 29");
  eq(b(2, 2).cells.length, 1, "(2,2) 1×1 = 1");
}

// ---- 5. 80×60 + 29 = 9（A1..C3），板坐标与相邻 ----
console.log("== 80×60 + 29×29 = 9 ==");
{
  const s = Splitter.splitPattern(gridOf(80, 60), 29, 29);
  eq(s.boards.length, 9, "9 块板");
  eq(s.boards.map((b) => b.id).join(","), "A1,A2,A3,B1,B2,B3,C1,C2,C3", "id 命名 A1..C3");
  eq(boardSum(s), 4800, "Σ cells = 4800");
  const a2 = s.boards.find((b) => b.id === "A2");
  eq(a2.startX, 29, "A2 startX = 29");
  eq(a2.startY, 0, "A2 startY = 0");
  eq(a2.neighbors.up, null, "A2 上=边界");
  eq(a2.neighbors.down, "B2", "A2 下=B2");
  eq(a2.neighbors.left, "A1", "A2 左=A1");
  eq(a2.neighbors.right, "A3", "A2 右=A3");
  // 全局坐标保持 + 行优先
  const c0 = a2.cells[0];
  eq(c0.x, 29, "A2 首格 x=29（全局坐标保留）");
  ok(a2.cells.every((c) => c.x >= 29 && c.x < 58 && c.y >= 0 && c.y < 29), "A2 全部格子落于板内");
  ok(beadsOf({ width: 80, height: 60, cells: s.boards.flatMap((b) => b.cells) }) === beadsOf(gridOf(80, 60)),
     "分板后非空格总数不变");
}

// ---- 6. 空板尺寸/自定义/边界 ----
console.log("== 边界与自定义 ==");
{
  const s = Splitter.splitPattern(gridOf(7, 3), 10, 10);
  eq(s.boards.length, 1, "小于整板 -> 1 块");
  eq(s.boards[0].width, 7, "边缘板宽 7");
  eq(s.boards[0].height, 3, "边缘板高 3");
  const s2 = Splitter.splitPattern(gridOf(50, 50), 50, 50);
  eq(s2.boards.length, 1, "50×50 板 = 1");
}

// ---- 7. 性能冒烟：400×400 分板 29×29 ----
console.log("== 性能：400×400 ==");
{
  const g = gridOf(400, 400);
  const t0 = Date.now();
  const s = Splitter.splitPattern(g, 29, 29);
  const ms = Date.now() - t0;
  eq(s.boards.length, Math.ceil(400 / 29) * Math.ceil(400 / 29), "板数 = ceil×ceil");
  eq(boardSum(s), 160000, "Σ cells = 160000");
  console.log("   400×400 分板耗时：" + ms + " ms");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
