#!/usr/bin/env python3
"""Generate the PWA icons from the original desktop app icon.

Source: assets/icon-source.png (copy of ../clima-pomodoro/resources/icon.png,
hi-bit pixel-art of Los Morros, 256x256).

Output in assets/:
  - icon-512.png           512x512 (NEAREST 2x upscale, crisp)
  - icon-192.png           192x192
  - apple-touch-icon.png   180x180
  - icon-maskable-512.png  512x512 maskable (art inside the ~80 % safe zone
                           over an extended background of the icon itself)

Usage: python3 tools/gen_icons.py
Requires: Pillow.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SOURCE = ASSETS / "icon-source.png"

# Maskable safe zone: central circle of 80 % diameter -> art side ~80.5 %.
MASKABLE_INNER = 206
MASKABLE_FADE = 8


def load_source() -> Image.Image:
    if not SOURCE.exists():
        raise SystemExit(
            f"Missing {SOURCE}. Copy it from ../clima-pomodoro/resources/icon.png"
        )
    return Image.open(SOURCE).convert("RGB")


def make_maskable(src: Image.Image) -> Image.Image:
    """Art centered at ~80 % over a blurred background of the icon (seamless)."""
    size = src.width
    inner = MASKABLE_INNER
    off = (size - inner) // 2

    # Background: the icon enlarged, blurred and slightly darkened (natural continuation).
    bg = src.filter(ImageFilter.GaussianBlur(3.0)).resize((size, size), Image.LANCZOS)
    bg = ImageEnhance.Brightness(bg).enhance(0.82)

    small = src.resize((inner, inner), Image.LANCZOS)
    # Soft-edged mask to blend the art into the background.
    mask = Image.new("L", (inner, inner), 255)
    draw = ImageDraw.Draw(mask)
    for i in range(MASKABLE_FADE):
        alpha = int(255 * (i + 1) / (MASKABLE_FADE + 1))
        draw.rectangle((i, i, inner - 1 - i, inner - 1 - i), outline=alpha)
    bg.paste(small, (off, off), mask)
    return bg


def resize_exact(img: Image.Image, size: int) -> Image.Image:
    """Integer upscale with NEAREST when it is a multiple; LANCZOS otherwise."""
    if size % img.width == 0:
        return img.resize((size, size), Image.NEAREST)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    src = load_source()
    resize_exact(src, 512).save(ASSETS / "icon-512.png", optimize=True)
    resize_exact(src, 192).save(ASSETS / "icon-192.png", optimize=True)
    resize_exact(src, 180).save(ASSETS / "apple-touch-icon.png", optimize=True)
    # The maskable icon is composed at 256 and upscaled 2x NEAREST to keep the pixel-art crisp.
    resize_exact(make_maskable(src), 512).save(ASSETS / "icon-maskable-512.png", optimize=True)
    print("Icons generated in", ASSETS)


if __name__ == "__main__":
    main()
