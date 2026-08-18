/*
 * test_engine.js —— Stage 6 编辑器内核自动化测试（Node 端，纯逻辑）
 * 与浏览器共用 static/js/engine.js，确保编辑/重算逻辑单一来源。
 *
 * 运行：node test_engine.js
 * 覆盖：Test1 单格改色 / Test2 →空白 / Test3 空白→拼豆 /
 *       Test4 批量替换 / Test5 撤销 / Test6 重做 / Test7 连续画笔单拖撤销
 */
"use strict";
const fs = require("fs");
const path = require("path");
const Engine = require("./static/js/engine.js");

// 兼容新旧两种色卡格式：旧版为扁平数组；V2.0 起为 {version, brands:{brand:{series:{name:[colors]}}}}。
// 这里统一打成扁平数组，供 Engine.buildCodeMap 使用（不影响 Stage 6 内核测试本身）。
function flattenPalette(obj) {
  if (Array.isArray(obj)) return obj;
  if (!obj || !obj.brands) return [];
  const out = [];
  for (const brand of Object.keys(obj.brands)) {
    const series = (obj.brands[brand] && obj.brands[brand].series) || {};
    for (const s of Object.keys(series)) {
      for (const c of (series[s] || [])) out.push(c);
    }
  }
  return out;
}
const COLORS = flattenPalette(JSON.parse(fs.readFileSync(path.join(__dirname, "data/bead_colors.json"), "utf-8")));
const CODEMAP = Engine.buildCodeMap(COLORS);
const SYMBOLS = ["●", "■", "▲", "◆", "★"];

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + (detail ? "  -> " + detail : "")); }
}

function makeGrid(W, H, fillCode) {
  const cells = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      cells.push({ x, y, empty: false, rgb: CODEMAP[fillCode].rgb.slice(), code: fillCode, name: CODEMAP[fillCode].name });
  return cells;
}
function setCode(cells, idx, code) {
  const c = cells[idx];
  c.empty = false; c.code = code; c.name = CODEMAP[code].name; c.rgb = CODEMAP[code].rgb.slice();
}
function setEmpty(cells, idx) { cells[idx].empty = true; }

// 不变量校验
function assertInvariants(label, cells, W, H) {
  const r = Engine.recompute(cells, W, H, CODEMAP, SYMBOLS, 32);
  const okLen = cells.length === W * H;
  const okSum = r.stats.beads + r.stats.empty === r.stats.total;
  const sumLeg = r.legend.reduce((s, l) => s + l.count, 0);
  const okLeg = sumLeg === r.stats.beads;
  const okUsed = r.stats.usedColors === r.legend.length;
  const ok = okLen && okSum && okLeg && okUsed && r.validation.sum_check_pass;
  check(`[${label}] 不变量 cells=W*H`, okLen, `${cells.length} vs ${W * H}`);
  check(`[${label}] 不变量 beads+empty=total`, okSum);
  check(`[${label}] 不变量 Σ图例=beads`, okLeg, `${sumLeg} vs ${r.stats.beads}`);
  check(`[${label}] 不变量 usedColors=图例数`, okUsed);
  check(`[${label}] 校验开关通过`, r.validation.sum_check_pass === true);
  return r;
}

// ============== Test1：单格 A01 -> A02，数量联动 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  setCode(cells, 0, "A01"); setCode(cells, 1, "A01"); setCode(cells, 5, "A02");
  let r = Engine.recompute(cells, W, H, CODEMAP, SYMBOLS, 32);
  check("[T1] 初始 A01=2", r.usage.A01 === 2, JSON.stringify(r.usage));
  check("[T1] 初始 A02=1", r.usage.A02 === 1);
  check("[T1] 初始 A03=13", r.usage.A03 === 13);
  check("[T1] beads=16", r.stats.beads === 16);
  const changes = Engine.buildRecolor(cells, 0, CODEMAP["A02"]);
  Engine.applyChanges(cells, changes, "after");
  r = assertInvariants("T1-after", cells, W, H);
  check("[T1] 改后 A01=1", r.usage.A01 === 1, JSON.stringify(r.usage));
  check("[T1] 改后 A02=2", r.usage.A02 === 2);
  check("[T1] 改后 A03=13", r.usage.A03 === 13);
  check("[T1] beads 不变=16", r.stats.beads === 16);
})();

// ============== Test2：单格 -> 空白，beads-1 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  const changes = Engine.buildErase(cells, 3);
  Engine.applyChanges(cells, changes, "after");
  const r = assertInvariants("T2", cells, W, H);
  check("[T2] beads=15", r.stats.beads === 15, String(r.stats.beads));
  check("[T2] empty=1", r.stats.empty === 1);
  check("[T2] A03=15", r.usage.A03 === 15);
})();

// ============== Test3：空白 -> A01，beads+1 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  setEmpty(cells, 7);
  let r = Engine.recompute(cells, W, H, CODEMAP, SYMBOLS, 32);
  check("[T3] 前置 beads=15 empty=1", r.stats.beads === 15 && r.stats.empty === 1);
  const changes = Engine.buildRefill(cells, 7, CODEMAP["A01"]);
  Engine.applyChanges(cells, changes, "after");
  r = assertInvariants("T3", cells, W, H);
  check("[T3] beads=16", r.stats.beads === 16);
  check("[T3] empty=0", r.stats.empty === 0);
  check("[T3] A01=1", r.usage.A01 === 1);
})();

// ============== Test4：批量替换 A03 -> A05 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A05");
  for (let i = 0; i < 10; i++) setCode(cells, i, "A03"); // 10 个 A03, 6 个 A05
  let r = Engine.recompute(cells, W, H, CODEMAP, SYMBOLS, 32);
  check("[T4] 前置 A03=10 A05=6", r.usage.A03 === 10 && r.usage.A05 === 6);
  const changes = Engine.buildBatchReplace(cells, "A03", CODEMAP["A05"]);
  check("[T4] 生成 10 条 changes", changes.length === 10, String(changes.length));
  Engine.applyChanges(cells, changes, "after");
  r = assertInvariants("T4", cells, W, H);
  check("[T4] A03=0（已移出图例）", (r.usage.A03 || 0) === 0);
  check("[T4] A05=16", r.usage.A05 === 16);
  check("[T4] beads 不变=16", r.stats.beads === 16);
})();

// ============== Test5：撤销 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  const changes = Engine.buildRecolor(cells, 0, CODEMAP["A01"]);
  Engine.applyChanges(cells, changes, "after");
  let r = Engine.recompute(cells, W, H, CODEMAP, SYMBOLS, 32);
  check("[T5] 改后 A01=1 A03=15", r.usage.A01 === 1 && r.usage.A03 === 15);
  // 撤销
  Engine.applyChanges(cells, changes, "before");
  r = assertInvariants("T5-undo", cells, W, H);
  check("[T5] 撤销后 A01=0 A03=16", (r.usage.A01 || 0) === 0 && r.usage.A03 === 16);
  check("[T5] 撤销后 cell[0].code=A03", cells[0].code === "A03");
})();

// ============== Test6：重做 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  const changes = Engine.buildRecolor(cells, 0, CODEMAP["A01"]);
  Engine.applyChanges(cells, changes, "after");   // 前进
  Engine.applyChanges(cells, changes, "before");   // 撤销
  Engine.applyChanges(cells, changes, "after");    // 重做
  const r = assertInvariants("T6", cells, W, H);
  check("[T6] 重做后 A01=1 A03=15", r.usage.A01 === 1 && r.usage.A03 === 15);
})();

// ============== Test7：连续画笔（一次拖拽画 3 格）= 单条历史，撤销全部还原 ==============
(function () {
  const W = 4, H = 4;
  const cells = makeGrid(W, H, "A03");
  // 模拟一次拖拽：3 格连续上色 A05，合并为一条历史记录
  const drag = new Map();
  [0, 1, 2].forEach((idx) => {
    const before = Engine.cloneCell(cells[idx]);
    const after = { x: cells[idx].x, y: cells[idx].y, empty: false, rgb: CODEMAP["A05"].rgb.slice(), code: "A05", name: CODEMAP["A05"].name };
    drag.set(idx, { index: idx, before, after });
  });
  const changes = [];
  drag.forEach((v) => changes.push(v));
  Engine.applyChanges(cells, changes, "after");
  let r = assertInvariants("T7-drag", cells, W, H);
  check("[T7] 拖拽后 A05=3 A03=13", r.usage.A05 === 3 && r.usage.A03 === 13);
  // 一次撤销还原全部 3 格
  Engine.applyChanges(cells, changes, "before");
  r = assertInvariants("T7-undo", cells, W, H);
  check("[T7] 单次撤销后 A05=0 A03=16", (r.usage.A05 || 0) === 0 && r.usage.A03 === 16);
  check("[T7] 单次撤销后 cell[0..2] 均为 A03", cells[0].code === "A03" && cells[1].code === "A03" && cells[2].code === "A03");
})();

// ============== 汇总 ==============
console.log("\n==== Stage 6 引擎测试结果 ====");
console.log(`总计 ${pass + fail} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
