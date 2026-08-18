# -*- coding: utf-8 -*-
"""
test_stage4_api.py —— Stage 4 后端专项测试（HTTP 级）
覆盖 /api/upload 返回 opaque（不透明占比，供方案豆数估算）。
运行前需先启动 app.py（http://127.0.0.1:5000）。
"""
import io
import sys
import requests
from PIL import Image

BASE = "http://127.0.0.1:5000"
results = []


def check(name, cond, detail=""):
    results.append((name, cond, detail))
    print(("PASS " if cond else "FAIL ") + name + (("  -> " + detail) if detail else ""))


try:
    requests.get(BASE, timeout=2)
except Exception:
    print("服务未启动，请先启动 app.py")
    sys.exit(2)


def upload(img):
    b = io.BytesIO(); img.save(b, "PNG"); b.seek(0)
    r = requests.post(BASE + "/api/upload", files={"image": ("t.png", b, "image/png")})
    return r, r.json()


# 1) 全不透明
img = Image.new("RGBA", (80, 60), (200, 100, 50, 255))
r, d = upload(img)
check("[S4] 不透明图 opaque≈1", d.get("opaque") is not None and abs(d["opaque"] - 1.0) < 0.01, str(d.get("opaque")))
check("[S4] 尺寸/比例回传", d.get("width") == 80 and d.get("height") == 60 and abs(d.get("aspect") - 80 / 60) < 0.01, str(d))

# 2) 全透明
img = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
r, d = upload(img)
check("[S4] 全透明图 opaque≈0", d.get("opaque") is not None and abs(d["opaque"] - 0.0) < 0.01, str(d.get("opaque")))

# 3) 半透明（左半不透明右半透明）
img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
for x in range(32):
    for y in range(64):
        img.putpixel((x, y), (10, 200, 30, 255))
r, d = upload(img)
check("[S4] 半透明图 opaque≈0.5", d.get("opaque") is not None and abs(d["opaque"] - 0.5) < 0.05, str(d.get("opaque")))

# 4) opaque 缺省不破坏旧字段
img = Image.new("RGBA", (50, 50), (255, 255, 255, 255))
r, d = upload(img)
check("[S4] 旧字段 ok/width/height/aspect 保留", d.get("ok") is True and "opaque" in d, str(d))

fails = [x for x in results if not x[1]]
print("\n==== Stage 4 后端测试结果 ====")
print("总计 %d 项，失败 %d 项" % (len(results), len(fails)))
sys.exit(1 if fails else 0)
