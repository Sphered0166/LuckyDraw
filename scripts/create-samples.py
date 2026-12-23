from __future__ import annotations

import csv
import math
from pathlib import Path

from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml import parse_xml
from pptx.oxml.ns import nsdecls
from pptx.util import Inches, Pt


ROOT = Path(__file__).resolve().parents[1]
SAMPLES_DIR = ROOT / "samples"
CSV_PATH = SAMPLES_DIR / "測試人員名單.csv"
PPTX_PATH = SAMPLES_DIR / "年會流程測試.pptx"
LOGO_PATH = ROOT / "build" / "icon.png"

# 主題配色（對齊 src/lib/theme.ts 的星夜紫 + 香檳金體系）
BG_DARK = RGBColor(0x10, 0x0E, 0x1F)
BG_CARD = RGBColor(0x1D, 0x17, 0x33)
BG_CARD_ALT = RGBColor(0x26, 0x1B, 0x3D)
GOLD = RGBColor(0xF3, 0xD9, 0xA5)
GOLD_DEEP = RGBColor(0xD4, 0x9B, 0x3E)
WHITE = RGBColor(0xF8, 0xF5, 0xFF)
MUTED = RGBColor(0xB4, 0xAC, 0xC8)
CRIMSON_ACCENT = RGBColor(0x8C, 0x2B, 0x3B)

FONT_CN = "Microsoft JhengHei"
FONT_EN = "Segoe UI"


def generate_people_csv() -> list[tuple[str, str, str]]:
    """生成 60 人 × 6 部門的測試名單（UTF-8 with BOM，相容 Excel 與系統匯入）。"""
    departments = [
        ("研發中心", [
            "陳思遠", "林知行", "周明哲", "吳宇航", "鄭浩然",
            "孫景明", "胡一諾", "高俊傑", "歐陽睿", "許澤楷",
        ]),
        ("產品設計部", [
            "蘇晚晴", "沈清歡", "韓語嫣", "顧星辰", "唐詩涵",
            "宋嘉寧", "白若溪", "陸知夏", "上官雪", "程安琪",
        ]),
        ("市場品牌部", [
            "王梓萱", "李沐陽", "張予希", "劉錦程", "楊若琳",
            "趙思琪", "黃致遠", "徐微瀾", "謝子墨", "羅雲舒",
        ]),
        ("營運增長部", [
            "馬驍", "朱悅", "郭宇辰", "何佳怡", "梁文博",
            "宋明軒", "鄧書瑤", "曹景行", "司馬朗", "袁晨曦",
        ]),
        ("銷售一部", [
            "馮志強", "于海洋", "董雷", "蕭逸風", "程耀祖",
            "潘銳", "杜承澤", "葉知秋", "盧振宇", "姜明朗",
        ]),
        ("綜合行政部", [
            "范琳琅", "方靜怡", "石暖陽", "姚欣悅", "譚雅文",
            "廖晨露", "鄒寧", "熊思穎", "金嘉慧", "魏語桐",
        ]),
    ]

    rows: list[tuple[str, str, str]] = []
    seq = 1
    # 按輪轉順序交錯部門，方便抽樣與預覽名單時視覺均衡
    max_len = max(len(names) for _, names in departments)
    for idx in range(max_len):
        for dept, names in departments:
            if idx < len(names):
                rows.append((names[idx], dept, f"LN{seq:04d}"))
                seq += 1

    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    with CSV_PATH.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["姓名", "部門", "工號"])
        writer.writerows(rows)
    return rows


def build_background_image(path: Path, variant: str = "violet") -> None:
    """生成 1920x1080 精緻星夜漸變底圖，確保 PowerPoint 渲染無色帶、風格與大螢幕一致。"""
    w, h = 1920, 1080
    img = Image.new("RGB", (w, h), (16, 14, 31))
    px = img.load()

    if variant == "crimson":
        base = (24, 10, 16)
        glow1 = (118, 34, 48)
        glow2 = (168, 120, 56)
    elif variant == "gold":
        base = (18, 14, 28)
        glow1 = (112, 82, 38)
        glow2 = (62, 36, 84)
    else:
        base = (16, 14, 31)
        glow1 = (66, 38, 104)
        glow2 = (128, 92, 46)

    for y in range(h):
        ny = y / h
        for x in range(w):
            nx = x / w
            d1 = math.hypot((nx - 0.72) * 1.1, (ny - 0.25) * 1.35)
            d2 = math.hypot((nx - 0.18) * 1.2, (ny - 0.82) * 1.2)
            g1 = max(0.0, 1.0 - d1 / 0.85) ** 2
            g2 = max(0.0, 1.0 - d2 / 0.75) ** 2 * 0.55
            r = min(255, int(base[0] + glow1[0] * g1 + glow2[0] * g2))
            g = min(255, int(base[1] + glow1[1] * g1 + glow2[1] * g2))
            b = min(255, int(base[2] + glow1[2] * g1 + glow2[2] * g2))
            px[x, y] = (r, g, b)

    # 細微金色幾何光環裝飾線
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    draw.ellipse((1280, -260, 2180, 640), outline=(243, 217, 165, 26), width=2)
    draw.ellipse((1340, -200, 2120, 580), outline=(243, 217, 165, 16), width=1)
    draw.ellipse((-320, 620, 420, 1360), outline=(243, 217, 165, 22), width=2)
    # 細小星塵點綴
    stars = [
        (160, 140, 3), (340, 220, 2), (1680, 180, 3), (1760, 320, 2),
        (1520, 860, 3), (260, 910, 2), (960, 110, 2), (1240, 940, 2),
    ]
    for sx, sy, sr in stars:
        draw.ellipse((sx - sr, sy - sr, sx + sr, sy + sr), fill=(243, 217, 165, 95))

    result = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    result.save(path, format="JPEG", quality=92)


def add_fade_transition(slide, duration_ms: int = 500) -> None:
    """為投影片注入原生 PowerPoint 淡出切換效果（用於測試原生放映保留動畫/轉場）。"""
    sld = slide._element
    trans = parse_xml(
        f'<p:transition {nsdecls("p")} spd="med" advClick="1">'
        f'  <p:fade/>'
        f'</p:transition>'
    )
    sld.append(trans)


def set_text(
    shape,
    text: str,
    *,
    size: int = 24,
    color: RGBColor = WHITE,
    bold: bool = False,
    align: PP_ALIGN = PP_ALIGN.LEFT,
    font_name: str = FONT_CN,
    line_spacing: float = 1.25,
) -> None:
    tf = shape.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = Inches(0.1)
    tf.margin_right = Inches(0.1)
    tf.margin_top = Inches(0.06)
    tf.margin_bottom = Inches(0.06)
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    run = p.add_run()
    run.text = text
    run.font.name = font_name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color


def add_textbox(
    slide,
    left: float,
    top: float,
    width: float,
    height: float,
    text: str,
    **style,
):
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    set_text(box, text, **style)
    return box


def add_card(
    slide,
    left: float,
    top: float,
    width: float,
    height: float,
    *,
    fill: RGBColor = BG_CARD,
    border: RGBColor | None = GOLD_DEEP,
    border_pt: float = 1.0,
):
    shape = slide.shapes.add_shape(
        MSO_SHAPE.ROUNDED_RECTANGLE,
        Inches(left),
        Inches(top),
        Inches(width),
        Inches(height),
    )
    shape.adjustments[0] = 0.08
    shape.fill.solid()
    shape.fill.fore_color.rgb = fill
    if border is not None:
        shape.line.color.rgb = border
        shape.line.width = Pt(border_pt)
    else:
        shape.line.fill.background()
    return shape


def decorate_chrome(slide, bg_img: Path, page_num: int, total_pages: int, section_tag: str) -> None:
    """繪製每頁統一的背景、頂部章節標籤、香檳金細線與右下角頁碼。"""
    slide.shapes.add_picture(str(bg_img), Inches(0), Inches(0), width=Inches(13.333), height=Inches(7.5))

    # 頂部細飾線與章節標籤
    add_textbox(
        slide, 0.75, 0.42, 6.0, 0.38,
        f"✦  {section_tag}",
        size=13, color=GOLD, bold=True, font_name=FONT_CN,
    )
    add_textbox(
        slide, 9.6, 0.42, 3.0, 0.38,
        f"LUCKY NIGHT 2026  |  {page_num:02d} / {total_pages:02d}",
        size=12, color=MUTED, align=PP_ALIGN.RIGHT, font_name=FONT_EN,
    )

    line = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.75), Inches(0.88), Inches(11.833), Inches(0.015))
    line.fill.solid()
    line.fill.fore_color.rgb = GOLD_DEEP
    line.line.fill.background()

    # 底部頁尾
    add_textbox(
        slide, 0.75, 6.95, 7.5, 0.35,
        "星耀之夜 · 2026 年度盛典測試流程 PPT（支援流程編排選頁與原生放映測試）",
        size=11, color=MUTED,
    )
    add_fade_transition(slide)


def add_prize_cue_slide(
    prs: Presentation,
    layout,
    bg_img: Path,
    page_num: int,
    total_pages: int,
    *,
    round_label: str,
    prize_name: str,
    gift_name: str,
    quota_text: str,
    tip_text: str,
) -> None:
    slide = prs.slides.add_slide(layout)
    decorate_chrome(slide, bg_img, page_num, total_pages, f"幸運抽獎 · {round_label}")

    badge = add_card(slide, 4.95, 1.55, 3.43, 0.56, fill=CRIMSON_ACCENT, border=GOLD, border_pt=1.2)
    set_text(badge, f"✦  {round_label}  ✦", size=16, color=GOLD, bold=True, align=PP_ALIGN.CENTER)

    add_textbox(
        slide, 1.2, 2.35, 10.93, 1.15,
        prize_name,
        size=58, color=GOLD, bold=True, align=PP_ALIGN.CENTER,
    )
    add_textbox(
        slide, 1.5, 3.62, 10.33, 0.7,
        f"{gift_name}  ·  {quota_text}",
        size=28, color=WHITE, bold=True, align=PP_ALIGN.CENTER,
    )

    tip_card = add_card(slide, 2.4, 4.85, 8.53, 1.15, fill=BG_CARD, border=GOLD_DEEP, border_pt=1.0)
    set_text(
        tip_card,
        tip_text,
        size=18, color=MUTED, align=PP_ALIGN.CENTER, line_spacing=1.4,
    )


def generate_flow_pptx() -> int:
    """生成 12 頁 16:9 高顏值年會測試流程 PPTX。"""
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    tmp_dir = SAMPLES_DIR / "_tmp_bg"
    tmp_dir.mkdir(exist_ok=True)

    bg_violet = tmp_dir / "bg_violet.jpg"
    bg_crimson = tmp_dir / "bg_crimson.jpg"
    bg_gold = tmp_dir / "bg_gold.jpg"
    build_background_image(bg_violet, "violet")
    build_background_image(bg_crimson, "crimson")
    build_background_image(bg_gold, "gold")

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]
    total_pages = 12

    try:
        # P01: 開場主視覺封面
        s1 = prs.slides.add_slide(blank)
        s1.shapes.add_picture(str(bg_violet), Inches(0), Inches(0), width=Inches(13.333), height=Inches(7.5))
        if LOGO_PATH.exists():
            s1.shapes.add_picture(str(LOGO_PATH), Inches(5.86), Inches(1.05), width=Inches(1.62), height=Inches(1.62))
        add_textbox(
            s1, 1.2, 2.95, 10.93, 0.45,
            "ANNUAL CELEBRATION  ·  2026",
            size=16, color=GOLD, bold=True, align=PP_ALIGN.CENTER, font_name=FONT_EN,
        )
        add_textbox(
            s1, 0.8, 3.55, 11.73, 1.15,
            "星耀之夜 · 年度盛典",
            size=56, color=WHITE, bold=True, align=PP_ALIGN.CENTER,
        )
        add_textbox(
            s1, 1.5, 4.82, 10.33, 0.65,
            "每一份同行，都值得一份幸運  |  測試演練流程簡報",
            size=22, color=MUTED, align=PP_ALIGN.CENTER,
        )
        pill = add_card(s1, 4.95, 5.82, 3.43, 0.56, fill=BG_CARD_ALT, border=GOLD_DEEP, border_pt=1.0)
        set_text(pill, "2026 年 12 月 · 主會場大螢幕", size=15, color=GOLD, align=PP_ALIGN.CENTER)
        add_textbox(s1, 10.2, 6.9, 2.5, 0.35, "01 / 12", size=12, color=MUTED, align=PP_ALIGN.RIGHT, font_name=FONT_EN)
        add_fade_transition(s1)

        # P02: 晚會總流程議程
        s2 = prs.slides.add_slide(blank)
        decorate_chrome(s2, bg_violet, 2, total_pages, "晚會總議程")
        add_textbox(s2, 0.75, 1.15, 10.0, 0.7, "今晚演出與抽獎流程", size=36, color=WHITE, bold=True)
        add_textbox(s2, 0.75, 1.82, 11.5, 0.42, "可在「流程編排 → 選頁」中按章節裁剪頁碼區間，沿用同一份 PPT 串接多輪抽獎", size=16, color=MUTED)

        agenda = [
            ("18:30", "第一篇章 · 啟幕", "領導致辭與年度回顧（P01–P04）"),
            ("19:00", "第一輪抽獎", "三等獎 · 新年心意禮盒 30 名（P05）"),
            ("19:25", "第二篇章 · 榮譽", "優秀團隊表彰 & 二等獎 10 名（P06–P07）"),
            ("20:00", "第三篇章 · 歡聚", "樂隊演出 & 一等獎 3 名（P08–P09）"),
            ("20:40", "終章 · 壓軸大獎", "特等獎 1 名 & 全體大合影（P10–P12）"),
        ]
        for idx, (tm, title, desc) in enumerate(agenda):
            y = 2.42 + idx * 0.84
            add_card(s2, 0.75, y, 11.83, 0.70, fill=BG_CARD if idx % 2 == 0 else BG_CARD_ALT, border=GOLD_DEEP, border_pt=0.8)
            add_textbox(s2, 1.0, y + 0.08, 1.35, 0.54, tm, size=18, color=GOLD, bold=True, font_name=FONT_EN)
            add_textbox(s2, 2.45, y + 0.08, 3.1, 0.54, title, size=18, color=WHITE, bold=True)
            add_textbox(s2, 5.75, y + 0.08, 6.5, 0.54, desc, size=16, color=MUTED)

        # P03: 領導致辭
        s3 = prs.slides.add_slide(blank)
        decorate_chrome(s3, bg_gold, 3, total_pages, "第一篇章 · 領導致辭")
        add_textbox(s3, 0.75, 1.3, 11.5, 0.85, "篤行致遠 · 共赴新程", size=44, color=GOLD, bold=True)
        add_textbox(s3, 0.75, 2.2, 10.5, 0.55, "感謝每一位在 2026 年全力以赴的夥伴，正是並肩前行讓星光匯聚成海。", size=20, color=WHITE)
        pillars = [
            ("01  深耕產品", "圍繞客戶真實場景持續打磨體驗，關鍵版本按期穩定交付。"),
            ("02  協同提效", "跨部門流程全面打通，研發、產品、市場與營運形成高效閉環。"),
            ("03  面向未來", "保持好奇與定力，在新的一年擁抱技術變革，創造更大價值。"),
        ]
        for idx, (head, body) in enumerate(pillars):
            x = 0.75 + idx * 4.05
            add_card(s3, x, 3.25, 3.73, 2.95, fill=BG_CARD, border=GOLD_DEEP, border_pt=1.0)
            add_textbox(s3, x + 0.25, 3.55, 3.2, 0.55, head, size=22, color=GOLD, bold=True)
            add_textbox(s3, x + 0.25, 4.25, 3.2, 1.65, body, size=16, color=MUTED, line_spacing=1.45)

        # P04: 年度成績單
        s4 = prs.slides.add_slide(blank)
        decorate_chrome(s4, bg_violet, 4, total_pages, "第一篇章 · 年度回顧")
        add_textbox(s4, 0.75, 1.2, 11.5, 0.75, "2026 年度關鍵成績單", size=38, color=WHITE, bold=True)
        metrics = [
            ("168%", "年度業務同比增長", "核心產品線連續 4 季度創新高"),
            ("1,200+", "累計服務企業客戶", "客戶續約率與滿意度雙提升"),
            ("99.96%", "核心系統穩定執行", "重大活動保障全程零故障"),
            ("60+", "測試名單覆蓋員工", "橫跨 6 大業務與職能部門"),
        ]
        for idx, (val, label, sub) in enumerate(metrics):
            col = idx % 2
            row = idx // 2
            x = 0.75 + col * 6.05
            y = 2.25 + row * 2.15
            add_card(s4, x, y, 5.78, 1.88, fill=BG_CARD, border=GOLD_DEEP, border_pt=1.0)
            add_textbox(s4, x + 0.3, y + 0.18, 5.1, 0.78, val, size=42, color=GOLD, bold=True, font_name=FONT_EN)
            add_textbox(s4, x + 0.3, y + 0.98, 5.1, 0.38, label, size=18, color=WHITE, bold=True)
            add_textbox(s4, x + 0.3, y + 1.38, 5.1, 0.35, sub, size=14, color=MUTED)

        # P05: 第一輪抽獎前導 - 三等獎
        add_prize_cue_slide(
            prs, blank, bg_crimson, 5, total_pages,
            round_label="第一輪幸運抽獎",
            prize_name="三等獎",
            gift_name="新年心意禮盒",
            quota_text="共抽出 30 名",
            tip_text="播放控制提示：下一環節請切入【抽獎 · 三等獎】\n本輪名額 30 ≥ 6 個部門，部門保底自動生效",
        )

        # P06: 年度表彰
        s6 = prs.slides.add_slide(blank)
        decorate_chrome(s6, bg_gold, 6, total_pages, "第二篇章 · 年度表彰")
        add_textbox(s6, 0.75, 1.2, 11.5, 0.75, "星耀榜 · 2026 年度榮譽表彰", size=38, color=GOLD, bold=True)
        awards = [
            ("年度卓越團隊", "研發中心 · 核心平台組", "攻堅關鍵架構升級與穩定性保障"),
            ("最佳增長先鋒", "市場品牌部 & 營運增長部", "打造全年標杆品牌活動與增長引擎"),
            ("客戶信賴之星", "銷售一部 · 華東大區", "超額完成年度目標，贏得客戶口碑"),
            ("溫暖護航獎", "產品設計部 & 綜合行政部", "用極致細節守護每一次體驗與相聚"),
        ]
        for idx, (tag, team, desc) in enumerate(awards):
            y = 2.22 + idx * 1.08
            add_card(s6, 0.75, y, 11.83, 0.90, fill=BG_CARD, border=GOLD_DEEP, border_pt=0.9)
            badge = add_card(s6, 0.98, y + 0.2, 2.35, 0.50, fill=BG_CARD_ALT, border=GOLD, border_pt=0.8)
            set_text(badge, tag, size=15, color=GOLD, bold=True, align=PP_ALIGN.CENTER)
            add_textbox(s6, 3.6, y + 0.14, 4.0, 0.62, team, size=20, color=WHITE, bold=True)
            add_textbox(s6, 7.75, y + 0.14, 4.55, 0.62, desc, size=15, color=MUTED)

        # P07: 第二輪抽獎前導 - 二等獎
        add_prize_cue_slide(
            prs, blank, bg_crimson, 7, total_pages,
            round_label="第二輪幸運抽獎",
            prize_name="二等獎",
            gift_name="無線降噪耳機",
            quota_text="共抽出 10 名",
            tip_text="播放控制提示：下一環節請切入【抽獎 · 二等獎】\n本輪名額 10 ≥ 6 個部門，部門保底繼續生效",
        )

        # P08: 中場演出與互動
        s8 = prs.slides.add_slide(blank)
        decorate_chrome(s8, bg_violet, 8, total_pages, "第三篇章 · 節目與互動")
        add_textbox(s8, 0.75, 1.35, 11.5, 0.8, "聲浪之夜 · 節目單與現場互動", size=40, color=WHITE, bold=True)
        shows = [
            ("PROGRAM 01", "樂隊聯唱《星辰大海》", "研發中心 × 產品設計部 聯合演出"),
            ("PROGRAM 02", "創意舞蹈《光年之外》", "市場品牌部 × 營運增長部 活力呈現"),
            ("PROGRAM 03", "全場趣味互動競猜", "手機掃碼同步參與，贏取現場彩蛋好禮"),
        ]
        for idx, (code, title, cast) in enumerate(shows):
            x = 0.75 + idx * 4.05
            add_card(s8, x, 2.65, 3.73, 3.45, fill=BG_CARD_ALT if idx == 1 else BG_CARD, border=GOLD_DEEP, border_pt=1.0)
            add_textbox(s8, x + 0.25, 2.95, 3.2, 0.4, code, size=13, color=GOLD, bold=True, font_name=FONT_EN)
            add_textbox(s8, x + 0.25, 3.55, 3.2, 0.95, title, size=24, color=WHITE, bold=True)
            add_textbox(s8, x + 0.25, 4.75, 3.2, 1.0, cast, size=16, color=MUTED, line_spacing=1.4)

        # P09: 第三輪抽獎前導 - 一等獎
        add_prize_cue_slide(
            prs, blank, bg_crimson, 9, total_pages,
            round_label="第三輪幸運抽獎",
            prize_name="一等獎",
            gift_name="高階平板電腦",
            quota_text="共抽出 3 名",
            tip_text="播放控制提示：下一環節請切入【抽獎 · 一等獎】\n本輪名額 3 < 6 個部門，自動切換為全體純隨機抽取",
        )

        # P10: 終極大獎前導 - 特等獎
        add_prize_cue_slide(
            prs, blank, bg_gold, 10, total_pages,
            round_label="全場壓軸 · 終極大獎",
            prize_name="特等獎",
            gift_name="年度驚喜大獎",
            quota_text="唯一幸運兒 1 名",
            tip_text="播放控制提示：全場倒計時！下一環節請切入【抽獎 · 特等獎】\n建議開啟背景音樂與灑金動效，揭曉今晚最大懸念",
        )

        # P11: 全體大合影提示
        s11 = prs.slides.add_slide(blank)
        decorate_chrome(s11, bg_violet, 11, total_pages, "終章 · 定格瞬間")
        add_textbox(s11, 1.2, 2.15, 10.93, 0.55, "GROUP PHOTO", size=18, color=GOLD, bold=True, align=PP_ALIGN.CENTER, font_name=FONT_EN)
        add_textbox(s11, 1.0, 2.85, 11.33, 1.1, "定格星耀瞬間 · 全體大合影", size=48, color=WHITE, bold=True, align=PP_ALIGN.CENTER)
        card11 = add_card(s11, 2.3, 4.4, 8.73, 1.45, fill=BG_CARD, border=GOLD_DEEP, border_pt=1.0)
        set_text(
            card11,
            "請所有獲獎嘉賓與全體夥伴有序移步主舞台前方\n中獎獎品請於散場後憑工號前往簽到台核驗領取",
            size=20, color=MUTED, align=PP_ALIGN.CENTER, line_spacing=1.55,
        )

        # P12: 閉幕致謝尾頁
        s12 = prs.slides.add_slide(blank)
        s12.shapes.add_picture(str(bg_gold), Inches(0), Inches(0), width=Inches(13.333), height=Inches(7.5))
        if LOGO_PATH.exists():
            s12.shapes.add_picture(str(LOGO_PATH), Inches(5.86), Inches(1.25), width=Inches(1.62), height=Inches(1.62))
        add_textbox(s12, 1.0, 3.2, 11.33, 1.05, "星耀之夜 · 感謝同行", size=52, color=GOLD, bold=True, align=PP_ALIGN.CENTER)
        add_textbox(s12, 1.5, 4.45, 10.33, 0.7, "願 2027 年好運常伴，我們明年盛典再會！", size=24, color=WHITE, align=PP_ALIGN.CENTER)
        add_textbox(s12, 1.5, 5.55, 10.33, 0.45, "GOOD LUCK TO EVERYONE  ✦  LUCKY NIGHT", size=14, color=MUTED, align=PP_ALIGN.CENTER, font_name=FONT_EN)
        add_textbox(s12, 10.2, 6.9, 2.5, 0.35, "12 / 12", size=12, color=MUTED, align=PP_ALIGN.RIGHT, font_name=FONT_EN)
        add_fade_transition(s12)

        prs.save(str(PPTX_PATH))
    finally:
        for p in (bg_violet, bg_crimson, bg_gold):
            if p.exists():
                p.unlink()
        if tmp_dir.exists():
            try:
                tmp_dir.rmdir()
            except OSError:
                pass

    return len(prs.slides)


def main() -> None:
    people = generate_people_csv()
    slide_count = generate_flow_pptx()
    print(f"Generated {CSV_PATH.relative_to(ROOT)}: {len(people)} people ({CSV_PATH.stat().st_size} bytes)")
    print(f"Generated {PPTX_PATH.relative_to(ROOT)}: {slide_count} slides ({PPTX_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
