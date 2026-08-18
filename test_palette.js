// 拼豆图纸生成器 —— V2.0 Stage 1 色卡系统 纯函数测试（Node）
// 运行：node test_palette.js
"use strict";
const fs = require("fs");
const path = require("path");
const Palette = require("./static/js/palette.js");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error("  ✗ " + msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// ---- 0. 真实数据文件：Custom 48 色正常加载 ----
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "data/bead_colors.json"), "utf-8"));
const model = Palette.normalize(raw);
console.log("== 真实数据：Custom 加载 ==");
{
  const custom = Palette.getColors(model, "Custom", "Default");
  eq(custom.length, 48, "Custom/Default 应有 48 色");
  ok(custom[0].code === "A01" && custom[0].name === "白色", "首色为 A01 白色");
  ok(Array.isArray(custom[0].rgb) && custom[0].rgb.length === 3, "颜色含 rgb 数组");
  ok(Array.isArray(custom[0].lab) && custom[0].lab.length === 3, "颜色含 lab（运行时计算）");
}

// ---- 1. 品牌列表 ----
console.log("== 品牌列表 ==");
{
  const brands = Palette.getBrands(model);
  ok(brands.includes("Custom"), "品牌含 Custom");
  ok(brands.includes("MARD") && brands.includes("Artkal") && brands.includes("Perler"),
     "品牌含 MARD/Artkal/Perler 架构占位（真实色号后续导入）");
}

// ---- 2. 系列列表 ----
console.log("== 系列列表 ==");
{
  const series = Palette.getSeries(model, "Custom");
  eq(series.length, 1, "Custom 仅 1 个系列");
  eq(series[0], "Default", "系列名为 Default");
  const mardSeries = Palette.getSeries(model, "MARD");
  eq(mardSeries[0], "5mm", "MARD 系列为 5mm（空系列占位）");
}

// ---- 3. 颜色查询（按品牌+系列） ----
console.log("== 颜色查询 ==");
{
  const list = Palette.getColors(model, "Custom", "Default");
  ok(list.length === 48, "按品牌+系列取色 = 48");
}

// ---- 4. code 查询 ----
console.log("== code 查询 ==");
{
  const c = Palette.getColorByCode(model, "A18", "Custom");
  ok(c && c.name === "橙色", "A18 = 橙色");
  const miss = Palette.getColorByCode(model, "ZZ99", "Custom");
  ok(miss === null, "不存在的 code 返回 null");
}

// ---- 5. 非法 RGB ----
console.log("== 非法 RGB ==");
{
  const bad = { version: 2, brands: { Custom: { series: { Default: [ { code: "A01", name: "x", rgb: [300, 0, 0] } ] } } } };
  const r = Palette.validatePalette(bad);
  ok(!r.valid, "rgb 越界应校验失败");
  ok(r.errors.some((e) => e.indexOf("rgb") >= 0), "错误信息提及 rgb");
  const bad2rgb = [10, 20];
  const bad2 = { version: 2, brands: { Custom: { series: { Default: [ { code: "A01", name: "x", rgb: bad2rgb } ] } } } };
  ok(!Palette.validatePalette(bad2).valid, "rgb 长度不足应失败");
  const bad3rgb = [1.5, 2, 3];
  const bad3 = { version: 2, brands: { Custom: { series: { Default: [ { code: "A01", name: "x", rgb: bad3rgb } ] } } } };
  ok(!Palette.validatePalette(bad3).valid, "rgb 非整数应失败");
}

// ---- 6. 重复 code ----
console.log("== 重复 code ==");
{
  const dup = { version: 2, brands: { Custom: { series: { Default: [
    { code: "A01", name: "白", rgb: [255,255,255] },
    { code: "A01", name: "白2", rgb: [250,250,250] },
  ] } } } };
  const r = Palette.validatePalette(dup);
  ok(!r.valid, "重复 code 应校验失败");
  ok(r.errors.some((e) => e.indexOf("重复") >= 0), "错误信息提及重复");
}

// ---- 7. 空色卡 ----
console.log("== 空色卡 ==");
{
  const empty = { version: 2, brands: { Perler: { series: { Standard: [] } } } };
  const r = Palette.validatePalette(empty);
  ok(r.valid, "空色卡（合法结构、零颜色）应校验通过");
  const m = Palette.normalize(empty);
  eq(Palette.getColors(m, "Perler", "Standard").length, 0, "空系列返回 0 色");
  ok(Palette.getColorCount(m, "Perler", "Standard") === 0, "颜色计数 = 0");
}

// ---- 8. 导入 JSON（合法嵌套） ----
console.log("== 导入 JSON ==");
{
  const imported = { version: 2, brands: { MyBrand: { series: { A: [
    { code: "M01", name: "红", rgb: [200,30,30] },
    { code: "M02", name: "蓝", rgb: [30,80,200] },
  ] } } } };
  const r = Palette.validatePalette(imported);
  ok(r.valid, "合法导入 JSON 校验通过");
  const merged = Palette.mergeModel(model, r.model);
  eq(Palette.getColors(merged, "MyBrand", "A").length, 2, "合并后含导入品牌颜色");
  ok(Palette.getBrands(merged).includes("MyBrand"), "品牌列表含导入品牌");
}

// ---- 9. 非法 JSON / 结构 ----
console.log("== 非法 JSON / 结构 ==");
{
  ok(!Palette.validatePalette("not json").valid, "字符串不是合法对象");
  ok(!Palette.validatePalette(null).valid, "null 非法");
  ok(!Palette.validatePalette({}).valid, "缺少 brands 非法");
  const missName = { version: 2, brands: { Custom: { series: { Default: [ { code: "A01", rgb: [1,2,3] } ] } } } };
  ok(!Palette.validatePalette(missName).valid, "缺 name 非法");
  const missCode = { version: 2, brands: { Custom: { series: { Default: [ { name: "x", rgb: [1,2,3] } ] } } } };
  ok(!Palette.validatePalette(missCode).valid, "缺 code 非法");
}

// ---- 10. 旧工程兼容（brand 无 series → Default） ----
console.log("== 旧工程兼容 ==");
{
  const brand = "Custom";
  const series = Palette.defaultSeries(model, brand);
  eq(series, "Default", "旧工程无 series 时自动 Default");
  const colors = Palette.getEnabledColors(model, brand, series);
  eq(colors.length, 48, "旧工程可取到 48 色");
  eq(Palette.normalizeLegacyBrand(""), "Custom", "空 brand 回退 Custom");
  const legacyArr = [
    { brand: "Custom", code: "A01", name: "白", rgb: [255,255,255] },
    { brand: "Custom", code: "A02", name: "黑", rgb: [10,10,10] },
  ];
  const lr = Palette.validatePalette(legacyArr);
  ok(lr.valid, "旧版扁平数组可导入");
  eq(Palette.getColors(lr.model, "Custom", "Default").length, 2, "扁平数组归一化为 2 色");
}

// ---- 11. 启用/禁用 + 搜索 + LAB ----
console.log("== 启用/禁用 + 搜索 + LAB ==");
{
  const m2 = Palette.normalize(raw);
  eq(Palette.getEnabledColors(m2, "Custom", "Default").length, 48, "默认全部启用");
  Palette.setEnabled(m2, "A01", false);
  eq(Palette.getEnabledColors(m2, "Custom", "Default").length, 47, "禁用 1 色后剩 47");
  ok(!Palette.isEnabled(m2, "A01"), "A01 已禁用");
  Palette.setEnabled(m2, "A01", true);
  eq(Palette.getEnabledColors(m2, "Custom", "Default").length, 48, "重新启用恢复 48");
  const found = Palette.searchColors(m2, "橙色");
  ok(found.some((c) => c.code === "A18"), "搜索「橙色」命中 A18");
  const found2 = Palette.searchColors(m2, "a18");
  ok(found2.some((c) => c.code === "A18"), "搜索「a18」(小写)命中");

  // 注：cbrt(1.0) 在浮点下不严格等于 1.0，L 实际为 100.0000038…；容差 1e-3（远小于任何可感知色差）
  const lab = Palette.rgbToLab([255,255,255]);
  ok(Math.abs(lab[0] - 100) < 1e-3, "白色 L ≈ 100");
  const labBlack = Palette.rgbToLab([0,0,0]);
  ok(Math.abs(labBlack[0]) < 1e-3, "黑色 L ≈ 0");
}

// ---- 12. 导出往返 ----
console.log("== 导出往返 ==");
{
  const exp = Palette.exportModel(model, "Custom");
  eq(exp.version, 2, "导出 version=2");
  ok(exp.brands.Custom && exp.brands.Custom.series.Default.length === 48, "导出自 Custom 48 色");
  const re = Palette.validatePalette(exp);
  ok(re.valid, "导出结果可再次校验通过");
  const m3 = Palette.normalize(raw);
  Palette.setEnabled(m3, "A02", false);
  const exp2 = Palette.exportModel(m3, "Custom");
  const a02 = exp2.brands.Custom.series.Default.find((c) => c.code === "A02");
  ok(a02 && a02.enabled === false, "导出保留 disabled 状态");
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
