// Paletas hi-bit portadas 1:1 desde la app de escritorio
// (scene_core.BASE_PALETTES_HEX + landscapes/morros.EXTRA_PALETTES).
// Regla de oro: NUNCA mutar las paletas base; mezclar siempre devolviendo copias.

export const BASE_PALETTES_HEX = {
  "day": {
    "sky_top": "#1b5f9c",
    "sky_mid": "#3f96c2",
    "sky_low": "#8bd0d6",
    "sky_hor": "#f5ebc6",
    "sun_core": "#fffbed",
    "sun_body": "#ffe588",
    "sun_glow": "#c4ebe0",
    "star": "#fff7e0",
    "cloud_top": "#fffdf2",
    "cloud_mid": "#dcece6",
    "cloud_shadow": "#9bbbc0",
    "cloud_deep": "#6d909c",
    "fog": "#d6ebe3",
    "band": "#0a2230",
    "moon_core": "#fff9e2",
    "moon_crater": "#cbbba0",
    "moon_glow": "#cde6e0"
  },
  "golden": {
    "sky_top": "#235370",
    "sky_mid": "#558c8e",
    "sky_low": "#d1a36b",
    "sky_hor": "#fce097",
    "sun_core": "#fff8d6",
    "sun_body": "#ffd670",
    "sun_glow": "#f7c479",
    "star": "#fff2d6",
    "cloud_top": "#fff3cf",
    "cloud_mid": "#e8c392",
    "cloud_shadow": "#9c7e75",
    "cloud_deep": "#665a63",
    "fog": "#e3d3b6",
    "band": "#0d202e",
    "moon_core": "#fcf2d4",
    "moon_crater": "#c7b293",
    "moon_glow": "#e8d5ad"
  },
  "dawn": {
    "sky_top": "#4c3666",
    "sky_mid": "#8c5680",
    "sky_low": "#d98884",
    "sky_hor": "#f7d4a3",
    "sun_core": "#fff5d6",
    "sun_body": "#ffe0a3",
    "sun_glow": "#f5b089",
    "star": "#fde9dc",
    "cloud_top": "#ffedd4",
    "cloud_mid": "#e6a58e",
    "cloud_shadow": "#995e7a",
    "cloud_deep": "#633c5e",
    "fog": "#ecc1b8",
    "band": "#17142b",
    "moon_core": "#fff3d9",
    "moon_crater": "#cca69f",
    "moon_glow": "#f5cdb8"
  },
  "dusk": {
    "sky_top": "#2a2854",
    "sky_mid": "#6e426e",
    "sky_low": "#cc7268",
    "sky_hor": "#f5c487",
    "sun_core": "#f7ecc8",
    "sun_body": "#ffd185",
    "sun_glow": "#f09265",
    "star": "#fce8d5",
    "cloud_top": "#faecc8",
    "cloud_mid": "#e39d78",
    "cloud_shadow": "#874a69",
    "cloud_deep": "#4d2b4a",
    "fog": "#deb099",
    "band": "#131328",
    "moon_core": "#fff2d4",
    "moon_crater": "#c29b8f",
    "moon_glow": "#f0bea0"
  },
  "night": {
    "sky_top": "#071124",
    "sky_mid": "#0e2242",
    "sky_low": "#193961",
    "sky_hor": "#2a537d",
    "sun_core": "#f6efcf",
    "sun_body": "#d8e6f2",
    "sun_glow": "#7c9ec2",
    "star": "#fff6db",
    "cloud_top": "#3e628c",
    "cloud_mid": "#254266",
    "cloud_shadow": "#152a47",
    "cloud_deep": "#0b1a30",
    "fog": "#264563",
    "band": "#061121",
    "moon_core": "#fff7d6",
    "moon_crater": "#c4b493",
    "moon_glow": "#789fc4"
  },
  "storm": {
    "sky_top": "#1c3340",
    "sky_mid": "#31505c",
    "sky_low": "#53767d",
    "sky_hor": "#86a6a3",
    "sun_core": "#e8efe8",
    "sun_body": "#cad6d4",
    "sun_glow": "#8ca6a6",
    "star": "#e6ede8",
    "cloud_top": "#8ea8a6",
    "cloud_mid": "#607e82",
    "cloud_shadow": "#3a565e",
    "cloud_deep": "#223945",
    "fog": "#8aa3a1",
    "band": "#091c24",
    "moon_core": "#e6ebde",
    "moon_crater": "#b5bdb5",
    "moon_glow": "#7a9699"
  }
};

export const MORROS_EXTRA_PALETTES_HEX = {
  "day": {
    "mtn_far": "#78b0c4",
    "mtn_shadow": "#193b58",
    "mtn_mid": "#31627d",
    "mtn_light": "#5e9494",
    "mtn_rim": "#a8d1b0",
    "mtn_veg": "#296352",
    "mtn_snow": "#f2f7ec",
    "hill_back": "#266354",
    "hill_front": "#377d5c",
    "hill_light": "#6eb072",
    "water_far": "#49a5b5",
    "water_mid": "#26748a",
    "water_near": "#124357",
    "water_light": "#fff5c9",
    "ripple": "#84CFCB",
    "tree_dark": "#0a2833",
    "tree_mid": "#154b47",
    "tree_light": "#2c7a5b",
    "tree_rim": "#7ec278",
    "house_lit": "#fbf0d4",
    "house_side": "#c7b69b",
    "house_roof": "#244652",
    "house_roof_hi": "#4a7680",
    "house_trim": "#543e33",
    "house_window_lit": "#ffd878",
    "house_window_dark": "#2c4e59",
    "dock_top": "#c2a076",
    "dock_dark": "#47352b",
    "boat_light": "#f2dfb9",
    "boat_dark": "#6b4b37"
  },
  "golden": {
    "mtn_far": "#8ca394",
    "mtn_shadow": "#1d3b52",
    "mtn_mid": "#3e6570",
    "mtn_light": "#7f997e",
    "mtn_rim": "#e8cf92",
    "mtn_veg": "#2b594c",
    "mtn_snow": "#faeed2",
    "hill_back": "#2c574e",
    "hill_front": "#426d52",
    "hill_light": "#88a366",
    "water_far": "#6aa094",
    "water_mid": "#326970",
    "water_near": "#153d4b",
    "water_light": "#ffeba8",
    "ripple": "#a6bfa0",
    "tree_dark": "#0b252e",
    "tree_mid": "#184240",
    "tree_light": "#376950",
    "tree_rim": "#b5ad6e",
    "house_lit": "#fae4ba",
    "house_side": "#bfa384",
    "house_roof": "#263f4a",
    "house_roof_hi": "#526c6e",
    "house_trim": "#4f392f",
    "house_window_lit": "#ffd470",
    "house_window_dark": "#364d57",
    "dock_top": "#bf9669",
    "dock_dark": "#453229",
    "boat_light": "#f0d3a5",
    "boat_dark": "#634332"
  },
  "dawn": {
    "mtn_far": "#b87e92",
    "mtn_shadow": "#2b2046",
    "mtn_mid": "#5c3c6b",
    "mtn_light": "#9e6880",
    "mtn_rim": "#f2be9b",
    "mtn_veg": "#422c52",
    "mtn_snow": "#ffe8d9",
    "hill_back": "#402a4f",
    "hill_front": "#54355e",
    "hill_light": "#965d78",
    "water_far": "#c48089",
    "water_mid": "#7c476b",
    "water_near": "#352042",
    "water_light": "#ffe6ba",
    "ripple": "#e6a89c",
    "tree_dark": "#1c132e",
    "tree_mid": "#321f45",
    "tree_light": "#54345e",
    "tree_rim": "#c77d88",
    "house_lit": "#f7dcc0",
    "house_side": "#b5898d",
    "house_roof": "#362340",
    "house_roof_hi": "#654466",
    "house_trim": "#402436",
    "house_window_lit": "#ffe084",
    "house_window_dark": "#4f3450",
    "dock_top": "#b58378",
    "dock_dark": "#382033",
    "boat_light": "#edd0b4",
    "boat_dark": "#543044"
  },
  "dusk": {
    "mtn_far": "#9c6278",
    "mtn_shadow": "#1b193b",
    "mtn_mid": "#473463",
    "mtn_light": "#87526c",
    "mtn_rim": "#edb07e",
    "mtn_veg": "#2f2345",
    "mtn_snow": "#ffe0c2",
    "hill_back": "#2b2042",
    "hill_front": "#3c2952",
    "hill_light": "#784861",
    "water_far": "#b86866",
    "water_mid": "#63385c",
    "water_near": "#231838",
    "water_light": "#fae3b4",
    "ripple": "#e09072",
    "tree_dark": "#131026",
    "tree_mid": "#241d3d",
    "tree_light": "#412e54",
    "tree_rim": "#bf6e62",
    "house_lit": "#edd0ab",
    "house_side": "#9c7478",
    "house_roof": "#261d38",
    "house_roof_hi": "#503a59",
    "house_trim": "#36202e",
    "house_window_lit": "#ffd06b",
    "house_window_dark": "#402c47",
    "dock_top": "#9e6d5e",
    "dock_dark": "#291a2e",
    "boat_light": "#e3be98",
    "boat_dark": "#452638"
  },
  "night": {
    "mtn_far": "#1a395c",
    "mtn_shadow": "#07162e",
    "mtn_mid": "#122b4d",
    "mtn_light": "#244c75",
    "mtn_rim": "#4e7da8",
    "mtn_veg": "#0c233b",
    "mtn_snow": "#d4e4ed",
    "hill_back": "#0a1e36",
    "hill_front": "#0f2844",
    "hill_light": "#1f4669",
    "water_far": "#18395e",
    "water_mid": "#0e2645",
    "water_near": "#071529",
    "water_light": "#f5eccb",
    "ripple": "#35608a",
    "tree_dark": "#050f1f",
    "tree_mid": "#091c33",
    "tree_light": "#13304f",
    "tree_rim": "#335e82",
    "house_lit": "#8ca0b5",
    "house_side": "#576d87",
    "house_roof": "#102036",
    "house_roof_hi": "#213c59",
    "house_trim": "#132133",
    "house_window_lit": "#ffd875",
    "house_window_dark": "#1c314a",
    "dock_top": "#445c75",
    "dock_dark": "#0b192b",
    "boat_light": "#768ea6",
    "boat_dark": "#182d45"
  },
  "storm": {
    "mtn_far": "#5c7d80",
    "mtn_shadow": "#142a36",
    "mtn_mid": "#254552",
    "mtn_light": "#446870",
    "mtn_rim": "#749898",
    "mtn_veg": "#1c3d3d",
    "mtn_snow": "#dce6e6",
    "hill_back": "#1b383d",
    "hill_front": "#234548",
    "hill_light": "#3f6765",
    "water_far": "#45696e",
    "water_mid": "#27474f",
    "water_near": "#112833",
    "water_light": "#d4e3de",
    "ripple": "#729696",
    "tree_dark": "#081c23",
    "tree_mid": "#102d34",
    "tree_light": "#1c464b",
    "tree_rim": "#4a7474",
    "house_lit": "#d4cfc0",
    "house_side": "#9c9ba3",
    "house_roof": "#1b323d",
    "house_roof_hi": "#34515b",
    "house_trim": "#2c3136",
    "house_window_lit": "#ffd878",
    "house_window_dark": "#2e454f",
    "dock_top": "#757570",
    "dock_dark": "#1d2a30",
    "boat_light": "#b8bab2",
    "boat_dark": "#36444a"
  }
};

export const PALETTE_NAMES = ["day", "golden", "dawn", "dusk", "night", "storm"];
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

// Mezcla dos paletas devolviendo SIEMPRE copias nuevas (nunca referencias a las base).
export function blendPal(a, b, t, keys = PALETTE_KEYS) {
  const out = {};
  if (t <= 0) { for (const k of keys) out[k] = a[k].slice(); return out; }
  if (t >= 1) { for (const k of keys) out[k] = b[k].slice(); return out; }
  for (const k of keys) out[k] = mix(a[k], b[k], t);
  return out;
}
