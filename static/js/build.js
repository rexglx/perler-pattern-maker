// 拼豆图纸生成器 —— 制作模式状态内核 (V2.0 Stage 6 Build)
// 纯函数、确定性；浏览器全局 Build / Node module.exports 共用。
//
// 设计要点：
//   - buildState 与 editorState 完全独立：只记录 completed（已完成的格子坐标）+ 板尺寸，
//     绝不修改 cell 颜色/网格。编辑颜色必须回编辑模式。
//   - completed 内部以 Set<"x,y"> 加速，序列化/对外为 [[x,y],...]。
//   - 历史（Undo/Redo）：每次操作记 {added:[], removed:[]}，上限 200 步。
//   - 序列化 {version:1, boardWidth, boardHeight, completed}；兼容缺失/旧工程（反序列化为空态）。
//   - 完成坐标是全局坐标，板拆分不持久化（读工程时按板尺寸重算）。
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Build = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = 1;
  const MAX_HISTORY = 200;

  function createBuildState(boardWidth, boardHeight) {
    return {
      version: VERSION,
      boardWidth: Math.max(1, Math.floor(boardWidth || 29)),
      boardHeight: Math.max(1, Math.floor(boardHeight || 29)),
      completed: [],
      history: [],
      redo: [],
    };
  }

  function _setOf(state) {
    return new Set(state.completed.map((c) => c[0] + "," + c[1]));
  }
  function _arrOf(set) {
    const out = [];
    set.forEach((k) => { const p = k.split(","); out.push([parseInt(p[0], 10), parseInt(p[1], 10)]); });
    // 保持确定性排序（便于测试与序列化一致）
    out.sort((a, b) => (a[1] - b[1]) || (a[0] - b[0]));
    return out;
  }
  function _rebuild(state, set, history, redo) {
    return {
      version: state.version,
      boardWidth: state.boardWidth,
      boardHeight: state.boardHeight,
      completed: _arrOf(set),
      history: history,
      redo: redo,
    };
  }

  // 切换单格完成态（点击）
  function toggleComplete(state, x, y) {
    const set = _setOf(state);
    const key = x + "," + y;
    let added = [], removed = [];
    if (set.has(key)) { set.delete(key); removed.push([x, y]); }
    else { set.add(key); added.push([x, y]); }
    const hist = state.history.concat([{ added: added, removed: removed }]).slice(-MAX_HISTORY);
    return _rebuild(state, set, hist, []);
  }

  // 批量标记完成（拖动）。coords: [[x,y],...]
  function markCompleted(state, coords) {
    if (!coords || !coords.length) return state;
    const set = _setOf(state);
    const added = [];
    for (const [x, y] of coords) {
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      const k = x + "," + y;
      if (!set.has(k)) { set.add(k); added.push([x, y]); }
    }
    if (!added.length) return state;
    const hist = state.history.concat([{ added: added, removed: [] }]).slice(-MAX_HISTORY);
    return _rebuild(state, set, hist, []);
  }

  // 标记「当前颜色」全部完成（cells 为当前板 cells；仅统计非空且 code 匹配）
  function completeColor(state, cells, code) {
    const coords = (cells || []).filter((c) => !c.empty && c.code === code).map((c) => [c.x, c.y]);
    return markCompleted(state, coords);
  }

  // 标记整板全部完成
  function completeBoard(state, cells) {
    const coords = (cells || []).filter((c) => !c.empty).map((c) => [c.x, c.y]);
    return markCompleted(state, coords);
  }

  // Undo：回退最近一次操作
  function undo(state) {
    if (!state.history.length) return state;
    const op = state.history[state.history.length - 1];
    const set = _setOf(state);
    op.added.forEach(([x, y]) => set.delete(x + "," + y));
    op.removed.forEach(([x, y]) => set.add(x + "," + y));
    const hist = state.history.slice(0, -1);
    const redo = state.redo.concat([op]).slice(-MAX_HISTORY);
    return _rebuild(state, set, hist, redo);
  }
  function redo(state) {
    if (!state.redo.length) return state;
    const op = state.redo[state.redo.length - 1];
    const set = _setOf(state);
    op.added.forEach(([x, y]) => set.add(x + "," + y));
    op.removed.forEach(([x, y]) => set.delete(x + "," + y));
    const redo = state.redo.slice(0, -1);
    const hist = state.history.concat([op]).slice(-MAX_HISTORY);
    return _rebuild(state, set, hist, redo);
  }
  function canUndo(state) { return state.history.length > 0; }
  function canRedo(state) { return state.redo.length > 0; }

  // 进度：cells 为任意子集（整作品 / 当前板 / 当前颜色）
  function progress(state, cells) {
    const set = _setOf(state);
    let beads = 0, done = 0;
    for (const c of cells) {
      if (c.empty) continue;
      beads++;
      if (set.has(c.x + "," + c.y)) done++;
    }
    const remaining = beads - done;
    return {
      total: beads,
      completed: done,
      remaining: remaining,
      percent: beads ? Math.round(done / beads * 100) : 100,
    };
  }
  function isCompleted(state, x, y) {
    return _setOf(state).has(x + "," + y);
  }

  // 序列化（不含历史，仅持久化进度）
  function serialize(state) {
    return {
      version: VERSION,
      boardWidth: state.boardWidth,
      boardHeight: state.boardHeight,
      completed: state.completed.slice(),
    };
  }

  // 反序列化：兼容缺失 / 旧版 / 非法数据（返回空态，不抛错）
  function deserialize(obj, fallbackW, fallbackH) {
    const bw = (obj && Number.isInteger(obj.boardWidth) && obj.boardWidth > 0) ? obj.boardWidth : (fallbackW || 29);
    const bh = (obj && Number.isInteger(obj.boardHeight) && obj.boardHeight > 0) ? obj.boardHeight : (fallbackH || 29);
    const base = createBuildState(bw, bh);
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.completed)) return base;
    const set = new Set();
    for (const c of obj.completed) {
      if (Array.isArray(c) && c.length >= 2 &&
          Number.isInteger(c[0]) && Number.isInteger(c[1]) && c[0] >= 0 && c[1] >= 0) {
        set.add(c[0] + "," + c[1]);
      }
    }
    return {
      version: VERSION,
      boardWidth: bw,
      boardHeight: bh,
      completed: _arrOf(set),
      history: [],
      redo: [],
    };
  }

  return {
    VERSION: VERSION,
    createBuildState: createBuildState,
    toggleComplete: toggleComplete,
    markCompleted: markCompleted,
    completeColor: completeColor,
    completeBoard: completeBoard,
    undo: undo,
    redo: redo,
    canUndo: canUndo,
    canRedo: canRedo,
    progress: progress,
    isCompleted: isCompleted,
    serialize: serialize,
    deserialize: deserialize,
  };
});
