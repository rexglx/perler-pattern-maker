# -*- coding: utf-8 -*-
"""
test_release.py —— V2.0 发布验收：异常场景 + 关键路径（HTTP 级）
运行前需先启动 app.py（http://127.0.0.1:5000）。
覆盖：错误图片 / 超大图片 / 透明 / 全透明 / 非法 JSON / 1 色 / 400×400 / 路径骨架。
"""
import io
import sys
import requests
from PIL import Image

BASE = "http://127.0.0.1:5000"
results = []


def check(name, cond, detail=""):
    results.append((name, cond, detail))
    print(("PASS " if cond else "FAIL ") + name + (("  -> " + str(detail)) if detail else ""))


try:
    requests.get(BASE, timeout=2)
except Exception:
    print("服务未启动，请先启动 app.py")
    sys.exit(2)


def gen(data, img):
    b = io.BytesIO(); img.save(b, "PNG"); b.seek(0)
    r = requests.post(BASE + "/api/generate", data=data, files={"image": ("t.png", b, "image/png")})
    return r, r.json()


def upload(img, name="t.png", mime="image/png"):
    b = io.BytesIO(); img.save(b, "PNG"); b.seek(0)
    return requests.post(BASE + "/api/upload", files={"image": (name, b, mime)})


# ---- 1. 错误图片：文本伪装成图片 ----
r = requests.post(BASE + "/api/upload", files={"image": ("bad.png", io.BytesIO(b"this is not an image"), "image/png")})
check("[REL] 错误图片上传被拒", r.status_code == 400 and "error" in r.json(), r.json().get("error", ""))

# ---- 2. 超大图片 5000×5000：上传成功，生成可收敛到 400×400 ----
big = Image.new("RGBA", (5000, 5000), (120, 80, 40, 255))
r = upload(big)
check("[REL] 超大图上传成功", r.status_code == 200, r.json().get("error", ""))
r, d = gen({"size_mode": "width", "width": "400", "fit": "keep", "color_count": "8", "brand": "Custom"}, big)
check("[REL] 超大图生成 400×400 成功", "error" not in d and d.get("grid", {}).get("width") == 400, d.get("error", ""))

# ---- 3. 透明图：opaque 回传 < 1 ----
t = Image.new("RGBA", (80, 80), (0, 0, 0, 0))
for x in range(40):
    for y in range(80):
        t.putpixel((x, y), (200, 100, 50, 255))
r = upload(t)
check("[REL] 半透明图 opaque≈0.5", r.status_code == 200 and abs(r.json().get("opaque", 0) - 0.5) < 0.05, str(r.json().get("opaque")))

# ---- 4. 全透明图：生成不崩溃，beads=0 ----
t = Image.new("RGBA", (50, 50), (0, 0, 0, 0))
r, d = gen({"size_mode": "width", "width": "20", "fit": "keep", "color_count": "8", "brand": "Custom"}, t)
check("[REL] 全透明图生成不崩溃", "error" not in d, d.get("error", ""))
check("[REL] 全透明图 beads=0", d.get("stats", {}).get("beads") == 0, str(d.get("stats", {}).get("beads")))

# ---- 5. 非法 JSON 请求体 ----
r = requests.post(BASE + "/api/generate", data="{not-json", headers={"Content-Type": "application/json"})
d = r.json()
check("[REL] 非法 JSON 请求不崩溃", r.status_code in (200, 400) and ("error" in d or "stats" in d), str(r.status_code))

# ---- 6. 仅 1 种颜色：palette_filter 单码 ----
img = Image.new("RGBA", (40, 40), (245, 245, 240, 255))
r, d = gen({"size_mode": "width", "width": "16", "fit": "keep", "color_count": "8", "brand": "Custom", "palette_filter": "A01"}, img)
codes = [l["code"] for l in d.get("legend", [])]
check("[REL] 仅 1 色可正常生成", "error" not in d and len(codes) >= 1 and all(c == "A01" for c in codes), str(codes))

# ---- 7. 400×400 全链路（CIEDE2000 默认）----
r, d = gen({"size_mode": "width", "width": "400", "fit": "keep", "color_count": "32", "brand": "Custom"}, Image.new("RGBA", (400, 400), (90, 160, 70, 255)))
check("[REL] 400×400 生成成功且校验通过", "error" not in d and d.get("validation", {}).get("sum_check_pass") is True, d.get("error", ""))

# ---- 8. 路径骨架：生成 → 材料清单所需字段 ----
r, d = gen({"size_mode": "width", "width": "32", "fit": "keep", "color_count": "16", "brand": "Custom"}, Image.new("RGBA", (100, 100), (200, 130, 40, 255)))
check("[REL] 生成返回 legend/stats/validation", all(k in d for k in ("legend", "stats", "validation")), "")

# ---- 9. 非法色卡品牌 ----
r, d = gen({"size_mode": "width", "width": "16", "fit": "keep", "color_count": "8", "brand": "NoSuchBrand"}, Image.new("RGBA", (20, 20), (200, 100, 50, 255)))
check("[REL] 不存在品牌报错不崩溃", "error" in d and "色卡" in d["error"], d.get("error", ""))

fails = [x for x in results if not x[1]]
print("\n==== V2.0 发布验收测试结果 ====")
print("总计 %d 项，失败 %d 项" % (len(results), len(fails)))
sys.exit(1 if fails else 0)
