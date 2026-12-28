#!/usr/bin/env python3
"""Generate the PWA icons from the 32-bit scene icon source.

Source: assets/icon-source.png (512x512 hi-bit/32-bit style rendering of Los
Morros de San Juan with smooth gradients, shaded cabin and AA silhouettes).

Output in assets/:
  - icon-512.png           512x512 (native source)
  - icon-192.png           192x192 (LANCZOS)
  - apple-touch-icon.png   180x180 (LANCZOS)
  - icon-maskable-512.png  512x512 maskable (art centered at ~80.5% over a
                           softly blurred, slightly darkened extension of the
                           same art, feathered mask, no seams)

Usage: python3 tools/gen_icons.py
Requires: Pillow.
"""
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SOURCE = ASSETS / "icon-source.png"

# Maskable safe zone: central circle of 80% diameter -> art side ~80.5%.
MASKABLE_INNER_FRAC = 0.805
MASKABLE_FADE = 14


def load_source() -> Image.Image:
    if not SOURCE.exists():
        raise SystemExit(f"Missing {SOURCE}. Render it from the 32-bit scene.")
    img = Image.open(SOURCE).convert("RGB")
    if img.width != img.height:
        raise SystemExit(f"{SOURCE} must be square, got {img.size}")
    return img


def make_maskable(src: Image.Image) -> Image.Image:
    """Art centered at ~80.5% over a blurred background of the icon (seamless)."""
    size = src.width
    inner = round(size * MASKABLE_INNER_FRAC)
    off = (size - inner) // 2

    # Background: the icon blurred and slightly darkened (natural continuation).
    bg = src.filter(ImageFilter.GaussianBlur(max(2.0, size * 0.022))).resize((size, size), Image.LANCZOS)
    bg = ImageEnhance.Brightness(bg).enhance(0.82)

    small = src.resize((inner, inner), Image.LANCZOS)
    # Wide smoothstep feather so the centered art melts into the blurred
    # background instead of reading as a framed square.
    fade = max(MASKABLE_FADE, round(inner * 0.085))
    mask = Image.new("L", (inner, inner), 0)
    mpx = mask.load()
    for y in range(inner):
        for x in range(inner):
            d = min(x, y, inner - 1 - x, inner - 1 - y)
            if d >= fade:
                mpx[x, y] = 255
            else:
                u = d / fade
                mpx[x, y] = round(255 * u * u * (3 - 2 * u))
    bg.paste(small, (off, off), mask)
    return bg


def main() -> None:
    src = load_source()
    src.save(ASSETS / "icon-512.png", optimize=True)
    src.resize((192, 192), Image.LANCZOS).save(ASSETS / "icon-192.png", optimize=True)
    src.resize((180, 180), Image.LANCZOS).save(ASSETS / "apple-touch-icon.png", optimize=True)
    make_maskable(src).save(ASSETS / "icon-maskable-512.png", optimize=True)
    print("Icons generated in", ASSETS)


if __name__ == "__main__":
    main()
