from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "build" / "logo.png"
OUT_ICO = ROOT / "build" / "icon.ico"
OUT_PNG = ROOT / "build" / "icon.png"
MSIX_ASSETS = ROOT / "build" / "msix-assets"
PUBLIC_DIR = ROOT / "public"

SIZE = 1024
INSET = 36
RADIUS = 216
CROP_RATIO = 0.05


def load_cropped_source() -> Image.Image:
    """載入高解析度主 Logo，並做輕微中心裁切讓小尺寸圖示更飽滿。"""
    if not SOURCE.exists():
        raise FileNotFoundError(f"缺少源圖檔案：{SOURCE}")
    src = Image.open(SOURCE).convert("RGBA")
    w, h = src.size
    side = min(w, h)
    margin = int(side * CROP_RATIO)
    left = (w - side) // 2 + margin
    top = (h - side) // 2 + margin
    crop_size = side - margin * 2
    cropped = src.crop((left, top, left + crop_size, top + crop_size))
    return cropped.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def make_rounded_icon(square: Image.Image) -> Image.Image:
    """用 4x 超取樣生成抗鋸齒圓角圖示，併疊加剋制的香檳金細描邊。"""
    scale = 4
    hi = SIZE * scale
    inset = INSET * scale
    radius = RADIUS * scale

    mask_hi = Image.new("L", (hi, hi), 0)
    ImageDraw.Draw(mask_hi).rounded_rectangle(
        (inset, inset, hi - inset, hi - inset),
        radius=radius,
        fill=255,
    )
    mask = mask_hi.resize((SIZE, SIZE), Image.Resampling.LANCZOS)

    icon = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    icon.paste(square, (0, 0), mask)

    # 微妙香檳金內描邊，確保深紫圖示在深色工作列/桌面也有清晰輪廓
    border_hi = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    border_width = 4 * scale
    ImageDraw.Draw(border_hi).rounded_rectangle(
        (
            inset + border_width // 2,
            inset + border_width // 2,
            hi - inset - border_width // 2,
            hi - inset - border_width // 2,
        ),
        radius=max(1, radius - border_width // 2),
        outline=(243, 217, 165, 64),
        width=border_width,
    )
    border = border_hi.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    icon.alpha_composite(border)
    return icon


def make_wide_tile(icon: Image.Image, width: int = 310, height: int = 150) -> Image.Image:
    """生成 Microsoft Store Wide310x150Logo，採用深星夜紫漸變底與柔和居中徽標。"""
    canvas = Image.new("RGBA", (width, height), (20, 14, 38, 255))
    pixels = canvas.load()
    for y in range(height):
        for x in range(width):
            tx = x / max(1, width - 1)
            ty = y / max(1, height - 1)
            glow = max(0.0, 1.0 - (((x - width * 0.72) ** 2 + (y - height * 0.22) ** 2) ** 0.5) / 190.0)
            r = int(20 + 20 * tx + 34 * glow)
            g = int(14 + 10 * ty + 24 * glow)
            b = int(38 + 26 * (1 - ty) + 14 * glow)
            pixels[x, y] = (min(255, r), min(255, g), min(255, b), 255)

    emblem_size = 132
    emblem = icon.resize((emblem_size, emblem_size), Image.Resampling.LANCZOS)
    x0 = (width - emblem_size) // 2
    y0 = (height - emblem_size) // 2

    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    shadow_alpha = emblem.getchannel("A").point(lambda a: int(a * 0.45))
    shadow.paste((8, 4, 18, 255), (x0, y0 + 3), shadow_alpha)
    shadow = shadow.filter(ImageFilter.GaussianBlur(6))
    canvas.alpha_composite(shadow)
    canvas.alpha_composite(emblem, (x0, y0))
    return canvas


def main():
    square = load_cropped_source()
    icon = make_rounded_icon(square)

    OUT_ICO.parent.mkdir(parents=True, exist_ok=True)
    icon.save(
        OUT_ICO,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    icon.resize((512, 512), Image.Resampling.LANCZOS).save(OUT_PNG, format="PNG", optimize=True)

    # Microsoft Store MSIX 圖示套件
    MSIX_ASSETS.mkdir(parents=True, exist_ok=True)
    for name, size in {
        "StoreLogo.png": (50, 50),
        "Square150x150Logo.png": (150, 150),
        "Square44x44Logo.png": (44, 44),
    }.items():
        icon.resize(size, Image.Resampling.LANCZOS).save(MSIX_ASSETS / name, format="PNG", optimize=True)
    make_wide_tile(icon, 310, 150).save(MSIX_ASSETS / "Wide310x150Logo.png", format="PNG", optimize=True)

    # 網頁端 favicon 與手機主畫面圖示（iOS 要求不透明方圖）
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    icon.save(PUBLIC_DIR / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)])
    icon.resize((192, 192), Image.Resampling.LANCZOS).save(PUBLIC_DIR / "favicon.png", format="PNG", optimize=True)
    square.convert("RGB").resize((180, 180), Image.Resampling.LANCZOS).save(
        PUBLIC_DIR / "apple-touch-icon.png", format="PNG", optimize=True
    )

    print(f"Generated icons from {SOURCE}:")
    for path in (
        OUT_ICO,
        OUT_PNG,
        MSIX_ASSETS / "StoreLogo.png",
        MSIX_ASSETS / "Square44x44Logo.png",
        MSIX_ASSETS / "Square150x150Logo.png",
        MSIX_ASSETS / "Wide310x150Logo.png",
        PUBLIC_DIR / "favicon.ico",
        PUBLIC_DIR / "favicon.png",
        PUBLIC_DIR / "apple-touch-icon.png",
    ):
        print(f"  - {path.relative_to(ROOT)} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
