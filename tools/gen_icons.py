#!/usr/bin/env python3
"""Genera los iconos PWA a partir del icono original de la app de escritorio.

Fuente: assets/icon-source.png (copia de ../clima-pomodoro/resources/icon.png,
arte pixel-art hi-bit de Los Morros, 256x256).

Salida en assets/:
  - icon-512.png           512x512 (escalado NEAREST 2x, nítido)
  - icon-192.png           192x192
  - apple-touch-icon.png   180x180
  - icon-maskable-512.png  512x512 maskable (arte dentro de la zona segura ~80 %
                           sobre un fondo extendido del propio icono)

Uso: python3 tools/gen_icons.py
Requisitos: Pillow.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SOURCE = ASSETS / "icon-source.png"

# Zona segura maskable: círculo central de diámetro 80 % → lado del arte ~80.5 %.
MASKABLE_INNER = 206
MASKABLE_FADE = 8


def load_source() -> Image.Image:
    if not SOURCE.exists():
        raise SystemExit(
            f"Falta {SOURCE}. Cópialo desde ../clima-pomodoro/resources/icon.png"
        )
    return Image.open(SOURCE).convert("RGB")


def make_maskable(src: Image.Image) -> Image.Image:
    """Arte centrado al ~80 % con fondo desenfocado del propio icono (sin costuras)."""
    size = src.width
    inner = MASKABLE_INNER
    off = (size - inner) // 2

    # Fondo: el icono ampliado, desenfocado y algo oscurecido (continuación natural).
    bg = src.filter(ImageFilter.GaussianBlur(3.0)).resize((size, size), Image.LANCZOS)
    bg = ImageEnhance.Brightness(bg).enhance(0.82)

    small = src.resize((inner, inner), Image.LANCZOS)
    # Máscara con borde suave para fundir el arte con el fondo.
    mask = Image.new("L", (inner, inner), 255)
    draw = ImageDraw.Draw(mask)
    for i in range(MASKABLE_FADE):
        alpha = int(255 * (i + 1) / (MASKABLE_FADE + 1))
        draw.rectangle((i, i, inner - 1 - i, inner - 1 - i), outline=alpha)
    bg.paste(small, (off, off), mask)
    return bg


def resize_exact(img: Image.Image, size: int) -> Image.Image:
    """Escalado entero con NEAREST si es múltiplo; LANCZOS en otro caso."""
    if size % img.width == 0:
        return img.resize((size, size), Image.NEAREST)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    src = load_source()
    resize_exact(src, 512).save(ASSETS / "icon-512.png", optimize=True)
    resize_exact(src, 192).save(ASSETS / "icon-192.png", optimize=True)
    resize_exact(src, 180).save(ASSETS / "apple-touch-icon.png", optimize=True)
    # El maskable se compone en 256 y se amplía 2x NEAREST para mantener el pixel-art.
    resize_exact(make_maskable(src), 512).save(ASSETS / "icon-maskable-512.png", optimize=True)
    print("Iconos generados en", ASSETS)


if __name__ == "__main__":
    main()
