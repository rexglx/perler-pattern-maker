"""
perler_xlsx_export.py — 拼豆图纸 2.0：彩色网格 XLSX 导出（独立功能模块）

把 Perler Pattern Maker 生成的图纸 JSON（/api/generate 的返回，或
examples/cow_48x49.json 这类文件）转成一张 **1:1 对应原图** 的彩色网格
Excel：每个格子填实际拼豆色 + 色号文字，并附一页色卡图例。

设计原则：
- 纯函数、无副作用、与 Web 前端 / Flask 后端零耦合（不依赖 app.py / export.js）
- 按 (x, y) 坐标直接落位，保证网格与原图严格 1:1，不受 cells 列表顺序影响
- 作为独立 2.0 能力交付，不修改工具既有源文件

依赖：
    pip install openpyxl

命令行：
    python perler_xlsx_export.py input.json output.xlsx
    python perler_xlsx_export.py input.json output.xlsx --cell-w 3.2 --row-h 18

编程调用：
    import perler_xlsx_export as px
    px.json_file_to_xlsx("examples/cow_48x49.json", "out.xlsx")
"""

import json
import os
import argparse

from openpyxl import Workbook
from openpyxl.styles import PatternFill, Font, Alignment
from openpyxl.utils import get_column_letter


# ---------------------------------------------------------------------------
# 内部工具
# ---------------------------------------------------------------------------

def _hexrgb(rgb):
    """(r, g, b) -> 'RRGGBB' 大写十六进制。"""
    return "%02X%02X%02X" % (int(rgb[0]), int(rgb[1]), int(rgb[2]))


def _text_color_for(rgb):
    """按相对亮度选黑/白文字，保证色号在深浅底色上都可读。"""
    lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    return "000000" if lum > 140 else "FFFFFF"


# ---------------------------------------------------------------------------
# 核心导出
# ---------------------------------------------------------------------------

def pattern_to_xlsx(data, out_path, cell_w=3.2, row_h=18, code_font_size=8):
    """把图纸 dict 写成彩色网格 XLSX。

    data 需含：
        data["grid"]["width"]  / ["height"]  / ["cells"]  (每项 {x,y,empty,code,name,rgb})
        data["legend"]                                    (每项 {code,name,rgb,count,...})

    out_path: 输出 .xlsx 路径
    返回: out_path
    """
    grid = data["grid"]
    cells = grid["cells"]
    legend = data.get("legend", [])
    W = int(grid["width"])
    H = int(grid["height"])

    # 坐标 -> (rgb, code)，直接定位，顺序无关
    cell_map = {}
    for c in cells:
        x, y = int(c["x"]), int(c["y"])
        rgb = tuple(int(v) for v in c["rgb"])
        code = c.get("code", "")
        cell_map[(x, y)] = (rgb, code)

    wb = Workbook()

    # ---- Sheet 1: 拼豆图纸（彩色网格）----
    ws = wb.active
    ws.title = "拼豆图纸"

    for y in range(H):
        for x in range(W):
            info = cell_map.get((x, y))
            if not info:
                continue
            rgb, code = info
            cell = ws.cell(row=y + 1, column=x + 1, value=code)
            cell.fill = PatternFill(fill_type="solid", fgColor=_hexrgb(rgb))
            cell.font = Font(color=_text_color_for(rgb), size=code_font_size, bold=True)
            cell.alignment = Alignment(horizontal="center", vertical="center")

    for x in range(W):
        ws.column_dimensions[get_column_letter(x + 1)].width = cell_w
    for y in range(H):
        ws.row_dimensions[y + 1].height = row_h
    ws.freeze_panes = "A2"

    # ---- Sheet 2: 色卡图例 ----
    ws2 = wb.create_sheet("色卡图例")
    ws2.append(["色号", "名称", "RGB", "数量", "占比%"])
    ws2.row_dimensions[1].height = 16
    for l in legend:
        rgb = tuple(int(v) for v in l["rgb"])
        ratio = l.get("ratio", l.get("ratioOfGrid", l.get("ratioOfBeads", "")))
        ws2.append([l.get("code", ""), l.get("name", ""), _hexrgb(rgb),
                    l.get("count", ""), ratio])
        r = ws2.max_row
        ws2.row_dimensions[r].height = 16
        ws2.cell(row=r, column=1).fill = PatternFill(fill_type="solid", fgColor=_hexrgb(rgb))
        ws2.cell(row=r, column=1).font = Font(color=_text_color_for(rgb), bold=True)
    ws2.column_dimensions["A"].width = 10
    ws2.column_dimensions["B"].width = 14
    ws2.column_dimensions["C"].width = 12
    ws2.column_dimensions["D"].width = 8
    ws2.column_dimensions["E"].width = 8

    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    wb.save(out_path)
    return out_path


def json_file_to_xlsx(json_path, out_path, **kwargs):
    """从 JSON 文件加载图纸并导出 XLSX。"""
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return pattern_to_xlsx(data, out_path, **kwargs)


# ---------------------------------------------------------------------------
# 命令行入口
# ---------------------------------------------------------------------------

def main(argv=None):
    p = argparse.ArgumentParser(
        description="拼豆图纸 2.0：把图纸 JSON 导出为 1:1 彩色网格 XLSX")
    p.add_argument("input", help="图纸 JSON 文件路径（/api/generate 返回或 examples/*.json）")
    p.add_argument("output", help="输出 .xlsx 路径")
    p.add_argument("--cell-w", type=float, default=3.2, help="列宽（默认 3.2）")
    p.add_argument("--row-h", type=float, default=18, help="行高（默认 18）")
    p.add_argument("--font-size", type=int, default=8, help="色号字号（默认 8）")
    args = p.parse_args(argv)

    out = json_file_to_xlsx(
        args.input, args.output,
        cell_w=args.cell_w, row_h=args.row_h, code_font_size=args.font_size)
    print("已导出:", out)


if __name__ == "__main__":
    main()
