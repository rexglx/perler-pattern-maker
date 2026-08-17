# -*- coding: utf-8 -*-
"""
test_stage6_api.py —— Stage 6 后端专项测试（HTTP 级）
覆盖 Stage 5.1 修复项：全透明图片生成不崩溃，quantK=0，校验通过。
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

# 生成完全透明 100x100 PNG（alpha 全 0，无任何有效格）
img = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
buf = io.BytesIO()
img.save(buf, "PNG")
buf.seek(0)

r = requests.post(BASE + "/api/upload", files={"image": ("transparent100.png", buf, "image/png")})
check("[T8] 上传全透明图成功", r.status_code == 200, str(r.status_code))

buf.seek(0)
r = requests.post(BASE + "/api/generate",
                 data={"size_mode": "width", "width": "20", "fit": "keep",
                       "color_count": "32", "brand": "Custom", "match_mode": "lab"},
                 files={"image": ("transparent100.png", buf, "image/png")})
d = r.json()

check("[T8] HTTP 无 error", "error" not in d, d.get("error", ""))
check("[T8] 无异常抛出/崩溃", r.status_code == 200, "status=%d" % r.status_code)

s = d.get("stats", {})
check("[T8] 总格数=400", s.get("total") == 400, str(s.get("total")))
check("[T8] 有效拼豆=0", s.get("beads") == 0, str(s.get("beads")))
check("[T8] 空白=400", s.get("empty") == 400, str(s.get("empty")))
check("[T8] 使用颜色=0", s.get("usedColors") == 0, str(s.get("usedColors")))
check("[T8] quantK=0", s.get("quantK") == 0, str(s.get("quantK")))
check("[T8] 校验开关通过", d.get("validation", {}).get("sum_check_pass") is True)
check("[T8] 图例为空", len(d.get("legend", [])) == 0)

fails = [r for r in results if not r[1]]
print("\n==== Stage 6 后端测试结果 ====")
print(f"总计 {len(results)} 项，失败 {len(fails)} 项")
sys.exit(1 if fails else 0)
