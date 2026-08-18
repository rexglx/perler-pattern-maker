// 拼豆图纸生成器 —— V2.0 Stage 2 Inventory 纯函数测试（Node）
// 运行：node test_inventory.js
"use strict";
const path = require("path");
const Inventory = require("./static/js/inventory.js");
const Palette = require("./static/js/palette.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// 轻量 mock storage（模拟 localStorage）
function mockStorage() {
  const m = {};
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    _dump: () => m,
  };
}

// 真实色卡 model（用于 availableCodes / 材料清单 series 解析）
const raw = JSON.parse(require("fs").readFileSync(path.join(__dirname, "data/bead_colors.json"), "utf-8"));
const paletteModel = Palette.normalize(raw);

// 构造一个测试用库存（Custom/Default 部分色）
function baseInv() {
  let inv = {};
  inv = Inventory.setQty(inv, "Custom", "Default", "A01", 200);   // 部分库存
  inv = Inventory.setQty(inv, "Custom", "Default", "A18", Inventory.ABUNDANT); // 充足
  inv = Inventory.setQty(inv, "Custom", "Default", "A02", 0);     // 0 库存（仍拥有）
  // A03 未记录（null）
  return inv;
}

// ---- 1. 保存 / 读取（持久化往返）----
console.log("== 保存 / 读取 ==");
{
  const st = mockStorage();
  const inv = baseInv();
  Inventory.save(st, inv);
  const loaded = Inventory.load(st);
  eq(Inventory.getQty(loaded, "Custom", "Default", "A01"), 200, "保存后读取 A01=200");
  eq(Inventory.getQty(loaded, "Custom", "Default", "A18"), Inventory.ABUNDANT, "保存后读取 A18=充足");
  eq(Inventory.getQty(loaded, "Custom", "Default", "A02"), 0, "保存后读取 A02=0");
  ok(Inventory.getQty(loaded, "Custom", "Default", "A03") === null, "未记录色 A03 仍为 null");
}

// ---- 2. 库存修改（setQty / setOwned / clear 不可变）----
console.log("== 库存修改 ==");
{
  let inv = {};
  const inv2 = Inventory.setQty(inv, "Custom", "Default", "A01", 10);
  ok(inv !== inv2, "setQty 返回新对象（不原地改）");
  eq(Inventory.getQty(inv, "Custom", "Default", "A01"), null, "原对象不被修改");
  eq(Inventory.getQty(inv2, "Custom", "Default", "A01"), 10, "新对象写入 10");

  const inv3 = Inventory.setOwned(inv2, "Custom", "Default", "A01");
  eq(Inventory.getQty(inv3, "Custom", "Default", "A01"), Inventory.ABUNDANT, "setOwned -> 充足");

  const inv4 = Inventory.clear(inv3, "Custom", "Default", "A01");
  ok(Inventory.getQty(inv4, "Custom", "Default", "A01") === null, "clear -> null");

  // 负数 / 浮点归一化
  const inv5 = Inventory.setQty({}, "Custom", "Default", "A05", -3);
  eq(Inventory.getQty(inv5, "Custom", "Default", "A05"), 0, "负数 -> 0");
  const inv6 = Inventory.setQty({}, "Custom", "Default", "A05", 5.9);
  eq(Inventory.getQty(inv6, "Custom", "Default", "A05"), 6, "浮点 -> 取整");
}

// ---- 3. 缺货计算 / 状态 ----
console.log("== 缺货计算 / 状态 ==");
{
  eq(Inventory.displayQty(null), "未记录", "displayQty(null)=未记录");
  eq(Inventory.displayQty(Inventory.ABUNDANT), "充足", "displayQty(充足)=充足");
  eq(Inventory.displayQty(50), "50", "displayQty(50)=50");
  eq(Inventory.statusOf(null, 100), "未记录库存", "状态：未记录");
  eq(Inventory.statusOf(Inventory.ABUNDANT, 100), "库存充足", "状态：充足");
  eq(Inventory.statusOf(80, 100), "需要购买", "状态：80<100 需要购买");
  eq(Inventory.statusOf(100, 100), "库存充足", "状态：100>=100 充足");
  eq(Inventory.statusOf(0, 100), "需要购买", "状态：0<100 需要购买");
}

// ---- 4. 完整库存 BOM ----
console.log("== 完整库存 BOM ==");
{
  const inv = Inventory.setBulk({}, [
    { brand: "Custom", series: "Default", code: "A01", qty: 9999 },
    { brand: "Custom", series: "Default", code: "A18", qty: 9999 },
  ]);
  const legend = [
    { code: "A01", name: "白色", rgb: [245, 245, 240], count: 326 },
    { code: "A18", name: "橙色", rgb: [240, 130, 30], count: 367 },
  ];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  eq(bom.totals.required, 693, "总需要 = 326+367");
  eq(bom.totals.missing, 0, "完整库存 -> 缺少 0");
  eq(bom.totals.missingColors, 0, "缺少颜色数 = 0");
  ok(bom.rows.every((r) => r.status === "库存充足"), "全部库存充足");
}

// ---- 5. 部分库存 BOM（缺 126）----
console.log("== 部分库存 BOM ==");
{
  const inv = Inventory.setQty({}, "Custom", "Default", "A01", 200); // 需要 326，缺 126
  const legend = [{ code: "A01", name: "白色", rgb: [245, 245, 240], count: 326 }];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  eq(bom.rows[0].missing, 126, "A01 缺少 = 326-200 = 126");
  eq(bom.rows[0].status, "需要购买", "状态=需要购买");
  eq(bom.totals.covered, 200, "已有覆盖 200");
  eq(bom.totals.missing, 126, "总缺少 126");
  eq(bom.totals.missingColors, 1, "缺少颜色数 1");
}

// ---- 6. 零库存 BOM + 未知（未记录）----
console.log("== 零库存 / 未知 BOM ==");
{
  const inv = Inventory.setQty({}, "Custom", "Default", "A01", 0); // 0 库存
  const legend = [
    { code: "A01", name: "白色", rgb: [245, 245, 240], count: 50 },
    { code: "A03", name: "米色", rgb: [225, 210, 180], count: 40 }, // 未记录
  ];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  eq(bom.rows[0].missing, 50, "0 库存 -> 缺少=需要量");
  ok(bom.rows[1].missing === 40 && bom.rows[1].owned === "未记录", "未记录 -> 缺少=需要量, 显示未记录");
  eq(bom.totals.missing, 90, "总缺少 90");
}

// ---- 7. 充足（ABUNDANT）BOM：缺少 0 ----
console.log("== 充足 BOM ==");
{
  const inv = Inventory.setOwned({}, "Custom", "Default", "A01");
  const legend = [{ code: "A01", name: "白色", rgb: [245, 245, 240], count: 500 }];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  eq(bom.rows[0].missing, 0, "充足 -> 缺少 0");
  eq(bom.rows[0].status, "库存充足", "充足状态");
}

// ---- 8. 购物清单 CSV（仅 missing>0）----
console.log("== 购物清单 CSV ==");
{
  const inv = Inventory.setQty({}, "Custom", "Default", "A01", 200); // 缺 126
  const legend = [
    { code: "A01", name: "白色", rgb: [245, 245, 240], count: 326 },
    { code: "A18", name: "橙色", rgb: [240, 130, 30], count: 367 }, // 未记录 -> 缺 367
  ];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  const csv = Inventory.toShoppingCSV(bom);
  const lines = csv.split("\r\n");
  eq(lines[0], "brand,series,code,name,required,owned,missing", "CSV 表头正确");
  eq(lines.length, 3, "仅 2 行数据（A01、A18 均 missing>0）");
  ok(lines[1].startsWith("Custom,Default,A01,"), "含 A01 行");
  ok(lines[1].endsWith(",126"), "A01 行 missing=126");
  ok(lines[2].endsWith(",367"), "A18 行 missing=367");
}

// ---- 9. palette filtering（模式 B 可用集合）----
console.log("== palette filtering ==");
{
  const inv = baseInv(); // A01 部分, A18 充足, A02 零, A03 未记录
  const codes = Inventory.availableCodes(inv, paletteModel, "Custom");
  ok(codes.includes("A01") && codes.includes("A18") && codes.includes("A02"), "可用含 A01/A18/A02（含 0）");
  ok(!codes.includes("A03"), "可用不含未记录的 A03");
  eq(codes.length, 3, "可用集合 3 个");

  // filterCard 等价后端 palette_filter 语义
  const card = [
    { code: "A01" }, { code: "A02" }, { code: "A03" }, { code: "A18" },
  ];
  const filtered = Inventory.filterCard(card, codes);
  eq(filtered.length, 3, "filterCard 保留 3 个可用色");
  ok(filtered.every((c) => codes.includes(c.code)), "filterCard 仅留可用色");

  // 空 filter = 不过滤
  eq(Inventory.filterCard(card, []).length, 4, "空 filter 不过滤");
}

// ---- 10. 极端：无任何库存 + 模式 B 可用集合为空 ----
console.log("== 极端：无库存 ==");
{
  const inv = {};
  const codes = Inventory.availableCodes(inv, paletteModel, "Custom");
  eq(codes.length, 0, "无库存 -> 可用集合为空");
  const legend = [{ code: "A01", name: "白色", rgb: [245, 245, 240], count: 326 }];
  const bom = Inventory.computeBOM(legend, inv, "Custom", paletteModel);
  eq(bom.rows[0].missing, 326, "无库存 -> 全部需要购买");
  eq(bom.rows[0].status, "未记录库存", "状态=未记录库存");
}

// ---- 11. 导入校验 / 序列化往返 ----
console.log("== 导入校验 / 序列化 ==");
{
  const invObj = {
    version: 1, brand: "Custom",
    entries: [
      { brand: "Custom", series: "Default", code: "A01", qty: 100 },
      { brand: "Custom", series: "Default", code: "A18", qty: Inventory.ABUNDANT },
    ],
  };
  const res = Inventory.validateInventory(invObj);
  ok(res.valid, "合法库存 JSON 通过校验");
  eq(Inventory.getQty(res.inv, "Custom", "Default", "A01"), 100, "导入后 A01=100");

  // 序列化往返
  const ser = Inventory.serialize(res.inv, "Custom");
  const res2 = Inventory.validateInventory(ser);
  eq(Inventory.getQty(res2.inv, "Custom", "Default", "A18"), Inventory.ABUNDANT, "往返后 A18=充足");

  // 非法：缺字段
  const bad = Inventory.validateInventory({ entries: [{ brand: "Custom", code: "A01", qty: 1 }] });
  ok(!bad.valid, "缺 series 应校验失败");

  // 非法：qty 非整数
  const bad2 = Inventory.validateInventory({ entries: [{ brand: "Custom", series: "Default", code: "A01", qty: 1.5 }] });
  ok(!bad2.valid, "qty 非整数应校验失败");

  // 非法：非 JSON 对象
  const bad3 = Inventory.validateInventory(null);
  ok(!bad3.valid, "null 应校验失败");
}

// ---- 12. clearBrand ----
console.log("== clearBrand ==");
{
  let inv = Inventory.setQty({}, "Custom", "Default", "A01", 10);
  inv = Inventory.setQty(inv, "MARD", "5mm", "M01", 5);
  const inv2 = Inventory.clearBrand(inv, "Custom");
  ok(Inventory.getQty(inv2, "Custom", "Default", "A01") === null, "clearBrand 清除 Custom");
  eq(Inventory.getQty(inv2, "MARD", "5mm", "M01"), 5, "clearBrand 保留其他品牌");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
