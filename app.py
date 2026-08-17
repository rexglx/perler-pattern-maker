# -*- coding: utf-8 -*-
"""
拼豆图纸生成器 —— 后端服务 (Stage 1~5)
主链路：图片 -> 尺寸转换 -> 颜色量化 -> 拼豆实体色卡匹配 -> 拼豆网格 -> 数量统计

技术栈：Flask(本地后台) + Pillow(图像处理) + numpy(像素/量化计算)
前端：HTML + CSS + JavaScript + Canvas
"""

import os
import io
import json
import math

from flask import Flask, request, jsonify, send_from_directory, render_template, send_file
from PIL import Image
import numpy as np

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
EXPORT_DIR = os.path.join(BASE_DIR, "exports")
PROJECT_DIR = os.path.join(BASE_DIR, "projects")
CURRENT_IMG = os.path.join(UPLOAD_DIR, "current.png")
STATE_FILE = os.path.join(UPLOAD_DIR, "state.json")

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
    """返回 {brand: [ {code,name,rgb,lab}, ... ]} 与品牌列表。"""
    path = os.path.join(DATA_DIR, "bead_colors.json")
    with open(path, "r", encoding="utf-8") as f:
        raw = json.load(f)
    cards = {}
    for item in raw:
        brand = item.get("brand", "Custom")
        entry = {
            "code": item["code"],
            "name": item["name"],
            "rgb": item["rgb"],
            "lab": rgb_to_lab(tuple(item["rgb"])),
        }
        cards.setdefault(brand, []).append(entry)
    return cards


BEAD_CARDS = load_bead_cards()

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


def downscale_to_grid(img, W, H, fit):
    """按 fit 策略把 RGBA 图缩放到 W×H 网格（保留透明通道）。"""
    iw, ih = img.size
    if iw == 0 or ih == 0:
        raise ValueError("图片尺寸无效")
    if fit == "stretch":
        return img.resize((W, H), Image.LANCZOS)
    if fit == "crop":
        scale = max(W / iw, H / ih)
        nw, nh = max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))
        resized = img.resize((nw, nh), Image.LANCZOS)
        left = (nw - W) // 2
        top = (nh - H) // 2
        return resized.crop((left, top, left + W, top + H))
    # keep：在 W×H 内保持比例居中放置，其余区域透明
    scale = min(W / iw, H / ih)
    nw, nh = max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))
    resized = img.resize((nw, nh), Image.LANCZOS)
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
    match_mode = params.get("match_mode", "lab")

    if mode == "width":
        W = int(params.get("width", 50))
        if W < 1:
            W = 1
        H = max(1, round(W * ih / iw))
    else:  # full
        W = max(1, int(params.get("width", 50)))
        H = max(1, int(params.get("height", 50)))

    W, H = min(W, 400), min(H, 400)  # 合理上限，避免极端值卡死

    canvas = downscale_to_grid(img, W, H, fit)
    cells = get_grid_cells(canvas)

    # 分离有效格与空白格
    bead_cells = [c for c in cells if not c[3]]
    empty_count = sum(1 for c in cells if c[3])
    total = W * H

    # 颜色量化：在 LAB 空间对有效格颜色聚类
    if bead_cells:
        pts = np.array([rgb_to_lab(c[2]) for c in bead_cells], dtype=float)
        # 有效颜色数上限：色数、有效格数、色卡数量三者取最小
        card = BEAD_CARDS.get(brand, [])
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

    # 匹配色卡
    card = BEAD_CARDS.get(brand, [])
    if not card:
        raise ValueError("未找到色卡：%s" % brand)
    bead_labs = np.array([c["lab"] for c in card], dtype=float)
    bead_rgbs = np.array([c["rgb"] for c in card], dtype=float)

    # 每个有效格 -> 聚类标签 -> 聚类中心 lab -> 最近拼豆色
    code_per_cell = {}  # (x,y) -> entry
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
        else:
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


@app.route("/api/bead_colors", methods=["GET"])
def api_bead_colors():
    brand = request.args.get("brand", "Custom")
    card = BEAD_CARDS.get(brand, [])
    return jsonify({"brand": brand, "colors": [
        {"code": c["code"], "name": c["name"], "rgb": c["rgb"]} for c in card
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
        w, h = save_current_image(f.stream)
    except Exception as e:
        return jsonify({"error": "图片读取失败：%s" % str(e)}), 400
    aspect = round(w / h, 3) if h else 0
    return jsonify({
        "width": w,
        "height": h,
        "aspect": aspect,
        "ok": True,
    })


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
    return send_from_directory(os.path.join(BASE_DIR, "static"), path)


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
