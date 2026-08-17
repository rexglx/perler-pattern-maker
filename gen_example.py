"""Generate example perler pattern PNG from API response data."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
EXAMPLES_DIR = os.path.join(BASE_DIR, "examples")
os.makedirs(EXAMPLES_DIR, exist_ok=True)

# Fetch pattern from running server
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

# Color lookup
color_map = {l["code"]: tuple(l["rgb"]) for l in legend}

# Render settings
CELL = 16
GRID_W = W * CELL
LEGEND_HEIGHT = 60
IMG_H = H * CELL + LEGEND_HEIGHT

img = Image.new("RGB", (GRID_W, IMG_H), (255, 255, 255))
draw = ImageDraw.Draw(img)

# Draw cells with grid lines
for c in cells:
    x, y = c["x"], c["y"]
    rgb = color_map.get(c["code"], (200, 200, 200))
    draw.rectangle(
        [x * CELL, y * CELL, (x + 1) * CELL - 1, (y + 1) * CELL - 1],
        fill=rgb, outline=(180, 180, 180)
    )

# Legend bar at bottom
lx, ly = 0, H * CELL + 5
try:
    font = ImageFont.truetype("arial.ttf", 9)
except OSError:
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 9)
    except OSError:
        font = ImageFont.load_default()

for l in legend:
    rgb = tuple(l["rgb"])
    draw.rectangle([lx, ly, lx + 14, ly + 14], fill=rgb, outline=(100, 100, 100))
    label = f"{l['code']} {l['name']}({l['count']})"
    draw.text((lx + 18, ly + 2), label, fill=(0, 0, 0), font=font)
    lx += 130

# Save outputs
png_path = os.path.join(EXAMPLES_DIR, "cow_48x49.png")
img.save(png_path, "PNG")
print(f"PNG: {png_path} ({GRID_W}x{IMG_H})")

json_path = os.path.join(EXAMPLES_DIR, "cow_48x49.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
print(f"JSON: {json_path}")

# Print summary stats
stats = data["stats"]
print(f"\nStats: {W}x{H}={stats['total']} grid, {stats['beads']} beads, "
      f"{stats['empty']} empty, {stats['usedColors']} colors used")
print(f"Validation: sum={data['validation']['sum']}, pass={data['validation']['sum_check_pass']}")
