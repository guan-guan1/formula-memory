# -*- coding: utf-8 -*-
"""生成 PWA 图标（需要 Pillow）。用法：python scripts/make_icons.py"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "icons")
os.makedirs(OUT, exist_ok=True)
FONT = "C:/Windows/Fonts/seguisym.ttf"
FALLBACK = "C:/Windows/Fonts/cambria.ttc"

def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except Exception:
        return ImageFont.truetype(FALLBACK, size)

def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size))
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        px[0, y] = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return img.resize((size, size))

def make(size, padding, rounded=True, maskable=False, filename=None):
    S = 1024  # 先在大画布绘制再缩小，边缘更平滑
    bg = gradient(S, (43, 92, 77), (18, 48, 40)).convert("RGBA")
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    if rounded and not maskable:
        md.rounded_rectangle([0, 0, S - 1, S - 1], radius=232, fill=255)
    else:
        md.rectangle([0, 0, S - 1, S - 1], fill=255)
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(out)
    # 内层暖纸色圆角方块
    pad = int(S * padding)
    inner = pad
    rad = int((S - 2 * pad) * 0.24)
    d.rounded_rectangle([inner, inner, S - inner, S - inner], radius=rad, fill=(248, 240, 224, 255))
    # 细金色描边
    stripe = int(S * 0.012)
    d.rounded_rectangle([inner + stripe, inner + stripe, S - inner - stripe, S - inner - stripe], radius=max(1, rad - stripe), outline=(198, 152, 86, 255), width=max(2, int(S * 0.008)))
    # 积分符号
    f = font(int(S * 0.53))
    text = "\u222b"
    bbox = d.textbbox((0, 0), text, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (S - tw) / 2 - bbox[0]
    ty = (S - th) / 2 - bbox[1] - int(S * 0.012)
    d.text((tx, ty), text, font=f, fill=(28, 67, 55, 255))
    # 右下角小金色圆点，呼应「记住一个点」
    r = int(S * 0.038)
    cx, cy = int(S * 0.735), int(S * 0.755)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(190, 140, 72, 255))
    out = out.resize((size, size), Image.LANCZOS)
    name = filename or f"icon-{size}.png"
    out.save(os.path.join(OUT, name))
    print("wrote", name, size)

make(1024, 0.155, rounded=False, maskable=False, filename="_master.png")
for s in (180, 192, 512):
    make_pad = 0.160 if s != 180 else 0.165
    make(s, make_pad, rounded=(s != 180), maskable=False, filename=("apple-touch-icon.png" if s == 180 else f"icon-{s}.png"))
make(512, 0.205, rounded=False, maskable=True, filename="icon-maskable-512.png")
os.remove(os.path.join(OUT, "_master.png"))
