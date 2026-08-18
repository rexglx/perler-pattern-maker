// 拼豆图纸生成器 —— 智能方案推荐内核 (V2.0 Stage 4 Planner)
// 与 palette.js / inventory.js / optimize.js 同构：纯函数、确定性（无随机），浏览器/Node 共用。
//
// recommendPlans(imageMetadata, palette, mode)：
//   - imageMetadata: { width, height, opaque? }（opaque=不透明像素占比，0~1，缺省 1）
//   - palette: 可用颜色数组（取长度做上限）或颜色数量数字
//   - mode: 场景（auto/photo/anime/pixel），写入每套方案的 scene 供「使用此方案」套用预设
//   - 输出 3 套方案：简单 / 推荐 / 精细；尺寸按图片比例推导，高度超 400 时按比例收窄宽度
"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Planner = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MAX_DIM = 400;

  // 三档基线：宽度 + 目标颜色数（示例 12/18/24）
  const TIERS = [
    { id: "simple", name: "简单", width: 32, colors: 12 },
    { id: "recommended", name: "推荐", width: 48, colors: 18 },
    { id: "fine", name: "精细", width: 64, colors: 24 },
  ];
  const DIFFICULTY = ["简单", "中等", "精细"];

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /**
   * 生成三套图纸方案（确定性，无随机）。
   * @param {object} imageMetadata { width, height, opaque? }
   * @param {Array|number} palette 颜色数组或颜色数量
   * @param {string} [mode] 场景 auto/photo/anime/pixel
   * @returns {Array<{id,name,width,height,requestedColors,estimatedBeads,difficulty,scene}>}
   */
  function recommendPlans(imageMetadata, palette, mode) {
    const iw = Math.max(1, (imageMetadata && imageMetadata.width) || 1);
    const ih = Math.max(1, (imageMetadata && imageMetadata.height) || 1);
    const opaque = (typeof imageMetadata.opaque === "number" && Number.isFinite(imageMetadata.opaque))
      ? clamp(imageMetadata.opaque, 0, 1) : 1;
    const paletteCount = Array.isArray(palette)
      ? palette.length
      : (typeof palette === "number" && Number.isFinite(palette) ? palette : 0);
    const scene = mode || "auto";
    const aspect = iw / ih;

    return TIERS.map((t, idx) => {
      let W = t.width;
      let H = Math.max(1, Math.round(W / aspect)); // H = W × ih / iw，保持比例
      if (H > MAX_DIM) {
        // 超高图：收窄宽度以保持比例且不超过 400
        W = Math.max(1, Math.round(MAX_DIM * iw / ih));
        H = MAX_DIM;
      }
      if (W > MAX_DIM) {
        W = MAX_DIM;
        H = Math.max(1, Math.round(MAX_DIM / aspect));
      }
      const cells = W * H;
      const requestedColors = clamp(Math.min(t.colors, paletteCount, cells), 1, 64);
      const estimatedBeads = Math.round(cells * opaque);
      return {
        id: t.id,
        name: t.name,
        width: W,
        height: H,
        requestedColors: requestedColors,
        estimatedBeads: estimatedBeads,
        difficulty: DIFFICULTY[idx],
        scene: scene,
      };
    });
  }

  return {
    recommendPlans: recommendPlans,
    MAX_DIM: MAX_DIM,
    TIERS: TIERS,
  };
});
