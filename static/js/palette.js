// 拼豆图纸生成器 —— 色卡系统内核 (V2.0 Stage 1 Palette System)
// 与 engine.js / view.js / export.js 同源思路：逻辑与 DOM 解耦，浏览器全局 Palette / Node module.exports 共用。
//
// 职责：
//   - 加载 / 规范化色卡数据（品牌 -> 系列 -> 颜色）
//   - 查询：品牌、系列、颜色、code -> 颜色
//   - RGB -> LAB（运行时计算 + 缓存）
//   - 色卡合法性校验（导入时）
//   - 搜索
//   - 启用 / 禁用颜色
//   - 合并导入色卡、导出当前色卡
//   - 旧工程兼容（brand 无 series 时自动 Default）
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Palette = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // RGB <-> CIELAB（与 app.py 同源公式，D65 白点；用于前端展示/校验，不影响后端匹配）
  // ---------------------------------------------------------------------------
  function _srgbToLinear(c) {
    c = c / 255.0;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function _linearToSrgb(c) {
    c = Math.max(0, Math.min(1, c));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }
  function rgbToLab(rgb) {
    const r = _srgbToLinear(rgb[0]), g = _srgbToLinear(rgb[1]), b = _srgbToLinear(rgb[2]);
    let x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
    let y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
    let z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041;
    x /= 0.95047; y /= 1.0; z /= 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  // LAB 计算缓存（相同 RGB 只算一次）
  const _labCache = new Map();
  function labOf(rgb) {
    const key = rgb[0] + "," + rgb[1] + "," + rgb[2];
    if (_labCache.has(key)) return _labCache.get(key);
    const lab = rgbToLab(rgb);
    _labCache.set(key, lab);
    return lab;
  }

  // ---------------------------------------------------------------------------
  // 基础类型校验
  // ---------------------------------------------------------------------------
  function isInt(v) {
    return typeof v === "number" && Number.isFinite(v) && Math.floor(v) === v;
  }
  function isValidRgb(v) {
    return Array.isArray(v) && v.length === 3 &&
      isInt(v[0]) && v[0] >= 0 && v[0] <= 255 &&
      isInt(v[1]) && v[1] >= 0 && v[1] <= 255 &&
      isInt(v[2]) && v[2] >= 0 && v[2] <= 255;
  }

  // ---------------------------------------------------------------------------
  // 规范化：把 {version, brands:{brand:{series:{name:[colors]}}}} 转成内部 model
  // model = {
  //   brandOrder: [brand],
  //   brands: { brand: { seriesOrder:[s], series:{ s:{ colorOrder:[code], colors:{code:color} } } } },
  //   disabled: Set<code>
  // }
  // color = { brand, series, code, name, rgb:[r,g,b], enabled, lab:[L,a,b] }
  // ---------------------------------------------------------------------------
  function normalize(raw) {
    const model = { brandOrder: [], brands: {}, disabled: new Set() };
    if (!raw || !raw.brands || typeof raw.brands !== "object") return model;
    for (const brand of Object.keys(raw.brands)) {
      const bdef = raw.brands[brand];
      const seriesMap = (bdef && bdef.series) || {};
      const brandEntry = { seriesOrder: [], series: {} };
      for (const s of Object.keys(seriesMap)) {
        const list = seriesMap[s] || [];
        const seriesEntry = { colorOrder: [], colors: {} };
        for (const c of list) {
          if (!c || !c.code) continue;
          const code = String(c.code);
          if (code in seriesEntry.colors) continue; // 系列内去重，首个生效
          seriesEntry.colorOrder.push(code);
          seriesEntry.colors[code] = {
            brand: brand,
            series: s,
            code: code,
            name: c.name != null ? String(c.name) : "",
            rgb: [c.rgb[0], c.rgb[1], c.rgb[2]],
            enabled: c.enabled !== false,
            lab: labOf(c.rgb),
          };
        }
        brandEntry.series[s] = seriesEntry;
        brandEntry.seriesOrder.push(s);
      }
      model.brands[brand] = brandEntry;
      model.brandOrder.push(brand);
    }
    return model;
  }

  // 深拷贝 model（保留 disabled 集合）
  function cloneModel(model) {
    const m = { brandOrder: model.brandOrder.slice(), brands: {}, disabled: new Set(model.disabled) };
    for (const brand of m.brandOrder) {
      const b = model.brands[brand];
      const nb = { seriesOrder: b.seriesOrder.slice(), series: {} };
      for (const s of b.seriesOrder) {
        const se = b.series[s];
        nb.series[s] = { colorOrder: se.colorOrder.slice(), colors: {} };
        for (const code of se.colorOrder) nb.series[s].colors[code] = Object.assign({}, se.colors[code]);
      }
      m.brands[brand] = nb;
    }
    return m;
  }

  // ---------------------------------------------------------------------------
  // 合法性校验（用于「导入自定义色卡」）。返回 { valid, errors:[中文], model? }
  // 同时兼容旧版扁平数组 [{brand,series?,code,name,rgb,enabled?}]
  // ---------------------------------------------------------------------------
  function validatePalette(obj) {
    const errors = [];
    if (obj == null || typeof obj !== "object") {
      return { valid: false, errors: ["文件不是合法的 JSON 对象"], model: null };
    }
    let root = obj;
    if (Array.isArray(obj)) {
      root = { version: 1, brands: {} };
      for (const c of obj) {
        const brand = (c && c.brand) || "Custom";
        const series = (c && c.series) || "Default";
        root.brands[brand] = root.brands[brand] || { series: {} };
        root.brands[brand].series[series] = root.brands[brand].series[series] || [];
        root.brands[brand].series[series].push(c);
      }
    }
    if (!root.brands || typeof root.brands !== "object") {
      errors.push("缺少 brands 字段：文件应为 {brands:{品牌:{series:{系列名:[颜色]}}}} 结构");
      return { valid: false, errors: errors, model: null };
    }
    const seen = {};
    for (const brand of Object.keys(root.brands)) {
      const bdef = root.brands[brand];
      if (!bdef || typeof bdef !== "object" || !bdef.series || typeof bdef.series !== "object") {
        errors.push("品牌「" + brand + "」缺少 series 字段");
        continue;
      }
      seen[brand] = new Set();
      for (const s of Object.keys(bdef.series)) {
        const list = bdef.series[s];
        if (!Array.isArray(list)) {
          errors.push("品牌「" + brand + "」系列「" + s + "」必须是颜色数组");
          continue;
        }
        list.forEach(function (c, i) {
          if (!c || typeof c !== "object") {
            errors.push("品牌「" + brand + "」系列「" + s + "」第 " + (i + 1) + " 项不是颜色对象");
            return;
          }
          if (!c.code || typeof c.code !== "string" || !c.code.trim()) {
            errors.push("品牌「" + brand + "」系列「" + s + "」第 " + (i + 1) + " 项缺少 code");
          }
          if (!c.name || typeof c.name !== "string") {
            errors.push("颜色 " + (c.code || "?") + " 缺少 name");
          }
          if (!isValidRgb(c.rgb)) {
            errors.push("颜色 " + (c.code || "?") + " 的 rgb 非法（应为 [r,g,b]，0-255 整数）");
          }
          if (c.code && seen[brand].has(c.code)) {
            errors.push("品牌「" + brand + "」内色号重复：" + c.code);
          }
          if (c.code) seen[brand].add(c.code);
        });
      }
    }
    if (errors.length) return { valid: false, errors: errors, model: null };
    return { valid: true, errors: [], model: normalize(root) };
  }

  // ---------------------------------------------------------------------------
  // 查询
  // ---------------------------------------------------------------------------
  function getBrands(model) { return model.brandOrder.slice(); }

  function getSeries(model, brand) {
    const b = model.brands[brand];
    return b ? b.seriesOrder.slice() : [];
  }

  function getColors(model, brand, series) {
    const b = model.brands[brand];
    if (!b) return [];
    if (series == null) {
      const out = [];
      for (const s of b.seriesOrder) {
        const se = b.series[s];
        for (const code of se.colorOrder) out.push(se.colors[code]);
      }
      return out;
    }
    const se = b.series[series];
    return se ? se.colorOrder.map(function (code) { return se.colors[code]; }) : [];
  }

  function getColorByCode(model, code, brand) {
    if (brand) {
      const b = model.brands[brand];
      if (!b) return null;
      for (const s of b.seriesOrder) {
        if (b.series[s].colors[code]) return b.series[s].colors[code];
      }
      return null;
    }
    for (const brandName of model.brandOrder) {
      const b = model.brands[brandName];
      for (const s of b.seriesOrder) {
        if (b.series[s].colors[code]) return b.series[s].colors[code];
      }
    }
    return null;
  }

  function searchColors(model, query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const brand of model.brandOrder) {
      const b = model.brands[brand];
      for (const s of b.seriesOrder) {
        for (const code of b.series[s].colorOrder) {
          const c = b.series[s].colors[code];
          if (c.code.toLowerCase().indexOf(q) >= 0 || c.name.toLowerCase().indexOf(q) >= 0) out.push(c);
        }
      }
    }
    return out;
  }

  function getColorCount(model, brand, series) {
    return getColors(model, brand, series).length;
  }

  // ---------------------------------------------------------------------------
  // 启用 / 禁用
  // ---------------------------------------------------------------------------
  function setEnabled(model, code, enabled) {
    if (enabled) model.disabled.delete(code);
    else model.disabled.add(code);
  }
  function isEnabled(model, code) { return !model.disabled.has(code); }
  function getEnabledColors(model, brand, series) {
    return getColors(model, brand, series).filter(function (c) { return !model.disabled.has(c.code); });
  }

  // ---------------------------------------------------------------------------
  // 合并导入：imported 覆盖同名 code；保留 base 的 disabled 状态
  // ---------------------------------------------------------------------------
  function mergeModel(base, imported) {
    const m = base ? cloneModel(base) : { brandOrder: [], brands: {}, disabled: new Set() };
    for (const brand of imported.brandOrder) {
      const b = imported.brands[brand];
      if (!m.brands[brand]) {
        m.brands[brand] = { seriesOrder: [], series: {} };
        m.brandOrder.push(brand);
      }
      const mb = m.brands[brand];
      for (const s of b.seriesOrder) {
        if (!mb.series[s]) { mb.series[s] = { colorOrder: [], colors: {} }; mb.seriesOrder.push(s); }
        const se = b.series[s];
        for (const code of se.colorOrder) {
          if (!(code in mb.series[s].colors)) mb.series[s].colorOrder.push(code);
          mb.series[s].colors[code] = Object.assign({}, se.colors[code]);
        }
      }
    }
    imported.disabled.forEach(function (code) { m.disabled.add(code); });
    return m;
  }

  // ---------------------------------------------------------------------------
  // 导出当前色卡（嵌套结构；enabled 由 disabled 反推）。brandFilter 可选，仅导出某品牌。
  // ---------------------------------------------------------------------------
  function exportModel(model, brandFilter) {
    const brands = {};
    const order = brandFilter
      ? (model.brands[brandFilter] ? [brandFilter] : [])
      : model.brandOrder;
    for (const brand of order) {
      const b = model.brands[brand];
      const seriesMap = {};
      for (const s of b.seriesOrder) {
        const se = b.series[s];
        seriesMap[s] = se.colorOrder.map(function (code) {
          const c = se.colors[code];
          return {
            brand: c.brand, series: c.series, code: c.code, name: c.name,
            rgb: c.rgb.slice(), enabled: !model.disabled.has(c.code),
          };
        });
      }
      brands[brand] = { series: seriesMap };
    }
    return { version: 2, brands: brands };
  }

  // ---------------------------------------------------------------------------
  // 旧工程兼容
  // ---------------------------------------------------------------------------
  function normalizeLegacyBrand(brand) {
    return brand && String(brand).trim() ? brand : "Custom";
  }
  function defaultSeries(model, brand) {
    const b = model.brands[brand];
    if (!b || !b.seriesOrder.length) return "Default";
    return b.seriesOrder[0];
  }

  return {
    rgbToLab: rgbToLab,
    labOf: labOf,
    isValidRgb: isValidRgb,
    normalize: normalize,
    validatePalette: validatePalette,
    getBrands: getBrands,
    getSeries: getSeries,
    getColors: getColors,
    getColorByCode: getColorByCode,
    getColorCount: getColorCount,
    searchColors: searchColors,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    getEnabledColors: getEnabledColors,
    mergeModel: mergeModel,
    exportModel: exportModel,
    normalizeLegacyBrand: normalizeLegacyBrand,
    defaultSeries: defaultSeries,
  };
});
