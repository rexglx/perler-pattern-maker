"""Demo：用 perler_xlsx_export 模块为牛头示例生成彩色网格 XLSX。

依赖（首次）：
    pip install openpyxl
"""
import json
import os

import perler_xlsx_export as px

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
EXAMPLES_DIR = os.path.join(BASE_DIR, "examples")

json_path = os.path.join(EXAMPLES_DIR, "cow_48x49.json")
out_path = os.path.join(EXAMPLES_DIR, "cow_48x49.xlsx")

px.json_file_to_xlsx(json_path, out_path)
print(f"示例 XLSX: {out_path}")
