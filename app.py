# -*- coding: utf-8 -*-
"""
拼豆图纸生成器 —— 后端服务 (Stage 1~5)
主链路：图片 -> 尺寸转换 -> 颜色量化 -> 拼豆实体色卡匹配 -> 拼豆网格 -> 数量统计

技术栈：Flask(本地后台) + Pillow(图像处理) + numpy(像素/量化计算)
前端：HTML + CSS + JavaScript + Canvas
"""

import os
import json
import math

from flask import Flask, request, jsonify, send_from_directory, render_template, send_file
from PIL import Image
import numpy as np

APP_VERSION = "2.0.1"  # 发布版本

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
EXPORT_DIR = os.path.join(BASE_DIR, "exports")
PROJECT_DIR = os.path.join(BASE_DIR, "projects")
CURRENT_IMG = os.path.join(UPLOAD_DIR, "current.png")

os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(EXPORT_DIR, exist_ok=True)
os.makedirs(PROJECT_DIR, exist_ok=True)

app = Flask(__name__)

# ---------------------------------------------------------------------------
# 颜色工具：sRGB <-> CIELAB，Delta E (CIE76)
# ---------------------------------------------------------------------------

def _srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _linear_to_srgb(c):
    c = max(0.0, min(1.0, c))
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1 / 2.4)) - 0.055


def rgb_to_lab(rgb):
    r, g, b = (_srgb_to_linear(v) for v in rgb)
    x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375
    y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750
    z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041
    xn, yn, zn = 0.95047, 1.0, 1.08883
    x, y, z = x / xn, y / yn, z / zn

    def f(t):
        return t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116

    fx, fy, fz = f(x), f(y), f(z)
    L = 116 * fy - 16
    a = 500 * (fx - fy)
    bb = 200 * (fy - fz)
    return (L, a, bb)


def lab_to_rgb(lab):
    L, a, b = lab
    fy = (L + 16) / 116
    fx = fy + a / 500
    fz = fy - b / 200

    def inv(t):
        return t ** 3 if t ** 3 > 0.008856 else (t - 16 / 116) / 7.787

    x = inv(fx) * 0.95047
    y = inv(fy)
    z = inv(fz) * 1.08883
    r = x * 3.2404542 - y * 1.5371385 - z * 0.4985314
    g = -x * 0.9692660 + y * 1.8760108 + z * 0.0415560
    bl = x * 0.0556434 - y * 0.2040259 + z * 1.0572252
    return (
        int(round(_linear_to_srgb(r) * 255)),
        int(round(_linear_to_srgb(g) * 255)),
        int(round(_linear_to_srgb(bl) * 255)),
    )


# ---------------------------------------------------------------------------
# 色卡加载（带 LAB 预计算缓存）
# ---------------------------------------------------------------------------

def load_bead_cards():
    """读取嵌套色卡文件，返回 {brand: [ {code,name,rgb,lab,series}, ... ]}（跨系列展平，保留顺序）。"""
    path = os.path.join(DATA_DIR, "bead_colors.json")
    with open(path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    cards = {}
    for brand, bdef in raw.get("brands", {}).items():
        for sname, clist in (bdef.get("series") or {}).items():
            for item in clist:
                entry = {
                    "brand": brand,
                    "series": sname,
                    "code": item["code"],
                    "name": item["name"],
                    "rgb": item["rgb"],
                    "lab": rgb_to_lab(tuple(item["rgb"])),
                }
                cards.setdefault(brand, []).append(entry)
    return cards


def load_palette_raw():
    """返回色卡原始嵌套结构（供 /api/palette 直接下发）。"""
    path = os.path.join(DATA_DIR, "bead_colors.json")
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


BEAD_CARDS = load_bead_cards()
PALETTE_RAW = load_palette_raw()

SYMBOLS = []
symbols_path = os.path.join(DATA_DIR, "symbols.json")
if os.path.exists(symbols_path):
    with open(symbols_path, "r", encoding="utf-8") as f:
        SYMBOLS = json.load(f).get("symbols", [])


# ---------------------------------------------------------------------------
# 图片处理
# ---------------------------------------------------------------------------

def save_current_image(stream):
    img = Image.open(stream)
    img = img.convert("RGBA")
    img.save(CURRENT_IMG, "PNG")
    return img.size


def load_current_image():
    if not os.path.exists(CURRENT_IMG):
        return None
    return Image.open(CURRENT_IMG).convert("RGBA")


def downscale_to_grid(img, W, H, fit, interp=Image.LANCZOS):
    """按 fit 策略把 RGBA 图缩放到 W×H 网格（保留透明通道）。
    interp：Image.LANCZOS（默认，照片/动漫）或 Image.NEAREST（像素画，不模糊源像素）。"""
    iw, ih = img.size
    if iw == 0 or ih == 0:
        raise ValueError("图片尺寸无效")
    if fit == "stretch":
        return img.resize((W, H), interp)
    if fit == "crop":
        scale = max(W / iw, H / ih)
        nw, nh = max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))
        resized = img.resize((nw, nh), interp)
        left = (nw - W) // 2
        top = (nh - H) // 2
        return resized.crop((left, top, left + W, top + H))
    # keep：在 W×H 内保持比例居中放置，其余区域透明
    scale = min(W / iw, H / ih)
    nw, nh = max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))
    resized = img.resize((nw, nh), interp)
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    left = (W - nw) // 2
    top = (H - nh) // 2
    canvas.paste(resized, (left, top))
    return canvas


ALPHA_EMPTY_THRESHOLD = 128


def get_grid_cells(canvas):
    """返回 [(x, y, (r,g,b), empty), ...] 行优先。"""
    arr = np.array(canvas)  # H x W x 4
    H, W, _ = arr.shape
    cells = []
    for y in range(H):
        for x in range(W):
            r, g, b, a = (int(arr[y, x, i]) for i in range(4))
            empty = a < ALPHA_EMPTY_THRESHOLD
            cells.append((x, y, (r, g, b), empty))
    return cells


# ---------------------------------------------------------------------------
# 颜色量化（K-Means，在 LAB 空间，确定性随机种子）
# ---------------------------------------------------------------------------

def quantize_lab(points_lab, k, seed=42, max_iter=30):
    """points_lab: (N,3) float。返回 labels(N,) 与 centers(k,3)。"""
    N = points_lab.shape[0]
    if N == 0:
        return np.array([], dtype=int), np.zeros((0, 3))
    k = min(k, N)
    rng = np.random.default_rng(seed)
    init_idx = rng.choice(N, k, replace=False)
    centers = points_lab[init_idx].astype(float).copy()
    labels = np.zeros(N, dtype=int)
    for _ in range(max_iter):
        # 距离平方 (N,k)
        diff = points_lab[:, None, :] - centers[None, :, :]
        dist2 = np.sum(diff * diff, axis=2)
        new_labels = np.argmin(dist2, axis=1)
        new_centers = centers.copy()
        for j in range(k):
            mask = new_labels == j
            if mask.any():
                new_centers[j] = points_lab[mask].mean(axis=0)
        if np.array_equal(new_labels, labels):
            labels = new_labels
            centers = new_centers
            break
        labels = new_labels
        centers = new_centers
    return labels, centers


# ---------------------------------------------------------------------------
# 颜色匹配（CIELAB Delta E，默认；可选 RGB 欧氏）
# ---------------------------------------------------------------------------

def match_bead(lab_pt, bead_labs):
    """在 LAB 空间找 Delta E (CIE76) 最小的拼豆色。"""
    diff = bead_labs - lab_pt[None, :]
    d2 = np.sum(diff * diff, axis=1)
    return int(np.argmin(d2))


# ---------------------------------------------------------------------------
# CIEDE2000 色差（Delta E 2000，Sharma et al. 2005 标准公式，自行实现）
# 标量版用于单测/调试；矩阵版用于批处理（k 聚类中心 × P 拼豆色，O(k·P)）。
# 不引入任何第三方许可代码。
# ---------------------------------------------------------------------------

def ciede2000(lab1, lab2):
    """CIEDE2000 色差。lab1/lab2: (L, a, b)。返回 Delta E 00。"""
    L1, a1, b1 = lab1
    L2, a2, b2 = lab2
    C1 = math.sqrt(a1 * a1 + b1 * b1)
    C2 = math.sqrt(a2 * a2 + b2 * b2)
    Cbar = (C1 + C2) / 2.0
    c7 = Cbar ** 7
    G = 0.5 * (1.0 - math.sqrt(c7 / (c7 + 25.0 ** 7)))
    a1p = (1.0 + G) * a1
    a2p = (1.0 + G) * a2
    C1p = math.sqrt(a1p * a1p + b1 * b1)
    C2p = math.sqrt(a2p * a2p + b2 * b2)
    h1p = math.atan2(b1, a1p) % (2.0 * math.pi)
    h2p = math.atan2(b2, a2p) % (2.0 * math.pi)
    dLp = L2 - L1
    dCp = C2p - C1p
    if C1p * C2p == 0:
        dhp = 0.0
    else:
        dhp = h2p - h1p
        if dhp > math.pi:
            dhp -= 2.0 * math.pi
        elif dhp < -math.pi:
            dhp += 2.0 * math.pi
    dHp = 2.0 * math.sqrt(C1p * C2p) * math.sin(dhp / 2.0)
    Lbar = (L1 + L2) / 2.0
    Cbarp = (C1p + C2p) / 2.0
    if C1p * C2p == 0:
        hbar = h1p + h2p
    elif abs(h1p - h2p) <= math.pi:
        hbar = (h1p + h2p) / 2.0
    elif h1p + h2p < 2.0 * math.pi:
        hbar = (h1p + h2p + 2.0 * math.pi) / 2.0
    else:
        hbar = (h1p + h2p - 2.0 * math.pi) / 2.0
    T = (1.0
         - 0.17 * math.cos(hbar - math.pi / 6.0)
         + 0.24 * math.cos(2.0 * hbar)
         + 0.32 * math.cos(3.0 * hbar + math.pi / 30.0)
         - 0.20 * math.cos(4.0 * hbar - 63.0 * math.pi / 180.0))
    dtheta = (30.0 * math.pi / 180.0
              * math.exp(-(((hbar - 275.0 * math.pi / 180.0) / (25.0 * math.pi / 180.0)) ** 2)))
    Cbarp7 = Cbarp ** 7
    RC = 2.0 * math.sqrt(Cbarp7 / (Cbarp7 + 25.0 ** 7))
    SL = 1.0 + 0.015 * (Lbar - 50.0) ** 2 / math.sqrt(20.0 + (Lbar - 50.0) ** 2)
    SC = 1.0 + 0.045 * Cbarp
    SH = 1.0 + 0.015 * Cbarp * T
    RT = -math.sin(2.0 * dtheta) * RC
    return math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2
                     + RT * (dCp / SC) * (dHp / SH))


def ciede2000_matrix(labs_a, labs_b):
    """向量化 CIEDE2000。labs_a: (N,3) 聚类中心；labs_b: (M,3) 拼豆色。返回 (N,M) 距离矩阵。"""
    A = np.asarray(labs_a, dtype=float)
    B = np.asarray(labs_b, dtype=float)
    if A.shape[0] == 0 or B.shape[0] == 0:
        return np.zeros((A.shape[0], B.shape[0]))
    L1, a1, b1 = A[:, 0, None], A[:, 1, None], A[:, 2, None]
    L2, a2, b2 = B[None, :, 0], B[None, :, 1], B[None, :, 2]
    C1 = np.sqrt(a1 * a1 + b1 * b1)
    C2 = np.sqrt(a2 * a2 + b2 * b2)
    Cbar = (C1 + C2) / 2.0
    c7 = Cbar ** 7
    G = 0.5 * (1.0 - np.sqrt(c7 / (c7 + 25.0 ** 7)))
    a1p = (1.0 + G) * a1
    a2p = (1.0 + G) * a2
    C1p = np.sqrt(a1p * a1p + b1 * b1)
    C2p = np.sqrt(a2p * a2p + b2 * b2)
    h1p = np.arctan2(b1, a1p) % (2.0 * np.pi)
    h2p = np.arctan2(b2, a2p) % (2.0 * np.pi)
    dLp = L2 - L1
    dCp = C2p - C1p
    prod = C1p * C2p
    dhp = h2p - h1p
    dhp = np.where(dhp > np.pi, dhp - 2.0 * np.pi, dhp)
    dhp = np.where(dhp < -np.pi, dhp + 2.0 * np.pi, dhp)
    dhp = np.where(prod == 0, 0.0, dhp)
    dHp = 2.0 * np.sqrt(prod) * np.sin(dhp / 2.0)
    Lbar = (L1 + L2) / 2.0
    Cbarp = (C1p + C2p) / 2.0
    diff_abs = np.abs(h1p - h2p)
    hbar = np.where(prod == 0, h1p + h2p,
                    np.where(diff_abs <= np.pi, (h1p + h2p) / 2.0,
                             np.where(h1p + h2p < 2.0 * np.pi,
                                      (h1p + h2p + 2.0 * np.pi) / 2.0,
                                      (h1p + h2p - 2.0 * np.pi) / 2.0)))
    T = (1.0
         - 0.17 * np.cos(hbar - np.pi / 6.0)
         + 0.24 * np.cos(2.0 * hbar)
         + 0.32 * np.cos(3.0 * hbar + np.pi / 30.0)
         - 0.20 * np.cos(4.0 * hbar - 63.0 * np.pi / 180.0))
    dtheta = (30.0 * np.pi / 180.0
              * np.exp(-(((hbar - 275.0 * np.pi / 180.0) / (25.0 * np.pi / 180.0)) ** 2)))
    Cbarp7 = Cbarp ** 7
    RC = 2.0 * np.sqrt(Cbarp7 / (Cbarp7 + 25.0 ** 7))
    SL = 1.0 + 0.015 * (Lbar - 50.0) ** 2 / np.sqrt(20.0 + (Lbar - 50.0) ** 2)
    SC = 1.0 + 0.045 * Cbarp
    SH = 1.0 + 0.015 * Cbarp * T
    RT = -np.sin(2.0 * dtheta) * RC
    return np.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2
                   + RT * (dCp / SC) * (dHp / SH))


def match_bead_ciede2000(labels, centers, bead_labs):
    """按聚类中心批量匹配（CIEDE2000）。先算 k×P 距离矩阵，再按标签查表，O(k·P)。"""
    D = ciede2000_matrix(centers, bead_labs)   # (k, P)
    best_per_label = np.argmin(D, axis=1)      # 每个聚类中心 -> 最佳拼豆色下标
    return best_per_label[labels]              # 逐格展开


# ---------------------------------------------------------------------------
# 生成主流程
# ---------------------------------------------------------------------------

def generate_pattern(params):
    img = load_current_image()
    if img is None:
        raise ValueError("尚未上传图片")

    iw, ih = img.size
    mode = params.get("size_mode", "width")
    fit = params.get("fit", "keep")
    color_count = int(params.get("color_count", 32))
    brand = params.get("brand", "Custom")
    match_mode = params.get("match_mode", "ciede2000")  # ciede2000(默认) | lab(CIE76) | rgb
    scale_mode = params.get("scale_mode", "lanczos")     # lanczos(默认) | nearest（像素画）

    # 可用色卡：按 disabled_codes 过滤；缺省不过滤，行为与原版完全一致
    disabled = params.get("disabled_codes") or []
    if isinstance(disabled, str):
        disabled = [x for x in disabled.split(",") if x]
    disabled_set = set(disabled)
    card = BEAD_CARDS.get(brand, [])
    if disabled_set:
        card = [c for c in card if c["code"] not in disabled_set]
    if not card:
        raise ValueError("未找到可用色卡：%s" % brand)

    # 可用颜色集合（Stage 2 模式 B：仅使用我拥有的颜色）。
    # 不引入新匹配算法，只收缩候选色卡集合，保持 match_bead 单一算法源。
    # 缺省不过滤，行为与原版完全一致；提供但为空集合 -> 明确报错。
    palette_filter = params.get("palette_filter") or []
    if isinstance(palette_filter, str):
        palette_filter = [x for x in palette_filter.split(",") if x]
    if palette_filter:
        allowed = set(palette_filter)
        card = [c for c in card if c["code"] in allowed]
        if not card:
            raise ValueError("当前没有可用拼豆颜色：%s（库存为空或未标记“拥有”）" % brand)

    if mode == "width":
        W = int(params.get("width", 50))
        if W < 1:
            W = 1
        H = max(1, round(W * ih / iw))
    else:  # full
        W = max(1, int(params.get("width", 50)))
        H = max(1, int(params.get("height", 50)))

    W, H = min(W, 400), min(H, 400)  # 合理上限，避免极端值卡死

    interp = Image.NEAREST if scale_mode == "nearest" else Image.LANCZOS
    canvas = downscale_to_grid(img, W, H, fit, interp)
    cells = get_grid_cells(canvas)

    # 分离有效格与空白格
    bead_cells = [c for c in cells if not c[3]]
    empty_count = sum(1 for c in cells if c[3])
    total = W * H

    # 颜色量化：在 LAB 空间对有效格颜色聚类
    if bead_cells:
        pts = np.array([rgb_to_lab(c[2]) for c in bead_cells], dtype=float)
        # 有效颜色数上限：色数、有效格数、色卡数量三者取最小（card 已在上方按 disabled 过滤）
        max_k = len(card) if card else color_count
        k = min(color_count, len(bead_cells), max_k)
        k = max(1, k)
        labels, centers = quantize_lab(pts, k)
        # 聚类中心回溯到 RGB（用于展示聚类效果，最终匹配仍以中心 lab 为准）
        centroid_rgb = [lab_to_rgb(tuple(c)) for c in centers]
    else:
        labels = np.array([], dtype=int)
        centers = np.zeros((0, 3))
        centroid_rgb = []
        k = 0  # 全透明图：无任何有效格，量化色数必须为 0，避免下方 int(k) 抛 UnboundLocalError

    # 匹配色卡（card 已在上方按 disabled_codes 过滤，且已校验非空）
    if not card:
        raise ValueError("未找到色卡：%s" % brand)
    bead_labs = np.array([c["lab"] for c in card], dtype=float)
    bead_rgbs = np.array([c["rgb"] for c in card], dtype=float)

    # CIEDE2000：按聚类中心预计算 k×P 距离矩阵，避免 160k 格 × P 逐格调用
    label_best = None
    if match_mode == "ciede2000":
        label_best = match_bead_ciede2000(labels, centers, bead_labs) if k > 0 else np.zeros(0, dtype=int)

    # 每个有效格 -> 聚类标签 -> 聚类中心 lab -> 最近拼豆色
    bead_usage = {}
    out_cells = []
    bi = 0
    for (x, y, rgb, empty) in cells:
        if empty:
            out_cells.append({"x": x, "y": y, "empty": True})
            continue
        if match_mode == "rgb":
            q = np.array(centroid_rgb[labels[bi]], dtype=float)
            diff = bead_rgbs - q[None, :]
            d2 = np.sum(diff * diff, axis=1)
            best = int(np.argmin(d2))
        elif match_mode == "ciede2000":
            # label_best 已由 match_bead_ciede2000 按格展开（长度=有效格数），直接用 bi 索引；
            # 不能再用 labels[bi] 二次索引，否则会错位取到前 k 个格子的匹配结果（所有格子同色）。
            best = int(label_best[bi])
        else:  # lab (CIE76)
            best = match_bead(centers[labels[bi]], bead_labs)
        entry = card[best]
        out_cells.append({
            "x": x,
            "y": y,
            "empty": False,
            "rgb": entry["rgb"],
            "code": entry["code"],
            "name": entry["name"],
        })
        bead_usage[entry["code"]] = bead_usage.get(entry["code"], 0) + 1
        bi += 1

    # 统计：有效拼豆数（需在图例前计算，供 ratioOfBeads 使用）
    used_colors = len(bead_usage)
    beads = total - empty_count

    # 图例：按数量降序，分配符号
    legend = []
    sorted_codes = sorted(bead_usage.items(), key=lambda kv: kv[1], reverse=True)
    for i, (code, count) in enumerate(sorted_codes):
        entry = next(e for e in card if e["code"] == code)
        symbol = SYMBOLS[i % len(SYMBOLS)] if SYMBOLS else ""
        legend.append({
            "code": code,
            "name": entry["name"],
            "rgb": entry["rgb"],
            "count": count,
            "ratio": round(count / total * 100, 1) if total else 0,
            "ratioOfGrid": round(count / total * 100, 1) if total else 0,
            "ratioOfBeads": round(count / beads * 100, 1) if beads else 0,
            "symbol": symbol,
        })

    # 校验
    sum_check = beads + empty_count
    valid = (sum_check == total) and (sum(c["count"] for c in legend) == beads)

    result = {
        "grid": {"width": W, "height": H, "cells": out_cells},
        "stats": {
            "total": total,
            "beads": beads,
            "empty": empty_count,
            "usedColors": used_colors,
            "quantK": int(k),
        },
        "legend": legend,
        "params": {
            "size_mode": mode,
            "width": W,
            "height": H,
            "fit": fit,
            "color_count": color_count,
            "brand": brand,
            "match_mode": match_mode,
            "scale_mode": scale_mode,
        },
        "validation": {
            "sum_check_pass": bool(valid),
            "sum": sum_check,
            "expected": total,
        },
    }
    return result


# ---------------------------------------------------------------------------
# 路由
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/brands", methods=["GET"])
def api_brands():
    return jsonify({"brands": list(BEAD_CARDS.keys())})


@app.route("/api/palette", methods=["GET"])
def api_palette():
    return jsonify(PALETTE_RAW)


@app.route("/api/series", methods=["GET"])
def api_series():
    brand = request.args.get("brand", "Custom")
    bdef = PALETTE_RAW.get("brands", {}).get(brand, {})
    series = list((bdef.get("series") or {}).keys())
    return jsonify({"brand": brand, "series": series})


@app.route("/api/bead_colors", methods=["GET"])
def api_bead_colors():
    brand = request.args.get("brand", "Custom")
    series = request.args.get("series")
    card = BEAD_CARDS.get(brand, [])
    if series:
        card = [c for c in card if c.get("series") == series]
    return jsonify({"brand": brand, "series": series, "colors": [
        {"code": c["code"], "name": c["name"], "rgb": c["rgb"], "enabled": True} for c in card
    ]})


@app.route("/api/symbols", methods=["GET"])
def api_symbols():
    return jsonify({"symbols": SYMBOLS})


@app.route("/api/upload", methods=["POST"])
def api_upload():
    if "image" not in request.files:
        return jsonify({"error": "缺少 image 字段"}), 400
    f = request.files["image"]
    if f.filename == "":
        return jsonify({"error": "未选择文件"}), 400
    try:
        img = Image.open(f.stream).convert("RGBA")
        w, h = img.size
        img.save(CURRENT_IMG, "PNG")
    except Exception as e:
        return jsonify({"error": "图片读取失败：%s" % str(e)}), 400
    aspect = round(w / h, 3) if h else 0
    opaque = round(_opaque_ratio(img), 3)  # Stage 4：豆数估算用（与生成判空阈值一致 alpha>=128）
    return jsonify({
        "width": w,
        "height": h,
        "aspect": aspect,
        "opaque": opaque,
        "ok": True,
    })


def _opaque_ratio(img, threshold=128, max_dim=64):
    """不透明像素占比：缩小到 ≤max_dim 后统计 alpha>=threshold 的格子比例（确定性，快）。"""
    small = img.convert("RGBA")
    small.thumbnail((max_dim, max_dim))
    arr = np.asarray(small)
    if arr.size == 0:
        return 0.0
    alpha = arr[..., 3]
    total = alpha.size
    if total == 0:
        return 0.0
    return float(np.count_nonzero(alpha >= threshold)) / total


@app.route("/api/generate", methods=["POST"])
def api_generate():
    params = {}
    if "image" in request.files and request.files["image"].filename != "":
        try:
            save_current_image(request.files["image"].stream)
        except Exception as e:
            return jsonify({"error": "图片读取失败：%s" % str(e)}), 400
    # 文本参数（multipart 或 json）
    if request.form:
        params = request.form.to_dict()
    elif request.is_json:
        params = request.get_json(silent=True) or {}
    try:
        result = generate_pattern(params)
    except Exception as e:
        return jsonify({"error": "生成失败：%s" % str(e)}), 400
    return jsonify(result)


@app.route("/api/preview/<path:filename>", methods=["GET"])
def api_preview(filename):
    return send_from_directory(UPLOAD_DIR, filename)


# 静态资源
@app.route("/static/<path:path>")
def static_files(path):
    """前端静态资源不缓存，确保前端改动后刷新即生效（强制 flush 缓存，避免旧 JS / CSS 残留）。"""
    resp = send_from_directory(os.path.join(BASE_DIR, "static"), path)
    resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Expires"] = "0"
    return resp


# ---- 2.0：XLSX 彩色网格导出（服务端，依赖 openpyxl）----
import perler_xlsx_export
import tempfile

@app.route("/api/export_xlsx", methods=["POST"])
def api_export_xlsx():
    """接收前端 editorState（grid + legend），返回 1:1 彩色网格 XLSX。"""
    try:
        data = request.get_json(silent=True) or {}
        if not data.get("grid") or not data.get("legend"):
            return jsonify({"error": "缺少 grid 或 legend 数据"}), 400

        with tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False, dir=EXPORT_DIR) as f:
            tmp = f.name
        perler_xlsx_export.pattern_to_xlsx(data, tmp)
        return send_file(tmp, as_attachment=True,
                         download_name=f"perler_{data['grid']['width']}x{data['grid']['height']}.xlsx",
                         mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    except Exception as e:
        return jsonify({"error": "导出 XLSX 失败：%s" % str(e)}), 500


if __name__ == "__main__":
    print("拼豆图纸生成器已启动： http://127.0.0.1:5000")
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
