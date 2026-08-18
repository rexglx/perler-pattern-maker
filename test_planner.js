// 拼豆图纸生成器 —— V2.0 Stage 4 Planner 纯函数测试（Node）
// 运行：node test_planner.js
"use strict";
const Planner = require("./static/js/planner.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

const PALETTE48 = Array.from({ length: 48 }, (_, i) => ({ code: "A" + String(i + 1).padStart(2, "0") }));

function assertPlansValid(label, meta, palette) {
  const plans = Planner.recommendPlans(meta, palette, "auto");
  eq(plans.length, 3, label + "：3 套方案");
  const aspect = meta.width / meta.height;
  plans.forEach((p, i) => {
    ok(p.width >= 1 && p.height >= 1, `${label}[${p.name}] 尺寸合法 (${p.width}x${p.height})`);
    ok(p.width <= Planner.MAX_DIM && p.height <= Planner.MAX_DIM,
       `${label}[${p.name}] 不超过 400×400 (${p.width}x${p.height})`);
    eq(p.estimatedBeads, Math.round(p.width * p.height * (meta.opaque == null ? 1 : meta.opaque)),
       `${label}[${p.name}] 豆数 = W×H×opaque`);
    const ratioErr = Math.abs(p.width / p.height - aspect) / aspect;
    ok(ratioErr < 0.05, `${label}[${p.name}] 比例正确 (${p.width}/${p.height}≈${aspect.toFixed(3)})`);
    ok(p.requestedColors >= 1, `${label}[${p.name}] 色数 ≥1`);
    const cap = Array.isArray(palette) ? palette.length : palette;
    ok(p.requestedColors <= Math.min(cap, 64), `${label}[${p.name}] 色数 ≤ 色卡上限(${cap})`);
    ok(p.requestedColors <= p.width * p.height, `${label}[${p.name}] 色数 ≤ 格数`);
    ok(["简单", "中等", "精细"].includes(p.difficulty), `${label}[${p.name}] 难度合法`);
    ok(p.scene === "auto", `${label}[${p.name}] scene 传入`);
  });
}

// ---- 1. 横图 ----
console.log("== 横图 1600×900 ==");
assertPlansValid("横图", { width: 1600, height: 900, opaque: 1 }, PALETTE48);

// ---- 2. 竖图 ----
console.log("== 竖图 900×1600 ==");
assertPlansValid("竖图", { width: 900, height: 1600, opaque: 1 }, PALETTE48);

// ---- 3. 正方形 ----
console.log("== 正方形 1000×1000 ==");
assertPlansValid("正方", { width: 1000, height: 1000, opaque: 1 }, PALETTE48);

// ---- 4. 超长图（竖条 100×2000 -> 高度应被 400 钳制且保持比例）----
console.log("== 超长图 100×2000 ==");
assertPlansValid("超长", { width: 100, height: 2000, opaque: 1 }, PALETTE48);

// ---- 5. 透明图（opaque=0.3）----
console.log("== 透明图 opaque=0.3 ==");
assertPlansValid("透明", { width: 800, height: 600, opaque: 0.3 }, PALETTE48);

// ---- 6. 极小图片 8×8 ----
console.log("== 极小图 8×8 ==");
assertPlansValid("极小", { width: 8, height: 8, opaque: 1 }, PALETTE48);

// ---- 7. 色卡上限收紧：只有 5 个可用色 ----
console.log("== 色卡仅 5 色 ==");
{
  const plans = Planner.recommendPlans({ width: 800, height: 600, opaque: 1 }, 5, "auto");
  plans.forEach((p) => ok(p.requestedColors <= 5 && p.requestedColors >= 1,
    "5 色卡下方案色数 ∈ [1,5]，实际 " + p.requestedColors));
}

// ---- 8. 确定性：同输入两次结果完全一致 ----
console.log("== 确定性（无随机）==");
{
  const a = Planner.recommendPlans({ width: 1200, height: 700, opaque: 0.8 }, PALETTE48, "anime");
  const b = Planner.recommendPlans({ width: 1200, height: 700, opaque: 0.8 }, PALETTE48, "anime");
  eq(JSON.stringify(a), JSON.stringify(b), "两次调用完全一致");
  ok(a[0].scene === "anime", "scene 随 mode 传入");
}

// ---- 9. 缺省 opaque 按 1 ----
console.log("== 缺省 opaque ==");
{
  const p = Planner.recommendPlans({ width: 320, height: 240 }, PALETTE48, "auto");
  eq(p[0].estimatedBeads, p[0].width * p[0].height, "无 opaque 时豆数 = W×H");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
