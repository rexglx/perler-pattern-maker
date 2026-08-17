/*
 * engine.js —— 拼豆图纸编辑器纯逻辑内核（Stage 6）
 *
 * 与 DOM 完全无关，可在浏览器（全局 Engine）与 Node（require）两种环境运行。
 * 所有编辑/重算逻辑集中在此，保证前端“单一数据源 editorState.cells”的
 * 重算结果与自动化测试使用的是同一份代码，杜绝逻辑漂移。
 *
 * 设计要点：
 *  - 每次编辑不直接改动整份 JSON，而是记录 diff：{index, before, after}
 *    一个“操作”（一次单格改色 / 一次拖拽画笔 / 一次批量替换）= 一条历史记录，
 *    历史记录内可包含多格 changes。撤销/重做只回放这些 diff，性能稳定。
 *  - recompute 永远基于当前 cells 重算，绝不重新跑 K-Means 或重新匹配，
 *    满足“修改的是匹配结果，不改变量化聚类”的约束。
 *  - 不变量在每次重算后由调用方（app.js 测试）校验：
 *      cells.length == W*H
 *      beads + empty == total
 *      Σ legend.count == beads
 *      usedColors == legend.length
 */
(function (global) {
  "use strict";

  function cloneCell(c) {
    return {
      x: c.x,
      y: c.y,
      empty: c.empty,
      rgb: c.rgb ? c.rgb.slice() : c.rgb,
      code: c.code,
      name: c.name,
    };
  }

  // colors: [{code, name, rgb}] -> { code: {code, name, rgb} }
  function buildCodeMap(colors) {
    const m = {};
    if (!colors) return m;
    for (const c of colors) m[c.code] = c;
    return m;
  }

  function _pct(part, whole) {
    return whole ? Math.round((part / whole) * 1000) / 10 : 0;
  }

  /*
   * 基于当前 cells 重算统计 / 图例 / 校验。
   *  - codeMap: {code: {code, name, rgb}} 用于反查色号名称与 RGB
   *  - symbols: 符号池数组，按图例数量降序分配
   *  - quantK: 量化色数（来自生成阶段，编辑后冻结保留，不再重算）
   */
  function recompute(cells, width, height, codeMap, symbols, quantK) {
    const total = width * height;
    let beads = 0;
    let empty = 0;
    const usage = {};
    for (const c of cells) {
      if (c.empty) {
        empty += 1;
      } else {
        beads += 1;
        usage[c.code] = (usage[c.code] || 0) + 1;
      }
    }
    const usedColors = Object.keys(usage).length;

    const legend = Object.keys(usage).map((code) => {
      const e = codeMap[code] || { code: code, name: "", rgb: [0, 0, 0] };
      return {
        code: code,
        name: e.name,
        rgb: e.rgb,
        count: usage[code],
        ratio: _pct(usage[code], total),
        ratioOfGrid: _pct(usage[code], total),
        ratioOfBeads: _pct(usage[code], beads),
      };
    });
    legend.sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1));

    const symArr = symbols || [];
    legend.forEach((l, i) => {
      l.symbol = symArr.length ? symArr[i % symArr.length] : "●";
    });

    const sumLegend = legend.reduce((s, l) => s + l.count, 0);
    const valid =
      beads + empty === total && sumLegend === beads;

    return {
      stats: {
        total: total,
        beads: beads,
        empty: empty,
        usedColors: usedColors,
        quantK: quantK === undefined || quantK === null ? null : quantK,
      },
      legend: legend,
      usage: usage,
      validation: {
        sum_check_pass: valid,
        sum: beads + empty,
        expected: total,
      },
    };
  }

  // ---- 编辑构造器：返回 changes 数组（不修改传入 cells）----

  function buildRecolor(cells, index, entry) {
    const c = cells[index];
    const before = cloneCell(c);
    const after = {
      x: c.x,
      y: c.y,
      empty: false,
      rgb: entry.rgb.slice(),
      code: entry.code,
      name: entry.name,
    };
    return [{ index: index, before: before, after: after }];
  }

  function buildErase(cells, index) {
    const c = cells[index];
    const before = cloneCell(c);
    const after = cloneCell(c);
    after.empty = true;
    return [{ index: index, before: before, after: after }];
  }

  function buildRefill(cells, index, entry) {
    const c = cells[index];
    const before = cloneCell(c);
    const after = {
      x: c.x,
      y: c.y,
      empty: false,
      rgb: entry.rgb.slice(),
      code: entry.code,
      name: entry.name,
    };
    return [{ index: index, before: before, after: after }];
  }

  // 批量替换：所有 code===fromCode 且非空的格子 -> toEntry
  function buildBatchReplace(cells, fromCode, toEntry) {
    const changes = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.empty && c.code === fromCode) {
        changes.push({
          index: i,
          before: cloneCell(c),
          after: {
            x: c.x,
            y: c.y,
            empty: false,
            rgb: toEntry.rgb.slice(),
            code: toEntry.code,
            name: toEntry.name,
          },
        });
      }
    }
    return changes;
  }

  // 应用一条历史记录的 diff。which: "before" | "after"
  function applyChanges(cells, changes, which) {
    for (const ch of changes) {
      const snap = which === "before" ? ch.before : ch.after;
      cells[ch.index] = cloneCell(snap);
    }
  }

  // 对比编辑前后 usage，返回“新出现”的色号（即本次编辑首次引入的颜色）
  function newlyUsedCodes(usageBefore, usageAfter) {
    const out = [];
    for (const code in usageAfter) {
      if (!(code in usageBefore)) out.push(code);
    }
    return out;
  }

  const Engine = {
    cloneCell: cloneCell,
    buildCodeMap: buildCodeMap,
    recompute: recompute,
    buildRecolor: buildRecolor,
    buildErase: buildErase,
    buildRefill: buildRefill,
    buildBatchReplace: buildBatchReplace,
    applyChanges: applyChanges,
    newlyUsedCodes: newlyUsedCodes,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = Engine;
  } else {
    global.Engine = Engine;
  }
})(typeof window !== "undefined" ? window : this);
