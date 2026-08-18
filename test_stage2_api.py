# -*- coding: utf-8 -*-
"""
test_stage2_api.py —— Stage 2 后端专项测试（HTTP 级）
覆盖 palette_filter（模式 B 可用颜色集合）：收缩候选色卡、单一算法源、边界报错。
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

# 构造一张含多种颜色的测试图（便于量化出多色）
img = Image.new("RGBA", (60, 60), (0, 0, 0, 0))
for (x0, y0, col) in [(0, 0, (245, 245, 240)), (20, 0, (240, 130, 30)),
                      (40, 0, (200, 30, 30)), (0, 20, (60, 160, 70)),
                      (20, 20, (40, 180, 180)), (40, 20, (245, 215, 40))]:
    for dx in range(15):
        for dy in range(15):
            img.putpixel((x0 + dx, y0 + dy), col + (255,))
buf = io.BytesIO(); img.save(buf, "PNG"); buf.seek(0)


def gen(extra):
    b = io.BytesIO(); img.save(b, "PNG"); b.seek(0)
    data = {"size_mode": "width", "width": "20", "fit": "keep",
            "color_count": "8", "brand": "Custom", "match_mode": "lab"}
    data.update(extra)
    r = requests.post(BASE + "/api/generate", data=data,
                      files={"image": ("t.png", b, "image/png")})
    return r, r.json()


# 1) 无 filter：正常（回归）
r, d = gen({})
check("[S2] 无 palette_filter 正常生成", "error" not in d and r.status_code == 200, str(d.get("error", "")))
full_codes = [l["code"] for l in d.get("legend", [])]

# 2) palette_filter 限制为 A01,A18：legend 仅含这两个色
r, d = gen({"palette_filter": "A01,A18"})
check("[S2] palette_filter 收缩候选色卡", "error" not in d and r.status_code == 200, str(d.get("error", "")))
codes = [l["code"] for l in d.get("legend", [])]
check("[S2] legend 仅含 A01/A18", len(codes) > 0 and all(c in ("A01", "A18") for c in codes), str(codes))
# 校验所有有效格都落在允许集合内（材料语义：只用拥有的颜色）
all_in = True
for c in d.get("grid", {}).get("cells", []):
    if not c.get("empty") and c["code"] not in ("A01", "A18"):
        all_in = False
check("[S2] 有效格均落在可用集合", all_in, "")

# 3) palette_filter 非空但无匹配 -> 明确报错（不崩溃）
r, d = gen({"palette_filter": "ZZ9,ZZ8"})
check("[S2] 无可用色卡 -> 报错", "error" in d and "当前没有可用拼豆颜色" in d["error"], d.get("error", ""))
check("[S2] 无可用色卡 -> 仍 200/400 不崩溃", r.status_code in (200, 400), "status=%d" % r.status_code)

# 4) disabled_codes 回归（仍生效）
r, d = gen({"disabled_codes": "A01,A02,A03,A04,A05,A06,A07,A08,A09,A10,A11,A12,A13,A14,A15,A16,A17,A18,A19,A20,A21,A22,A23,A24,A25,A26,A27,A28,A29,A30,A31,A32,A33,A34,A35,A36,A37,A38,A39,A40,A41,A42,A43,A44,A45,A46,A47,A48"})
check("[S2] disabled_codes 全禁用 -> 报错", "error" in d and "未找到可用色卡" in d["error"], d.get("error", ""))

# 5) palette_filter 与 disabled_codes 共存：取交集（交集非空 -> 正常，只剩 A18）
r, d = gen({"disabled_codes": "A01", "palette_filter": "A01,A18"})
codes5 = [l["code"] for l in d.get("legend", [])]
check("[S2] filter+disabled 交集 = {A18} 正常生成",
      "error" not in d and len(codes5) > 0 and all(c == "A18" for c in codes5), str(codes5))

# 5b) filter+disabled 交集为空 -> 明确报错
r, d = gen({"disabled_codes": "A01,A18", "palette_filter": "A01,A18"})
check("[S2] filter+disabled 交集为空 -> 报错",
      "error" in d and "当前没有可用拼豆颜色" in d["error"], d.get("error", ""))

fails = [r for r in results if not r[1]]
print("\n==== Stage 2 后端测试结果 ====")
print("总计 %d 项，失败 %d 项" % (len(results), len(fails)))
sys.exit(1 if fails else 0)
