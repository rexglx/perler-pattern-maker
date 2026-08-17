"""Generate CSV export for the example pattern."""
import json, csv, os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
EXAMPLES_DIR = os.path.join(BASE_DIR, "examples")

with open(os.path.join(EXAMPLES_DIR, "cow_48x49.json"), "r", encoding="utf-8") as f:
    data = json.load(f)

cells = data["grid"]["cells"]
csv_path = os.path.join(EXAMPLES_DIR, "cow_48x49.csv")

with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
    writer = csv.writer(f)
    writer.writerow(["x", "y", "empty", "code", "name", "r", "g", "b"])
    for c in cells:
        writer.writerow([
            c["x"], c["y"], int(c["empty"]),
            c["code"], c["name"],
            c["rgb"][0], c["rgb"][1], c["rgb"][2]
        ])

print(f"CSV: {csv_path} ({len(cells)} rows)")
