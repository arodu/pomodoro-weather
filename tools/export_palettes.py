#!/usr/bin/env python3
"""Regenerate js/palettes.js from the sibling desktop app (../clima-pomodoro).

Usage: python3 tools/export_palettes.py [clima_pomodoro_path]
Expects the desktop project at ../clima-pomodoro (default).
"""
import ast
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else (ROOT.parent / "clima-pomodoro")


def get_dict(path: Path, name: str):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
            return ast.literal_eval(node.value)
    raise SystemExit(f"Could not find {name} in {path}")


def main():
    base = get_dict(DESKTOP / "scene_core.py", "BASE_PALETTES_HEX")
    extra = get_dict(DESKTOP / "landscapes" / "morros.py", "EXTRA_PALETTES")
    out = ROOT / "js" / "palettes.js"
    out.write_text(
        "// hi-bit palettes ported 1:1 from the desktop app\n"
        "// (scene_core.BASE_PALETTES_HEX + landscapes/morros.EXTRA_PALETTES).\n"
        "// Golden rule: NEVER mutate the base palettes; always blend returning copies.\n\n"
        + "export const BASE_PALETTES_HEX = " + json.dumps(base, ensure_ascii=False, indent=2) + ";\n\n"
        + "export const MORROS_EXTRA_PALETTES_HEX = " + json.dumps(extra, ensure_ascii=False, indent=2) + ";\n\n"
        + '''export const PALETTE_NAMES = ["day", "golden", "dawn", "dusk", "night", "storm"];
export const UNADJUSTED_KEYS = ["house_window_lit"];

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const add = (a, b, kb = 1) => [a[0] + b[0] * kb, a[1] + b[1] * kb, a[2] + b[2] * kb];

export const PALETTE_KEYS = Array.from(new Set(
  PALETTE_NAMES.flatMap((n) => [...Object.keys(BASE_PALETTES_HEX[n]), ...Object.keys(MORROS_EXTRA_PALETTES_HEX[n] || {})])
)).sort();

export function buildPalettes() {
  const out = {};
  for (const name of PALETTE_NAMES) {
    const merged = { ...BASE_PALETTES_HEX[name], ...(MORROS_EXTRA_PALETTES_HEX[name] || {}) };
    const pal = {};
    for (const k of PALETTE_KEYS) pal[k] = hexToRgb(merged[k] || "#000000");
    out[name] = pal;
  }
  return out;
}

// Blend two palettes, ALWAYS returning new copies (never references to the base ones).
export function blendPal(a, b, t, keys = PALETTE_KEYS) {
  const out = {};
  if (t <= 0) { for (const k of keys) out[k] = a[k].slice(); return out; }
  if (t >= 1) { for (const k of keys) out[k] = b[k].slice(); return out; }
  for (const k of keys) out[k] = mix(a[k], b[k], t);
  return out;
}
''',
        encoding="utf-8",
    )
    print(f"palettes.js regenerated from {DESKTOP} ({len(base)} base palettes, {len(extra)} extra)")


if __name__ == "__main__":
    main()
