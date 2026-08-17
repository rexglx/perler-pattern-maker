// 拼豆图纸生成器 —— Stage 8/9 导出与工程 纯函数测试（Node）
// 运行：node test_export.js
"use strict";
const Export = require("./static/js/export.js");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error("  ✗ " + msg); }
}
function eq(a, b, msg) { ok(a === b, `${msg} (期望 ${b}, 实际 ${a})`); }

// ---- 构造一个 2x2 网格做往返测试 ----
function makeCells() {
  return [
    { x: 0, y: 0, empty: true },
    { x: 1, y: 0, empty: false, code: "A01", name: "白", rgb: [255, 255, 255] },
    { x: 0, y: 1, empty: false, code: "A02", name: "黑", rgb: [10, 10, 10] },
    { x: 1, y: 1, empty: false, code: "A03", name: "红", rgb: [200, 30, 30] },
  ];
}
function makeState() {
  return {
    width: 2, height: 2, brand: "Custom", quantK: 3,
    stats: { total: 4, beads: 3, empty: 1, usedColors: 3, quantK: 3 },
    legend: [
      { code: "A01", name: "白", rgb: [255, 255, 255], count: 1, ratio: 25, ratioOfGrid: 25, ratioOfBeads: 33.3, symbol: "●" },
      { code: "A02", name: "黑", rgb: [10, 10, 10], count: 1, ratio: 25, ratioOfGrid: 25, ratioOfBeads: 33.3, symbol: "●" },
      { code: "A03", name: "红", rgb: [200, 30, 30], count: 1, ratio: 25, ratioOfGrid: 25, ratioOfBeads: 33.3, symbol: "●" },
    ],
    cells: makeCells(),
  };
}

// ---------------------------------------------------------------------------
console.log("== cellsToCSV ==");
{
  const csv = Export.cellsToCSV(makeCells(), 2, 2);
  ok(csv.startsWith("﻿"), "CSV 以 UTF-8 BOM 开头（WPS/Excel 中文兼容）");
  const lines = csv.split("\r\n");
  eq(lines[0].replace(/^﻿/, ""), "x,y,empty,code,name,r,g,b", "CSV 表头正确（已剥离 BOM）");
  eq(lines.filter((l) => l.length > 0).length, 5, "CSV 有效行数 = 表头 + 4 格 = 5");
  const emptyLine = lines[1]; // (0,0) 为空白
  ok(emptyLine.startsWith("0,0,1,"), "空白格 empty 标记=1 且无颜色字段");
  ok(emptyLine.endsWith(","), "空白格颜色字段为空");
  const colorLine = lines[2]; // (1,0) A01
  eq(colorLine, "1,0,0,A01,白,255,255,255", "有效格字段完整（x,y,empty,code,name,r,g,b）");
}

// ---------------------------------------------------------------------------
console.log("== serializeProject / deserializeProject 往返 ==");
{
  const state = makeState();
  const json = Export.serializeProject(state);
  eq(json.app, "perler-pattern-maker", "序列化含 app 标识");
  eq(json.width, 2, "序列化 width");
  eq(json.height, 2, "序列化 height");
  eq(json.cells.length, 4, "序列化 cells 数量");
  ok(json.cells[0].empty === true && json.cells[0].code === undefined, "空白格不写 code");
  ok(json.cells[1].code === "A01" && Array.isArray(json.cells[1].rgb), "有效格保留 code/rgb");

  const round = Export.deserializeProject(JSON.stringify(json));
  eq(round.width, 2, "反序列化 width 还原");
  eq(round.height, 2, "反序列化 height 还原");
  eq(round.cells.length, 4, "反序列化 cells 数量还原");
  const a01 = round.cells[1];
  eq(a01.code, "A01", "反序列化 code 还原");
  eq(a01.name, "白", "反序列化 name 还原");
  ok(a01.rgb[0] === 255 && a01.rgb[1] === 255 && a01.rgb[2] === 255, "反序列化 rgb 还原");
  ok(round.cells[0].empty === true, "反序列化 空白格 还原");
  eq(round.brand, "Custom", "反序列化 brand 还原");

  // 直接传对象也应可用
  const round2 = Export.deserializeProject(json);
  eq(round2.cells.length, 4, "直接传对象也可反序列化");
}

// ---------------------------------------------------------------------------
console.log("== deserializeProject 坏数据应抛错 ==");
{
  const good = Export.serializeProject(makeState());
  let threw = false;
  try { Export.deserializeProject("not json{{"); } catch (e) { threw = true; }
  ok(threw, "非法 JSON 抛错");

  threw = false;
  try { Export.deserializeProject({ app: "other", width: 2, height: 2, cells: [] }); }
  catch (e) { threw = true; }
  ok(threw, "app 标识不符抛错");

  threw = false;
  try { Export.deserializeProject({ app: "perler-pattern-maker", width: 2, height: 2, cells: [{}, {}] }); }
  catch (e) { threw = true; }
  ok(threw, "cells 数量与 2x2 不符抛错");

  threw = false;
  try { Export.deserializeProject({ app: "perler-pattern-maker", width: -1, height: 2, cells: [] }); }
  catch (e) { threw = true; }
  ok(threw, "负宽度抛错");

  threw = false;
  const bad = JSON.parse(JSON.stringify(good));
  bad.cells[1].rgb = [1, 2]; // 缺第三通道
  try { Export.deserializeProject(JSON.stringify(bad)); } catch (e) { threw = true; }
  ok(threw, "有效格 rgb 不足 3 通道抛错");

  void good;
}

// ---------------------------------------------------------------------------
console.log("== buildPDF 结构 ==");
{
  // 构造一个伪 JPEG base64（4 字节），验证 PDF 包装结构正确
  const jpegB64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]).toString("base64");
  const pdf = Export.buildPDF(8, 8, jpegB64, {});
  ok(pdf.startsWith("%PDF-1.4"), "PDF 以 %PDF-1.4 开头");
  ok(pdf.endsWith("%%EOF"), "PDF 以 %%EOF 结尾");
  ok(pdf.indexOf("/DCTDecode") >= 0, "PDF 含 /DCTDecode 滤镜");
  ok(pdf.indexOf("/Im0") >= 0, "PDF 引用图像对象 /Im0");
  ok(pdf.indexOf("/Length 4") >= 0, "JPEG 流长度 = 解码后字节数(4)");
  ok(pdf.indexOf("/MediaBox [0 0 6 6]") >= 0, "默认页面尺寸 = 8*0.75 = 6pt");

  // xref 偏移正确
  const sx = pdf.lastIndexOf("startxref");
  ok(sx >= 0, "存在 startxref");
  const startxrefVal = parseInt(pdf.slice(sx + 9).trim(), 10);
  ok(Number.isInteger(startxrefVal) && pdf.slice(startxrefVal, startxrefVal + 4) === "xref",
     "startxref 指向 xref 表");

  // 自定义页面尺寸
  const pdf2 = Export.buildPDF(100, 200, jpegB64, { pageW: 300, pageH: 600 });
  ok(pdf2.indexOf("/MediaBox [0 0 300 600]") >= 0, "自定义页面尺寸生效");
}

// ---------------------------------------------------------------------------
console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
