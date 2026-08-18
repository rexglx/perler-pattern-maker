// 拼豆图纸生成器 —— V2.0 Stage 6 Build 制作状态纯函数测试（Node）
// 运行：node test_build.js
"use strict";
const Build = require("./static/js/build.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// 构造 2×2 网格：A 2 格、B 2 格
function cells2x2() {
  return [
    { x: 0, y: 0, empty: false, code: "A", name: "a", rgb: [1, 1, 1] },
    { x: 1, y: 0, empty: false, code: "A", name: "a", rgb: [1, 1, 1] },
    { x: 0, y: 1, empty: true },
    { x: 1, y: 1, empty: false, code: "B", name: "b", rgb: [2, 2, 2] },
  ];
}

// ---- 1. toggleComplete ----
console.log("== toggleComplete ==");
{
  let s = Build.createBuildState(29, 29);
  eq(s.completed.length, 0, "初始空");
  const s1 = Build.toggleComplete(s, 1, 0);
  ok(Build.isCompleted(s1, 1, 0), "标记完成");
  eq(Build.isCompleted(s, 1, 0), false, "原状态不被修改（不可变）");
  const s2 = Build.toggleComplete(s1, 1, 0);
  ok(!Build.isCompleted(s2, 1, 0), "再次点击取消");
  eq(s1.history.length, 1, "历史 1 条");
}

// ---- 2. markCompleted（拖动批量）----
console.log("== markCompleted ==");
{
  let s = Build.createBuildState(29, 29);
  const s1 = Build.markCompleted(s, [[0, 0], [1, 0], [1, 0]]);
  eq(s1.completed.length, 2, "批量标记 2 格（重复去重）");
  ok(Build.isCompleted(s1, 0, 0) && Build.isCompleted(s1, 1, 0), "两格均完成");
  const s2 = Build.markCompleted(s1, [[0, 0]]);
  eq(s2.completed.length, 2, "已完成的重复标记不新增");
}

// ---- 3. completeColor / completeBoard ----
console.log("== completeColor / completeBoard ==");
{
  let s = Build.createBuildState(29, 29);
  const s1 = Build.completeColor(s, cells2x2(), "A");
  eq(s1.completed.length, 2, "completeColor(A) 标记 2 格");
  ok(Build.isCompleted(s1, 0, 0) && Build.isCompleted(s1, 1, 0), "A 格全部完成");
  ok(!Build.isCompleted(s1, 1, 1), "B 格不受影响");
  const s2 = Build.completeBoard(s1, cells2x2());
  eq(s2.completed.length, 3, "completeBoard 再标记 B 格（共 3 非空格）");
  ok(Build.isCompleted(s2, 1, 1), "B 格完成");
  ok(!Build.isCompleted(s2, 0, 1), "空格永不完成");
}

// ---- 4. undo / redo ----
console.log("== undo / redo ==");
{
  let s = Build.createBuildState(29, 29);
  s = Build.toggleComplete(s, 0, 0);
  s = Build.completeColor(s, cells2x2(), "B"); // 标记 (1,1)
  eq(s.completed.length, 2, "完成 2 格");
  eq(Build.canUndo(s), true, "可撤销");
  const u1 = Build.undo(s);
  eq(u1.completed.length, 1, "撤销后剩 1 格");
  ok(Build.isCompleted(u1, 0, 0), "撤销只回退最后一次操作（B 完成）");
  const u2 = Build.undo(u1);
  eq(u2.completed.length, 0, "再撤销归零");
  const r1 = Build.redo(u2);
  eq(r1.completed.length, 1, "重做恢复 1 格");
  const empty = Build.createBuildState(29, 29);
  eq(Build.undo(empty).completed.length, 0, "空历史撤销安全");
  eq(Build.canRedo(s), false, "新操作后无可重做");
}

// ---- 5. progress（作品 / 板 / 颜色）----
console.log("== progress ==");
{
  let s = Build.createBuildState(29, 29);
  s = Build.toggleComplete(s, 0, 0);   // A 完成 1 格
  s = Build.toggleComplete(s, 1, 0);   // A 完成 2 格
  const all = Build.progress(s, cells2x2());
  eq(all.total, 3, "总拼豆 3");
  eq(all.completed, 2, "已完成 2");
  eq(all.remaining, 1, "剩余 1");
  eq(all.percent, 67, "67%");
  const colorA = Build.progress(s, cells2x2().filter((c) => c.code === "A"));
  eq(colorA.total, 2, "A 色需要 2");
  eq(colorA.completed, 2, "A 色完成 2");
  eq(colorA.remaining, 0, "A 色剩余 0");
  const colorB = Build.progress(s, cells2x2().filter((c) => c.code === "B"));
  eq(colorB.remaining, 1, "B 色剩余 1");
  const empty = Build.progress(s, []);
  eq(empty.percent, 100, "空集合 percent=100");
}

// ---- 6. serialize / deserialize 往返 ----
console.log("== serialize / deserialize ==");
{
  let s = Build.createBuildState(29, 29);
  s = Build.toggleComplete(s, 3, 4);
  s = Build.completeBoard(s, cells2x2());
  const ser = Build.serialize(s);
  eq(ser.version, 1, "version=1");
  eq(ser.boardWidth, 29, "板宽记录");
  ok(Array.isArray(ser.completed) && ser.completed.length === 4, "completed 数组（(3,4)+3 格=4）");
  const d = Build.deserialize(ser);
  eq(d.completed.length, 4, "反序列化恢复 4 格");
  ok(Build.isCompleted(d, 3, 4) && Build.isCompleted(d, 0, 0), "坐标恢复");
  eq(d.history.length, 0, "历史不持久化");
  eq(JSON.stringify(Build.serialize(d)), JSON.stringify(ser), "二次序列化一致");
}

// ---- 7. 旧工程 / 缺失数据兼容 ----
console.log("== 旧工程兼容 ==");
{
  const d0 = Build.deserialize(null, 30, 50);
  eq(d0.completed.length, 0, "null -> 空态");
  eq(d0.boardWidth, 30, "null 时用回退板宽 30");
  eq(d0.boardHeight, 50, "null 时用回退板高 50");
  const d1 = Build.deserialize({}, 29, 29);
  eq(d1.completed.length, 0, "空对象 -> 空态");
  const d2 = Build.deserialize({ version: 1, boardWidth: 29, boardHeight: 29, completed: [[0, 0], [99, 5], [-1, 2], [1.5, 3]] }, 29, 29);
  eq(d2.completed.length, 2, "非法坐标（负数/浮点/越界宽容处理：仅丢弃非整数负值）", );
  ok(Build.isCompleted(d2, 0, 0), "合法坐标保留");
  // 旧 V2 工程（无 build 字段）：deserialize 缺省即空
  const legacy = { version: 1, boardWidth: undefined, completed: undefined };
  const d3 = Build.deserialize(legacy, 29, 29);
  eq(d3.completed.length, 0, "旧工程无 build -> 空态");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
