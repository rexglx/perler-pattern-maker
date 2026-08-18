// 拼豆图纸生成器 —— 分板内核 (V2.0 Stage 5/6 Splitter)
// 与 palette.js 同构：纯函数、确定性，浏览器全局 Splitter / Node module.exports 共用。
//
// splitPattern(grid, boardWidth, boardHeight)：
//   - grid: { width, height, cells }（cells 行优先，含 empty 标记，全局坐标）
//   - 按 boardWidth×boardHeight 切成 rows×cols 块；边缘板允许不足整板。
//   - 输出每块：{ id, row, column, startX, startY, width, height, cells(全局坐标), neighbors }
//   - id 命名：行字母(A,B,...Z,AA...) + 列数字(1..)，如 A1 / B3。
// 复杂度：单次遍历 O(N) 分桶（N=W×H≤160000），非逐板过滤。
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Splitter = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // 行标签：A..Z, AA..AB..（表格式）
  function rowLabel(r) {
    let s = "";
    let n = r;
    do {
      s = String.fromCharCode(65 + (n % 26)) + s;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return s;
  }

  /**
   * 分板。返回 { boards:[...], rows, cols, boardWidth, boardHeight, width, height }。
   * 每块 cells 为全局坐标子集（行优先顺序保留）。
   */
  function splitPattern(grid, boardWidth, boardHeight) {
    const W = grid.width, H = grid.height;
    const bw = Math.max(1, Math.floor(boardWidth || 1));
    const bh = Math.max(1, Math.floor(boardHeight || 1));
    const cols = Math.max(1, Math.ceil(W / bw));
    const rows = Math.max(1, Math.ceil(H / bh));

    // 单次遍历分桶：cell -> (row, col)
    const buckets = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) buckets.push([]);
    const bucketAt = (r, c) => r * cols + c;
    for (const cell of grid.cells) {
      const br = Math.min(rows - 1, Math.floor(cell.y / bh));
      const bc = Math.min(cols - 1, Math.floor(cell.x / bw));
      buckets[bucketAt(br, bc)].push(cell);
    }

    const boards = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const startX = c * bw, startY = r * bh;
        const w = Math.min(bw, W - startX);
        const h = Math.min(bh, H - startY);
        const id = rowLabel(r) + (c + 1);
        boards.push({
          id: id,
          row: r,
          column: c,
          startX: startX,
          startY: startY,
          width: w,
          height: h,
          cells: buckets[bucketAt(r, c)],
        });
      }
    }

    // 相邻板（用于导航/提示）
    for (const b of boards) {
      b.neighbors = {
        up: b.row > 0 ? boards[bucketAt(b.row - 1, b.column)].id : null,
        down: b.row < rows - 1 ? boards[bucketAt(b.row + 1, b.column)].id : null,
        left: b.column > 0 ? boards[bucketAt(b.row, b.column - 1)].id : null,
        right: b.column < cols - 1 ? boards[bucketAt(b.row, b.column + 1)].id : null,
      };
    }

    return {
      boards: boards,
      rows: rows,
      cols: cols,
      boardWidth: bw,
      boardHeight: bh,
      width: W,
      height: H,
    };
  }

  return {
    splitPattern: splitPattern,
    rowLabel: rowLabel,
  };
});
