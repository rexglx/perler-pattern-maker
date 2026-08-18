// 拼豆图纸生成器 —— 拼豆专用图像优化内核 (V2.0 Stage 3 Optimize)
// 与 palette.js / inventory.js 同构：逻辑与 DOM 解耦，浏览器全局 Optimize / Node module.exports 共用。
//
// 职责：
//   - CIEDE2000 色差（与后端 app.py 同公式，供相近颜色合并使用）
//   - 小色块清理（8 邻域连通域分析 + 孤立色替换 + 线状边缘保护）
//   - 相近颜色合并（palette 级贪心，目标最终 bead codes 数量）
//   - 质量指标（清理格数 / 合并颜色数 / 使用色数前后）
//
// 复杂度：清理 O(N)（N=W×H≤160000）；合并 O(P²)（P=使用色数≤64）。无全格 O(N²)。
// 数据流：应用在「已匹配到拼豆色」的网格上（cells 数组），不改生成算法本身。
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Optimize = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // CIEDE2000（Delta E 2000，Sharma et al. 2005 标准公式，与后端同源）
  // ---------------------------------------------------------------------------
  function ciede2000(lab1, lab2) {
    const TAU = 2 * Math.PI;
    const L1 = lab1[0], a1 = lab1[1], b1 = lab1[2];
    const L2 = lab2[0], a2 = lab2[1], b2 = lab2[2];
    const C1 = Math.sqrt(a1 * a1 + b1 * b1);
    const C2 = Math.sqrt(a2 * a2 + b2 * b2);
    const Cbar = (C1 + C2) / 2;
    const c7 = Math.pow(Cbar, 7);
    const G = 0.5 * (1 - Math.sqrt(c7 / (c7 + Math.pow(25, 7))));
    const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
    const C1p = Math.sqrt(a1p * a1p + b1 * b1);
    const C2p = Math.sqrt(a2p * a2p + b2 * b2);
    const h1p = (Math.atan2(b1, a1p) + TAU) % TAU;
    const h2p = (Math.atan2(b2, a2p) + TAU) % TAU;
    const dLp = L2 - L1;
    const dCp = C2p - C1p;
    let dhp;
    if (C1p * C2p === 0) dhp = 0;
    else {
      dhp = h2p - h1p;
      if (dhp > Math.PI) dhp -= TAU;
      else if (dhp < -Math.PI) dhp += TAU;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(dhp / 2);
    const Lbar = (L1 + L2) / 2;
    const Cbarp = (C1p + C2p) / 2;
    let hbar;
    if (C1p * C2p === 0) hbar = h1p + h2p;
    else if (Math.abs(h1p - h2p) <= Math.PI) hbar = (h1p + h2p) / 2;
    else if (h1p + h2p < TAU) hbar = (h1p + h2p + TAU) / 2;
    else hbar = (h1p + h2p - TAU) / 2;
    const T = 1 - 0.17 * Math.cos(hbar - Math.PI / 6) + 0.24 * Math.cos(2 * hbar)
      + 0.32 * Math.cos(3 * hbar + Math.PI / 30) - 0.20 * Math.cos(4 * hbar - 63 * Math.PI / 180);
    const dtheta = (30 * Math.PI / 180) * Math.exp(-Math.pow((hbar - 275 * Math.PI / 180) / (25 * Math.PI / 180), 2));
    const Cbarp7 = Math.pow(Cbarp, 7);
    const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
    const SL = 1 + 0.015 * Math.pow(Lbar - 50, 2) / Math.sqrt(20 + Math.pow(Lbar - 50, 2));
    const SC = 1 + 0.045 * Cbarp;
    const SH = 1 + 0.015 * Cbarp * T;
    const RT = -Math.sin(2 * dtheta) * RC;
    return Math.sqrt(Math.pow(dLp / SL, 2) + Math.pow(dCp / SC, 2) + Math.pow(dHp / SH, 2)
      + RT * (dCp / SC) * (dHp / SH));
  }

  // ---------------------------------------------------------------------------
  // 工具
  // ---------------------------------------------------------------------------
  function buildCodeInfo(palette) {
    const info = {};
    (palette || []).forEach((p) => {
      info[p.code] = { name: p.name, rgb: p.rgb };
    });
    return info;
  }
  function buildLabMap(palette) {
    const lab = new Map();
    (palette || []).forEach((p) => { lab.set(p.code, p.lab); });
    return lab;
  }
  function countUsed(cells) {
    const s = new Set();
    for (const c of cells) if (!c.empty) s.add(c.code);
    return s.size;
  }

  // 清理级别 -> 最大连通域尺寸阈值（0=关闭）
  const CLEANUP_THRESHOLDS = [0, 1, 2, 3];

  // ---------------------------------------------------------------------------
  // A. 小色块清理（含线状边缘保护）
  // level: 0=关闭 1=轻度 2=中度 3=强度
  // palette: [{code, name, rgb, lab}]（用于替换色的 name/rgb 回填）
  // 返回 { cells: 新数组（未变格引用不变，变格为新对象）, removed }
  // ---------------------------------------------------------------------------
  function cleanupSmallPatches(cells, W, H, level, palette) {
    if (!level || !cells.length || !W || !H) return { cells: cells.slice(), removed: 0 };
    const threshold = CLEANUP_THRESHOLDS[level] || 1;
    const N = W * H;
    const EMPTY = -1;

    const idOf = new Map();
    const codeOf = [];
    for (const c of cells) {
      if (c.empty || idOf.has(c.code)) continue;
      idOf.set(c.code, codeOf.length);
      codeOf.push(c.code);
    }
    if (!codeOf.length) return { cells: cells.slice(), removed: 0 };

    const codes = new Int32Array(N);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      codes[i] = c.empty ? EMPTY : idOf.get(c.code);
    }

    const visited = new Uint8Array(N);
    const changeMap = new Map(); // index -> 新 codeId
    const comp = [];              // 复用：当前连通域下标
    let removed = 0;

    for (let start = 0; start < N; start++) {
      if (visited[start] || codes[start] === EMPTY) continue;
      comp.length = 0;
      const cid = codes[start];
      const stack = [start];
      visited[start] = 1;
      let minRow = H, maxRow = -1, minCol = W, maxCol = -1;

      while (stack.length) {
        const i = stack.pop();
        comp.push(i);
        const r = (i / W) | 0, col = i - r * W;
        if (r < minRow) minRow = r;
        if (r > maxRow) maxRow = r;
        if (col < minCol) minCol = col;
        if (col > maxCol) maxCol = col;
        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= H) continue;
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = col + dc;
            if (nc < 0 || nc >= W) continue;
            const ni = nr * W + nc;
            if (codes[ni] === cid && !visited[ni]) { visited[ni] = 1; stack.push(ni); }
          }
        }
      }

      const size = comp.length;
      if (size > threshold) continue;

      // 边缘保护：线状（同一行/列，长度>=2）—— 保留眼睛/轮廓/文字笔画
      const lineLike = (maxRow === minRow && size >= 2) || (maxCol === minCol && size >= 2);
      if (lineLike) continue;

      // 邻居颜色众数（排除 EMPTY 与自身）；完全无非空邻居则保留
      const neighborCounts = new Map();
      let hasNeighbor = false;
      for (const i of comp) {
        const r = (i / W) | 0, col = i - r * W;
        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= H) continue;
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = col + dc;
            if (nc < 0 || nc >= W) continue;
            const v = codes[nr * W + nc];
            if (v === EMPTY || v === cid) continue;
            hasNeighbor = true;
            neighborCounts.set(v, (neighborCounts.get(v) || 0) + 1);
          }
        }
      }
      if (!hasNeighbor) continue;

      let bestId = -1, bestCnt = -1;
      neighborCounts.forEach((cnt, id) => {
        if (cnt > bestCnt || (cnt === bestCnt && (bestId === -1 || id < bestId))) {
          bestCnt = cnt; bestId = id;
        }
      });
      for (const i of comp) changeMap.set(i, bestId);
      removed += size;
    }

    if (!removed) return { cells: cells.slice(), removed: 0 };
    const info = buildCodeInfo(palette);
    const newCells = cells.slice();
    changeMap.forEach((newId, i) => {
      const c = cells[i];
      const code = codeOf[newId];
      const ci = info[code];
      newCells[i] = {
        x: c.x, y: c.y, empty: false, code: code,
        name: ci ? ci.name : c.name,
        rgb: ci ? ci.rgb.slice() : c.rgb.slice(),
      };
    });
    return { cells: newCells, removed: removed };
  }

  // ---------------------------------------------------------------------------
  // B. 相近颜色合并（贪心，CIEDE2000）
  // palette: [{code, name, rgb, lab}]
  // opts: { maxColors:0|12|16|24|32, autoSimplify:bool, deltaEThreshold:number(默认2.3) }
  // 逻辑：
  //   - autoSimplify：合并 ΔE < threshold 的最近对，直到无更近对。
  //   - maxColors：若使用色数 > maxColors，强制合并最近对直到 ≤ maxColors。
  //   - 保留数量更多者（同票保留 code 字典序小者）。
  // 返回 { cells, mergedPairs:[{from,to,de}], removedColors }
  // ---------------------------------------------------------------------------
  function mergeSimilarColors(cells, W, H, palette, opts) {
    opts = opts || {};
    const maxColors = opts.maxColors || 0;
    const autoSimplify = !!opts.autoSimplify;
    const threshold = opts.deltaEThreshold != null ? opts.deltaEThreshold : 2.3;
    if (!maxColors && !autoSimplify) return { cells: cells.slice(), mergedPairs: [], removedColors: 0 };

    const counts = new Map();
    for (const c of cells) if (!c.empty) counts.set(c.code, (counts.get(c.code) || 0) + 1);
    if (counts.size <= 1) return { cells: cells.slice(), mergedPairs: [], removedColors: 0 };

    const labOf = buildLabMap(palette);
    const codesArr = Array.from(counts.keys());
    const idxOf = new Map();
    codesArr.forEach((code, i) => idxOf.set(code, i));
    const P = codesArr.length;
    const D = new Float64Array(P * P);
    for (let i = 0; i < P; i++) {
      for (let j = i + 1; j < P; j++) {
        const l1 = labOf.get(codesArr[i]), l2 = labOf.get(codesArr[j]);
        const de = (l1 && l2) ? ciede2000(l1, l2) : 1e9;
        D[i * P + j] = de; D[j * P + i] = de;
      }
    }

    const alive = new Set(codesArr);
    const mergedPairs = [];
    let removedColors = 0;
    let guard = 0;
    while (alive.size > 1 && guard++ < 64) {
      const overMax = maxColors > 0 && alive.size > maxColors;
      if (!overMax && !autoSimplify) break;
      let bestI = -1, bestJ = -1, bestDe = Infinity;
      for (let i = 0; i < P; i++) {
        if (!alive.has(codesArr[i])) continue;
        for (let j = i + 1; j < P; j++) {
          if (!alive.has(codesArr[j])) continue;
          const de = D[i * P + j];
          if (de < bestDe) { bestDe = de; bestI = i; bestJ = j; }
        }
      }
      if (bestI < 0) break;
      if (!overMax && bestDe >= threshold) break; // autoSimplify：无可合并的相近色

      const ca = codesArr[bestI], cb = codesArr[bestJ];
      const keep = (counts.get(ca) > counts.get(cb)) ? ca
        : (counts.get(cb) > counts.get(ca)) ? cb
        : (ca < cb ? ca : cb);
      const drop = keep === ca ? cb : ca;
      counts.set(keep, counts.get(keep) + counts.get(drop));
      counts.delete(drop);
      alive.delete(drop);
      mergedPairs.push({ from: drop, to: keep, de: Math.round(bestDe * 1000) / 1000 });
      removedColors++;
    }

    if (!removedColors) return { cells: cells.slice(), mergedPairs: [], removedColors: 0 };

    const target = new Map();
    mergedPairs.forEach((mp) => target.set(mp.from, mp.to));
    const resolve = (code) => {
      let c = code, g = 0;
      while (target.has(c) && g++ < 32) c = target.get(c);
      return c;
    };

    const info = buildCodeInfo(palette);
    const newCells = cells.slice();
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.empty) continue;
      const t = resolve(c.code);
      if (t !== c.code) {
        const ci = info[t];
        newCells[i] = {
          x: c.x, y: c.y, empty: false, code: t,
          name: ci ? ci.name : c.name,
          rgb: ci ? ci.rgb.slice() : c.rgb.slice(),
        };
      }
    }
    return { cells: newCells, mergedPairs: mergedPairs, removedColors: removedColors };
  }

  // ---------------------------------------------------------------------------
  // 编排：清理 -> 合并；产出质量指标
  // opts: { level, maxColors, autoSimplify, deltaEThreshold, palette }
  // ---------------------------------------------------------------------------
  function applyOptimization(cells, W, H, opts) {
    opts = opts || {};
    const palette = opts.palette || [];
    const usedInitial = countUsed(cells);
    const c1 = cleanupSmallPatches(cells, W, H, opts.level || 0, palette);
    const m = mergeSimilarColors(c1.cells, W, H, palette, {
      maxColors: opts.maxColors || 0,
      autoSimplify: opts.autoSimplify,
      deltaEThreshold: opts.deltaEThreshold,
    });
    return {
      cells: m.cells,
      metrics: {
        cleanedRemoved: c1.removed,
        mergedColors: m.removedColors,
        usedInitial: usedInitial,
        usedFinal: countUsed(m.cells),
      },
    };
  }

  return {
    ciede2000: ciede2000,
    cleanupSmallPatches: cleanupSmallPatches,
    mergeSimilarColors: mergeSimilarColors,
    applyOptimization: applyOptimization,
    CLEANUP_THRESHOLDS: CLEANUP_THRESHOLDS,
  };
});
