#!/usr/bin/env python3
"""Genera los iconos PWA (pixel-art hi-bit de Los Morros) con Pillow.

Uso: python3 tools/gen_icons.py
Salida: assets/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets"


def art(n: int) -> Image.Image:
    """Dibuja el icono en una grilla lógica n×n (se amplía con NEAREST)."""
    img = Image.new("RGB", (n, n), "#0a2230")
    px = img.load()

    # Cielo por bandas horizontales (atardecer)
    sky = ["#235370", "#2c6478", "#3d7a82", "#689488", "#a59a7c", "#e0b078", "#f7d693"]
    for y in range(n):
        u = y / max(1, int(n * 0.62) - 1)
        if y < n * 0.62:
            col = sky[min(len(sky) - 1, int(u * len(sky)))]
        else:
            col = "#0f2a3d"
        for x in range(n):
            px[x, y] = _hex(col)

    # Sol
    cx, cy, r = n * 0.66, n * 0.22, n * 0.105
    for y in range(n):
        for x in range(n):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                px[x, y] = _hex("#ffe588")
            elif (x - cx) ** 2 + (y - cy) ** 2 <= (r * 0.72) ** 2:
                px[x, y] = _hex("#fffbed")

    # Cordillera de Los Morros (torres + domo)
    hor = int(n * 0.62)
    def ridge(x, pts):
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            if x0 <= x <= x1:
                return y0 + (y1 - y0) * ((x - x0) / max(1, x1 - x0))
        return pts[-1][1]

    left = [(0, 0.47), (0.08, 0.42), (0.14, 0.30), (0.18, 0.25), (0.22, 0.36), (0.25, 0.40),
            (0.30, 0.26), (0.33, 0.16), (0.36, 0.24), (0.39, 0.40), (0.45, 0.46), (0.52, 0.44)]
    right = [(0.52, 0.44), (0.58, 0.40), (0.62, 0.24), (0.66, 0.16), (0.70, 0.12), (0.74, 0.15),
             (0.78, 0.20), (0.84, 0.26), (0.90, 0.34), (1.0, 0.40)]
    for x in range(n):
        xr = x / n
        if xr <= 0.52:
            h = ridge(xr, left)
        else:
            h = ridge(xr, right)
        top = int(h * n)
        for y in range(top, hor):
            # cara iluminada a la izquierda, sombra a la derecha
            lit = (x % max(6, n // 5)) < max(3, n // 10)
            col = "#31627d" if lit else "#193b58"
            if y < top + max(1, n // 22) and xr > 0.24 and xr < 0.40:
                col = "#5e9494"
            px[x, y] = _hex(col)

    # Lago con reflejo y línea de horizonte
    for y in range(hor, int(n * 0.82)):
        t = (y - hor) / max(1, int(n * 0.20))
        col = "#26748a" if t < 0.5 else "#124357"
        for x in range(n):
            px[x, y] = _hex(col)
    for x in range(n):
        px[x, hor] = _hex("#8bd0d6")
    # reflejo del sol
    for i, yy in enumerate(range(hor + max(2, n // 24), int(n * 0.84), max(3, n // 18))):
        half = max(2, int(n * (0.05 + 0.02 * i)))
        cxr = int(n * 0.66 + ((i % 2) * 2 - 1) * max(1, n // 48))
        for x in range(max(0, cxr - half), min(n, cxr + half)):
            px[x, yy] = _hex("#fff5c9")

    # Cabaña con ventana encendida en la orilla
    bx, by = int(n * 0.34), hor
    bw, bh = max(3, n // 9), max(3, n // 11)
    for y in range(by - bh, by):
        for x in range(bx - bw, bx + bw):
            px[x, y] = _hex("#fbf0d4")
    for i in range(bh):
        hw = int((i + 1) / bh * (bw + max(1, n // 30)))
        for x in range(bx - hw, bx + hw):
            if 0 <= x < n and by - bh - i - 1 >= 0:
                px[x, by - bh - 1 - i] = _hex("#4a7680" if i == bh - 1 else "#244652")
    for y in range(by - bh + 1, by - 1):
        for x in range(bx - max(1, n // 28), bx + max(1, n // 26)):
            px[x, y] = _hex("#ffd878")

    # Primer plano oscuro
    for x in range(n):
        top = int(n * 0.86 + n * 0.035 * ((x * 7) % 5) / 4.0)
        for y in range(top, n):
            px[x, y] = _hex("#061121")
    return img


def _hex(h: str):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def save_scaled(logical: int, out_size: int, path: Path, bg=None, inner_scale=1.0):
    im = art(logical)
    if inner_scale < 1.0:
        canvas = Image.new("RGB", (logical, logical), _hex(bg or "#0a2230"))
        inner = im.resize((int(logical * inner_scale), int(logical * inner_scale)), Image.NEAREST)
        off = (logical - inner.width) // 2
        canvas.paste(inner, (off, off))
        im = canvas
    im.resize((out_size, out_size), Image.NEAREST).save(path, optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    save_scaled(64, 192, OUT / "icon-192.png")
    save_scaled(64, 512, OUT / "icon-512.png")
    # Maskable: arte dentro de la zona segura (~80%) sobre fondo sólido
    save_scaled(64, 512, OUT / "icon-maskable-512.png", bg="#0a2230", inner_scale=0.78)
    save_scaled(60, 180, OUT / "apple-touch-icon.png")
    print("Iconos generados en", OUT)


if __name__ == "__main__":
    main()
