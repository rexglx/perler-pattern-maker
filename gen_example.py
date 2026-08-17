"""Generate example perler pattern PNG from API response data.

图例按画布宽度自动换行，确保全部颜色都显示（不再因超宽被截断）。
"""
import json, os
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
EXAMPLES_DIR = os.path.join(BASE_DIR, "examples")
os.makedirs(EXAMPLES_DIR, exist_ok=True)

import urllib.request
req = urllib.request.Request(
    "http://127.0.0.1:5000/api/generate",
    data=json.dumps({"width": 48, "quantK": 32, "brand": "Custom", "matchMode": "lab"}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST"
)
with urllib.request.urlopen(req) as resp:
    data = json.loads(resp.read().decode())

cells = data["grid"]["cells"]
legend = data["legend"]
W, H = data["grid"]["width"], data["grid"]["height"]

color_map = {c["code"]: tuple(c["rgb"]) for c in cells}

CELL = 16
GRID_W = W * CELL

img = Image.new("RGB", (GRID_W, 10), (255, 255, 255))  # 临时高度，稍后按图例重设
draw = ImageDraw.Draw(img)

# 先画网格到独立图层
grid_layer = Image.new("RGB", (GRID_W, H * CELL), (255, 255, 255))
gdraw = ImageDraw.Draw(grid_layer)
for c in cells:
    x, y = c["x"], c["y"]
    rgb = color_map.get(c["code"], (200, 200, 200))
    gdraw.rectangle(
        [x * CELL, y * CELL, (x + 1) * CELL - 1, (y + 1) * CELL - 1],
        fill=rgb, outline=(180, 180, 180)
    )

# ---- 图例：按画布宽度自动换行 ----
try:
    font = ImageFont.truetype("arial.ttf", 9)
except OSError:
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 9)
    except OSError:
        font = ImageFont.load_default()

SWATCH = 14
ITEM_W = 130
LINE_H = 18
MARGIN = 6
per_row = max(1, (GRID_W - MARGIN * 2) // ITEM_W)
rows = (len(legend) + per_row - 1) // per_row
legend_h = MARGIN * 2 + rows * LINE_H
IMG_H = H * CELL + legend_h

# 合成最终图像
final = Image.new("RGB", (GRID_W, IMG_H), (255, 255, 255))
final.paste(grid_layer, (0, 0))
fdraw = ImageDraw.Draw(final)

lx, ly = MARGIN, H * CELL + MARGIN
for i, l in enumerate(legend):
    if i > 0 and i % per_row == 0:
        lx = MARGIN
        ly += LINE_H
    rgb = tuple(l["rgb"])
    fdraw.rectangle([lx, ly, lx + SWATCH, ly + SWATCH], fill=rgb, outline=(100, 100, 100))
    label = f"{l['code']} {l['name']}({l['count']})"
    fdraw.text((lx + SWATCH + 4, ly + 2), label, fill=(0, 0, 0), font=font)
    lx += ITEM_W

png_path = os.path.join(EXAMPLES_DIR, "cow_48x49.png")
final.save(png_path, "PNG")
print(f"PNG: {png_path} ({GRID_W}x{IMG_H}), 图例 {len(legend)} 色 / 每行 {per_row} / 共 {rows} 行")

json_path = os.path.join(EXAMPLES_DIR, "cow_48x49.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
print(f"JSON: {json_path}")

stats = data["stats"]
print(f"\nStats: {W}x{H}={stats['total']} grid, {stats['beads']} beads, "
      f"{stats['empty']} empty, {stats['usedColors']} colors used")
