// 拼豆图纸生成器 —— 导出 / 工程序列化 纯函数内核 (Stage 8 / Stage 9)
// 与 engine.js / view.js 同源思路：逻辑与 DOM 解耦，浏览器全局 Export / Node module.exports 共用。
"use strict";

const Export = (function () {
  // -------------------------------------------------------------------------
  // CSV：每格一行。带 UTF-8 BOM，便于 WPS / Excel 直接打开中文。
  // 列：x, y, empty, code, name, r, g, b
  // -------------------------------------------------------------------------
  function cellsToCSV(cells, width, height) {
    const header = "x,y,empty,code,name,r,g,b";
    const rows = [header];
    for (const c of cells) {
      if (c.empty) {
        rows.push(`${c.x},${c.y},1,,,`);
      } else {
        const rgb = c.rgb || [0, 0, 0];
        rows.push(`${c.x},${c.y},0,${c.code || ""},${c.name || ""},${rgb[0]},${rgb[1]},${rgb[2]}`);
      }
    }
    // BOM + CRLF，最大化表格软件兼容性
    return "﻿" + rows.join("\r\n") + "\r\n";
  }

  // -------------------------------------------------------------------------
  // 序列化工程（同时用于 Stage 8「导出 JSON」与 Stage 9「保存工程」）
  // -------------------------------------------------------------------------
  function serializeProject(state) {
    const cells = state.cells.map((c) => {
      const o = { x: c.x, y: c.y, empty: !!c.empty };
      if (!o.empty) {
        o.code = c.code;
        o.name = c.name || "";
        o.rgb = (c.rgb || [0, 0, 0]).slice(0, 3);
      }
      return o;
    });
    return {
      app: "perler-pattern-maker",
      version: 1,
      exportedAt: new Date().toISOString(),
      width: state.width,
      height: state.height,
      brand: state.brand,
      params: { quantK: state.quantK || 0 },
      stats: state.stats || null,
      legend: state.legend || [],
      cells: cells,
    };
  }

  // -------------------------------------------------------------------------
  // 反序列化工程（Stage 9 「打开工程」）。失败抛 Error（带中文信息）。
  // -------------------------------------------------------------------------
  function deserializeProject(input) {
    let p;
    if (typeof input === "string") {
      try { p = JSON.parse(input); }
      catch (e) { throw new Error("JSON 解析失败：文件不是合法 JSON"); }
    } else {
      p = input;
    }
    if (!p || p.app !== "perler-pattern-maker") {
      throw new Error("不是有效的拼豆工程文件（缺少 app 标识）");
    }
    if (!Number.isInteger(p.width) || !Number.isInteger(p.height) ||
        p.width < 1 || p.height < 1) {
      throw new Error("工程尺寸非法（width/height 必须为正整数）");
    }
    if (!Array.isArray(p.cells)) throw new Error("工程缺少 cells 字段");
    const expect = p.width * p.height;
    if (p.cells.length !== expect) {
      throw new Error(`cells 数量(${p.cells.length})与 ${p.width}×${p.height}(${expect}) 不符`);
    }
    const cells = p.cells.map((c, i) => {
      if (!c || typeof c.x !== "number" || typeof c.y !== "number") {
        throw new Error(`第 ${i} 个 cell 缺少坐标`);
      }
      const cell = { x: c.x, y: c.y, empty: !!c.empty };
      if (!cell.empty) {
        if (!c.code || !Array.isArray(c.rgb) || c.rgb.length < 3) {
          throw new Error(`格(${c.x},${c.y})颜色数据缺失`);
        }
        cell.code = c.code;
        cell.name = c.name || "";
        cell.rgb = [c.rgb[0], c.rgb[1], c.rgb[2]];
      }
      return cell;
    });
    return {
      width: p.width,
      height: p.height,
      brand: p.brand || "Custom",
      params: p.params || {},
      stats: p.stats || null,
      legend: p.legend || [],
      cells: cells,
    };
  }

  // -------------------------------------------------------------------------
  // 组装最小可用 PDF（单页，内嵌一张 JPEG 图，使用 /DCTDecode）。
  // jpegB64 为 canvas.toDataURL('image/jpeg') 去掉前缀后的 base64。
  // 返回「二进制字符串」：ASCII 文本 + 内嵌 JPEG 原始字节（atob 解码所得）。
  //   浏览器侧需 Uint8Array.from(pdf, c=>c.charCodeAt(0)&0xff) 再 Blob。
  // -------------------------------------------------------------------------
  function buildPDF(iw, ih, jpegB64, opts) {
    const o = opts || {};
    // 页面尺寸（pt）。默认按图像像素的 0.75 缩放（≈100px/inch 近似），避免页面过大。
    const pageW = Number.isFinite(o.pageW) ? o.pageW : Math.max(1, Math.round(iw * 0.75));
    const pageH = Number.isFinite(o.pageH) ? o.pageH : Math.max(1, Math.round(ih * 0.75));
    const jpegRaw = atob(jpegB64);
    const imgLen = jpegRaw.length;
    // 内容流：把图像放到整页（左上原点，单位矩形映射到 pageW×pageH）
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    const contentLen = content.length;

    const objs = [];
    objs.push("<< /Type /Catalog /Pages 2 0 R >>");
    objs.push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
              `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    objs.push(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} ` +
              `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgLen} >>\n` +
              `stream\n${jpegRaw}\nendstream`);
    objs.push(`<< /Length ${contentLen} >>\nstream\n${content}\nendstream`);

    let pdf = "%PDF-1.4\n";
    const offsets = [];
    objs.forEach((body, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n`;
    pdf += `0000000000 65535 f \n`;
    offsets.forEach((off) => {
      pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
    });
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
    return pdf;
  }

  return {
    cellsToCSV,
    serializeProject,
    deserializeProject,
    buildPDF,
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = Export;
} else if (typeof window !== "undefined") {
  window.Export = Export;
} else if (typeof global !== "undefined") {
  global.Export = Export;
}
