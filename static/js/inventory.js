// 拼豆图纸生成器 —— 库存内核 (V2.0 Stage 2 Inventory)
// 与 palette.js 同源思路：逻辑与 DOM 解耦，浏览器全局 Inventory / Node module.exports 共用。
//
// 设计要点：
//   - 库存按 brand|series|code 为键记录数量。
//   - 数量取值：null = 未记录(未知)；0 = 已记录 0 颗；正整数 N = 已记录 N 颗；
//     ABUNDANT(1000000) = “快速设置为有” 的内部编码，表示“拥有且数量充足/不限”。
//   - “拥有(owned)” 不等于 “库存 > 0”：qty !== null（含 0 与 ABUNDANT）即视为已拥有。
//     模式 B（仅用我拥有的颜色）的可用集合 = 已记录(qty !== null) 的颜色集合。
//   - 材料计算只做“可用性限制 + 缺货标记”，不改变生成算法（见 computeBOM）。
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Inventory = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // 内部哨兵：表示“拥有但数量充足/不限”。是合法正整数，可落盘、可往返。
  const ABUNDANT = 1000000;
  const STORAGE_KEY = "perler_inventory_v1";

  function key(brand, series, code) { return brand + "|" + series + "|" + code; }
  function parseKey(k) { const p = String(k).split("|"); return [p[0], p[1], p[2]]; }

  // 归一化数量值：null/undefined -> null；负数 -> 0；>ABUNDANT -> ABUNDANT；其余取整。
  function _normQty(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "number" && Number.isFinite(v)) {
      if (v < 0) return 0;
      if (v > ABUNDANT) return ABUNDANT;
      return Math.round(v);
    }
    return null;
  }

  // ---- 查询 ----
  function getQty(inv, brand, series, code) {
    const k = key(brand, series, code);
    if (!inv || !Object.prototype.hasOwnProperty.call(inv, k)) return null;
    return inv[k];
  }
  // 仅知道 brand+code 时（生成/BOM 场景，legend 无 series），扫描该品牌下系列。
  function getQtyByCode(inv, brand, code) {
    if (!inv) return null;
    for (const k in inv) {
      if (!Object.prototype.hasOwnProperty.call(inv, k)) continue;
      const [b, , c] = parseKey(k);
      if (b === brand && c === code && inv[k] !== null) return inv[k];
    }
    return null;
  }
  function isRecorded(inv, brand, series, code) { return getQty(inv, brand, series, code) !== null; }
  function isAbundant(inv, brand, series, code) { return getQty(inv, brand, series, code) === ABUNDANT; }

  // ---- 修改（均返回新对象，不原地改）----
  function setQty(inv, brand, series, code, qty) {
    const n = _normQty(qty);
    const ninv = Object.assign({}, inv);
    const k = key(brand, series, code);
    if (n === null) delete ninv[k];
    else ninv[k] = n;
    return ninv;
  }
  function setOwned(inv, brand, series, code) { return setQty(inv, brand, series, code, ABUNDANT); }
  function clear(inv, brand, series, code) {
    const ninv = Object.assign({}, inv);
    delete ninv[key(brand, series, code)];
    return ninv;
  }
  function clearBrand(inv, brand) {
    const ninv = {};
    for (const k in inv) {
      if (!Object.prototype.hasOwnProperty.call(inv, k)) continue;
      if (parseKey(k)[0] !== brand) ninv[k] = inv[k];
    }
    return ninv;
  }
  function setBulk(inv, entries) {
    let ninv = Object.assign({}, inv);
    (entries || []).forEach((e) => {
      if (!e || !e.brand || !e.series || !e.code) return;
      const q = _normQty(e.qty);
      const k = key(e.brand, e.series, e.code);
      if (q === null) delete ninv[k]; else ninv[k] = q;
    });
    return ninv;
  }

  // ---- 模式 B 可用集合 ----
  function availableCodes(inv, paletteModel, brand) {
    const out = [];
    if (!paletteModel || !paletteModel.brands[brand]) return out;
    const b = paletteModel.brands[brand];
    for (const s of b.seriesOrder) {
      for (const code of b.series[s].colorOrder) {
        if (getQty(inv, brand, s, code) !== null) out.push(code);
      }
    }
    return out;
  }

  // 由库存或色卡解析某 code 的 series（legend 无 series 时用）
  function resolveSeries(inv, paletteModel, brand, code) {
    if (inv) {
      for (const k in inv) {
        if (!Object.prototype.hasOwnProperty.call(inv, k)) continue;
        const [b, s, c] = parseKey(k);
        if (b === brand && c === code) return s;
      }
    }
    if (paletteModel && paletteModel.brands[brand]) {
      const b = paletteModel.brands[brand];
      for (const s of b.seriesOrder) {
        if (b.series[s].colors[code]) return s;
      }
    }
    return "Default";
  }

  // ---- 展示辅助 ----
  function displayQty(qty) {
    if (qty === null) return "未记录";
    if (qty === ABUNDANT) return "充足";
    return String(qty);
  }
  function statusOf(qty, required) {
    if (qty === null) return "未记录库存";
    if (qty === ABUNDANT) return "库存充足";
    if (qty >= required) return "库存充足";
    return "需要购买";
  }

  // ---- 材料清单 BOM ----
  // legend: [{code, name, rgb:[r,g,b], count}]
  function computeBOM(legend, inv, brand, paletteModel) {
    const rows = [];
    let required = 0, covered = 0, missing = 0, missingColors = 0;
    (legend || []).forEach((l) => {
      const need = l.count || 0;
      const qty = getQtyByCode(inv, brand, l.code);
      const eff = qty === null ? 0 : (qty === ABUNDANT ? need : qty);
      const cov = Math.min(need, eff);
      const miss = need - cov;
      const series = resolveSeries(inv, paletteModel, brand, l.code);
      rows.push({
        brand: brand, series: series, code: l.code, name: l.name, rgb: l.rgb,
        required: need, ownedQty: qty, owned: displayQty(qty), missing: miss,
        status: statusOf(qty, need),
      });
      required += need; covered += cov; missing += miss;
      if (miss > 0) missingColors++;
    });
    return {
      rows: rows,
      totals: { required: required, covered: covered, missing: missing, missingColors: missingColors },
    };
  }

  // 购物清单 CSV：brand,series,code,name,required,owned,missing（仅 missing>0）
  function toShoppingCSV(bom) {
    const lines = ["brand,series,code,name,required,owned,missing"];
    bom.rows.forEach((r) => {
      if (r.missing <= 0) return;
      const ownedOut = r.ownedQty === null ? 0 : (r.ownedQty === ABUNDANT ? "充足" : r.ownedQty);
      const name = '"' + String(r.name).replace(/"/g, '""') + '"';
      lines.push([r.brand, r.series, r.code, name, r.required, ownedOut, r.missing].join(","));
    });
    return lines.join("\r\n");
  }

  // 候选色卡过滤（与后端 palette_filter 同语义，用于单元验证单一算法源）
  function filterCard(card, allowedCodes) {
    const allow = allowedCodes instanceof Set ? allowedCodes : new Set(allowedCodes || []);
    if (!allow.size) return (card || []).slice();
    return (card || []).filter((c) => allow.has(c.code));
  }

  // ---- 持久化（localStorage；可注入 storage 以便测试）----
  function _defaultStorage() {
    try { return (typeof localStorage !== "undefined") ? localStorage : null; } catch (e) { return null; }
  }
  function normalize(obj) {
    const inv = {};
    if (!obj || !obj.entries || !Array.isArray(obj.entries)) return inv;
    obj.entries.forEach((e) => {
      if (!e || !e.brand || !e.series || !e.code) return;
      const q = _normQty(e.qty);
      const k = key(e.brand, e.series, e.code);
      if (q === null) delete inv[k]; else inv[k] = q;
    });
    return inv;
  }
  function serialize(inv, brand) {
    const entries = [];
    for (const k in inv) {
      if (!Object.prototype.hasOwnProperty.call(inv, k)) continue;
      const [b, s, c] = parseKey(k);
      if (brand && b !== brand) continue;
      entries.push({ brand: b, series: s, code: c, qty: inv[k] });
    }
    return { version: 1, brand: brand || null, entries: entries };
  }
  function load(storage) {
    const st = storage || _defaultStorage();
    if (!st) return {};
    try {
      const raw = st.getItem(STORAGE_KEY);
      if (!raw) return {};
      return normalize(JSON.parse(raw));
    } catch (e) { return {}; }
  }
  function save(storage, inv) {
    const st = storage || _defaultStorage();
    if (!st) return;
    try { st.setItem(STORAGE_KEY, JSON.stringify(serialize(inv))); } catch (e) {}
  }

  // 导入校验：返回 { valid, errors:[中文], inv }
  function validateInventory(obj) {
    if (!obj || typeof obj !== "object") {
      return { valid: false, errors: ["文件不是合法的 JSON 对象"], inv: {} };
    }
    if (!obj.entries || !Array.isArray(obj.entries)) {
      return { valid: false, errors: ["缺少 entries 数组"], inv: {} };
    }
    const errors = [];
    obj.entries.forEach((e, i) => {
      if (!e || typeof e !== "object") { errors.push("第 " + (i + 1) + " 项不是对象"); return; }
      if (!e.brand || !e.series || !e.code) { errors.push("第 " + (i + 1) + " 项缺少 brand/series/code"); return; }
      const q = e.qty;
      if (q !== null && q !== undefined && q !== "") {
        if (typeof q !== "number" || !Number.isFinite(q) || q < 0 || !Number.isInteger(q)) {
          errors.push("第 " + (i + 1) + " 项 qty 非法（应为 0 或正整数，或省略）");
        }
      }
    });
    const inv = normalize(obj);
    if (errors.length) return { valid: false, errors: errors, inv: inv };
    return { valid: true, errors: [], inv: inv };
  }

  return {
    ABUNDANT: ABUNDANT,
    STORAGE_KEY: STORAGE_KEY,
    key: key, parseKey: parseKey,
    getQty: getQty, getQtyByCode: getQtyByCode,
    isRecorded: isRecorded, isAbundant: isAbundant,
    setQty: setQty, setOwned: setOwned, clear: clear, clearBrand: clearBrand, setBulk: setBulk,
    availableCodes: availableCodes, resolveSeries: resolveSeries,
    displayQty: displayQty, statusOf: statusOf,
    computeBOM: computeBOM, toShoppingCSV: toShoppingCSV, filterCard: filterCard,
    load: load, save: save, normalize: normalize, serialize: serialize, validateInventory: validateInventory,
  };
});
