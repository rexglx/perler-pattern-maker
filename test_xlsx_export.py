"""
test_xlsx_export.py — perler_xlsx_export 模块测试（Python）

运行：
    python test_xlsx_export.py
依赖：openpyxl
"""
import json
import os
import tempfile

from openpyxl import load_workbook

import perler_xlsx_export as px


def _mini_pattern():
    """构造一个 2x2 的最小图纸用于单元验证。"""
    return {
        "grid": {
            "width": 2,
            "height": 2,
            "cells": [
                {"x": 0, "y": 0, "empty": False, "code": "A01", "name": "白", "rgb": [245, 245, 240]},
                {"x": 1, "y": 0, "empty": False, "code": "A18", "name": "橙", "rgb": [240, 130, 30]},
                {"x": 0, "y": 1, "empty": False, "code": "A18", "name": "橙", "rgb": [240, 130, 30]},
                {"x": 1, "y": 1, "empty": False, "code": "A01", "name": "白", "rgb": [245, 245, 240]},
            ],
        },
        "legend": [
            {"code": "A01", "name": "白", "rgb": [245, 245, 240], "count": 2},
            {"code": "A18", "name": "橙", "rgb": [240, 130, 30], "count": 2},
        ],
    }


def test_dimensions_and_fill():
    data = _mini_pattern()
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "t.xlsx")
        px.pattern_to_xlsx(data, out)
        wb = load_workbook(out)
        ws = wb["拼豆图纸"]
        # 2 列 x 2 行
        assert ws.max_column == 2, ws.max_column
        assert ws.max_row == 2, ws.max_row
        # (0,0)=A01 白 -> 填充 EBF5F0
        c = ws.cell(row=1, column=1)
        assert c.value == "A01", c.value
        assert c.fill.fgColor.rgb.endswith("F5F5F0"), c.fill.fgColor.rgb
        # (1,0)=A18 橙 -> 填充 F0821E
        c2 = ws.cell(row=1, column=2)
        assert c2.value == "A18", c2.value
        assert c2.fill.fgColor.rgb.endswith("F0821E"), c2.fill.fgColor.rgb
        # 图例页存在且有表头 + 2 行
        ws2 = wb["色卡图例"]
        assert ws2.max_row == 3, ws2.max_row
        assert ws2.cell(row=1, column=1).value == "色号"


def test_real_example():
    base = os.path.dirname(os.path.abspath(__file__))
    jp = os.path.join(base, "examples", "cow_48x49.json")
    if not os.path.exists(jp):
        print("跳过真实示例测试：examples/cow_48x49.json 不存在")
        return
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "cow.xlsx")
        px.json_file_to_xlsx(jp, out)
        wb = load_workbook(out)
        ws = wb["拼豆图纸"]
        # 48 x 49
        assert ws.max_column == 48, ws.max_column
        assert ws.max_row == 49, ws.max_row
        # 第一格应有填充且为乳白 EBE8DC
        c = ws.cell(row=1, column=1)
        assert c.fill.fgColor.rgb.endswith("EBE8DC"), c.fill.fgColor.rgb


if __name__ == "__main__":
    test_dimensions_and_fill()
    test_real_example()
    print("test_xlsx_export: 全部通过 (2/2)")
