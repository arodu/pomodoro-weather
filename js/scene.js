// Responsive hi-bit scene engine for the PWA: portrait 240xH (phone) or
// landscape Wx360 (car / desktop screens) built like the desktop widget.
// Ports the desktop scene (scene.py + landscapes/morros.py):
//  - smooth 256-step sky gradient (no dithering), phased sun/moon, stars
//  - cel-shaded clouds with a flat base and lifecycle (enter from the edge)
//  - complete cel-shaded Los Morros, hills, smooth base haze and summit snow
//  - left grove, saman/ceiba/cuji/araguaney/palms, 3D cabin, dock and boat
//  - lake with smooth depth gradient, geometric reflection, horizon line,
//    sun/moon column, ripples and waves
//  - foreground: promontory, dark bank, silhouette palms, reeds, cattails, birds
//  - rain/snow/fog/lightning/hail, rainbow, fireworks
//  - ambient events (port of ambient.py): meteor showers, ISS, airplane, Venus,
//    lunar halo/veil/eclipse, crepuscular rays, heat lightning, sun shower,
//    fish jump, wind gusts, fog opening, snow accumulation, garland, bats,
//    V flock, araguaney petals
//  - pomodoro work faenas: boat, pier, conuco (sow/tend), harvest (ripe crop)
//    and weather shelter under the cabin eave; breaks rest on the dock;
//    dynamic ripple-ring wake along the boat's path
//  - smooth weather and time transitions (never jumps; clouds enter from the edge)
// Rule: NEVER mutate the base palettes.

import { buildPalettes, PALETTE_NAMES, PALETTE_KEYS, UNADJUSTED_KEYS, mix } from "./palettes.js";
import { pseudoParts } from "./weather.js";
import { CROP_IDS, MAX_STAGE, cropForDay } from "./conuco.js";

export const VIEW_W = 240;
export const VIEW_H = 520;      // default portrait canvas (~9:19.5)
export const HORIZON_RATIO = 238 / 520; // portrait waterline (~46 % of height, like desktop)
export const BAND_RATIO = 420 / 520;    // portrait end of lake / foreground bank (~81 %)
export const HORIZON = Math.round(VIEW_H * HORIZON_RATIO);
export const BAND_TOP = Math.round(VIEW_H * BAND_RATIO);
export const WATER_BOTTOM = BAND_TOP; // legacy alias
export const REF_W = 210;              // classic scene width in logical units
// Landscape mode works in a 210-logical-tall world like the desktop widget
// (horizon at 96) extended horizontally. The lake reaches down to 190 so the
// foreground bank sits right above the compact HUD strip (no empty band).
export const LAND_HORIZON = 96;
export const LAND_BAND = 190;          // wide/landscape: foreground bank on the HUD strip
export const WIDGET_BAND = 153;        // desktop widget: classic 96/153/210 proportions
export const LAND_HEIGHT = 360;        // default landscape canvas height in pixels
export const LANDSCAPE_ASPECT = 0.8;   // aspect >= 0.8 -> world-wide layout (wide/widget)

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => clamp(v, 0, 1);
const smoothstep = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;

// Linear palette blends that always return a new array.
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const lin2 = (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
const lin3 = (a, ka, b, kb, c, kc) => [
  a[0] * ka + b[0] * kb + c[0] * kc,
  a[1] * ka + b[1] * kb + c[1] * kc,
  a[2] * ka + b[2] * kb + c[2] * kc,
];

// Deterministic hash (for events and clouds)
function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rand01(seed) {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// Deterministic mulberry32-style generator (for prop placement and boat plans)
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Deterministic periodic window (like desktop ambient.cycle_window).
function cycleWindow(label, t, period, duration, chance, dateKey) {
  const cycle = Math.floor(t / period);
  const local = t - cycle * period;
  const rng = makeRng(hash32(`${label}|${dateKey}|${cycle}`));
  const roll = rng();
  const start = rng() * Math.max(1e-4, period - duration);
  if (roll >= chance || !(local >= start && local < start + duration)) return { p: null, rng, cycle };
  return { p: (local - start) / duration, rng, cycle };
}

// ------------------------------------------------------------ pomodoro scene
// Weather guard shared by the ambient boat and the pomodoro trips: never a
// boat on the lake during storms, heavy rain, snow or fog.
export function lakeWeatherOk(cond) {
  return !!(cond && cond.rain < 0.60 && !cond.thunder && cond.snow < 0.38 && cond.fog < 0.65);
}

// Classic-logical fishing spots spread across the lake (x in 0..210,
// depth = fraction of the water below the horizon).
const FISHING_SPOTS = [
  { id: "center", x: 96,  depth: 0.43 },
  { id: "cove",   x: 58,  depth: 0.48 },
  { id: "shore",  x: 148, depth: 0.43 },
  { id: "morros", x: 108, depth: 0.52 },
  { id: "pool",   x: 76,  depth: 0.62 },
  { id: "dock",   x: 99,  depth: 0.30 },
];

// Classic-logical plant positions per crop on the conuco bed (x 158.7..172.4).
const CROP_LAYOUT = {
  maiz: [160.4, 163.6, 166.8, 170.0],
  auyama: [161.0, 165.3, 169.6],
  caraota: [160.4, 163.6, 166.8, 170.0],
  aji: [160.4, 163.6, 166.8, 170.0],
  yuca: [161.1, 165.4, 169.7],
  platano: [161.6, 168.0],
  name: [161.2, 165.5, 169.8],
  girasol: [161.1, 165.4, 169.7],
};

// Deterministic spot rotation for boat work sessions (work indexes 0, 3, 6…):
// each boat session visits every spot before repeating (5 is coprime with 6).
export function pomodoroSpot(workIndex) {
  const n = Math.max(0, Math.floor((Number(workIndex) || 0) / 3));
  return FISHING_SPOTS[(n * 5) % FISHING_SPOTS.length];
}

// Scene activity tied to the pomodoro state:
//  - work (bad weather): sheltered under the cabin eave (lantern + nets)
//  - work (ripe conuco): harvest (takes priority over the rotation)
//  - work (lake OK): boat -> pier -> conuco rotating by completedWork % 3
//  - breaks (short and long): rest on the dock
// Returns null when the timer is inactive or scene activities are disabled.
export function pomodoroActivity(pomo, cond) {
  if (!pomo || !pomo.enabled || !pomo.active) return null;
  if (pomo.mode !== "work") return "rest";
  if (!lakeWeatherOk(cond)) return "shelter";
  if ((Number(pomo.stage) || 0) >= MAX_STAGE) return "harvest";
  const idx = ((Number(pomo.completedWork) || 0) % 3 + 3) % 3;
  return idx === 0 ? "boat" : idx === 1 ? "pier" : "conuco";
}

// Ambient events (port of the desktop ambient.py): deterministic windows
// seeded by date and cycle, so they never flicker per frame.
const METEOR_SHOWERS = [
  // [month, day, spreadDays, strength]
  [1, 3, 2.5, 0.90],   // Quadrantids
  [4, 22, 2.0, 0.55],  // Lyrids
  [5, 6, 2.0, 0.55],   // Eta Aquariids
  [8, 12, 2.5, 0.95],  // Perseids
  [10, 21, 2.0, 0.65], // Orionids
  [11, 17, 2.0, 0.70], // Leonids
  [12, 14, 2.5, 1.00], // Geminids
];
const LUNAR_ECLIPSES = {
  "2026-03-03": 1.00, // total
  "2026-08-28": 0.55, // partial
  "2027-02-20": 0.35, // penumbral
  "2027-07-18": 0.45, // partial/penumbral
  "2027-08-17": 0.35,
};
function meteorIntensity(pp) {
  let best = 0;
  const cur = Date.UTC(pp.year, pp.month - 1, pp.day);
  for (const [m, d, spread, strength] of METEOR_SHOWERS) {
    for (const y of [pp.year - 1, pp.year, pp.year + 1]) {
      const diff = Math.abs(cur - Date.UTC(y, m - 1, d)) / 86400000;
      if (diff <= spread + 0.5) {
        const val = strength * Math.max(0, 1 - diff / (spread + 0.6));
        if (val > best) best = val;
      }
    }
  }
  return best;
}
const envSin = (p, power = 0.8) => (p === null || p === undefined ? 0 : Math.pow(Math.sin(Math.PI * clamp01(p)), power));
function dateKeyOf(now) {
  const pp = pseudoParts(now);
  return `${pp.year}-${String(pp.month).padStart(2, "0")}-${String(pp.day).padStart(2, "0")}`;
}

const MOON_REF = Date.UTC(2000, 0, 6, 18, 14);
export function moonPhaseFraction(utcMs) {
  const days = (utcMs - MOON_REF) / 86400000;
  const f = (days / 29.530588853) % 1;
  return f < 0 ? f + 1 : f;
}

// Copy the extra palettes (hex keys already converted by buildPalettes)
const BASE_PALETTES = buildPalettes();

// Layout mode for a container size. Phones/PWA use portrait or wide; the
// desktop host (pywebview) additionally uses square "widget" and "mini" modes.
export function layoutModeFor(width, height, desktop = false) {
  const w = Number(width) > 0 ? Number(width) : 390;
  const h = Number(height) > 0 ? Number(height) : 844;
  const aspect = w / h;
  const maxSide = Math.max(w, h);
  if (maxSide <= 200) return "mini";
  if (aspect < 0.8) return "portrait";
  if (aspect >= 1.3) return "wide";
  // Square-ish windows get the classic desktop widget layout: always in the
  // pywebview host, and in the browser/PWA when the window is small (e.g. an
  // installed desktop PWA resized down to a compact widget).
  if (desktop || maxSide <= 620) return "widget";
  return "wide";
}

// Canvas size for a container aspect ratio and layout mode:
//  - portrait (< 0.8): 240 x H logical pixels, H in [420, 600] (phone framing)
//  - wide (>= 0.8): H ~ viewHeight/2 (240..420) so pixels scale ~2x on screen,
//    W = H * aspect (max 1280), lake down to 190/210 (bank on the HUD strip)
//  - widget (desktop square/compact window): 1:1 CSS pixels (accent crisp like
//    the desktop widget); mini (<= 200 px) renders a 240 px tall canvas (2x)
//    that CSS scales down.
export function sceneCanvasSize(aspect, viewHeight = 0, mode = null) {
  const a = Number(aspect) > 0 ? Number(aspect) : VIEW_W / VIEW_H;
  const vh = Number(viewHeight) || 0;
  let m = mode;
  if (m !== "portrait" && m !== "wide" && m !== "widget") {
    m = a >= LANDSCAPE_ASPECT ? "wide" : "portrait";
  }
  if (m === "widget") {
    if (vh > 0 && vh <= 200) {
      const height = 240;
      return { width: Math.max(200, Math.round(height * a)), height, mode: "widget" };
    }
    const height = clamp(Math.round(vh || 320), 220, 700);
    const width = clamp(Math.round(height * a), 200, 1400);
    return { width, height, mode: "widget" };
  }
  if (m === "wide") {
    // Integer CSS upscale factor (2x on phones/720p, 3x on 1080p, 4x on 1440p+):
    // every canvas pixel maps to an exact CSS pixel block (crisp uniform grid).
    const k = Math.min(4, Math.max(2, Math.round((vh || 720) / 360)));
    const height = clamp(Math.round((vh || 720) / k), 150, 540);
    const width = clamp(Math.round(height * a), 280, 1400);
    return { width, height, mode: "wide" };
  }
  // Portrait renders 1:1 CSS pixels: uniform integer device-pixel blocks and
  // more internal detail (hi-bit/GBA-like) instead of upscaled chunky pixels.
  const height = clamp(Math.round(vh || VIEW_H), 240, 1600);
  const width = clamp(Math.round(height * a), 200, 1400);
  return { width, height, mode: "portrait" };
}

export class SceneRenderer {
  constructor(canvas, size = {}) {
    this.canvas = canvas;
    let width = Math.round(Number(size.width) || 0);
    let height = Math.round(Number(size.height) || 0);
    if (!width && !height) { width = VIEW_W; height = VIEW_H; }
    else if (!width) width = Math.round((height * VIEW_W) / VIEW_H);
    else if (!height) height = Math.round((width * VIEW_H) / VIEW_W);
    this.W = clamp(width, 200, 1500);
    this.H = clamp(height, 150, 1600);
    // Scene mode:
    //  - portrait: phone framing (extra sky + water)
    //  - wide: desktop proportions in a tall 210-logical world, widened, lake
    //    down to 190/210 so the bank sits on the compact HUD strip
    //  - widget: classic desktop proportions (96 horizon / 153 lake-band / 210)
    const mode = ["portrait", "wide", "widget"].includes(size.mode)
      ? size.mode
      : (this.W / this.H >= LANDSCAPE_ASPECT ? "wide" : "portrait");
    this.mode = mode;
    this.landscape = mode !== "portrait";
    if (mode === "portrait") {
      this.S = this.W / REF_W;
      this.HOR = Math.round(this.H * HORIZON_RATIO);
      this.WB = Math.round(this.H * BAND_RATIO);
    } else {
      this.S = this.H / REF_W;
      this.HOR = Math.round(LAND_HORIZON * this.S);
      this.WB = Math.round((mode === "widget" ? WIDGET_BAND : LAND_BAND) * this.S);
    }
    this.px = (v) => Math.round(v * this.S);          // logical size -> canvas px
    this.LW = this.W / this.S;                        // world width in logical units
    this.X0 = (this.LW - REF_W) / 2;                  // classic layout offset inside the world
    this.tx = (v) => (this.X0 + v) * this.S;          // classic logical x -> canvas px (float)
    this.ctx = canvas.getContext("2d");
    canvas.width = this.W;
    canvas.height = this.H;
    this.imageData = this.ctx.createImageData(this.W, this.H);
    this.data = this.imageData.data;
    this.buf = new Float32Array(this.W * this.H * 3); // float RGB buffer (for reflections)
    this.bandColor = [10, 34, 48];

    this.palettes = BASE_PALETTES;
    this.palNames = PALETTE_NAMES;

    // Transition state
    this.smoothCond = null;
    this.smoothNow = null;
    this.lastT = null;

    // Clouds
    this.clouds = [];
    this.cloudState = null;

    // Tree templates (cache)
    this.treeTemplates = new Map();
    this.cabinSmoke = null;

    // Ambient events state (deterministic per date/cycle; snow accumulation
    // persists across frames and melts when the snowfall ends)
    this.amb = null;
    this._ambLastT = null;
    this.snowAccum = 0;

    // Pomodoro-driven boat, dynamic ripple wake and conuco
    this._boatPose = null;   // last drawn boat pose (return animation + wake)
    this._returning = null;  // boat rowing back to the dock after an interruption
    this._ambientMutedKey = null; // ambient voyage key muted after a return/idle switch
    this._lastActivity = null;    // previous frame's pomodoro activity
    this._wakeRings = [];    // expanding ripple rings along the boat's path
    this._wakeLast = null;   // last wake spawn { x, y, t }
    this._wakeSpawnT = -9;   // time of the last spawned ring (rate cap)
    this._wakeSide = 1;

    // Deterministic particles / events
    this._initStars();
    this._initClouds();
    this._initTerrain();
    this._initTrees();
    this._initParticles();
  }

  // ================================================================ INIT
  _initStars() {
    const r = makeRng(1919);
    this.stars = [];
    // Keep the same star density in the wider landscape sky.
    const nStars = Math.max(110, Math.round((110 * this.W * this.HOR) / (VIEW_W * HORIZON)));
    for (let i = 0; i < nStars; i++) {
      this.stars.push({
        x: Math.floor(2 + r() * (this.W - 4)),
        y: Math.floor(3 + Math.pow(r(), 1.32) * (this.HOR - 24)),
        b: 0.35 + r() * 0.65,
        phase: r() * Math.PI * 2,
        speed: 0.7 + r() * 1.3,
        cross: r() < 0.07,
      });
    }
  }

  // Sculptural cel-shaded clouds with a flat base and tails (port of scene.py)
  _initClouds() {
    const r = makeRng(73);
    const s = this.S;
    const specs = [
      [12.0, 7, 1.08],
      [9.8, 6, 1.14],
      [13.0, 8, 1.02],
      [8.2, 5, 1.22],
      [11.0, 7, 1.08],
      [7.2, 5, 1.34],
      [11.4, 6, 1.06],
      [8.8, 6, 1.18],
    ];
    const sprites = [];
    for (const [R0, nPuffs, flat] of specs) {
      const R = R0 * s;
      const puffs = [
        [0.0, -R * 0.80, R * 1.04],
        [-R * (0.78 + r() * 0.18), -R * (0.46 + r() * 0.18), R * (0.68 + r() * 0.14)],
        [R * (0.75 + r() * 0.23), -R * (0.44 + r() * 0.18), R * (0.64 + r() * 0.16)],
        [-R * (1.42 + r() * 0.33), -R * (0.20 + r() * 0.16), R * (0.46 + r() * 0.12)],
        [R * (1.40 + r() * 0.36), -R * (0.18 + r() * 0.16), R * (0.44 + r() * 0.12)],
      ];
      if (nPuffs >= 6) {
        const side = r() < 0.5 ? -1.0 : 1.0;
        puffs.push([side * R * (0.22 + r() * 0.33), -R * (1.02 + r() * 0.18), R * (0.48 + r() * 0.14)]);
      }
      if (nPuffs >= 7) {
        puffs.push([-R * (1.90 + r() * 0.32), -R * 0.14, R * (0.32 + r() * 0.10)]);
        puffs.push([R * (1.90 + r() * 0.32), -R * 0.13, R * (0.30 + r() * 0.10)]);
      }

      const tailExt = Math.max(3, Math.round(4.5 * s));
      const pad = 2 + tailExt;
      let minX = 1e9, maxX = -1e9, minY = 1e9;
      for (const [cx, cy, rad] of puffs) {
        minX = Math.min(minX, cx - rad * flat);
        maxX = Math.max(maxX, cx + rad * flat);
        minY = Math.min(minY, cy - rad);
      }
      const w = Math.ceil(maxX - minX) + 2 * pad;
      const baseY = Math.ceil(-minY) + 2;
      const h = baseY + 3;
      const offX = pad - minX;

      const inside = new Uint8Array(w * h);
      const bestZ = new Float32Array(w * h).fill(-1);
      const bestNy = new Float32Array(w * h);
      const bestNx = new Float32Array(w * h);
      for (const [cx, cy, rad] of puffs) {
        const x0 = Math.max(0, Math.floor(cx + offX - rad * flat) - 1);
        const x1 = Math.min(w - 1, Math.ceil(cx + offX + rad * flat) + 1);
        const y0 = Math.max(0, Math.floor(baseY + cy - rad) - 1);
        const y1 = Math.min(h - 1, Math.ceil(baseY + cy + rad) + 1);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const px = (x - (cx + offX)) / (rad * flat);
            const py = (y - (baseY + cy)) / rad;
            const d2 = px * px + py * py;
            if (d2 <= 1) {
              const idx = y * w + x;
              const pz = Math.sqrt(Math.max(0, 1 - d2)) * rad;
              if (pz > bestZ[idx]) {
                bestZ[idx] = pz;
                bestNy[idx] = -py;
                bestNx[idx] = px;
              }
              inside[idx] = 1;
            }
          }
        }
      }
      // Straight horizontal base: nothing below baseY
      for (let y = baseY + 1; y < h; y++) for (let x = 0; x < w; x++) inside[y * w + x] = 0;
      // Thin horizontal tails at the base
      let lxEnd = -1, rxEnd = -1;
      for (let x = 0; x < w; x++) {
        if (inside[(baseY - 1) * w + x]) { if (lxEnd < 0) lxEnd = x; rxEnd = x; }
      }
      if (rxEnd - lxEnd > 4) {
        const tLeft = Math.max(0, lxEnd - tailExt);
        const tRight = Math.min(w - 1, rxEnd + tailExt);
        for (let x = tLeft; x <= rxEnd; x++) inside[baseY * w + x] = 1;
        if (r() < 0.65) for (let x = lxEnd; x <= tRight; x++) inside[baseY * w + x] = 1;
      }
      // Crop to the real bounding box
      let y0 = h, y1 = -1, x0 = w, x1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (inside[y * w + x]) { if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; }
      }
      if (y1 < 0) continue;
      const ww = x1 - x0 + 1, hh = y1 - y0 + 1;
      const mask = new Uint8Array(ww * hh);
      const shade = new Float32Array(ww * hh);
      const nxArr = new Float32Array(ww * hh);
      const rim = new Uint8Array(ww * hh);
      const shelfH = Math.max(2, Math.round(2.4 * s));
      for (let y = 0; y < hh; y++) {
        const relY = y / Math.max(1, hh - 1);
        const isShelf = y >= hh - shelfH;
        for (let x = 0; x < ww; x++) {
          const src = (y + y0) * w + (x + x0);
          const dst = y * ww + x;
          if (!inside[src]) continue;
          mask[dst] = 1;
          let dl = 0.56 * (1 - clamp01(-bestNy[src] * 0.80 + 0.36)) + 0.44 * relY;
          if (isShelf) dl = Math.max(dl, 0.82);
          shade[dst] = dl;
          nxArr[dst] = bestNx[src];
          const above = y > 0 ? inside[(y - 1 + y0) * w + (x + x0)] : 0;
          if (!above) rim[dst] = 1;
        }
      }
      sprites.push({ w: ww, h: hh, mask, shade, nx: nxArr, rim });
    }
    this.cloudSprites = sprites;
    const n = sprites.length;
    // (sprite, logical x0, y in sky px, speed)
    const layout = [
      [3, 175.0, 40, 0.65],
      [0, 14.0, 35, 0.78],
      [1, 108.0, 31, 0.92],
      [5, 146.0, 94, 0.48],
      [2, 62.0, 48, 0.85],
      [4, 5.0, 79, 0.58],
      [6, 128.0, 33, 1.04],
      [7, 48.0, 103, 0.44],
    ];
    const skyScale = this.HOR / HORIZON;
    // In landscape the 8-cloud layout is repeated every 210 logical units so
    // the wider sky gets more clouds (portrait keeps exactly 8 instances).
    const reps = Math.max(1, Math.ceil(this.LW / REF_W));
    const instances = [];
    let idx = 0;
    for (let rp = 0; rp < reps; rp++) {
      for (const [spI, x0, y, sp] of layout) {
        const xr = x0 + rp * REF_W;
        if (xr > this.LW + 10) continue;
        instances.push({
          sprite: (spI + rp * 3) % n,
          x0: xr * s,
          y: Math.round(y * skyScale),
          speed: sp * s,
          // Entry speed from the edge when the cloud forms
          enterSpeed: (26.0 + 2.5 * (idx % 4)) * s,
        });
        idx++;
      }
    }
    this.cloudInstances = instances;
  }

  _initTerrain() {
    const W = this.W, H = this.H, HOR = this.HOR, S = this.S, WB = this.WB;
    const X0 = this.X0, LW = this.LW;
    const px = (v) => Math.round(v * S);
    // Control points (in 210 logical units, same as desktop); the classic
    // 0..210 formation is centered and the world continues on both sides.
    const farCtrl = [
      [-420, 14], [-300, 17], [-200, 12], [-120, 15], [-60, 12],
      [0, 14], [8, 17], [16, 20], [24, 16], [34, 14], [48, 11],
      [88, 14], [104, 18], [118, 15], [190, 13], [202, 16], [210, 15],
      [270, 12], [340, 16], [430, 13], [540, 17], [660, 14],
    ];
    const morrosCtrl = [
      [-60, 0], [-34, 0], [-22, 3], [-14, 6], [-8, 8],
      [0, 8], [5, 10], [9, 13], [11, 20], [13, 23], [15, 22], [17, 16],
      [19, 19], [21, 17], [24, 18], [29, 21], [35, 24], [40, 27],
      [43, 31], [46, 39], [49, 44], [52, 46], [55, 46.5], [57, 42], [59, 37],
      [61, 43], [63, 45], [65, 44], [67, 51], [69, 56], [71, 58.5],
      [73, 56], [75, 49], [77, 36], [79, 33], [82, 35.5], [85, 31],
      [89, 28], [94, 26], [98, 27], [102, 26], [107, 29], [113, 28.5],
      [118, 30], [122, 32], [126, 36], [129, 42], [133, 45.5], [138, 46.5],
      [143, 46], [148, 47], [153, 46.5], [158, 44.5], [162, 42.5],
      [166, 37], [169, 34], [171, 36.5], [176, 33], [181, 29], [186, 24],
      [189, 20], [192, 24.5], [195, 25], [198, 21], [202, 16], [206, 14], [210, 12],
      [218, 10], [228, 7], [240, 4], [252, 0], [300, 0],
    ];
    const interp = (x, ctrl) => {
      if (x <= ctrl[0][0]) return ctrl[0][1];
      for (let i = 1; i < ctrl.length; i++) {
        if (x <= ctrl[i][0]) {
          const [x0, y0] = ctrl[i - 1], [x1, y1] = ctrl[i];
          return y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
        }
      }
      return ctrl[ctrl.length - 1][1];
    };
    // xs[x] = classic scene coordinate (0..210 is the desktop formation)
    const xs = new Float32Array(W);
    for (let x = 0; x < W; x++) xs[x] = (x + 0.5) / S - X0;

    // Far layer
    const farTop = new Int32Array(W), farTopF = new Float32Array(W);
    const farSlope = new Float32Array(W);
    const farH = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      farH[x] = interp(xs[x], farCtrl) * S;
      const topF = HOR - clamp(farH[x], 2 * S, 24 * S);
      farTopF[x] = topF;
      farTop[x] = Math.floor(topF);
    }
    for (let x = 0; x < W; x++) farSlope[x] = (farH[Math.min(W - 1, x + 1)] - farH[Math.max(0, x - 1)]) / 2;

    // Los Morros: smooth the sampled ridges a bit more and soften the needle
    // tips/jag so the skyline does not read as pronounced sawtooth.
    let mh = new Float32Array(W);
    for (let x = 0; x < W; x++) mh[x] = interp(xs[x], morrosCtrl) * S;
    for (let it = 0; it < 5; it++) {
      const cp = mh.slice();
      for (let x = 0; x < W; x++) {
        const a = cp[Math.max(0, x - 1)], b = cp[x], c = cp[Math.min(W - 1, x + 1)];
        mh[x] = a * 0.24 + b * 0.52 + c * 0.24;
      }
    }
    const midTop = new Int32Array(W), midTopF = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      const jag = (0.16 * Math.sin(xr * 1.25 + 0.4) + 0.08 * Math.sin(xr * 2.5 + 1.7)) * S * clamp(mh[x] / (32 * S), 0.04, 1);
      const h = mh[x] > S ? mh[x] + jag : 0;
      const topF = clamp(HOR - clamp(h, 0, 61 * S), Math.round(30 * S), HOR);
      midTopF[x] = topF;
      midTop[x] = Math.floor(topF);
    }

    // Hills (outside the classic 0..210 span they become gentle rolling hills)
    const hb = new Float32Array(W), hf = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      const side = smoothstep(clamp((-xr - 4) / 26, 0, 1)) + smoothstep(clamp((xr - 214) / 26, 0, 1));
      const rollB = side * (1.6 + 2.2 * Math.sin(xr * 0.11 + 0.7) + 1.4 * Math.sin(xr * 0.27 + 2.0));
      const rollF = side * (0.8 + 1.4 * Math.sin(xr * 0.13 + 1.9) + 0.9 * Math.sin(xr * 0.31 + 0.3));
      hb[x] = Math.max(3.0, 9.0
        + 8.5 * Math.exp(-(((xr - 34) / 22) ** 2))
        + 10.5 * Math.exp(-(((xr - 82) / 16) ** 2))
        + 15.5 * Math.exp(-(((xr - 134) / 24) ** 2))
        + 9.5 * Math.exp(-(((xr - 186) / 20) ** 2))
        + rollB) * S;
      hf[x] = Math.max(2.2, 6.2
        + 6.0 * Math.exp(-(((xr - 18) / 18) ** 2))
        + 7.2 * Math.exp(-(((xr - 64) / 17) ** 2))
        + 9.5 * Math.exp(-(((xr - 118) / 20) ** 2))
        + 8.5 * Math.exp(-(((xr - 164) / 21) ** 2))
        + 6.5 * Math.exp(-(((xr - 202) / 16) ** 2))
        + rollF) * S;
    }
    let hbC = hb.map((v) => clamp(v, 3 * S, 26 * S));
    let hfC = hf.map((v) => clamp(v, 2 * S, 17 * S));
    // Light Gaussian-style smoothing rounds hill crests (no tiny sawtooth bumps).
    for (let pass = 0; pass < 2; pass++) {
      const hbP = hbC.slice(), hfP = hfC.slice();
      for (let x = 1; x < W - 1; x++) {
        hbC[x] = hbP[x - 1] * 0.25 + hbP[x] * 0.5 + hbP[x + 1] * 0.25;
        hfC[x] = hfP[x - 1] * 0.25 + hfP[x] * 0.5 + hfP[x + 1] * 0.25;
      }
    }
    const hbTop = new Int32Array(W), hfTop = new Int32Array(W);
    const hbTopF = new Float32Array(W), hfTopF = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      hbTopF[x] = HOR - hbC[x];
      hfTopF[x] = HOR - hfC[x];
      hbTop[x] = Math.floor(hbTopF[x]);
      hfTop[x] = Math.floor(hfTopF[x]);
    }
    const hbSlope = new Float32Array(W), hfSlope = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - 1), xb = Math.min(W - 1, x + 1);
      hbSlope[x] = -(hbC[xb] - hbC[xa]) / (2 * S);
      hfSlope[x] = -(hfC[xb] - hfC[xa]) / (2 * S);
    }

    // Mountains+hills region
    let r0 = HOR;
    for (let x = 0; x < W; x++) r0 = Math.min(r0, farTop[x], midTop[x], hbTop[x], hfTop[x]);
    r0 = Math.max(0, r0 - 1);
    const rows = HOR - r0;
    const size = rows * W;
    const farMask = new Uint8Array(size), midMask = new Uint8Array(size);
    const hbMask = new Uint8Array(size), hfMask = new Uint8Array(size);
    const dyM = new Float32Array(size), dyF = new Float32Array(size), dyB = new Float32Array(size);
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        const hfOn = y >= hfTop[x];
        const hbOn = y >= hbTop[x] && !hfOn;
        const midOn = y >= midTop[x] && !hfOn && !hbOn;
        const farOn = y >= farTop[x] && !midOn && !hfOn && !hbOn;
        hfMask[idx] = hfOn ? 1 : 0;
        hbMask[idx] = hbOn ? 1 : 0;
        midMask[idx] = midOn ? 1 : 0;
        farMask[idx] = farOn ? 1 : 0;
        if (hfOn) dyF[idx] = Math.max(0, y - hfTop[x]) / S;
        if (hbOn) dyB[idx] = Math.max(0, y - hbTop[x]) / S;
        if (midOn) dyM[idx] = Math.max(0, y - midTop[x]) / S;
      }
    }

    // Los Morros facets (same edges as desktop)
    const ridgeX = (x0, slopeV, amp, freq, ph, dy) => {
      const tri = Math.asin(Math.sin(dy * freq + ph)) * (2 / Math.PI);
      return x0 + slopeV * dy + amp * tri;
    };
    // Vegetation and summits
    const vegLimit = new Float32Array(W);
    const capZone = new Uint8Array(size);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      vegLimit[x] = 20.5
        + 6.5 * Math.exp(-(((xr - 106) / 18) ** 2))
        + 5.5 * Math.exp(-(((xr - 156) / 16) ** 2))
        + 3.5 * Math.exp(-(((xr - 36) / 14) ** 2))
        + 1.6 * Math.sin(xr * 0.22 + 0.7);
    }
    const tonesL = new Uint8Array(size), tonesR = new Uint8Array(size);
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        if (farMask[idx]) {
          const litL = farSlope[x] > 0 ? 16 : 17; // light from the left (morning)
          const litR = farSlope[x] < 0 ? 16 : 17; // light from the right (afternoon)
          tonesL[idx] = litL; tonesR[idx] = litR;
          continue;
        }
        if (midMask[idx]) {
          const xr = xs[x];
          const dy = dyM[idx];
          const rMog = ridgeX(13.5, -0.10, 0.8, 0.25, 0.4, dy);
          const rTw = ridgeX(53.0, -0.12, 1.2, 0.22, 0.3, dy);
          const rFarSub = ridgeX(62.5, -0.15, 0.9, 0.24, 1.5, dy);
          const rFaro = ridgeX(71.2, -0.10, 1.5, 0.18, 1.1, dy);
          const rTooth = ridgeX(82.0, 0.12, 0.8, 0.25, 0.8, dy);
          const rDomeL = ridgeX(135.5, -0.14, 1.3, 0.20, 0.6, dy);
          const rDomeM = ridgeX(149.0, 0.08, 1.4, 0.19, 1.8, dy);
          const rDomeR = ridgeX(161.0, 0.14, 1.1, 0.22, 0.9, dy);
          const rWing = ridgeX(172.0, 0.16, 1.0, 0.23, 2.1, dy);
          const rMini = ridgeX(194.2, 0.10, 0.7, 0.26, 0.5, dy);
          const rightFace = (
            (xr >= rMog && xr < 17.5) ||
            (xr >= rTw && xr < 58.8) ||
            (xr >= rFaro && xr < 79 + 0.10 * dy) ||
            (xr >= rTooth && xr < 91 + 0.12 * dy) ||
            (xr >= rDomeM && xr < 168.5) ||
            (xr >= rWing && xr < 188.5) ||
            (xr >= rMini)
          );
          const midLeft = (
            (xr >= 24 && xr < 42.5) ||
            (xr >= rFarSub && xr < rFaro - 4.5) ||
            (xr >= 94 && xr < 123) ||
            (xr >= rDomeL && xr < rDomeM - 4.0)
          );
          const midRight = (
            (xr >= rFaro + 4.5 && xr < 79 + 0.10 * dy) ||
            (xr >= rDomeR && xr < 168.5) ||
            (xr >= rWing + 6 && xr < 188.5)
          );
          const alt = clamp((HOR - y) / (58 * S), 0, 1);
          const capLim = 9.5 + 3.5 * Math.cos((xr - 71.2) * 0.15) + 2.0 * Math.sin(xr * 0.32);
          if (alt > 0.50 && dy < capLim) capZone[idx] = 1;
          const isVeg = (HOR - y) / S < vegLimit[x];
          const toneFor = (fromRight) => {
            const lit = fromRight ? rightFace : !rightFace;
            const mid = fromRight ? (!lit && midLeft) : (!lit && midRight);
            const sub = fromRight ? (lit && midRight) : (lit && midLeft);
            let code = lit ? 1 : 2;
            if (mid) code = 3;
            if (sub) code = 4;
            if (lit && alt > 0.50 && dy < capLim) code = 5;
            if (isVeg) code = lit ? 6 : 7;
            return code;
          };
          tonesL[idx] = toneFor(false);
          tonesR[idx] = toneFor(true);
          continue;
        }
        if (hbMask[idx] || hfMask[idx]) {
          const isFront = !!hfMask[idx];
          const hdy = isFront ? dyF[idx] : dyB[idx];
          const slp = isFront ? hfSlope[x] : hbSlope[x];
          const dCrest = isFront ? 3.8 : 3.0;
          const dDeep = isFront ? 7.5 : 9.0;
          const hiC = isFront ? 8 : 11, midC = isFront ? 9 : 12, darkC = isFront ? 10 : 13;
          for (let dir = 0; dir < 2; dir++) {
            const fromRight = dir === 1;
            const lit = fromRight ? slp > -0.05 : slp < 0.05;
            let code = midC;
            if (hdy > dDeep) code = darkC;
            if (lit && hdy < dCrest + 1.4) code = hiC;
            if (dir === 0) tonesL[idx] = code; else tonesR[idx] = code;
          }
        }
      }
    }

    // Smooth haze gradient at the mountain base (0 = none, up to 0.8 at the horizon)
    const hazeBand = 20 * S;
    const hazeMask = new Float32Array(size);
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      const ht = clamp((y - (HOR - hazeBand)) / Math.max(1, hazeBand), 0, 1);
      if (ht <= 0.002) continue;
      const hk = smoothstep(ht) * 0.8;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        if (midMask[idx]) hazeMask[idx] = hk;
      }
    }
    // Snow depth per column
    const snowDepth = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      const d = clamp(5.5 + 2.5 * Math.sin(xr * 0.8 + 1.3) + 1.8 * Math.sin(xr * 1.9 + 0.4), 1.5, 10);
      snowDepth[x] = ((HOR - midTop[x]) / S) > 22 ? d : 0;
    }

    // ---- Left far grove: classic x 0..44 and, in landscape, continued across
    // the left extension with the same profile and a taper near the screen edge
    const farTreelineH = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      if (xr >= 44) continue;
      const fade = xr >= 0
        ? clamp(1.0 - Math.max(0, xr - 32.0) / 12.0, 0.25, 1.0)
        : clamp(1.0 - Math.max(0, -xr - Math.max(0, X0 - 26)) / 14.0, 0.25, 1.0);
      // Soft rounded distant canopy (low-frequency rolling crowns).
      const tl = (4.2 + 1.9 * Math.sin(xr * 0.16 + 0.5) + 0.9 * Math.sin(xr * 0.31 + 1.9)
        + 0.45 * Math.cos(xr * 0.55 + 0.8)) * fade * S;
      farTreelineH[x] = clamp(tl, 0.8 * S, Math.max(2, px(9)));
    }
    // Smooth the canopy profile so the horizon has no sharp sawtooth spikes.
    for (let pass = 0; pass < 3; pass++) {
      const cp = farTreelineH.slice();
      for (let x = 1; x < W - 1; x++) {
        if (xs[x - 1] >= 44 && xs[x] >= 44 && xs[x + 1] >= 44) continue;
        farTreelineH[x] = cp[x - 1] * 0.25 + cp[x] * 0.5 + cp[x + 1] * 0.25;
      }
    }
    const farPalms = [[Math.round(this.tx(11)), px(10)], [Math.round(this.tx(26)), px(9)]];
    if (X0 > 1) {
      // A few more distant palms along the extended grove
      let xr = -18, i = 0;
      const heights = [10, 8, 11, 9];
      while (xr > -X0 - 4 && farPalms.length < 9) {
        farPalms.push([Math.round(this.tx(xr)), px(heights[i % heights.length])]);
        xr -= 19 + (i % 3) * 5;
        i++;
      }
    }

    // ---- Foreground: promontory and silhouette bank at the canvas corners
    // (u = world logical x from the left edge; portrait u == classic xr).
    const promTop = new Int32Array(W), promTopF = new Float32Array(W);
    const fgTop = new Int32Array(W), fgTopF = new Float32Array(W);
    const waterLimitY = new Int32Array(W);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / S;
      const promR = clamp(153.5 - 16.5 * Math.exp(-(((u - 12.0) / 28.0) ** 2)) + 0.8 * Math.sin(u * 0.35 + 0.4), 134, 153);
      promTopF[x] = WB - (153 - promR) * S;
      promTop[x] = Math.floor(promTopF[x]);
      const fgR = clamp(150.4
        - 10.5 * Math.exp(-(((u - 8.0) / 24.0) ** 2))
        - 11.0 * Math.exp(-(((LW - 9.0 - u) / 25.0) ** 2))
        + 1.5 * Math.sin(u * 0.17 + 1.2)
        + 0.8 * Math.sin(u * 0.45 + 0.6)
        + 0.45 * Math.sin(u * 0.93 + 2.4), 136, 152);
      fgTopF[x] = WB - (153 - fgR) * S;
      fgTop[x] = Math.floor(fgTopF[x]);
      waterLimitY[x] = Math.min(fgTop[x], u < 52 ? promTop[x] : WB);
    }

    // ---- Horizontal glints and rain ripples on the lake
    const rng2 = makeRng(104);
    this.ripples = [];
    const nRipples = Math.max(95, Math.round((95 * W) / VIEW_W));
    for (let i = 0; i < nRipples; i++) {
      const ry = Math.round(HOR + 3 * S + rng2() * ((WB - 5 * S) - (HOR + 3 * S)));
      const rx = Math.round(6 * S + rng2() * ((W - 16 * S) - (6 * S)));
      const depF = (ry - HOR) / Math.max(1, WB - HOR);
      const len = Math.max(2, Math.round((2.5 + rng2() * (3.0 + depF * 7.0)) * S));
      const phase = rng2() * Math.PI * 2;
      const speed = 0.7 + rng2() * 0.9;
      const bright = rng2() < 0.42;
      if (rx + len >= W - 2) continue;
      this.ripples.push({ x: rx, y: ry, len, phase, speed, bright });
    }
    this.splashes = [];
    const nSplashes = Math.max(52, Math.round((52 * W) / VIEW_W));
    for (let i = 0; i < nSplashes; i++) {
      const sy = Math.round(HOR + 5 * S + rng2() * ((WB - 6 * S) - (HOR + 5 * S)));
      const sx = Math.round(14 * S + rng2() * ((W - 14 * S) - (14 * S)));
      const phase = rng2();
      const period = 0.65 + rng2() * 0.6;
      this.splashes.push({ x: sx, y: sy, phase, period });
    }

    this.terrain = {
      r0, rows, size, tonesL, tonesR, farMask, midMask, hbMask, hfMask,
      dyM, dyF, dyB, capZone, hazeMask, snowDepth, farTop, midTop, hbTop, hfTop,
      farTopF, midTopF, hbTopF, hfTopF,
      farTreelineH, farPalms, promTop, fgTop, waterLimitY, promTopF, fgTopF,
    };
  }

  _initTrees() {
    const S = this.S, HOR = this.HOR, WB = this.WB, W = this.W, T = this.terrain;
    const X0 = this.X0, LW = this.LW;
    const r = makeRng(517);
    const rExt = makeRng(2718); // extension props (landscape only) keep classic RNG intact
    const X = (v) => Math.round(this.tx(v));
    const U = (u) => Math.round(clamp(u * S, 0, W - 1));

    // Right-shore trees (saman, ceiba, cuji and 1 araguaney next to the cabin)
    const rightTrees = [
      [163, 2, 22, "araguaney", 22],
      [175, 2, 28, "saman", 23],
      [185, 2, 33, "ceiba", 25],
      [196, 3, 27, "saman", 27],
      [206, 3, 20, "cuji", 28],
    ];
    this.midTrees = rightTrees.map(([tx, byOff, th, kind, sd]) => ({
      x: X(tx),
      base: HOR + Math.round(byOff * S),
      h: Math.max(8, Math.round(th * S)),
      kind, seed: sd,
      phase: r() * Math.PI * 2,
      amp: 0.45 + r() * 0.33,
    }));
    // Two trees behind/left of the cabin
    this.backTrees = [
      { x: X(128), base: HOR - 1, h: Math.max(6, Math.round(15 * S)), kind: "saman", seed: 31, phase: 128 * 0.7, amp: 0.35 },
      { x: X(135), base: HOR - 1, h: Math.max(6, Math.round(11 * S)), kind: "cuji", seed: 32, phase: 135 * 0.7, amp: 0.35 },
    ];
    this.midPalms = [
      { x: X(157), base: HOR + Math.round(2 * S), h: Math.round(21 * S), lean: -3.0 * S, phase: 0.4, amp: 0.7 },
      { x: X(190), base: HOR + Math.round(2 * S), h: Math.round(25 * S), lean: 4.0 * S, phase: 2.1, amp: 0.8 },
    ];
    // (159 and 166 stay clear for the conuco plot next to the cabin)
    this.shoreBushes = [[173, 5], [181, 7], [189, 5], [197, 6], [204, 5]].map(([bx, bw]) => ({
      x: X(bx), base: HOR - 1, bw: Math.max(3, Math.round(bw * S)),
    }));

    // Landscape: continue the right-shore grove and bushes across the extra width
    const extRight = 210 + X0; // classic x at the canvas right edge
    if (X0 > 1 && extRight > 218) {
      const kinds = ["saman", "ceiba", "cuji", "saman", "araguaney"];
      let xr = 216 + rExt() * 4;
      let k = 0;
      while (xr < extRight - 5) {
        const kind = kinds[k % kinds.length];
        const th = 15 + rExt() * 13;
        this.midTrees.push({
          x: X(xr),
          base: HOR + Math.round((2 + (k % 2)) * S),
          h: Math.max(8, Math.round(th * S)),
          kind, seed: 40 + k,
          phase: rExt() * Math.PI * 2,
          amp: 0.45 + rExt() * 0.33,
        });
        xr += 14 + rExt() * 7;
        k++;
      }
      let bxr = 213;
      let bi = 0;
      while (bxr < extRight - 2) {
        const bw = [5, 6, 5, 7, 5, 6, 5][bi % 7];
        this.shoreBushes.push({ x: X(bxr), base: HOR - 1, bw: Math.max(3, Math.round(bw * S)) });
        bxr += 7.5;
        bi++;
      }
    }

    // Silhouette palms at the real canvas edges (portrait: classic x 4 and 205)
    this.forePalms = [
      { x: U(4), base: T.fgTop[U(4)] + 2, h: Math.round(22 * S), lean: 5.0 * S, phase: 0.8, amp: 0.85 },
      { x: U(LW - 5), base: T.fgTop[U(LW - 5)] + 2, h: Math.round(23 * S), lean: -5.0 * S, phase: 2.4, amp: 0.85 },
    ];

    // Cattails and thin spaced blades along the shore
    const cattailSpecs = [
      [10, 23, -0.8], [15, 29, 0.5], [20, 20, 1.0], [25, 32, -0.4],
      [30, 24, 0.8], [36, 18, 1.2], [42, 14, -0.5],
      [177, 17, -0.8], [183, 24, 0.6], [189, 20, -0.5], [196, 28, 0.8], [201, 21, -0.4],
    ];
    this.cattails = cattailSpecs.map(([cxR, chR, lean0]) => {
      const cx = clamp(X(cxR), 1, W - 2);
      return {
        x: cx,
        base: T.waterLimitY[cx] + 2,
        h: Math.max(6, Math.round(chR * S)),
        lean0: lean0 * S,
        phase: r() * Math.PI * 2,
      };
    });
    if (X0 > 1) {
      // Extra cattails along the extension shorelines (screen edges)
      const addRange = (uStart, uEnd, count) => {
        for (let i = 0; i < count; i++) {
          const u = uStart + ((i + 0.5) / count) * (uEnd - uStart) + (rExt() - 0.5) * 6;
          const cx = U(u);
          const chR = 14 + rExt() * 18;
          this.cattails.push({
            x: cx,
            base: T.waterLimitY[cx] + 2,
            h: Math.max(6, Math.round(chR * S)),
            lean0: (rExt() * 2 - 1) * 1.0 * S,
            phase: rExt() * Math.PI * 2,
          });
        }
      };
      if (X0 > 20) {
        addRange(10, X0 - 4, Math.max(2, Math.round(X0 / 16)));
        addRange(X0 + 213, LW - 8, Math.max(2, Math.round(X0 / 16)));
      }
    }

    const nReeds = Math.max(75, Math.round(78 * S * (LW / REF_W)));
    this.reeds = [];
    for (let i = 0; i < nReeds; i++) {
      let bx = Math.round((i + 0.5) * (W - 4) / nReeds) + 2 + Math.floor(r() * 3) - 1;
      bx = clamp(bx, 1, W - 2);
      const uB = bx / S;
      const edgeBoost = 1.0 + 1.15 * (Math.exp(-(((uB - 22.0) / 22.0) ** 2)) + Math.exp(-(((uB - (LW - 20.0)) / 22.0) ** 2)));
      this.reeds.push({
        x: bx,
        base: T.waterLimitY[bx] + 2,
        h: (2.5 + r() * 4.3) * edgeBoost * S,
        lean0: (r() * 2 - 1) * 1.3 * S,
        phase: r() * Math.PI * 2,
        amp: 0.45 + r() * 0.65,
      });
    }

    // Daytime birds
    this.birds = [];
    for (let i = 0; i < 4; i++) {
      this.birds.push({
        x0: r() * W,
        y: (0.20 + r() * 0.34) * HOR,
        speed: (1.2 + r() * 1.0) * S,
        phase: r() * Math.PI * 2,
        dir: r() < 0.5 ? 1 : -1,
      });
    }

    // Night fireflies grouped among the reeds on both shores
    const reedZones = [[this.tx(8), this.tx(46)], [this.tx(168), this.tx(203)], [this.tx(54), this.tx(156)]];
    this.fireflies = [];
    for (let idx = 0; idx < 16; idx++) {
      const [zx0, zx1] = idx < 7 ? reedZones[0] : idx < 14 ? reedZones[1] : reedZones[2];
      const fx = zx0 + r() * (zx1 - zx0);
      const bankY = T.waterLimitY[clamp(Math.round(fx), 0, W - 1)];
      const fy = bankY - (2.0 + r() * (idx < 14 ? 20.0 : 5.0)) * S;
      this.fireflies.push({
        x: fx,
        y: clamp(fy, HOR + 4, WB - 3),
        phase: r() * Math.PI * 2,
        speed: 0.9 + r() * 0.95,
      });
    }
    if (X0 > 20) {
      // Extra fireflies among the extension reeds (landscape only)
      const extraZones = [[10 * S, this.tx(0) - 6 * S], [this.tx(212), (LW - 8) * S]];
      for (const [zx0, zx1] of extraZones) {
        const n = Math.max(3, Math.round((zx1 - zx0) / (18 * S)));
        for (let i = 0; i < n; i++) {
          const fx = zx0 + rExt() * Math.max(1, zx1 - zx0);
          const bankY = T.waterLimitY[clamp(Math.round(fx), 0, W - 1)];
          const fy = bankY - (2.0 + rExt() * 18.0) * S;
          this.fireflies.push({
            x: fx,
            y: clamp(fy, HOR + 4, WB - 3),
            phase: rExt() * Math.PI * 2,
            speed: 0.9 + rExt() * 0.95,
          });
        }
      }
    }
  }

  _initParticles() {
    const r = makeRng(909);
    const S = this.S, W = this.W, WB = this.WB, HOR = this.HOR;
    // Rain: long crisp drops (continuous density from 0)
    const nRain = Math.max(200, Math.round(180 * S));
    const stepLo = Math.max(4, Math.round(3.5 * S));
    const stepHi = Math.max(7, Math.round(7.5 * S));
    this.rainDrops = [];
    for (let i = 0; i < nRain; i++) {
      this.rainDrops.push({
        x: r() * (W + 40 * S),
        y: r() * (WB + 24 * S),
        speed: (115 + r() * 60) * S,
        steps: stepLo + Math.floor(r() * (stepHi - stepLo + 1)),
        bright: r() < 0.45,
        slant: 0.18 + r() * 0.12,
      });
    }
    // Snow: soft drifting flakes
    const nSnow = Math.max(160, Math.round(145 * S));
    this.snowFlakes = [];
    for (let i = 0; i < nSnow; i++) {
      this.snowFlakes.push({
        x: r() * W,
        y: r() * (WB + 10 * S),
        speed: (9 + r() * 10) * S,
        sway: (2.5 + r() * 4.0) * S,
        phase: r() * Math.PI * 2,
        freq: 0.6 + r() * 0.8,
        big: r() < 0.22,
        drift: (0.8 + r() * 1.8) * S,
      });
    }
    // Araguaney petals drifting on the wind (Feb-May)
    this.petals = [];
    for (let i = 0; i < 46; i++) {
      this.petals.push({
        x: r() * W,
        y: HOR + r() * (WB - HOR),
        phase: r() * Math.PI * 2,
        speed: (5 + r() * 6) * S,
        drift: (5 + r() * 8) * S,
        size: r() < 0.35 ? 2 : 1,
      });
    }
  }

  // ============================================================ TRANSITIONS
  // Smooths weather and time (never resets on jumps: every change is transient).
  _smooth(env, t) {
    const target = env.cond;
    if (!this.smoothCond) {
      this.smoothCond = { cloud: target.cloud, rain: target.rain, snow: target.snow, fog: target.fog, wind: target.wind, precipProb: target.precipProb || 0, thunder: target.thunder };
      this.smoothNow = env.nowPseudo;
      this.lastT = t;
      return this.smoothCond;
    }
    const dt = this.lastT === null ? 0 : clamp(t - this.lastT, 0, 0.35);
    this.lastT = t;
    if (dt > 0) {
      const s = this.smoothCond;
      const ease = (cur, goal, tau) => cur + (goal - cur) * (1 - Math.exp(-dt / tau));
      s.cloud = ease(s.cloud, target.cloud, 2.2);
      s.rain = ease(s.rain, target.rain, 1.2);
      s.snow = ease(s.snow, target.snow, 1.8);
      s.fog = ease(s.fog, target.fog, 1.4);
      s.wind = ease(s.wind, target.wind, 1.2);
      s.precipProb = ease(s.precipProb, target.precipProb || 0, 1.0);
      const was = s.thunder;
      s.thunder = Boolean((target.thunder && s.rain > 0.4) || (was && target.thunder && s.rain > 0.22));
      const delta = env.nowPseudo - this.smoothNow;
      if (Math.abs(delta) < 750) this.smoothNow = env.nowPseudo;
      else this.smoothNow += delta * (1 - Math.exp(-dt / 0.4));
    }
    return this.smoothCond;
  }

  // ================================================================ LIGHTING
  _lighting(env) {
    const now = this.smoothNow;
    const S = this.S, W = this.W, HOR = this.HOR;
    let sunrise = env.sunrise, sunset = env.sunset;
    if (sunrise == null || sunset == null || sunset <= sunrise) {
      const p = pseudoParts(now);
      sunrise = sunrise ?? Date.UTC(p.year, p.month - 1, p.day, 6, 30);
      sunset = sunset ?? Date.UTC(p.year, p.month - 1, p.day, 18, 30);
    }
    const dayLen = Math.max(60, (sunset - sunrise) / 1000);
    const P = { dawn: this.palettes.dawn, golden: this.palettes.golden, day: this.palettes.day, dusk: this.palettes.dusk, night: this.palettes.night };
    let pal, sun = null, moon = null, nightW = 0, daylight = 0;
    const blend = (a, b, t) => {
      const out = {};
      if (t <= 0) { for (const k of PALETTE_KEYS) out[k] = a[k].slice(); return out; }
      if (t >= 1) { for (const k of PALETTE_KEYS) out[k] = b[k].slice(); return out; }
      for (const k of PALETTE_KEYS) out[k] = mix(a[k], b[k], t);
      return out;
    };
    if (sunrise <= now && now <= sunset) {
      const p = clamp((now - sunrise) / 1000 / dayLen, 0, 1);
      const elev = Math.sin(Math.PI * p);
      daylight = smoothstep((elev - 0.10) / 0.45);
      const twi = p < 0.5 ? P.dawn : P.dusk;
      if (elev < 0.26) pal = blend(twi, P.golden, smoothstep(elev / 0.26));
      else if (elev < 0.58) pal = blend(P.golden, P.day, smoothstep((elev - 0.26) / 0.32));
      else { pal = {}; for (const k of PALETTE_KEYS) pal[k] = P.day[k].slice(); }
      const sunX = 20 * S + p * (W - 40 * S);
      // Wide sun arc through the vertical sky (clean disc, bigger at the horizon)
      const sunY = (HOR - 4 * S) - Math.pow(elev, 0.78) * (HOR * 0.69);
      const sunR = (9.6 + 5.2 * Math.pow(1 - elev, 2)) * S;
      sun = { x: sunX, y: sunY, elev, p, r: sunR };
    } else {
      let prevSunset, nextSunrise, twi;
      if (now < sunrise) {
        prevSunset = sunset - 86400000;
        nextSunrise = sunrise;
        twi = P.dawn;
      } else {
        prevSunset = sunset;
        nextSunrise = env.nextSunrise ?? sunrise + 86400000;
        if (nextSunrise <= now) nextSunrise = sunrise + 86400000;
        twi = P.dusk;
      }
      const span = Math.max(60, (nextSunrise - prevSunset) / 1000);
      const q = clamp((now - prevSunset) / 1000 / span, 0, 1);
      const edge = Math.min(q, 1 - q) / 0.18;
      nightW = smoothstep(edge);
      pal = blend(twi, P.night, nightW);
    }
    // Moon
    const utcNow = now - (env.utcOffsetSeconds || 0) * 1000;
    const phase = moonPhaseFraction(utcNow);
    const illum = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
    if (illum > 0.02) {
      for (const dayShift of [0, -1]) {
        const rise = sunrise + (phase * 24 + 24 * dayShift) * 3600000;
        const qq = (now - rise) / (12 * 3600000);
        if (qq >= 0 && qq <= 1) {
          const mx = 22 * S + qq * (W - 44 * S);
          const my = (HOR - 6 * S) - Math.pow(Math.sin(Math.PI * qq), 0.82) * (HOR * 0.69);
          moon = { x: mx, y: my, q: qq, phase, illum, r: 9.2 * S, day: sun !== null };
          break;
        }
      }
    }
    return { pal, sun, moon, nightW, daylight };
  }

  // Continuous palette adjustment (identical to desktop; ALWAYS returns copies)
  _adjustPalette(pal, cond, nightW, daylight) {
    const cloud = cond.cloud, rain = cond.rain, snow = cond.snow, fog = cond.fog;
    const bad = Math.max(cloud * 0.75, rain, fog * 0.7, snow * 0.7);
    if (bad < 0.04) {
      const out = {};
      for (const k of PALETTE_KEYS) out[k] = pal[k].slice();
      return out;
    }
    const stormW = Math.min(0.96, 0.90 * Math.max(0, cloud - 0.45) / 0.55 + 0.55 * rain + 0.38 * fog + 0.35 * snow);
    const targetRaw = {};
    const tTarget = nightW * 0.8;
    for (const k of PALETTE_KEYS) {
      const a = this.palettes.storm[k], b = this.palettes.night[k];
      targetRaw[k] = tTarget <= 0 ? a.slice() : tTarget >= 1 ? b.slice() : mix(a, b, tTarget);
    }
    const tw = 1 - daylight;
    const grayW = stormW * (0.18 + 0.82 * daylight) * Math.max(0, 1 - nightW);
    const out = {};
    for (const k of PALETTE_KEYS) out[k] = grayW <= 0 ? pal[k].slice() : grayW >= 1 ? targetRaw[k].slice() : mix(pal[k], targetRaw[k], grayW);
    const kMix = smoothstep(clamp01((nightW - 0.35) / 0.5));
    const desatTw = (0.10 + 0.16 * cloud + 0.18 * rain + 0.10 * fog) * tw;
    const desatNt = 0.22 * cloud + 0.22 * rain + 0.15 * fog;
    const darkTw = (0.06 * cloud + 0.10 * rain) * tw;
    const darkNt = 0.14 * cloud + 0.10 * rain;
    const desat = Math.min(0.45, desatTw * (1 - kMix) + desatNt * kMix);
    const dark = 1 - (darkTw * (1 - kMix) + darkNt * kMix);
    for (const k of PALETTE_KEYS) {
      const c = out[k];
      const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
      out[k] = [
        clamp((c[0] + (lum - c[0]) * desat) * dark, 0, 255),
        clamp((c[1] + (lum - c[1]) * desat) * dark, 0, 255),
        clamp((c[2] + (lum - c[2]) * desat) * dark, 0, 255),
      ];
    }
    if (snow > 0.02) {
      const snowK = 0.22 * snow * (0.10 + 0.90 * daylight) * Math.max(0, 1 - 0.7 * nightW);
      if (snowK > 0.002) {
        for (const k of PALETTE_KEYS) {
          out[k] = [
            clamp(out[k][0] + (232 - out[k][0]) * snowK, 0, 255),
            clamp(out[k][1] + (240 - out[k][1]) * snowK, 0, 255),
            clamp(out[k][2] + (246 - out[k][2]) * snowK, 0, 255),
          ];
        }
      }
    }
    for (const k of UNADJUSTED_KEYS) if (pal[k]) out[k] = pal[k].slice();
    return out;
  }

  // ================================================================ DRAW HELPERS
  /** Writes an RGB pixel into the main float buffer */
  _p(x, y, c) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
    const i = (y * this.W + x) * 3;
    this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
  }

  /** Alpha-blends a colour into an existing buffer pixel */
  _blendPx(x, y, c, a) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H || a <= 0) return;
    const o = (y * this.W + x) * 3;
    const inv = 1 - a;
    this.buf[o] = this.buf[o] * inv + c[0] * a;
    this.buf[o + 1] = this.buf[o + 1] * inv + c[1] * a;
    this.buf[o + 2] = this.buf[o + 2] * inv + c[2] * a;
  }

  _rect(x0, y0, x1, y1, c) {
    const xa = Math.max(0, Math.round(x0)), xb = Math.min(this.W - 1, Math.round(x1));
    const ya = Math.max(0, Math.round(y0)), yb = Math.min(this.H - 1, Math.round(y1));
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) this._p(x, y, c);
    }
  }

  _line(x0, y0, x1, y1, c) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 600; guard++) {
      this._p(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  _disc(cx, cy, r, c, yMax = this.H) {
    const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1);
    const y0 = Math.floor(cy - r - 1), y1 = Math.min(yMax, Math.ceil(cy + r + 1));
    for (let y = Math.max(0, y0); y < Math.min(this.H, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(this.W, x1); x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        // Anti-aliased rim (1 px coverage blend) so the sun/moon discs read as
        // clean round shapes instead of stair-stepped sawtooth circles.
        const cov = clamp(r + 0.5 - Math.sqrt(dx * dx + dy * dy), 0, 1);
        if (cov >= 0.995) this._p(x, y, c);
        else if (cov > 0.004) this._blendPx(x, y, c, cov);
      }
    }
  }

  // ================================================================ RENDER
  render(env, t) {
    const cond = this._smooth(env, t);
    const { pal: rawPal, sun, moon, nightW, daylight } = this._lighting(env);
    let pal = this._adjustPalette(rawPal, cond, nightW, daylight);
    const amb = this._updateAmbient(env, cond, sun, moon, nightW, t);
    // Lunar eclipse: copper moon (palette copy, never the base palettes).
    if (amb.lunarEclipse > 0.01 && moon) {
      const k = Math.min(1, amb.lunarEclipse);
      pal = {
        ...pal,
        moon_core: mix(pal.moon_core, [214, 112, 78], k),
        moon_crater: mix(pal.moon_crater, [150, 62, 50], k),
        moon_glow: mix(pal.moon_glow, [222, 146, 98], k),
      };
    }
    this.bandColor = pal.band;
    const pomo = env.pomo || null;
    this.cur = { env, cond, pal, rawPal, sun, moon, nightW, daylight, t, now: this.smoothNow, amb, pomo };
    this._clearBuf(pal);
    this._drawSky();
    if (nightW > 0.05 && cond.cloud < 0.95 && cond.fog < 0.65) this._drawStars();
    this._drawSkyAmbient();         // meteors, satellite, airplane, Venus, lunar halo (behind sun/moon)
    if (this.cur.sun) this._drawSun();
    if (this.cur.moon) this._drawMoon();
    this._drawClouds();
    this._drawAmbient();            // god rays, rainbow, fireworks, bats (over clouds, behind mountains)
    this._drawMountains();
    this._drawShoreCabinTrees();
    this._drawWater();
    this._drawLakeProps();
    if (cond.fog > 0.02) this._drawFog();
    this._drawWeatherParticles();   // smoke + rain ripples + rain/snow/hail/lightning
    this._drawForeground();         // promontory, bank, palms, reeds, birds, fireflies
    this._flush();
  }

  _clearBuf(pal) {
    const bg = pal.band;
    for (let i = 0; i < this.W * this.H; i++) {
      this.buf[i * 3] = bg[0]; this.buf[i * 3 + 1] = bg[1]; this.buf[i * 3 + 2] = bg[2];
    }
  }

  _flush() {
    const d = this.data, b = this.buf;
    for (let i = 0, j = 0; i < this.W * this.H; i++, j += 4) {
      d[j] = b[i * 3]; d[j + 1] = b[i * 3 + 1]; d[j + 2] = b[i * 3 + 2]; d[j + 3] = 255;
    }
    this.ctx.putImageData(this.imageData, 0, 0);
  }

  // ------------------------------------------------------------------ sky
  _drawSky() {
    const { pal, cond, sun, moon } = this.cur;
    const W = this.W, HOR = this.HOR, buf = this.buf;
    const stops = [
      [0.0, pal.sky_top], [0.38, pal.sky_mid], [0.74, pal.sky_low], [1.0, pal.sky_hor],
    ];
    // Continuous sky gradient sampled into a fine 256-step LUT (1 RGB unit
    // per step): reads as a smooth gradient instead of flag-like flat bands,
    // with no dithering or dot grids.
    const N = 256;
    const lut = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      let s = 0;
      while (s < stops.length - 2 && u > stops[s + 1][0]) s++;
      const [u0, c0] = stops[s], [u1, c1] = stops[s + 1];
      const k = smoothstep((u - u0) / Math.max(1e-5, u1 - u0));
      lut[i * 3] = c0[0] + (c1[0] - c0[0]) * k;
      lut[i * 3 + 1] = c0[1] + (c1[1] - c0[1]) * k;
      lut[i * 3 + 2] = c0[2] + (c1[2] - c0[2]) * k;
    }
    const hasSun = !!sun, hasMoon = !sun && !!moon;
    const glowVis = hasSun
      ? Math.max(0, 1 - 0.85 * cond.cloud - 0.45 * cond.fog - 0.5 * cond.rain)
      : hasMoon ? Math.max(0, 1 - 0.85 * cond.cloud - 0.5 * cond.fog) * 0.14 * moon.illum : 0;
    const sunInvW = 1 / (W * 0.40), sunInvH = 1 / (HOR * 0.52);
    const moonInvW = 1 / (W * 0.34), moonInvH = 1 / (HOR * 0.46);
    for (let y = 0; y < HOR; y++) {
      const baseU = clamp01(y / (HOR - 1));
      const rowO = y * W * 3;
      for (let x = 0; x < W; x++) {
        let u = baseU;
        if (hasSun) {
          const dx = (x - sun.x) * sunInvW, dy = (y - sun.y) * sunInvH;
          u = clamp01(u + Math.exp(-(dx * dx + dy * dy)) * (0.24 + 0.14 * (1 - sun.elev)) * glowVis);
        } else if (hasMoon && glowVis > 0) {
          const dx = (x - moon.x) * moonInvW, dy = (y - moon.y) * moonInvH;
          u = clamp01(u + Math.exp(-(dx * dx + dy * dy)) * glowVis);
        }
        const li = Math.round(u * (N - 1)) * 3;
        const o = rowO + x * 3;
        buf[o] = lut[li];
        buf[o + 1] = lut[li + 1];
        buf[o + 2] = lut[li + 2];
      }
    }
  }

  _drawStars() {
    const { pal, cond, nightW, t } = this.cur;
    const vis = nightW * Math.max(0, 1 - cond.cloud * 1.1) * (1 - cond.fog * 0.6);
    const starC = pal.star;
    const dimC = mix(pal.sky_low, starC, 0.55);
    for (const st of this.stars) {
      const tw = 0.5 + 0.5 * Math.sin(t * st.speed + st.phase);
      const strength = st.b * tw * vis;
      if (strength < 0.24) continue;
      this._p(st.x, st.y, strength > 0.54 ? starC : dimC);
      if (st.cross && strength > 0.6) {
        this._p(st.x + 1, st.y, dimC); this._p(st.x - 1, st.y, dimC);
        this._p(st.x, st.y + 1, dimC); this._p(st.x, st.y - 1, dimC);
      }
    }
  }

  _drawSun() {
    const { pal, cond, sun } = this.cur;
    const dim = 1 - 0.78 * cond.cloud - 0.45 * cond.fog - 0.45 * cond.rain;
    if (dim < 0.32) return;
    const col = sun.elev < 0.38 ? mix(pal.sun_core, pal.sun_body, 0.22) : pal.sun_body;
    this._disc(sun.x, sun.y, sun.r, col, this.HOR);
    if (sun.elev >= 0.38) {
      this._disc(sun.x, sun.y, Math.max(1.0, sun.r - Math.max(1.5, 1.8 * this.S)), pal.sun_core, this.HOR);
    }
  }

  _drawMoon() {
    const { pal, cond, moon, amb } = this.cur;
    const veil = amb ? amb.moonVeil : 0;
    const dayDim = moon.day ? 0.42 : 1.0;
    const dim = dayDim * (1 - 0.78 * cond.cloud - 0.55 * cond.fog) * (1 - 0.30 * veil);
    if (dim < 0.22) return;
    const r = moon.r;
    const cx = moon.x, cy = moon.y;
    if (cy + r < 0 || cy - r >= this.HOR) return;
    const alpha = Math.PI * (1 - 2 * moon.phase);
    const sinA = Math.sin(alpha), cosA = Math.cos(alpha);
    const maria = [
      [-0.26, -0.22, 0.28], [-0.04, -0.32, 0.20],
      [0.25, 0.14, 0.22], [-0.18, 0.34, 0.15], [0.35, -0.26, 0.13],
    ];
    const earth = lin2(pal.sky_low, 0.65, pal.sky_hor, 0.35);
    // Thin cloud veil attenuates the moon colours toward the low sky.
    const atten = 1 - 0.32 * veil;
    const core = moon.day ? lin2(pal.moon_core, 0.65, pal.sky_low, 0.35) : mix(pal.moon_core, pal.sky_low, 1 - atten);
    const crater = moon.day ? lin2(pal.moon_crater, 0.55, pal.sky_low, 0.45) : mix(pal.moon_crater, pal.sky_low, 1 - atten);
    const y0 = Math.max(0, Math.floor(cy - r - 1));
    const y1 = Math.min(this.HOR, Math.ceil(cy + r + 1));
    const x0 = Math.max(0, Math.floor(cx - r - 1));
    const x1 = Math.min(this.W, Math.ceil(cx + r + 1));
    const invR = 1 / Math.max(0.001, r);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const nx = (x + 0.5 - cx) * invR, ny = (y + 0.5 - cy) * invR;
        const d = Math.sqrt(nx * nx + ny * ny);
        // Anti-aliased lunar limb (coverage blend against the sky).
        const cov = clamp((1 - d) * r + 0.5, 0, 1);
        if (cov <= 0.004) continue;
        const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, d * d)));
        const litF = nx * sinA + nz * cosA;
        // Soft 1 px terminator blend between bright limb and earthshine/sky.
        const litMix = moon.day ? smoothstep(clamp01((litF + 0.035) / 0.07)) : smoothstep(clamp01((litF + 0.05) / 0.10));
        let mariaMix = 0;
        for (const [mx, my, mr] of maria) {
          const md = Math.sqrt((nx - mx) ** 2 + (ny - my) ** 2);
          const mm = clamp((mr - md) * r + 0.5, 0, 1);
          if (mm > mariaMix) mariaMix = mm;
        }
        const litC = [
          core[0] + (crater[0] - core[0]) * mariaMix,
          core[1] + (crater[1] - core[1]) * mariaMix,
          core[2] + (crater[2] - core[2]) * mariaMix,
        ];
        let c0, c1, c2, a;
        if (moon.day) {
          a = cov * litMix;
          c0 = litC[0]; c1 = litC[1]; c2 = litC[2];
        } else {
          a = cov;
          c0 = earth[0] + (litC[0] - earth[0]) * litMix;
          c1 = earth[1] + (litC[1] - earth[1]) * litMix;
          c2 = earth[2] + (litC[2] - earth[2]) * litMix;
        }
        if (a <= 0.004) continue;
        if (a >= 0.995) {
          this._p(x, y, [c0, c1, c2]);
        } else {
          this._blendPx(x, y, [c0, c1, c2], a);
        }
      }
    }
  }

  // ------------------------------------------------------------------ clouds
  _drawClouds() {
    const { pal, cond, sun, t } = this.cur;
    const W = this.W, HOR = this.HOR;
    const cover = cond.cloud;
    const n = this.cloudInstances.length;
    const thresholds = [0.03, 0.12, 0.21, 0.30, 0.39, 0.48, 0.57, 0.66];
    const gust = this.cur.amb ? this.cur.amb.windBoost : 0;
    const drift = 0.32 + 1.05 * Math.min(1, cond.wind + gust) + 0.45 * cond.rain;
    // Each cloud is either fully present or absent (staggered by cover);
    // forming clouds slide in from the left edge, vanishing ones fade out.
    if (!this.cloudState) {
      this.cloudState = this.cloudInstances.map((_, i) => ({
        pos: this.cloudInstances[i].x0,
        vis: cover >= thresholds[i % thresholds.length] + 0.08 ? 1 : 0,
        entering: false,
      }));
      this.cloudLastT = t;
    } else {
      const dt = this.cloudLastT === null ? 0 : clamp(t - this.cloudLastT, 0, 0.5);
      this.cloudLastT = t;
      if (dt > 0) {
        for (let i = 0; i < n; i++) {
          const inst = this.cloudInstances[i], st = this.cloudState[i];
          const sp = this.cloudSprites[inst.sprite];
          const tgt = cover >= thresholds[i % thresholds.length] + 0.08 ? 1 : 0;
          if (st.entering) {
            st.pos += dt * inst.enterSpeed;
            st.vis += (1 - st.vis) * (1 - Math.exp(-dt / 0.9));
            if (st.pos >= sp.w * 1.02) { st.vis = 1; st.entering = false; }
          } else if (tgt > 0.03 && st.vis <= 0.02) {
            st.pos = sp.w * 0.10;
            st.entering = true;
            st.pos += dt * inst.enterSpeed;
            st.vis += (1 - st.vis) * (1 - Math.exp(-dt / 0.9));
          } else {
            st.vis += (tgt - st.vis) * (1 - Math.exp(-dt / 1.4));
            st.pos += dt * inst.speed * drift;
          }
          if (!st.entering && tgt <= 0 && st.vis < 0.02) st.vis = 0;
        }
      }
    }
    const maxVis = Math.max(...this.cloudState.map((s) => s.vis));
    if (maxVis <= 0.02 && cover <= 0.70) return;

    let cTop = pal.cloud_top, cMid = pal.cloud_mid, cShd = pal.cloud_shadow, cDep = pal.cloud_deep;
    const stormK = Math.min(0.75, 0.30 * Math.max(0, cover - 0.7) / 0.3 + 0.50 * cond.rain);
    if (stormK > 0.001) {
      cTop = mix(cTop, cMid, stormK * 0.7);
      cMid = mix(cMid, cShd, stormK);
      cShd = mix(cShd, cDep, stormK);
    }
    const ramp = [cTop, cMid, cShd, cDep];

    // Continuous cloud-body shading ramp: lit top -> mid -> shadow -> deep.
    // Crisp sprite silhouettes with smooth 32-bit style volume inside.
    const CLOUD_N = 64;
    const cloudLut = new Float32Array((CLOUD_N + 1) * 3);
    const cStops = [
      [0.00, cTop],
      [0.30, mix(cTop, cMid, 0.78)],
      [0.58, cMid],
      [0.82, cShd],
      [1.00, cDep],
    ];
    for (let i = 0; i <= CLOUD_N; i++) {
      const u = i / CLOUD_N;
      let s = 0;
      while (s < cStops.length - 2 && u > cStops[s + 1][0]) s++;
      const [u0, sc0] = cStops[s], [u1, sc1] = cStops[s + 1];
      const k = smoothstep((u - u0) / Math.max(1e-5, u1 - u0));
      cloudLut[i * 3] = sc0[0] + (sc1[0] - sc0[0]) * k;
      cloudLut[i * 3 + 1] = sc0[1] + (sc1[1] - sc0[1]) * k;
      cloudLut[i * 3 + 2] = sc0[2] + (sc1[2] - sc0[2]) * k;
    }

    // Overcast ceiling: a scalloped deck that descends from the top of the
    // sky as cover grows past 0.70. Flat cel-shaded strata and a crisp dark
    // rim along the wavy lower edge (no dithering, no dotted reveal).
    if (cover > 0.70) {
      const kDeck = clamp01((cover - 0.70) / 0.24);
      const S = this.S;
      for (let x = 0; x < W; x++) {
        const ux = x / S;
        const wave = 0.55 * Math.sin(ux * 0.050 + 1.1) + 0.30 * Math.sin(ux * 0.115 + 2.7)
          + 0.15 * Math.sin(ux * 0.200 + 0.4);
        const edge = -3 * S + kDeck * (HOR + 10 * S) + wave * (2.5 + 7.0 * kDeck) * S;
        const yEnd = Math.min(HOR - 1, Math.floor(edge));
        if (yEnd < 0) continue;
        // The dark underside rim scales with the deck thickness so a thin
        // ceiling sliver near cover 0.70 stays light instead of a dark bar.
        const rimH = Math.min((2.0 + 3.5 * kDeck) * S, Math.max(0, edge) * 0.30);
        const wob = 0.035 * Math.sin(ux * 0.06 + 0.8) + 0.02 * Math.sin(ux * 0.13 + 2.4);
        for (let y = 0; y <= yEnd; y++) {
          const v = y / HOR;
          let idx = v < 0.24 + wob ? 0 : v < 0.48 + wob ? 1 : v < 0.72 + wob ? 2 : 3;
          if (edge - y < rimH) idx = 3;
          this._p(x, y, ramp[idx]);
        }
      }
    }

    const sunX = sun ? sun.x : -9999;
    const rimK = sun ? clamp01((0.5 - cond.rain) / 0.2) : 0;
    const rimCol = sun && rimK > 0.02 ? mix(pal.sun_core, cTop, 0.35) : null;
    const deepK = clamp01(Math.max((cond.rain - 0.15) / 0.45, (cover - 0.72) / 0.22));
    for (let i = 0; i < n; i++) {
      const inst = this.cloudInstances[i], st = this.cloudState[i];
      const opacity = st.vis;
      if (opacity <= 0.03) continue;
      const alpha = clamp(opacity, 0, 1);
      const sp = this.cloudSprites[inst.sprite];
      const ww = sp.w, hh = sp.h;
      const x = ((st.pos % (W + ww)) + (W + ww)) % (W + ww) - ww;
      const y = inst.y;
      const cx = x + ww * 0.5;
      const sunDir = sun ? clamp((sunX - cx) / (45 * this.S), -1, 1) : 0;
      const sunBias = sun ? -0.18 * sunDir : 0;
      const nearSun = sun && Math.abs(cx - sunX) < 64 * this.S;
      const buf = this.buf;
      for (const wrap of [0, W]) {
        const xBase = Math.round(x) - wrap;
        for (let sy = 0; sy < hh; sy++) {
          const yy = y + sy;
          if (yy < 0 || yy >= HOR) continue;
          const row = sy * ww;
          for (let sx = 0; sx < ww; sx++) {
            const idx = row + sx;
            if (!sp.mask[idx]) continue;
            const bx = xBase + sx;
            if (bx < 0 || bx >= W) continue;
            const sh = clamp01(sp.shade[idx] + sunBias * sp.nx[idx]);
            const shPos = clamp01(sh * (1 + 0.30 * deepK));
            const li = Math.round(shPos * CLOUD_N) * 3;
            let c0 = cloudLut[li], c1 = cloudLut[li + 1], c2 = cloudLut[li + 2];
            if (nearSun && rimCol && sp.rim[idx] && rimK > 0.02) {
              c0 += (rimCol[0] - c0) * rimK;
              c1 += (rimCol[1] - c1) * rimK;
              c2 += (rimCol[2] - c2) * rimK;
            }
            const o = (yy * W + bx) * 3;
            if (alpha >= 1) {
              buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
            } else {
              const inv = 1 - alpha;
              buf[o] = buf[o] * inv + c0 * alpha;
              buf[o + 1] = buf[o + 1] * inv + c1 * alpha;
              buf[o + 2] = buf[o + 2] * inv + c2 * alpha;
            }
          }
        }
        if (wrap === 0 && xBase >= 0 && xBase + ww <= W) break;
      }
    }
  }

  // ------------------------------------------------------------------ terrain
  _drawMountains() {
    const { pal, cond, sun, moon } = this.cur;
    const T = this.terrain, W = this.W, HOR = this.HOR, S = this.S, r0 = T.r0;
    const lightFromRight = sun ? sun.p >= 0.5 : moon ? moon.q >= 0.5 : false;
    const flatWeather = Math.min(0.75, 0.55 * cond.cloud + 0.35 * cond.rain + 0.40 * cond.fog);
    const cDeep = pal.mtn_shadow, cMid = pal.mtn_mid, cLit = pal.mtn_light;
    let cCap = pal.mtn_rim;
    if (flatWeather > 0.60) cCap = mix(cLit, cCap, 0.45);
    const hLight = pal.hill_light, hb = pal.hill_back, hf = pal.hill_front;
    const vegLit = cond.snow >= 0.35 ? cLit : mix(pal.mtn_veg, hLight, 0.38);
    const vegShd = cond.snow >= 0.35 ? cDeep : mix(pal.mtn_veg, cDeep, 0.28);
    const farLit = mix(pal.mtn_far, pal.sky_hor, 0.24);
    const farShd = mix(pal.mtn_far, pal.mtn_mid, 0.16);
    const LUT = new Float32Array(18 * 3);
    const setL = (i, c) => { LUT[i * 3] = c[0]; LUT[i * 3 + 1] = c[1]; LUT[i * 3 + 2] = c[2]; };
    setL(1, cLit); setL(2, cDeep); setL(3, cMid); setL(4, mix(cLit, cMid, 0.35)); setL(5, cCap);
    setL(6, vegLit); setL(7, vegShd); setL(8, hLight); setL(9, hf); setL(10, mix(hf, cDeep, 0.58));
    setL(11, mix(hb, hLight, 0.45)); setL(12, hb); setL(13, mix(hb, cDeep, 0.58));
    setL(16, farLit); setL(17, farShd);

    const tones = lightFromRight ? T.tonesR : T.tonesL;
    // Snow depth uses the falling snow plus the accumulation that persists
    // after the snowfall and melts slowly.
    const snowK = Math.max(cond.snow, this.cur.amb ? this.cur.amb.snowAccum * 0.85 : 0);
    const snowOn = snowK > 0.01;
    const snowF = snowK * (2 - Math.min(1, snowK));
    const hillSnow = snowK > 0.02 ? (1.4 + 2.6 * snowK) * Math.min(1, snowK / 0.12) : 0;
    const snowCol = pal.mtn_snow;
    const hazeCol = mix(cMid, pal.mtn_far, 0.28);
    // Smooth 32-bit style gradients layered over the crisp cel-shaded shapes:
    // crest light on ridges, gentle altitude tint and continuous depth shading.
    const crestCol = mix(cLit, pal.mtn_rim, 0.42);
    const farBaseCol = pal.sky_hor;
    const hTopFront = hLight;
    const hTopBack = mix(hb, hLight, 0.45);
    const hDeepFront = mix(hf, cDeep, 0.50);
    const hDeepBack = mix(hb, cDeep, 0.50);
    const buf = this.buf;
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      const rowO = y * W * 3;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        const tone = tones[idx];
        if (!tone) continue;
        let c0 = LUT[tone * 3], c1 = LUT[tone * 3 + 1], c2 = LUT[tone * 3 + 2];
        if (T.midMask[idx]) {
          const isVeg = tone >= 6;
          const altN = clamp((HOR - y) / (58 * S), 0, 1);
          const toneMix = (altN - 0.50) * 0.22;
          if (!isVeg) {
            const crest = 1 - smoothstep(clamp01(T.dyM[idx] / 2.4));
            const kc = crest * 0.40;
            c0 += (crestCol[0] - c0) * kc; c1 += (crestCol[1] - c1) * kc; c2 += (crestCol[2] - c2) * kc;
          }
          if (toneMix > 0) {
            const k = toneMix;
            c0 += (cLit[0] - c0) * k; c1 += (cLit[1] - c1) * k; c2 += (cLit[2] - c2) * k;
          } else if (toneMix < 0) {
            const k = -toneMix;
            c0 += (cDeep[0] - c0) * k; c1 += (cDeep[1] - c1) * k; c2 += (cDeep[2] - c2) * k;
          }
        } else if (T.hfMask[idx] || T.hbMask[idx]) {
          const isFront = !!T.hfMask[idx];
          const hdy = isFront ? T.dyF[idx] : T.dyB[idx];
          const topK = (1 - smoothstep(clamp01(hdy / 4.2))) * 0.34;
          const deepK2 = smoothstep(clamp01((hdy - 2.0) / 11.0)) * 0.30;
          const hTopC = isFront ? hTopFront : hTopBack;
          const hDeepC = isFront ? hDeepFront : hDeepBack;
          c0 += (hTopC[0] - c0) * topK; c1 += (hTopC[1] - c1) * topK; c2 += (hTopC[2] - c2) * topK;
          c0 += (hDeepC[0] - c0) * deepK2; c1 += (hDeepC[1] - c1) * deepK2; c2 += (hDeepC[2] - c2) * deepK2;
        } else {
          // Far range: smooth atmospheric fade toward the horizon.
          const baseK = (1 - smoothstep(clamp01(((HOR - y) / S) / 26))) * 0.30;
          c0 += (farBaseCol[0] - c0) * baseK;
          c1 += (farBaseCol[1] - c1) * baseK;
          c2 += (farBaseCol[2] - c2) * baseK;
        }
        if (snowOn) {
          if (T.midMask[idx] && T.dyM[idx] < T.snowDepth[x] * snowF) {
            c0 = snowCol[0]; c1 = snowCol[1]; c2 = snowCol[2];
          } else if (hillSnow > 0 && T.hfMask[idx] && T.dyF[idx] < hillSnow) {
            c0 = snowCol[0] * 0.92; c1 = snowCol[1] * 0.92; c2 = snowCol[2] * 0.92;
          } else if (hillSnow > 0 && T.hbMask[idx] && T.dyB[idx] < hillSnow) {
            c0 = snowCol[0] * 0.92; c1 = snowCol[1] * 0.92; c2 = snowCol[2] * 0.92;
          }
        }
        const hk = T.hazeMask[idx];
        if (hk > 0.002) {
          const invH = 1 - hk;
          c0 = c0 * invH + hazeCol[0] * hk;
          c1 = c1 * invH + hazeCol[1] * hk;
          c2 = c2 * invH + hazeCol[2] * hk;
        }
        // Anti-aliased silhouette top: fractionally blend the first row of the
        // visible layer with the pixel above (sky or the layer behind it), so
        // diagonal ridges no longer show pronounced stair-stepped sawtooth.
        let topI, topF;
        if (T.hfMask[idx]) { topI = T.hfTop[x]; topF = T.hfTopF[x]; }
        else if (T.hbMask[idx]) { topI = T.hbTop[x]; topF = T.hbTopF[x]; }
        else if (T.midMask[idx]) { topI = T.midTop[x]; topF = T.midTopF[x]; }
        else { topI = T.farTop[x]; topF = T.farTopF[x]; }
        if (y === topI && y > 0) {
          const cov = clamp(1 - (topF - topI), 0, 1);
          if (cov < 0.995) {
            const oa = ((y - 1) * W + x) * 3;
            const inv = 1 - cov;
            c0 = c0 * cov + buf[oa] * inv;
            c1 = c1 * cov + buf[oa + 1] * inv;
            c2 = c2 * cov + buf[oa + 2] * inv;
          }
        }
        const o = rowO + x * 3;
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }
  }

  // ---------------------------------------------- trees (port of morros.py)
  _treeTemplate(kind, h, seed) {
    const key = `${kind}|${h}|${seed}`;
    const cached = this.treeTemplates.get(key);
    if (cached) return cached;
    let seedNum = 1000 + h * 37 + seed * 131;
    for (let i = 0; i < kind.length; i++) seedNum += kind.charCodeAt(i) * 17;
    const r = makeRng(seedNum);
    const widthFactor = kind === "saman" || kind === "cuji" ? 1.95 : 1.60;
    const sw = Math.max(16, Math.round(h * widthFactor) + 10);
    const sh = h + 6;
    const ax = sw >> 1, ay = sh - 2;
    const trunk = new Uint8Array(sh * sw);
    const canopy = new Uint8Array(sh * sw);
    const clusters = [];
    let trunkFrac;
    if (kind === "saman") {
      for (let i = 0; i < 7; i++) {
        const u = i / 6;
        const dx = (u * 2 - 1) * h * 0.56 + (r() * 2 - 1) * 0.04 * h;
        const dy = -h * (0.64 + 0.12 * Math.sin(u * Math.PI)) + (r() * 2 - 1) * 0.03 * h;
        clusters.push([dx, dy, h * (0.18 + r() * 0.07), h * (0.11 + r() * 0.04)]);
      }
      clusters.push([-h * 0.24, -h * 0.80, h * 0.22, h * 0.14]);
      clusters.push([h * 0.22, -h * 0.79, h * 0.22, h * 0.14]);
      clusters.push([0.0, -h * 0.86, h * 0.25, h * 0.15]);
      trunkFrac = 0.48;
    } else if (kind === "araguaney") {
      for (let i = 0; i < 6; i++) {
        const ang = -Math.PI * 0.5 + (i - 2.5) * 0.52;
        const dx = Math.cos(ang) * h * 0.30 + (r() * 2 - 1) * 0.04 * h;
        const dy = Math.sin(ang) * h * 0.36 - h * 0.56 + (r() * 2 - 1) * 0.03 * h;
        clusters.push([dx, dy, h * (0.17 + r() * 0.05), h * (0.15 + r() * 0.05)]);
      }
      clusters.push([0.0, -h * 0.78, h * 0.24, h * 0.19]);
      trunkFrac = 0.45;
    } else if (kind === "cuji") {
      for (let i = 0; i < 6; i++) {
        const u = i / 5;
        const dx = (u * 2 - 1) * h * 0.50;
        const dy = -h * (0.66 + 0.05 * Math.sin(u * Math.PI));
        clusters.push([dx, dy, h * 0.20, h * 0.10]);
      }
      clusters.push([0.0, -h * 0.76, h * 0.24, h * 0.11]);
      trunkFrac = 0.42;
    } else { // ceiba
      clusters.push([-h * 0.48, -h * 0.74, h * 0.20, h * 0.11]);
      clusters.push([h * 0.48, -h * 0.74, h * 0.20, h * 0.11]);
      clusters.push([-h * 0.24, -h * 0.83, h * 0.23, h * 0.13]);
      clusters.push([h * 0.24, -h * 0.83, h * 0.23, h * 0.13]);
      clusters.push([0.0, -h * 0.90, h * 0.25, h * 0.13]);
      trunkFrac = 0.60;
    }

    const lean = h >= 18 ? Math.floor(r() * 3) - 1 : 0;
    const trunkTop = ay - Math.max(3, Math.round(h * trunkFrac));
    const tHalf = Math.max(0, Math.round(h / 26));
    for (let yy = Math.max(0, trunkTop); yy <= Math.min(sh - 1, ay); yy++) {
      const frac = (yy - trunkTop) / Math.max(1, ay - trunkTop);
      const halfw = frac > 0.22 ? tHalf : Math.max(0, tHalf - 1);
      const off = Math.round(lean * (1 - frac));
      for (let xx = ax + off - halfw; xx <= ax + off; xx++) {
        if (xx >= 0 && xx < sw) trunk[yy * sw + xx] = (xx === ax + off - halfw && halfw > 0) ? 2 : 1;
      }
    }
    const lineTrunk = (x0, y0, x1, y1) => {
      x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (let guard = 0; guard < 300; guard++) {
        if (x0 >= 0 && x0 < sw && y0 >= 0 && y0 < sh) trunk[y0 * sw + x0] = 1;
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    };
    for (let i = 0; i < Math.min(4, clusters.length); i++) {
      const [dx, dy] = clusters[i];
      lineTrunk(ax + lean, trunkTop, ax + dx * 0.65, ay + dy * 0.78);
    }

    const filled = new Uint8Array(sh * sw);
    const bestZ = new Float32Array(sh * sw).fill(-1);
    const bestNy = new Float32Array(sh * sw);
    for (const [dx, dy, rxx, ryy] of clusters) {
      const cx = ax + dx, cy = ay + dy;
      const rx = Math.max(1.5, rxx), ry = Math.max(1.5, ryy);
      const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(sw - 1, Math.ceil(cx + rx));
      const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(sh - 1, Math.ceil(cy + ry));
      for (let y = y0; y <= y1; y++) {
        const py = (y - cy) / ry;
        for (let x = x0; x <= x1; x++) {
          const px = (x - cx) / rx;
          const d2 = px * px + py * py;
          if (d2 <= 1) {
            const idx = y * sw + x;
            const pz = Math.sqrt(Math.max(0, 1 - d2)) * Math.min(rx, ry);
            if (pz > bestZ[idx]) {
              bestZ[idx] = pz;
              bestNy[idx] = -py;
            }
            filled[idx] = 1;
          }
        }
      }
    }
    let ymin = sh, ymax = -1;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) if (filled[y * sw + x]) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
    }
    const snow = new Uint8Array(sh * sw);
    if (ymax >= 0) {
      for (let y = 0; y < sh; y++) {
        const relY = clamp01((y - ymin) / Math.max(1, ymax - ymin));
        for (let x = 0; x < sw; x++) {
          const idx = y * sw + x;
          if (!filled[idx]) continue;
          const val = 0.54 * (bestNy[idx] * 0.65 + 0.35) + 0.46 * (1 - relY);
          let code = 3;
          if (val >= 0.60) code = 5;
          else if (val >= 0.32) code = 4;
          const topEdge = y === 0 || !filled[(y - 1) * sw + x];
          if (topEdge) {
            if (val > 0.50) code = 6;
            snow[idx] = 1;
            if (y + 1 < sh && filled[(y + 1) * sw + x]) snow[(y + 1) * sw + x] = 1;
          }
          canopy[idx] = code;
        }
      }
    }
    // Sub-pixel coverage on canopy boundary pixels: softens sawtooth leaf
    // silhouettes against the sky/behind trees (interior stays crisp).
    const canopyA = new Float32Array(sh * sw);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const idx = y * sw + x;
        if (!filled[idx]) continue;
        let inside = 0;
        for (let sy2 = 0; sy2 < 2; sy2++) {
          for (let sx2 = 0; sx2 < 2; sx2++) {
            const pxp = x + 0.25 + sx2 * 0.5, pyp = y + 0.25 + sy2 * 0.5;
            let hit = false;
            for (const [dxc, dyc, rxx, ryy] of clusters) {
              const rx = Math.max(1.5, rxx), ry = Math.max(1.5, ryy);
              const ex = (pxp - (ax + dxc)) / rx, ey = (pyp - (ay + dyc)) / ry;
              if (ex * ex + ey * ey <= 1) { hit = true; break; }
            }
            if (hit) inside++;
          }
        }
        canopyA[idx] = inside / 4;
      }
    }
    const tmpl = { kind, trunk, canopy, canopyA, snow, sw, sh, ax, ay };
    this.treeTemplates.set(key, tmpl);
    return tmpl;
  }

  _stampTree(tr, sunRight, t) {
    const { pal, cond } = this.cur;
    const S = this.S, w = this.W, H = this.H;
    const kind = tr.kind || "saman";
    const tmpl = this._treeTemplate(kind, Math.round(tr.h), tr.seed || 0);
    const { sw, sh, ax, ay } = tmpl;
    const ox = Math.round(tr.x) - ax;
    const oy = Math.round(tr.base) - ay;
    const gust = this.cur.amb ? this.cur.amb.windBoost : 0;
    const windEff = tr.amp * (0.45 + 1.55 * Math.min(1, cond.wind + gust));
    const maxSw = Math.max(2, this.px(2));
    const dxSway = Math.max(-maxSw, Math.min(maxSw, Math.round(Math.sin(t * 1.15 + tr.phase) * windEff * 0.7 * S)));
    const month = pseudoParts(this.cur.now).month;
    const aragFull = kind === "araguaney" && (month === 3 || month === 4);
    const aragPart = kind === "araguaney" && (month === 2 || month === 5);
    let dark, midC, light, rimC;
    if (aragFull) {
      const gold = pal.sun_body, warm = pal.house_window_lit, bark = pal.house_trim;
      dark = lin3(bark, 0.48, gold, 0.32, pal.band, 0.20);
      midC = lin3(gold, 0.65, warm, 0.20, bark, 0.15);
      light = lin2(gold, 0.80, warm, 0.20);
      rimC = lin2(pal.sun_core, 0.45, gold, 0.55);
    } else if (aragPart) {
      dark = pal.tree_dark;
      midC = lin2(pal.tree_mid, 0.62, pal.sun_body, 0.38);
      light = lin2(pal.sun_body, 0.65, pal.tree_light, 0.35);
      rimC = lin2(pal.sun_body, 0.85, pal.sun_core, 0.15);
    } else {
      dark = pal.tree_dark;
      midC = pal.tree_mid;
      light = pal.tree_light;
      rimC = pal.tree_rim;
    }
    const trunkD = lin2(pal.house_trim, 0.50, pal.tree_dark, 0.50);
    const trunkL = lin2(pal.house_trim, 0.72, pal.tree_mid, 0.28);
    const snowC = mul(pal.mtn_snow, 0.94);
    const snowK = Math.max(cond.snow, this.cur.amb ? this.cur.amb.snowAccum * 0.85 : 0);
    const showSnow = snowK > 0.30;
    const lut = [null, trunkD, trunkL, dark, midC, light, rimC];
    const blit = (codes, shiftX, overrideColor, alphaMap) => {
      const x0 = ox + shiftX;
      for (let sy = 0; sy < sh; sy++) {
        const yy = oy + sy;
        if (yy < 0 || yy >= H) continue;
        for (let sx = 0; sx < sw; sx++) {
          const code = codes[sy * sw + sx];
          if (!code) continue;
          const xx = x0 + sx;
          if (xx < 0 || xx >= w) continue;
          const c = overrideColor || lut[code];
          const a = alphaMap ? alphaMap[sy * sw + sx] : 1;
          if (a <= 0.02) continue;
          if (a >= 0.995) this._p(xx, yy, c);
          else this._blendPx(xx, yy, c, a);
        }
      }
    };
    blit(tmpl.trunk, 0);
    blit(tmpl.canopy, dxSway, null, tmpl.canopyA);
    if (showSnow) blit(tmpl.snow, dxSway, snowC, tmpl.canopyA);
    void sunRight;
  }

  _drawPalm(pm, silhouette, t, cond) {
    const { pal } = this.cur;
    const S = this.S, W = this.W, H = this.H;
    const bx = Math.round(pm.x), by = Math.round(pm.base), h = Math.round(pm.h);
    const gust = this.cur.amb ? this.cur.amb.windBoost : 0;
    const windEff = pm.amp * (0.45 + 1.55 * Math.min(1, cond.wind + gust));
    const sway = Math.sin(t * 1.3 + pm.phase) * windEff * 1.4 * S;
    const trunkC = silhouette ? pal.band : lin2(pal.house_trim, 0.55, pal.tree_dark, 0.45);
    const frondDk = silhouette ? pal.band : pal.tree_dark;
    const frondHi = silhouette ? pal.band : pal.tree_light;
    let topX = bx, topY = by - h;
    for (let dy = 0; dy < h; dy++) {
      const u = dy / Math.max(1, h - 1);
      const xx = Math.round(bx + (pm.lean + sway) * Math.pow(u, 1.35));
      const yy = by - dy;
      if (yy >= 0 && yy < H) {
        if (xx >= 0 && xx < W) this._p(xx, yy, trunkC);
        if (u < 0.28 && xx + 1 >= 0 && xx + 1 < W) this._p(xx + 1, yy, trunkC);
      }
      if (dy === h - 1) { topX = xx; topY = yy; }
    }
    const frondLen = Math.max(6, Math.round(h * 0.36));
    const angles = [-2.70, -2.15, -1.58, -1.02, -0.45, 0.12];
    for (let idx = 0; idx < angles.length; idx++) {
      const ang = angles[idx] + (sway / Math.max(1, S)) * 0.04;
      const col = (idx >= 1 && idx <= 3 && !silhouette) ? frondHi : frondDk;
      let pxPrev = topX, pyPrev = topY;
      for (let step = 1; step <= frondLen; step++) {
        const us = step / frondLen;
        const fx = Math.round(topX + Math.cos(ang) * step);
        const fy = Math.round(topY + Math.sin(ang) * step * 0.65 + (2.5 * S) * us * us);
        this._line(pxPrev, pyPrev, fx, fy, col);
        pxPrev = fx; pyPrev = fy;
      }
    }
  }

  // ---------------------------------------------------- shore, cabin & trees
  _drawShoreCabinTrees() {
    const { pal, cond, sun, nightW, t } = this.cur;
    const S = this.S, W = this.W, HOR = this.HOR, T = this.terrain;
    const px = this.px;
    const X = (v) => Math.round(this.tx(v));
    const sunRight = !!(sun && sun.p > 0.52);

    // 1. Left far grove in 3 solid tones + 2 distant palms
    const farDark = lin2(pal.tree_dark, 0.52, pal.mtn_shadow, 0.48);
    const farMid = lin2(pal.tree_mid, 0.62, pal.mtn_mid, 0.38);
    const farHi = lin2(pal.tree_light, 0.48, pal.mtn_mid, 0.52);
    for (let x = 0; x < W; x++) {
      const th = T.farTreelineH[x];
      if (th <= 0.01) continue;
      const maxDy = Math.min(HOR, Math.ceil(th));
      for (let dy = 0; dy < maxDy; dy++) {
        const yy = HOR - 1 - dy;
        if (yy < 0 || yy >= HOR) continue;
        const cov = clamp(th - dy, 0, 1);
        if (cov <= 0.01) continue;
        let col;
        if (dy >= th - Math.max(1, px(1)) && Math.floor(x / Math.max(1, px(1))) % 3 !== 0) col = farHi;
        else if (dy >= th - Math.max(2, px(2.5))) col = farMid;
        else col = farDark;
        if (cov >= 0.995) this._p(x, yy, col);
        else this._blendPx(x, yy, col, cov);
      }
    }
    for (const [pX, pH] of T.farPalms) {
      for (let dy = 0; dy < pH; dy++) {
        const yy = HOR - 1 - dy;
        const leanX = pX + (dy > (pH >> 1) ? 1 : 0);
        if (yy >= 0) this._p(leanX, yy, farDark);
      }
      const cy = HOR - 1 - pH;
      const fr = Math.max(2, px(2.5));
      for (let step = 1; step <= fr; step++) {
        this._p(pX + 1 - step, cy + (step >> 1), farMid);
        this._p(pX + 1 + step, cy + (step >> 1), farMid);
        this._p(pX + 1 - step, cy - 1 + (step >> 1), farDark);
        this._p(pX + 1 + step, cy - 1 + (step >> 1), farDark);
      }
    }

    // 2. Thin shorelines at the horizon (left grove reaches the screen edge
    // in landscape, so its dark shoreline starts at x = 0)
    this._rect(0, HOR - 1, X(43) - 1, HOR - 1, pal.tree_dark);
    this._rect(X(128), HOR - 1, W - 1, HOR, pal.tree_dark);

    // 3. Trees behind the cabin
    for (const tr of this.backTrees) this._stampTree(tr, sunRight, t);

    // 4. Right-shore Venezuelan grove (saman, ceiba, cuji, palms and 1 araguaney)
    for (const tr of [...this.midTrees].sort((a, b) => b.h - a.h)) this._stampTree(tr, sunRight, t);
    for (const pm of this.midPalms) this._drawPalm(pm, false, t, cond);
    for (const b of this.shoreBushes) {
      for (let dy = 0; dy < b.bw; dy++) {
        const hw = Math.max(1, Math.round((b.bw - dy) * 1.15));
        const yy = b.base - dy;
        for (let dx = -hw; dx <= hw; dx++) {
          const xx = b.x + dx;
          if (xx < 0 || xx >= W || yy < 0 || yy >= HOR) continue;
          const col = dy >= b.bw - Math.max(1, px(1.1)) ? pal.tree_light : dy >= b.bw / 2 ? pal.tree_mid : pal.tree_dark;
          this._p(xx, yy, col);
        }
      }
    }

    // 5. Detailed 32-bit style cabin sitting at y = HOR - 1
    const yb = HOR - 1;
    const amb = this.cur.amb;
    const snowF = Math.max(cond.snow, amb ? amb.snowAccum * 0.85 : 0);
    const hasSnow = snowF > 0.35;
    const sunOnRight = !!(sun && sun.p > 0.58);
    const gableCol = sunOnRight ? pal.house_side : pal.house_lit;
    const sideCol = sunOnRight ? mul(pal.house_lit, 0.94) : pal.house_side;
    const trimC = pal.house_trim;
    const roofC = pal.house_roof, roofHi = pal.house_roof_hi;
    const roofShd = mul(roofC, 0.80);
    const roofDk = mul(roofC, 0.58);
    const trimHi = lin2(trimC, 0.68, pal.sky_hor, 0.32);
    const trimDk = mul(trimC, 0.68);
    const gableShd = mul(gableCol, 0.84);
    const gableDk = mul(gableCol, 0.72);
    const sideShd = mul(sideCol, 0.84);
    const sideDk = mul(sideCol, 0.70);
    const shutterC = lin2(pal.house_roof, 0.48, pal.tree_mid, 0.52);
    const shutterHi = lin2(shutterC, 0.62, pal.sky_hor, 0.38);
    const shutterDk = mul(shutterC, 0.70);
    const stoneA = lin2(trimC, 0.66, pal.mtn_mid, 0.34);
    const stoneB = mul(stoneA, 0.80);
    const stoneHi = lin2(stoneA, 0.62, pal.sky_hor, 0.38);
    const brick = lin2(trimC, 0.58, pal.house_lit, 0.42);
    const brickHi = lin2(brick, 0.68, pal.sky_hor, 0.32);
    const brickDk = mul(brick, 0.72);
    const doorC = lin2(trimC, 0.62, pal.dock_top, 0.38);
    const doorHi = lin2(doorC, 0.66, pal.sky_hor, 0.34);
    const doorDk = mul(doorC, 0.70);
    const litWindows = nightW > 0.22 || cond.rain > 0.25 || cond.cloud > 0.78 || (sun && sun.elev < 0.22);
    const wPane = litWindows ? pal.house_window_lit : pal.house_window_dark;
    const wPaneHi = litWindows
      ? lin2(pal.house_window_lit, 0.70, pal.sun_core, 0.30)
      : lin2(pal.house_window_dark, 0.70, pal.sky_low, 0.30);
    const wFrame = litWindows
      ? lin2(pal.house_window_lit, 0.42, trimC, 0.58)
      : lin2(trimC, 0.82, pal.band, 0.18);
    const wFrameHi = lin2(wFrame, 0.60, pal.sky_hor, 0.40);
    const snowC = pal.mtn_snow;
    const snowShd = lin2(pal.mtn_snow, 0.70, pal.sky_low, 0.30);

    const gx0 = X(131), gx1 = X(143);
    const gcx = (gx0 + gx1) >> 1;
    const sx0 = gx1 + 1, sx1 = X(157);
    const wallH = Math.max(7, px(9.0));
    const gableH = Math.max(6, px(7.0));
    const wallTop = yb - wallH;
    const peakY = wallTop - gableH;
    const ovX = Math.max(1, px(1.3));
    const ovY = Math.max(1, px(0.9));
    const roofRows = gableH + ovY;
    const roofLen = Math.max(2, sx1 - gx1);
    const sideTop = wallTop + ovY;
    const halfSpan = Math.max(2, Math.floor((gx1 - gx0) / 2));
    const foundH = Math.max(2, px(1.15));
    const trimW = Math.max(1, px(0.7));
    const plankH = Math.max(2, px(1.40));
    const buf = this.buf;

    // --- Walls: clapboard siding + subtle vertical shade ---
    for (let y = peakY; y <= yb; y++) {
      let left, right, base0, base1, base2;
      if (y < wallTop) {
        const t = (y - peakY) / Math.max(1, wallTop - peakY);
        const hw = Math.round(((gx1 - gx0) * 0.5) * t);
        left = gcx - hw; right = gcx + hw;
        base0 = gableCol[0]; base1 = gableCol[1]; base2 = gableCol[2];
      } else {
        left = gx0; right = gx1;
        const tg = clamp01((y - wallTop) / Math.max(1, wallH));
        const k = 0.17 * tg;
        base0 = gableCol[0] * (1 - k) + gableShd[0] * k;
        base1 = gableCol[1] * (1 - k) + gableShd[1] * k;
        base2 = gableCol[2] * (1 - k) + gableShd[2] * k;
      }
      const plankLine = y > peakY && ((y - peakY) % plankH === 0);
      for (let x = Math.max(0, left); x <= Math.min(W - 1, right); x++) {
        let c0 = base0, c1 = base1, c2 = base2;
        if (plankLine) { c0 *= 0.87; c1 *= 0.87; c2 *= 0.87; }
        if (x === left || x === right) { c0 *= 0.90; c1 *= 0.90; c2 *= 0.90; }
        const o = (y * W + x) * 3;
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }
    for (let y = wallTop; y <= yb; y++) {
      const tg = clamp01((y - wallTop) / Math.max(1, wallH));
      const k = 0.17 * tg;
      const b0 = sideCol[0] * (1 - k) + sideShd[0] * k;
      const b1 = sideCol[1] * (1 - k) + sideShd[1] * k;
      const b2 = sideCol[2] * (1 - k) + sideShd[2] * k;
      const plankLine = (y - wallTop) % plankH === 0;
      for (let x = Math.max(0, sx0); x <= Math.min(W - 1, sx1); x++) {
        let c0 = b0, c1 = b1, c2 = b2;
        if (plankLine) { c0 *= 0.86; c1 *= 0.86; c2 *= 0.86; }
        const o = (y * W + x) * 3;
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }
    // Under-eave shadow on the side wall
    const eaveSh = Math.max(1, px(0.85));
    for (let k = 0; k < eaveSh; k++) {
      const yy = sideTop + k;
      if (yy > yb) break;
      const col = k === 0 ? sideDk : sideShd;
      for (let x = sx0; x <= sx1; x++) this._p(x, yy, col);
    }
    // Corner boards
    for (let y = wallTop; y <= yb; y++) {
      for (let k = 0; k < trimW; k++) {
        this._p(gx0 + k, y, k === trimW - 1 ? trimHi : trimC);
        this._p(gx1 - k, y, k === trimW - 1 ? trimHi : trimC);
        this._p(sx1 - k, y, k === 0 ? trimDk : trimC);
      }
    }
    // Stone foundation plinth across both walls
    const blockW = Math.max(2, px(1.25));
    for (let x = gx0; x <= sx1; x++) {
      const bidx = Math.floor((x - gx0) / blockW);
      for (let k = 0; k < foundH; k++) {
        const yy = yb - foundH + 1 + k;
        let col;
        if (k === 0) col = stoneHi;
        else if (k === foundH - 1) col = trimDk;
        else if (x % blockW === 0) col = trimDk;
        else col = (bidx & 1) ? stoneA : stoneB;
        this._p(x, yy, col);
      }
    }

    // --- Window helper: frame, 2x2 panes, glints, louvered shutters, sill ---
    const fw = Math.max(1, Math.round(0.55 * S));
    const drawWindow = (cx, y0, y1, hw, shutW) => {
      if (y1 - y0 < 3) return;
      const L = cx - hw - fw, R = cx + hw + fw;
      this._rect(L, y0, R, y1, wFrame);
      this._rect(L + fw, y0 + fw, R - fw, y1 - fw, wPane);
      // Center mullions (2 px wide when there is room)
      const mullW = (R - L >= 9) ? 2 : 1;
      this._rect(cx, y0 + fw, cx + mullW - 1, y1 - fw, wFrame);
      const midY = (y0 + y1) >> 1;
      this._rect(L + fw, midY, R - fw, midY + (y1 - y0 >= 8 ? 1 : 0), wFrame);
      // Frame highlight / underside
      for (let x = L; x <= R; x++) {
        this._p(x, y0, wFrameHi);
        this._p(x, y1, trimDk);
      }
      for (let y = y0; y <= y1; y++) this._p(L, y, wFrameHi);
      for (let y = y0; y <= y1; y++) this._p(R, y, trimC);
      // Glass glints (top-left pane)
      this._p(L + fw + 1, y0 + fw + 1, wPaneHi);
      if (y1 - y0 >= 7) this._p(L + fw + 2, y0 + fw + 1, wPaneHi);
      if (y1 - y0 >= 9) this._p(L + fw + 1, y0 + fw + 2, wPaneHi);
      // Louvered shutters
      if (shutW > 0) {
        for (const side of [-1, 1]) {
          const sL = side < 0 ? L - shutW : R + 1;
          const sR = side < 0 ? L - 1 : R + shutW;
          this._rect(sL, y0, sR, y1, shutterC);
          for (let y = y0; y <= y1; y++) {
            if ((y - y0) % 2 === 0) for (let x = sL; x <= sR; x++) this._p(x, y, shutterDk);
            this._p(side < 0 ? sR : sL, y, shutterHi);
            this._p(side < 0 ? sL : sR, y, trimDk);
          }
          const hx = sL + (shutW >> 1);
          this._p(hx, y0 + 1, trimHi);
          if (y1 - y0 >= 6) this._p(hx, y1 - 1, trimHi);
        }
      }
      // Sill ledge
      this._rect(L - 1, y1 + 1, R + 1, y1 + 1, trimHi);
      this._rect(L - 1, y1 + 2, R + 1, y1 + 2, trimDk);
    };

    // Attic window under the gable peak
    const aw = Math.max(1, Math.round(0.75 * S));
    const ay0 = peakY + Math.round(gableH * 0.30);
    const ay1 = ay0 + Math.max(2, Math.round(1.7 * S));
    this._rect(gcx - aw - 1, ay0, gcx + aw + 1, ay1, wFrame);
    this._rect(gcx - aw, ay0 + 1, gcx + aw, ay1 - 1, wPane);
    this._rect(gcx, ay0 + 1, gcx, ay1 - 1, wFrame);
    this._p(gcx - aw + 1, ay0 + 2, wPaneHi);
    this._p(gcx - aw - 1, ay0, wFrameHi);
    this._p(gcx + aw + 1, ay0, wFrameHi);

    // Main front gable window
    const frontHw = Math.max(2, Math.round(1.55 * S));
    const frontShut = Math.max(2, Math.round(0.9 * S));
    const fy0 = wallTop + Math.max(2, Math.round(2.55 * S));
    const fy1 = yb - foundH - Math.max(2, Math.round(1.9 * S));
    drawWindow(gcx, fy0, fy1, frontHw, frontShut);

    // Side door with frame, panels and knob
    const dw = Math.max(4, Math.round(2.7 * S));
    const dh = Math.max(6, Math.round(5.8 * S));
    const dx0 = sx0 + Math.max(1, Math.round(0.9 * S));
    const dx1 = Math.min(sx1 - trimW - 2, dx0 + dw - 1);
    const doorBot = yb - foundH;
    const doorTop = Math.max(sideTop + Math.max(2, Math.round(1.2 * S)), doorBot - dh + 1);
    this._rect(dx0 - 1, doorTop - 1, dx1 + 1, doorBot, trimC);
    for (let y = doorTop - 1; y <= doorBot; y++) this._p(dx0 - 1, y, trimHi);
    this._rect(dx0, doorTop, dx1, doorBot, doorC);
    // Panel insets
    const pm = Math.max(1, Math.round(0.5 * S));
    if (dx1 - dx0 >= 3) {
      const pyMid = (doorTop + doorBot) >> 1;
      this._rect(dx0 + pm, doorTop + pm, dx1 - pm, pyMid - 1, doorDk);
      this._rect(dx0 + pm + 1, doorTop + pm + 1, dx1 - pm - 1, pyMid - 2, doorC);
      this._rect(dx0 + pm, pyMid + 1, dx1 - pm, doorBot - pm, doorDk);
      this._rect(dx0 + pm + 1, pyMid + 2, dx1 - pm - 1, doorBot - pm - 1, doorC);
    }
    this._p(dx1 - 1, (doorTop + doorBot) >> 1, pal.sun_core);
    this._p(dx1 - 1, ((doorTop + doorBot) >> 1) + 1, trimDk);
    // Stone step at the door
    this._rect(dx0 - 1, yb - Math.max(1, foundH >> 1), dx1 + 1, yb, stoneHi);
    this._rect(dx0 - 1, yb, dx1 + 1, yb, stoneA);

    // Side window right of the door
    const sideWinL = dx1 + Math.max(2, Math.round(1.1 * S));
    const sideWinR = sx1 - trimW - Math.max(1, Math.round(0.5 * S));
    if (sideWinR - sideWinL >= 6) {
      const scx = (sideWinL + sideWinR) >> 1;
      const sHw = Math.max(1, Math.round(1.0 * S));
      const sShut = Math.max(2, Math.round(0.7 * S));
      const sy0 = wallTop + Math.max(2, Math.round(2.3 * S));
      const sy1 = yb - foundH - Math.max(2, Math.round(1.5 * S));
      drawWindow(scx, sy0, sy1, sHw, sShut);
    }

    // --- Roof: shingled side slope with smooth ridge-to-eave gradient ---
    const shingleH = Math.max(2, px(1.15));
    const shingleW = Math.max(4, px(1.85));
    const snowRows = hasSnow ? Math.max(2, Math.round(roofRows * (0.22 + 0.25 * snowF))) : 0;
    for (let dy = 0; dy <= roofRows; dy++) {
      const yy = peakY + dy;
      if (yy < 0 || yy >= HOR) continue;
      const frac = dy / Math.max(1, roofRows);
      const front = gcx + Math.round(((gx1 - gcx) + ovX) * frac);
      const xEnd = Math.min(W - 1, front + roofLen);
      const course = Math.floor(dy / shingleH);
      const inRow = dy % shingleH;
      const rowK = smoothstep(clamp01(frac));
      const eaveK = clamp01((frac - 0.70) / 0.30);
      for (let xx = Math.max(0, front); xx <= xEnd; xx++) {
        let c0, c1, c2;
        if (hasSnow && dy <= snowRows) {
          const sk = dy >= snowRows - 1 ? 1 : 0;
          c0 = sk ? snowShd[0] : snowC[0];
          c1 = sk ? snowShd[1] : snowC[1];
          c2 = sk ? snowShd[2] : snowC[2];
        } else {
          const k = rowK * 0.88;
          c0 = roofHi[0] + (roofC[0] - roofHi[0]) * k;
          c1 = roofHi[1] + (roofC[1] - roofHi[1]) * k;
          c2 = roofHi[2] + (roofC[2] - roofHi[2]) * k;
          if (eaveK > 0) {
            c0 += (roofShd[0] - c0) * eaveK * 0.7;
            c1 += (roofShd[1] - c1) * eaveK * 0.7;
            c2 += (roofShd[2] - c2) * eaveK * 0.7;
          }
          // Shingle courses: dark lower seam + staggered tab cuts
          if (inRow === shingleH - 1) {
            c0 = roofDk[0]; c1 = roofDk[1]; c2 = roofDk[2];
          } else if (inRow === 0 && course > 0) {
            c0 = c0 * 0.84 + roofHi[0] * 0.16;
            c1 = c1 * 0.84 + roofHi[1] * 0.16;
            c2 = c2 * 0.84 + roofHi[2] * 0.16;
          }
          const shift = (course & 1) ? Math.floor(shingleW / 2) : 0;
          const dxm = ((xx - front + shift) % shingleW + shingleW) % shingleW;
          if (inRow >= shingleH - 2 && dxm === 0) {
            c0 = roofDk[0]; c1 = roofDk[1]; c2 = roofDk[2];
          }
        }
        const o = (yy * W + xx) * 3;
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }
    // Roof ridge cap (top of the side slope)
    for (let xx = gcx; xx <= Math.min(W - 1, gcx + roofLen); xx++) {
      this._p(xx, peakY, hasSnow ? snowC : roofHi);
      if (peakY + 1 < HOR) this._p(xx, peakY + 1, hasSnow ? snowShd : roofC);
    }

    // Chimney on the right roof slope (brick courses + cap slab)
    const chx0 = X(150), chx1 = X(153);
    const chyTop = peakY - Math.max(2, px(2.6));
    const chyBase = peakY + Math.round(roofRows * 0.62);
    const capOv = Math.max(1, Math.round(0.5 * S));
    this._rect(chx0, chyTop, chx1, chyBase, brick);
    const brickH = Math.max(2, px(0.95));
    for (let y = chyTop; y <= chyBase; y++) {
      const rowB = Math.floor((y - chyTop) / brickH);
      const inB = (y - chyTop) % brickH;
      for (let x = chx0; x <= chx1; x++) {
        let col = brick;
        if (inB === brickH - 1) col = brickDk;
        else if (x === chx0) col = brickHi;
        else if (x === chx1) col = brickDk;
        else {
          const joint = Math.max(2, px(1.0));
          const off = (rowB & 1) ? Math.floor(joint / 2) : 0;
          if (((x - chx0 + off) % joint) === 0) col = brickDk;
        }
        this._p(x, y, col);
      }
    }
    // Cap slab
    this._rect(chx0 - capOv, chyTop - 1, chx1 + capOv, chyTop, hasSnow ? snowC : stoneA);
    for (let x = chx0 - capOv; x <= chx1 + capOv; x++) {
      this._p(x, chyTop - 2, hasSnow ? snowC : stoneHi);
      this._p(x, chyTop, brickDk);
    }
    this._rect(chx0 + capOv, chyTop - 2, chx1 - capOv, chyTop - 2, pal.band);
    this.cabinSmoke = { x: Math.round((chx0 + chx1) / 2), y: chyTop - 2 };

    // Roof front edges: thick bargeboards along both gable slopes
    const roofEdgeTh = Math.max(2, Math.round(1.25 * S));
    for (let dy = 0; dy <= roofRows; dy++) {
      const yy = peakY + dy;
      if (yy < 0 || yy >= HOR) continue;
      const frac = dy / Math.max(1, roofRows);
      const leftEdge = gcx - Math.round(((gcx - gx0) + ovX) * frac);
      const rightEdge = gcx + Math.round(((gx1 - gcx) + ovX) * frac);
      for (let k = 0; k < roofEdgeTh; k++) {
        const lx = leftEdge - k;
        if (lx >= 0 && lx < W) {
          let col;
          if (k === 0) col = (hasSnow && dy <= snowRows) ? snowC : roofHi;
          else if (k === roofEdgeTh - 1) col = trimDk;
          else col = trimC;
          this._p(lx, yy, col);
        }
        const rx = rightEdge + k;
        if (rx >= 0 && rx < W) {
          let col;
          if (k === 0) col = (hasSnow && dy <= snowRows) ? snowC : roofHi;
          else if (k === roofEdgeTh - 1) col = trimDk;
          else col = trimC;
          this._p(rx, yy, col);
        }
      }
    }
    // Apex finial + snow crest highlight
    this._p(gcx, peakY - 1, hasSnow ? snowC : roofHi);
    if (hasSnow) {
      // Snow along the lee side of the gable roof edge
      for (let dy = 0; dy <= snowRows; dy++) {
        const yy = peakY + dy;
        const frac = dy / Math.max(1, roofRows);
        const rightEdge = gcx + Math.round(((gx1 - gcx) + ovX) * frac);
        if (yy >= 0 && yy < HOR && rightEdge < W) this._p(rightEdge + roofEdgeTh, yy, snowShd);
      }
    }

    // Christmas garland on the eaves (24/25/31 Dec and 1 Jan)
    if (amb && amb.garland) {
      const cols = [pal.house_window_lit, [240, 108, 96], pal.house_window_lit, [120, 210, 140]];
      const eaveLx = gx0 - ovX, eaveRx = gx1 + ovX, eaveY = wallTop + ovY;
      const pts = [
        [eaveLx, eaveY],
        [Math.round((eaveLx + gcx) / 2), Math.round((eaveY + peakY) / 2)],
        [gcx, peakY],
        [Math.round((eaveRx + gcx) / 2), Math.round((eaveY + peakY) / 2)],
        [eaveRx, eaveY],
      ];
      for (let i = 0; i < 4; i++) {
        pts.push([sx0 + Math.round((sx1 - sx0) * (i + 0.5) / 4), sideTop]);
      }
      for (let i = 0; i < pts.length; i++) {
        const tw = 0.68 + 0.32 * Math.pow(Math.sin(t * 2.1 + i * 1.1), 2);
        const col = cols[i % cols.length];
        this._p(pts[i][0], pts[i][1], tw > 0.78 ? col : mul(col, 0.75));
      }
    }

    // Wooden dock (x_ref = 112..131) on the shoreline
    this._rect(X(112), yb, gx0 - 1, yb, pal.dock_top);
  }

  // ------------------------------------------------------------------- water
  _drawWater() {
    const { pal, cond, sun, moon, t } = this.cur;
    const W = this.W, HOR = this.HOR, WB = this.WB, S = this.S;
    const hWater = WB - HOR;
    const rain = cond.rain;

    // 1-2. Continuous water depth gradient + clean planar mirror reflection
    const wFar = pal.water_far, wMid = pal.water_mid, wNear = pal.water_near;
    for (let dy = 0; dy < hWater; dy++) {
      const y = HOR + dy;
      const dep = dy / Math.max(1, hWater - 1);
      // Smooth depth gradient (water_far -> water_mid -> water_near): the
      // lake deepens gradually with no flat horizontal flag-like bands.
      let wc0, wc1, wc2;
      if (dep <= 0.46) {
        const k = smoothstep(dep / 0.46);
        wc0 = wFar[0] + (wMid[0] - wFar[0]) * k;
        wc1 = wFar[1] + (wMid[1] - wFar[1]) * k;
        wc2 = wFar[2] + (wMid[2] - wFar[2]) * k;
      } else {
        const k = smoothstep((dep - 0.46) / 0.54);
        wc0 = wMid[0] + (wNear[0] - wMid[0]) * k;
        wc1 = wMid[1] + (wNear[1] - wMid[1]) * k;
        wc2 = wMid[2] + (wNear[2] - wMid[2]) * k;
      }
      const srcY = clamp(HOR - 1 - Math.round(dy * 1.08), 0, HOR - 1);
      const rippleRow = (dy % Math.max(3, Math.round(3.5 * S))) === 0;
      // Reflection fades smoothly into the water gradient toward the shore.
      const fade = smoothstep(clamp((dep - 0.56) / 0.44 + 0.30 * rain, 0, 1));
      const invFade = 1 - fade;
      const slitPeriod = Math.max(4, Math.round(4.5 * S));
      const slitPhase = dy % slitPeriod === 0 && dy >= 2 * S;
      const zigAmp = 1.8 * S * (0.3 + 0.7 * dep);
      for (let x = 0; x < W; x++) {
        const zig = rippleRow ? Math.round(Math.sin((dy / S) * 0.65 - t * 2.0 + (x / S) * 0.05) * zigAmp) : 0;
        const sx = clamp(x + zig, 0, W - 1);
        const si = (srcY * W + sx) * 3;
        const slits = slitPhase && Math.sin((x / S) * 0.07 + (dy / S) * 0.5 - t * 1.6) > (0.32 - 0.35 * dep);
        const o = (y * W + x) * 3;
        if (slits) {
          this.buf[o] = wc0; this.buf[o + 1] = wc1; this.buf[o + 2] = wc2;
        } else {
          const r0 = this.buf[si] * 0.78 + wc0 * 0.22;
          const r1 = this.buf[si + 1] * 0.78 + wc1 * 0.22;
          const r2 = this.buf[si + 2] * 0.78 + wc2 * 0.22;
          this.buf[o] = r0 * invFade + wc0 * fade;
          this.buf[o + 1] = r1 * invFade + wc1 * fade;
          this.buf[o + 2] = r2 * invFade + wc2 * fade;
        }
      }
    }

    // 3. Bright 1 px horizontal horizon line (open shore only)
    const horLineCol = lin2(pal.sky_hor, 0.62, pal.water_light, 0.38);
    const X0 = this.X0;
    for (let x = 0; x < W; x++) {
      const xr = (x + 0.5) / S - X0; // classic scene coordinate
      const open = xr >= 43 && xr < 112 && !(xr >= 62 && xr < 66);
      const o = (HOR * W + x) * 3;
      if (open) {
        this.buf[o] = horLineCol[0]; this.buf[o + 1] = horLineCol[1]; this.buf[o + 2] = horLineCol[2];
      } else {
        this.buf[o] = this.buf[o] * 0.70 + pal.band[0] * 0.30;
        this.buf[o + 1] = this.buf[o + 1] * 0.70 + pal.band[1] * 0.30;
        this.buf[o + 2] = this.buf[o + 2] * 0.70 + pal.band[2] * 0.30;
      }
    }

    // 4. Bright Sun / Moon column with horizontal tongues
    let body = null;
    if (sun) {
      const sunVis = 1.0 - 1.15 * cond.cloud - 0.75 * cond.rain - 0.55 * cond.fog;
      if (sunVis > 0.08) {
        body = {
          cx: sun.x, bodyR: sun.r,
          vis: sunVis * (0.65 + 0.35 * (1.0 - sun.elev)),
          hi: pal.sun_core, mid: lin2(pal.water_light, 0.76, pal.sun_body, 0.24),
        };
      }
    } else if (moon && !moon.day) {
      const moonVis = (1.0 - 1.12 * cond.cloud - 0.75 * cond.rain - 0.55 * cond.fog) * (0.4 + 0.6 * moon.illum)
        * (1.0 - 0.45 * (this.cur.amb ? this.cur.amb.moonVeil : 0));
      if (moonVis > 0.08) {
        body = { cx: moon.x, bodyR: moon.r, vis: moonVis, hi: pal.moon_core, mid: lin2(pal.moon_core, 0.68, pal.ripple, 0.32) };
      }
    }
    if (body) {
      const bandThick = Math.max(1, Math.round(1.4 * S));
      const endRow = hWater - Math.round(3 * S);
      for (let dRow = 1; dRow < endRow; dRow++) {
        const u = dRow / hWater;
        const dRef = dRow / S;
        const waveS = Math.sin(dRef * 1.25 - t * 2.3 + 0.6 * Math.sin(dRef * 0.35 + t));
        if (waveS < -0.56) continue;
        const wob = Math.sin(dRef * 0.55 - t * 1.5) * (0.6 + 1.8 * u) * S;
        const baseHw = body.bodyR * 0.65 * (1.0 - 0.45 * u) + (2.0 + 9.0 * Math.pow(u, 0.85)) * S;
        const halfW = baseHw * Math.min(1.0, 0.48 + 0.62 * body.vis) * (0.76 + 0.24 * waveS);
        const rowCx = body.cx + wob;
        const y = HOR + dRow;
        const x0 = Math.max(0, Math.round(rowCx - halfW)), x1 = Math.min(W - 1, Math.round(rowCx + halfW));
        for (let x = x0; x <= x1; x++) this._p(x, y, body.mid);
        const coreHw = halfW * 0.64;
        const cx0 = Math.max(0, Math.round(rowCx - coreHw)), cx1 = Math.min(W - 1, Math.round(rowCx + coreHw));
        for (let x = cx0; x <= cx1; x++) this._p(x, y, body.hi);
        // Crisp horizontal tongues sticking out on the sides
        const bandIdx = Math.floor(dRow / bandThick);
        if (bandIdx % 3 === 0 && u < 0.78) {
          const side = bandIdx % 2 === 0 ? 1 : -1;
          const tabLen = Math.max(2, Math.round((3.0 + 4.5 * (1.0 - u)) * S));
          const tabGap = Math.max(1, Math.round(1.5 * S));
          const tx0 = Math.round(rowCx + side * (halfW + tabGap));
          const ta = Math.max(0, side > 0 ? tx0 : tx0 - tabLen);
          const tb = Math.min(W, side > 0 ? tx0 + tabLen : tx0);
          for (let x = ta; x < tb; x++) this._p(x, y, body.mid);
        }
      }
    }

    // 5. Small clean 1 px horizontal streaks on the water
    for (const rp of this.ripples) {
      const dRow = rp.y - HOR;
      if (dRow < 2 || dRow >= hWater - 2) continue;
      const st = Math.sin(t * rp.speed + rp.phase);
      if (st < 0.34) continue;
      const col = (rp.bright && st > 0.75 && cond.rain < 0.25 && cond.cloud < 0.75) ? pal.water_light : pal.ripple;
      for (let x = rp.x; x < Math.min(W, rp.x + rp.len); x++) this._p(x, rp.y, col);
    }
  }

  // ------------------------------------------- lake props: dock & rowboat
  _drawLakeProps() {
    const { pal } = this.cur;
    const HOR = this.HOR, S = this.S, W = this.W;
    const X = (v) => Math.round(this.tx(v));
    // 1. Dark dock beam and vertical pilings with broken reflection
    this._rect(X(112), HOR, X(131), HOR, pal.dock_dark);
    const pilingH = Math.max(2, this.px(2.5));
    for (const pRef of [113, 117, 121, 125, 129]) {
      const pX = X(pRef);
      this._rect(pX, HOR, pX, HOR + pilingH, pal.dock_dark);
      if (HOR + pilingH + 2 < this.WB) this._p(pX, HOR + pilingH + 2, pal.dock_dark);
    }
    // Dark shore lip under the right grove (continues across the right extension)
    this._rect(X(158), HOR, W - 1, HOR + Math.max(1, this.px(1)), pal.tree_dark);
    // 2. Conuco plot next to the cabin (persistent garden tied to the pomodoro)
    this._drawGarden();
    // 3. Single boat actor (tied, crossing, fishing or pomodoro trip) + wake
    this._drawBoatActor();
    // 4. Occasional fish jump with clean ripple rings
    this._drawFish();
  }

  _rippleRing(sx, sy, prog, ringHi, ringLo, dashed = true, scale = 1) {
    const HOR = this.HOR, WB = this.WB, S = this.S, W = this.W;
    if (!(sy > HOR && sy < WB) || prog <= 0 || prog > 1) return;
    const depScale = (0.55 + 0.78 * ((sy - HOR) / Math.max(1, WB - HOR))) * S;
    const rx = Math.max(1, Math.round((1.0 + 6.2 * prog) * depScale * scale));
    const ry = Math.max(1, Math.round((0.45 + 1.7 * prog) * depScale * scale));
    const col = prog < 0.34 ? ringHi : ringLo;
    const steps = Math.max(10, rx * 4);
    for (let k = 0; k < steps; k++) {
      if (dashed && prog > 0.38 && (k & 1)) continue;
      const ang = (2 * Math.PI * k) / steps;
      const pxR = sx + Math.round(Math.cos(ang) * rx);
      const pyR = sy + Math.round(Math.sin(ang) * ry);
      if (pxR >= 0 && pxR < W && pyR > HOR && pyR < Math.min(WB, this.terrain.waterLimitY[pxR])) {
        this._p(pxR, pyR, col);
      }
    }
  }

  _boatEase(u) {
    u = clamp(u, 0, 1);
    return u * u * (3 - 2 * u);
  }

  // Ambient voyage cycle key (date + 330 s period); a cycle is muted for the
  // rest of its window after the boat returned from an interrupted trip or
  // the pomodoro just went idle, so it cannot snap back out and loop.
  _ambientBoatKey(t) {
    const pp = pseudoParts(this.cur.now);
    const dateKey = `${pp.year}-${String(pp.month).padStart(2, "0")}-${String(pp.day).padStart(2, "0")}`;
    return `${dateKey}|${Math.floor(t / 330.0)}`;
  }

  // Deterministic boat plan (same desktop cycle: 330 s, 150 s voyage).
  // Picks one of the lake spots so it no longer always fishes in the center.
  _boatPlan(t) {
    const { cond, now } = this.cur;
    if (!lakeWeatherOk(cond)) return null;
    const pp = pseudoParts(now);
    const dateKey = `${pp.year}-${String(pp.month).padStart(2, "0")}-${String(pp.day).padStart(2, "0")}`;
    if (this._ambientMutedKey === `${dateKey}|${Math.floor(t / 330.0)}`) return null;
    const win = cycleWindow("boat_voyage", t, 330.0, 150.0, 0.84, dateKey);
    if (win.p === null) return null;
    const S = this.S, W = this.W, HOR = this.HOR, WB = this.WB;
    const rng = win.rng;
    const cyc = win.cycle;
    const modeRoll = rng();
    const spot = FISHING_SPOTS[Math.floor(rng() * FISHING_SPOTS.length)];
    const targetX = clamp(this.tx(spot.x), 8 * S, W - 8 * S);
    const limit = this.terrain.waterLimitY[clamp(Math.round(targetX), 0, W - 1)] - 8 * S;
    const targetY = clamp(HOR + spot.depth * (WB - HOR), HOR + 6 * S, Math.max(HOR + 6 * S, limit));
    const bobPhase = rng() * Math.PI * 2;
    const fishing = modeRoll < 0.68;
    if (!fishing) {
      const direction = cyc % 2 === 0 ? 1 : -1;
      const margin = 18 * S;
      const bx = direction > 0 ? -margin + (W + 2 * margin) * win.p : W + margin - (W + 2 * margin) * win.p;
      const by = HOR + (11.0 + Math.sin(t * 1.5 + cyc * 0.7) * 0.8) * S;
      return {
        mode: "crossing", x: bx, y: by, facing: direction,
        rower: true, rowing: true, oarAng: Math.sin(t * 3.2 + cyc) * 0.55,
      };
    }
    const homeX = (this.X0 + 104.5) * S, homeY = HOR + 3.0 * S;
    const f0 = 0.09, f1 = 0.91;
    const facing = targetX >= homeX ? 1 : -1;
    if (win.p < f0) {
      const u = this._boatEase(win.p / f0);
      return {
        mode: "fishing", stage: "out", facing,
        x: homeX + (targetX - homeX) * u,
        y: homeY + (targetY - homeY) * u + Math.sin(t * 2.4 + bobPhase) * 0.5 * S,
        rower: true, rowing: true, oarAng: Math.sin(t * 3.2 + cyc) * 0.55,
      };
    }
    if (win.p < f1) {
      const ft = win.p * 150.0 - f0 * 150.0;
      const bp = (ft + 1.2) % 7.5;
      const bite = bp < 1.5 ? Math.sin((Math.PI * bp) / 1.5) : 0;
      return {
        mode: "fishing", stage: "fish", facing,
        x: targetX, y: targetY + Math.sin(t * 1.35 + bobPhase) * 0.55 * S,
        rower: true, rowing: false, oarAng: 0,
        bite: Math.max(0, bite),
        anchoring: ft >= 0 && ft < 2.0, anchorProg: ft / 2.0, ft,
      };
    }
    const u = this._boatEase((win.p - f1) / (1.0 - f1));
    return {
      mode: "fishing", stage: "back", facing: -facing,
      x: targetX + (homeX - targetX) * u,
      y: targetY + (homeY - targetY) * u + Math.sin(t * 2.4 + bobPhase) * 0.5 * S,
      rower: true, rowing: true, oarAng: Math.sin(t * 3.2 + cyc) * 0.55,
    };
  }

  _drawPerson(cx, baseY, col, standing) {
    const S = this.S;
    const hw = Math.max(0, Math.round(0.6 * S));
    const headH = Math.max(1, Math.round(1.6 * S));
    if (standing) {
      const legH = Math.max(2, Math.round(2.4 * S));
      const torsoH = Math.max(3, Math.round(4.2 * S));
      this._rect(cx - hw, baseY - legH, cx - hw, baseY - 1, col);
      this._rect(cx + Math.max(1, hw), baseY - legH, cx + Math.max(1, hw), baseY - 1, col);
      const tBot = baseY - legH - 1;
      const tTop = tBot - torsoH + 1;
      this._rect(cx - hw, tTop, cx + Math.max(1, hw), tBot, col);
      const hBot = tTop - 1;
      const hTop = hBot - headH + 1;
      this._rect(cx - hw, hTop, cx + Math.max(1, hw), hBot, col);
      this._rect(cx - hw - 1, hTop, cx + Math.max(1, hw) + 1, hTop, col);
    } else {
      const torsoH = Math.max(3, Math.round(4.0 * S));
      const tBot = baseY - 1;
      const tTop = tBot - torsoH + 1;
      this._rect(cx - hw, tTop, cx + Math.max(1, hw), tBot, col);
      const hBot = tTop - 1;
      const hTop = hBot - headH + 1;
      this._rect(cx - hw, hTop, cx + Math.max(1, hw), hBot, col);
      this._rect(cx - hw - 1, hTop, cx + Math.max(1, hw) + 1, hTop, col);
    }
  }

  _drawRowboat(bx, by, facing = 1, rower = false, rowing = false, oarAng = 0, lantern = 0) {
    const { pal } = this.cur;
    const S = this.S, W = this.W, HOR = this.HOR, WB = this.WB, T = this.terrain;
    const bxi = Math.round(bx), byi = Math.round(by);
    const hullHi = pal.boat_light, hullDk = pal.boat_dark;
    const reflDk = lin2(pal.band, 0.65, hullDk, 0.35);
    const hwTop = Math.max(5, Math.round(5.6 * S));
    const hwBot = Math.max(4, Math.round(4.4 * S));
    const hullH = Math.max(1, Math.round(1.6 * S));
    // Lit gunwale + bow/stern + shaded hull
    this._rect(bxi - hwTop, byi, bxi + hwTop, byi, hullHi);
    this._p(bxi - hwTop - 1, byi - 1, hullHi);
    this._p(bxi + hwTop + 1, byi - 1, hullHi);
    this._rect(bxi - hwBot, byi + 1, bxi + hwBot, byi + hullH, hullDk);
    this._p(bxi - 1, byi - 1, hullDk);
    // Broken horizontal reflection under the keel
    for (const [idxR, dyOff, wFac] of [[0, 2, 0.80], [1, 4, 0.55], [2, 6, 0.32]]) {
      const ry = byi + hullH + Math.max(1, Math.round(dyOff * 0.65 * S));
      const rw = Math.max(1, Math.round(hwBot * wFac));
      if (bxi >= 0 && bxi < W && ry > HOR && ry < Math.min(WB, T.waterLimitY[bxi])) {
        this._rect(bxi - rw, ry, bxi + rw, ry, idxR === 0 ? reflDk : pal.water_near);
      }
    }
    // Thin water strokes at bow and stern (the dynamic wake is drawn by
    // _drawWake below the hull, along the path the boat passed)
    for (const sideS of [-1, 1]) {
      const rxW = bxi + sideS * (hwTop + 2);
      if (rxW >= 0 && rxW < W && byi + 1 < WB) this._p(rxW, byi + 1, pal.ripple);
    }
    if (rower) {
      const rcol = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
      this._drawPerson(bxi, byi, rcol, false);
      if (rowing) {
        const ox = Math.round(bxi + (facing * 2.0 + Math.cos(oarAng) * 5.0) * S);
        const oy = Math.round(byi + (-2.0 + Math.sin(oarAng) * 2.0) * S);
        const oy2 = oy + Math.max(1, Math.round(2 * S));
        this._line(bxi, byi - Math.max(2, Math.round(3 * S)), ox, oy2, hullDk);
        this._p(ox, oy2, hullHi);
      }
    }
    if (lantern > 0.05) {
      const lx = bxi + facing * hwTop;
      const ly = byi - Math.max(2, Math.round(2 * S));
      this._drawLampGlow(lx, ly, pal.house_window_lit);
    }
  }

  // Warm two-ring lamp glow (boat lantern, dock post, cabin eave shelter).
  _drawLampGlow(lx, ly, lamp) {
    const S = this.S, W = this.W, H = this.H;
    const big = S >= 1.5 ? 1 : 0;
    this._rect(lx, ly, lx + big, ly + big, lamp);
    const rad = Math.max(3, Math.round(4.0 * S));
    const inner2 = (rad * 0.58) * (rad * 0.58);
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= 1 || d2 > rad * rad) continue;
        const pyL = ly + dy, pxL = lx + dx;
        if (pxL < 0 || pxL >= W || pyL < 0 || pyL >= H) continue;
        // Two clean concentric glow rings (no dotted halo).
        const k = d2 <= inner2 ? 0.34 : 0.16;
        this._blendPx(pxL, pyL, lamp, k);
      }
    }
  }

  // Dynamic wake: reuses the rain ripple ring along the boat's path. Rings
  // open and fade where the boat passed (no fixed strokes attached to the hull).
  _drawWake(t, pose) {
    const { pal } = this.cur;
    const S = this.S, HOR = this.HOR, WB = this.WB, W = this.W, T = this.terrain;
    const rings = this._wakeRings;
    // Timeline scrub / t restart: drop the old trail instead of bridging it.
    if (this._wakeLast && t < this._wakeLast.t - 0.5) {
      rings.length = 0;
      this._wakeLast = null;
    }
    if (pose && pose.moving) {
      const prev = this._wakeLast;
      if (!prev) {
        this._wakeLast = { x: pose.x, y: pose.y, t };
      } else {
        const dx = pose.x - prev.x, dy = pose.y - prev.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 30 * S) {
          // Cycle / teleport jump: never draw a trail across the lake.
          this._wakeLast = { x: pose.x, y: pose.y, t };
        } else {
          const step = Math.max(1.4, 1.8 * S);
          let rem = dist;
          let px = prev.x, py = prev.y;
          let spawned = false;
          while (rem >= step) {
            // Rate cap: fast returns still leave separated rings (not a foam band).
            if (t - this._wakeSpawnT < 0.28) break;
            const k = step / rem;
            px += (pose.x - px) * k;
            py += (pose.y - py) * k;
            rem -= step;
            spawned = true;
            this._wakeSpawnT = t;
            const side = (this._wakeSide = -this._wakeSide);
            // Spawn just behind the stern, on the path the boat already passed.
            const wx = Math.round(px - pose.facing * 5.0 * S + side * 0.8 * S);
            const wy = Math.round(py + 1.2 * S);
            const xi = clamp(wx, 0, W - 1);
            if (wx >= 2 && wx < W - 2 && wy > HOR + 1 && wy < Math.min(WB - 1, T.waterLimitY[xi] - 1)) {
              rings.push({ x: wx, y: wy, t0: t, life: 2.6 + (side > 0 ? 0.3 : 0), scale: 0.95 });
            }
          }
          // Keep the last spawn point (not the boat) so slow rowing still
          // accumulates distance across frames until the next ring fits.
          if (spawned) this._wakeLast = { x: px, y: py, t };
          else prev.t = t;
        }
      }
    } else {
      this._wakeLast = null;
    }
    if (!rings.length) return;
    const ringHi = lin2(pal.water_light, 0.62, pal.ripple, 0.38);
    const ringLo = lin2(pal.ripple, 0.82, pal.water_mid, 0.18);
    let w = 0;
    for (let i = 0; i < rings.length; i++) {
      const rg = rings[i];
      const age = t - rg.t0;
      if (age < 0) { rings[w++] = rg; continue; }
      const prog = age / rg.life;
      if (prog >= 1) continue;
      this._rippleRing(rg.x, rg.y, prog, ringHi, ringLo, true, rg.scale);
      rings[w++] = rg;
    }
    rings.length = w;
  }

  // Pomodoro work trip: rows from the dock (or the current position) to the
  // session's spot, fishes through the middle and rows back before the end.
  _pomodoroBoatPlan(t, pomo, prevPose, homeX, homeY, S) {
    const T = this.terrain, W = this.W, HOR = this.HOR, WB = this.WB;
    const workIndex = Math.max(0, Math.floor(Number(pomo.completedWork) || 0));
    const spot = pomodoroSpot(workIndex);
    const tx = clamp(this.tx(spot.x), 8 * S, W - 8 * S);
    const limit = T.waterLimitY[clamp(Math.round(tx), 0, W - 1)] - 8 * S;
    const ty = clamp(HOR + spot.depth * (WB - HOR), HOR + 6 * S, Math.max(HOR + 6 * S, limit));
    const useOrigin = prevPose && prevPose.kind !== "moored" && prevPose.kind !== "boat"
      && (Math.abs(prevPose.x - homeX) > 4 * S || Math.abs(prevPose.y - homeY) > 3 * S);
    const startX = useOrigin ? prevPose.x : homeX;
    const startY = useOrigin ? prevPose.y : homeY;
    const u = clamp(Number(pomo.progress) || 0, 0, 1);
    const durSec = Math.max(10, Number(pomo.duration) || 1500);
    const distLogical = Math.hypot(tx - homeX, ty - homeY) / Math.max(0.001, S);
    const travelSec = clamp(8 + distLogical * 0.30, 10, 30);
    const travelFrac = clamp(travelSec / durSec, 0.04, 0.36);
    const paused = !!pomo.paused;
    const bobPhase = 1.3;
    const faceOut = tx >= startX ? 1 : -1;
    if (u < travelFrac) {
      const k = this._boatEase(u / travelFrac);
      return {
        mode: "pomodoro", stage: "out", facing: faceOut, outFacing: faceOut,
        x: startX + (tx - startX) * k,
        y: startY + (ty - startY) * k + Math.sin(t * 2.4 + bobPhase) * 0.4 * S,
        rower: true, rowing: !paused, oarAng: paused ? 0 : Math.sin(t * 3.2) * 0.55,
        waking: !paused, paused,
      };
    }
    if (u <= 1 - travelFrac) {
      const ft = (u - travelFrac) * durSec;
      const bp = (ft + 1.2) % 7.5;
      const bite = paused ? 0 : (bp < 1.5 ? Math.sin((Math.PI * bp) / 1.5) : 0);
      return {
        mode: "pomodoro", stage: "fish", facing: faceOut,
        x: tx, y: ty + (paused ? 0 : Math.sin(t * 1.35 + bobPhase) * 0.55 * S),
        rower: true, rowing: false, oarAng: 0, waking: false, paused,
        bite: Math.max(0, bite),
        anchoring: !paused && ft >= 0 && ft < 2.0, anchorProg: ft / 2.0,
      };
    }
    const k = this._boatEase((u - (1 - travelFrac)) / travelFrac);
    return {
      mode: "pomodoro", stage: "back", facing: tx >= homeX ? -1 : 1, outFacing: faceOut,
      x: tx + (homeX - tx) * k,
      y: ty + (homeY - ty) * k + Math.sin(t * 2.4 + bobPhase) * 0.4 * S,
      rower: true, rowing: !paused, oarAng: paused ? 0 : Math.sin(t * 3.2) * 0.55,
      waking: !paused, paused,
    };
  }

  _drawBoatFishing(plan, bxi, byi, facing, t, pal, S) {
    const ringHi = lin2(pal.water_light, 0.80, pal.ripple, 0.20);
    const ringLo = pal.ripple;
    if (plan.anchoring) {
      const ap = clamp(plan.anchorProg, 0.05, 0.95);
      this._rippleRing(bxi, byi + Math.max(2, Math.round(3 * S)), ap, ringHi, ringLo);
    }
    const bite = plan.paused ? 0 : (plan.bite || 0);
    const tipX = bxi + Math.round(facing * 12 * S);
    const tipY = byi - Math.round(8 * S);
    this._line(bxi + facing, byi - Math.round(4 * S), tipX, tipY, pal.boat_dark);
    const bobX = tipX + Math.round((plan.paused ? 0 : Math.sin(t * 1.3)) * 0.6 * S);
    const bobY = byi + Math.round((4 + bite * 1.4) * S);
    const lineC = lin2(pal.house_trim, 0.55, pal.band, 0.45);
    this._line(tipX, tipY, bobX, bobY - 1, lineC);
    this._p(bobX, bobY, pal.house_window_lit);
    this._p(bobX, bobY + 1, [235, 96, 84]);
    if (bite > 0.18) {
      this._rippleRing(bobX, bobY + 2, Math.min(0.9, bite * 0.9), ringHi, ringLo);
      if (bite > 0.78) {
        const fc = lin2(pal.cloud_top, 0.55, pal.boat_light, 0.45);
        for (const [dx, dy] of [[-2, -2], [-1, -3], [0, -2]]) this._p(bobX + dx, bobY + dy, fc);
      }
    }
  }

  _drawBoatActor() {
    const { pal, sun, t, now, pomo, cond } = this.cur;
    const S = this.S, HOR = this.HOR;
    const homeX = this.tx(104.5), homeY = HOR + 3.0 * S;
    const hour = pseudoParts(now).hour;
    const lantern = (!sun || sun.elev < 0.16 || hour >= 19 || hour <= 6) ? 1 : 0;
    const activity = pomodoroActivity(pomo, cond);
    const prevPose = this._boatPose;
    // Only a pomodoro boat trip can be interrupted and rowed back home.
    // Ambient voyages handle their own return; treating an ambient away pose
    // as "interrupted" used to trigger the row-back again right after it
    // finished, producing an endless back-and-forth loop.
    const pomoTripAway = (p) => !!p && p.kind === "boat"
      && (Math.abs(p.x - homeX) > 4 * S || Math.abs(p.y - homeY) > 3 * S);
    // Going from an active scene activity to idle: keep the boat moored and
    // mute the ambient voyage for the rest of its current cycle so it does
    // not suddenly snap out mid-voyage.
    if (!activity && this._lastActivity) this._ambientMutedKey = this._ambientBoatKey(t);
    // Interrupted pomodoro trip (reset, weather turn, early end): row back to
    // the dock in a few seconds instead of teleporting.
    if (activity !== "boat" && !this._returning && pomoTripAway(prevPose)) {
      const distLogical = Math.hypot(homeX - prevPose.x, homeY - prevPose.y) / Math.max(0.001, S);
      this._returning = {
        x0: prevPose.x, y0: prevPose.y, t0: t,
        dur: clamp(1.5 + distLogical * 0.045, 2.0, 4.5),
        facing: homeX >= prevPose.x ? 1 : -1,
      };
    }
    let plan = null;
    if (activity === "boat") {
      this._returning = null;
      plan = this._pomodoroBoatPlan(t, pomo, prevPose, homeX, homeY, S);
    } else if (this._returning) {
      const r = this._returning;
      const u = this._boatEase((t - r.t0) / r.dur);
      if (u >= 1) {
        this._returning = null;
        // Mute the current ambient cycle once back home: the ambient voyage
        // resumes fresh on the next cycle instead of snapping back out.
        this._ambientMutedKey = this._ambientBoatKey(t);
      } else {
        plan = {
          mode: "return", x: r.x0 + (homeX - r.x0) * u,
          y: r.y0 + (homeY - r.y0) * u + Math.sin(t * 2.4) * 0.35 * S,
          facing: r.facing, rower: true, rowing: true,
          oarAng: Math.sin(t * 3.2) * 0.55, waking: true,
        };
      }
    }
    if (!plan && !this._returning && !activity) {
      plan = this._boatPlan(t);
      if (plan) plan.waking = !!plan.rowing;
    }
    // Dynamic ripple-ring wake goes under the hull, along the passed path.
    this._drawWake(t, plan && plan.waking ? { x: plan.x, y: plan.y, facing: plan.facing, moving: true } : null);

    let bx, by, facing;
    if (plan) {
      bx = plan.x; by = plan.y; facing = plan.facing;
      this._drawRowboat(bx, by, facing, plan.rower, plan.rowing, plan.oarAng || 0, lantern);
    } else {
      bx = homeX + Math.sin(t * 0.45) * 0.8 * S;
      by = homeY + Math.sin(t * 1.15 + 0.6) * 0.35 * S;
      facing = 1;
      this._drawRowboat(bx, by, facing, false, false, 0, 0);
      const bxi = Math.round(bx), byi = Math.round(by);
      const hwTop = Math.max(5, Math.round(5.6 * S));
      const rope = lin2(pal.dock_dark, 0.75, pal.band, 0.25);
      this._line(bxi + hwTop + 1, byi - 1, Math.round(this.tx(113)), HOR, rope);
    }
    if (activity === "boat") this._boatPose = { kind: "boat", x: bx, y: by, facing };
    else if (plan && plan.mode === "return") this._boatPose = { kind: "return", x: bx, y: by, facing };
    else if (plan) this._boatPose = { kind: "ambient", x: bx, y: by, facing };
    else this._boatPose = { kind: "moored", x: bx, y: by, facing };
    this._lastActivity = activity;

    // Pomodoro boat trip fishing extras (rod, bobber, bites, anchoring ring).
    if (plan && plan.mode === "pomodoro" && plan.stage === "fish") {
      this._drawBoatFishing(plan, Math.round(bx), Math.round(by), facing, t, pal, S);
    }
    // Pier / shelter / rest actors (only when the boat is moored).
    if (!plan) {
      if (activity === "pier") this._drawDockActor(t, pomo, pal, lantern, true);
      else if (activity === "shelter") this._drawShelterActor(t, pal);
      else if (activity === "rest") this._drawDockActor(t, pomo, pal, lantern, false);
    }
  }

  // Fisherman seated on the dock (pier work with rod, or resting on breaks).
  _drawDockActor(t, pomo, pal, lantern, fishing) {
    const S = this.S, HOR = this.HOR, W = this.W, T = this.terrain;
    const X = (v) => Math.round(this.tx(v));
    const completed = Math.max(0, Math.floor(Number(pomo.completedWork) || 0));
    const pierClassic = fishing
      ? [119, 124, 121, 126][Math.floor(completed / 3) % 4]
      : [121, 124, 119, 126][completed % 4];
    const cx = X(pierClassic);
    const paused = !!(pomo && pomo.paused);
    const col = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
    const legCol = lin2(pal.band, 0.74, pal.tree_mid, 0.26);
    // Seated on the dock plank (bottom row at HOR-1) with dangling feet.
    this._drawPerson(cx, HOR, col, false);
    const legLen = Math.max(2, Math.round(1.9 * S));
    const hw = Math.max(0, Math.round(0.6 * S));
    const lx0 = cx - Math.max(1, hw);
    const lx1 = cx + Math.max(1, hw);
    this._rect(lx0, HOR, lx0, HOR + legLen - 1, legCol);
    this._rect(lx1, HOR, lx1, HOR + legLen - 1, legCol);
    if (S >= 1.5 && !paused) {
      const sway = Math.round(Math.sin(t * 1.7 + pierClassic) * 0.25 * S);
      this._p(lx0 + sway, HOR + legLen, legCol);
      this._p(lx1 + sway, HOR + legLen, legCol);
    }
    if (fishing) {
      const ringHi = lin2(pal.water_light, 0.80, pal.ripple, 0.20);
      const ringLo = pal.ripple;
      const rodTipX = cx + Math.round(6.5 * S);
      const rodTipY = HOR - Math.round(6 * S);
      this._line(cx + Math.round(1.5 * S), HOR - Math.round(3 * S), rodTipX, rodTipY, pal.boat_dark);
      const limit = T.waterLimitY[clamp(rodTipX, 0, W - 1)] - 3 * S;
      const by = clamp(HOR + 9 * S, HOR + 4 * S, Math.max(HOR + 4 * S, limit));
      const durSec = Math.max(10, Number(pomo.duration) || 1500);
      const ft = clamp(Number(pomo.progress) || 0, 0, 1) * durSec;
      const bp = (ft + 1.2) % 7.5;
      const bite = paused ? 0 : (bp < 1.5 ? Math.sin((Math.PI * bp) / 1.5) : 0);
      const bx = rodTipX + Math.round((paused ? 0 : Math.sin(t * 1.3 + 0.7)) * 0.55 * S);
      const bobY = Math.round(by + bite * 1.2 * S);
      const lineC = lin2(pal.house_trim, 0.55, pal.band, 0.45);
      this._line(rodTipX, rodTipY, bx, bobY - 1, lineC);
      this._p(bx, bobY, pal.house_window_lit);
      this._p(bx, bobY + 1, [235, 96, 84]);
      if (bite > 0.18) {
        this._rippleRing(bx, bobY + 2, Math.min(0.9, bite * 0.9), ringHi, ringLo);
        if (bite > 0.78) {
          const fc = lin2(pal.cloud_top, 0.55, pal.boat_light, 0.45);
          for (const [dx, dy] of [[-2, -2], [-1, -3], [0, -2]]) this._p(bx + dx, bobY + dy, fc);
        }
      }
    } else {
      // Resting on the dock: small bucket beside him.
      const bxk = cx + Math.round(5 * S);
      const bkCol = lin2(pal.boat_light, 0.70, pal.cloud_top, 0.30);
      const bw = Math.max(1, Math.round(1.1 * S));
      const bh = Math.max(2, Math.round(1.8 * S));
      this._rect(bxk - bw, HOR - bh, bxk + bw, HOR - 2, bkCol);
      this._rect(bxk - bw, HOR - 2, bxk + bw, HOR - 1, pal.boat_dark);
    }
    // Dock lantern post (night / dim weather).
    if (lantern > 0.05) {
      const lx = X(130);
      const topY = HOR - Math.max(4, Math.round(4.6 * S));
      this._line(lx, HOR - 1, lx, topY, pal.dock_dark);
      this._drawLampGlow(lx + 1, topY, pal.house_window_lit);
    }
  }

  // Bad weather during a work session: sheltered under the cabin eave with
  // the nets hung on the wall and a warm lantern instead of going out on the lake.
  _drawShelterActor(t, pal) {
    const S = this.S, HOR = this.HOR;
    const X = (v) => Math.round(this.tx(v));
    const yb = HOR - 1;
    const wallH = Math.max(7, this.px(9.0));
    const wallTop = yb - wallH;
    const col = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
    const legCol = lin2(pal.band, 0.74, pal.tree_mid, 0.26);
    const cx = X(131.8);
    this._drawPerson(cx, HOR, col, false);
    const legH = Math.max(1, Math.round(1.4 * S));
    const hw = Math.max(0, Math.round(0.6 * S));
    this._rect(cx - Math.max(1, hw), HOR, cx - Math.max(1, hw), HOR + legH, legCol);
    this._rect(cx + Math.max(1, hw), HOR, cx + Math.max(1, hw), HOR + legH, legCol);
    // Warm rim light from the lantern on the figure's left edge.
    const rimC = lin2(pal.house_window_lit, 0.55, col, 0.45);
    const rimX = cx - Math.max(1, hw) - 1;
    const torsoH = Math.max(3, Math.round(4.0 * S));
    const headH = Math.max(1, Math.round(1.6 * S));
    for (let k = 0; k < 2; k++) {
      this._p(rimX, HOR - 1 - torsoH + k, rimC);
      this._p(rimX, HOR - 1 - torsoH - headH + k, rimC);
    }
    // Hanging fishing net on the wall right of the front window shutters.
    const netC = lin2(pal.house_trim, 0.66, pal.sky_low, 0.34);
    const nx0 = X(140.9), nx1 = X(142.4);
    const ny0 = wallTop + Math.max(1, Math.round(1.1 * S));
    const ny1 = yb - Math.max(1, Math.round(1.5 * S));
    for (let yy = ny0; yy <= ny1; yy++) {
      for (let xx = nx0; xx <= nx1; xx++) {
        if (xx < 0 || xx >= this.W || yy < 0 || yy >= this.H) continue;
        const dx = xx - nx0, dy = yy - ny0;
        if (dx === 0 || dx === nx1 - nx0 || ((dx + dy) % Math.max(2, Math.round(2.0 * S)) === 0)) {
          this._p(xx, yy, netC);
        }
      }
    }
    // Lantern hanging from the eave above the figure (warm glow).
    const lx = X(131.8);
    const ly = wallTop + Math.max(1, Math.round(1.3 * S));
    this._line(lx, wallTop, lx, ly - 1, pal.house_trim);
    this._drawLampGlow(lx, ly, pal.house_window_lit);
  }

  // Conuco plot next to the cabin: seasonal crop, multi-day growth stages
  // (0 bare .. 4 ripe), conuco work faena (sow/tend) and harvest work faena.
  _drawGarden() {
    const { pal, pomo, cond, t, now } = this.cur;
    if (!pomo || !pomo.enabled) return;
    const S = this.S, W = this.W, HOR = this.HOR;
    const X = (v) => Math.round(this.tx(v));
    const x0 = X(158.7), x1 = X(172.4);
    if (x1 - x0 < 5) return;
    const yb = HOR - 1;
    const bedRows = Math.max(2, Math.round(1.8 * S));
    const activity = pomodoroActivity(pomo, cond);
    const harvesting = activity === "harvest";
    const working = activity === "conuco";
    const paused = !!pomo.paused;
    const prog = clamp(Number(pomo.progress) || 0, 0, 1);
    const stage = clamp(Math.round(Number(pomo.stage) || 0), 0, MAX_STAGE);
    const pp = pseudoParts(now);
    const month = pp.month;
    const crop = CROP_IDS.includes(pomo.crop)
      ? pomo.crop
      : (stage > 0 || harvesting ? cropForDay(pp.year, pp.month, pp.day) : null);

    // Soil tones: darker/humid in the rainy months, drier in verano.
    const rainy = month >= 5 && month <= 10;
    const soil = rainy
      ? lin2(pal.house_trim, 0.48, pal.band, 0.52)
      : lin2(pal.house_trim, 0.64, pal.band, 0.36);
    const soilDk = mul(soil, 0.70);
    const soilHi = lin2(pal.house_trim, rainy ? 0.70 : 0.80, pal.sky_hor, rainy ? 0.30 : 0.20);
    // Terrace bed sitting on the shoreline: 3 flat tones with furrow marks.
    const furrow = Math.max(2, Math.round(2.0 * S));
    for (let x = x0; x <= x1; x++) {
      for (let r = 0; r < bedRows; r++) {
        const yy = yb - r;
        if (yy < 0 || yy >= HOR) continue;
        let col;
        if (r === bedRows - 1) col = soilHi;
        else if (r === 0) col = soilDk;
        else col = (x % furrow === 0) ? soilDk : soil;
        this._p(x, yy, col);
      }
    }
    // Small wooden stakes at both ends of the plot.
    const stakeC = lin2(pal.house_trim, 0.80, pal.sky_hor, 0.20);
    const stakeH = Math.max(2, Math.round(2.4 * S));
    for (const sx of [x0, x1]) {
      if (sx >= 0 && sx < W) this._rect(sx, yb - bedRows - stakeH + 2, sx, yb - 1, stakeC);
    }

    const topY = yb - bedRows + 1; // top soil row
    const sy = topY - 1;           // first row above the soil (plant base)
    const U = (k) => Math.max(1, Math.round(k * S));

    // Palette-derived crop colours (flat tones, no dithering).
    const gDk = lin2(pal.tree_dark, 0.68, pal.tree_mid, 0.32);
    const gMid = pal.tree_mid;
    const gHi = lin2(pal.tree_light, 0.72, pal.sun_body, 0.28);
    const gold = pal.sun_body, goldHi = pal.sun_core;
    const earth = lin2(pal.house_trim, 0.46, pal.band, 0.54);
    const cream = lin2(pal.house_trim, 0.82, pal.cloud_top, 0.18);
    const orange = lin2(pal.sun_body, 0.50, [232, 122, 50], 0.50);
    const orangeHi = lin2(pal.sun_core, 0.50, [255, 178, 86], 0.50);
    const redP = [224, 74, 58];
    const redHi = lin2(pal.sun_core, 0.55, redP, 0.45);
    const tutorC = lin2(pal.house_trim, 0.62, pal.band, 0.38);
    const dropC = lin2(pal.water_light, 0.72, pal.cloud_top, 0.28);
    const woodDark = lin2(pal.house_trim, 0.50, pal.band, 0.50);

    const produceCols = {
      maiz: [goldHi, gold],
      auyama: [orangeHi, orange],
      caraota: [cream, earth],
      aji: [redP, goldHi],
      yuca: [cream, earth],
      platano: [lin2(gold, 0.55, gHi, 0.45), gold],
      name: [cream, earth],
      girasol: [earth, gold],
    };

    // Shared plant building blocks.
    const sprout = (fx, tall = 1) => {
      const h = Math.max(1, Math.round(1.4 * S * tall));
      for (let k = 0; k < h; k++) this._p(fx, sy - k, gDk);
      this._p(fx - 1, sy - h, gHi);
      this._p(fx + 1, sy - h - (S >= 1.6 ? 1 : 0), gHi);
      if (S >= 1.8) this._p(fx + 1, sy - h + 1, gMid);
    };
    const bush = (fx, w, h, seed = 0) => {
      for (let r = 0; r < h; r++) {
        const half = r >= h - 1 ? Math.max(0, w - 1) : w;
        for (let dx = -half; dx <= half; dx++) {
          let col;
          if (r === 0) col = gDk;
          else if (r >= h - 1) col = ((dx + r + seed) & 1) ? gHi : gMid;
          else col = ((dx + r + seed) & 1) ? gMid : gDk;
          this._p(fx + dx, sy - r, col);
        }
      }
    };
    const starLeaf = (cx, cy, r, colA, colB) => {
      this._p(cx, cy, colA);
      for (let k = 1; k <= r; k++) {
        this._p(cx - k, cy + (k > 1 ? -1 : 0), colB);
        this._p(cx + k, cy + (k > 1 ? -1 : 0), colB);
      }
      this._p(cx, cy - r, colA);
      if (r >= 2) {
        this._p(cx - 1, cy - 1, colB);
        this._p(cx + 1, cy - 1, colB);
      }
    };

    const drawPlant = (id, fx, st, idx) => {
      if (st <= 0) return;
      if (id === "maiz") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(3, Math.round((st === 2 ? 2.7 : st === 3 ? 3.9 : 4.8) * S));
        const stalkTop = sy - h + 1;
        const goldFrom = st === 4 ? Math.round(h * 0.62) : h;
        for (let k = 0; k < h; k++) {
          const yy = sy - k;
          this._p(fx, yy, k >= goldFrom ? (k === h - 1 ? goldHi : gold) : (k & 1 ? gDk : gMid));
        }
        const leafStep = Math.max(2, Math.round(1.3 * S));
        let side = -1;
        for (let k = 1; k < Math.min(h - 1, goldFrom); k += leafStep) {
          const ly = sy - k;
          this._p(fx + side, ly, side < 0 ? gHi : gMid);
          if (S >= 1.6) this._p(fx + side * 2, ly - 1, side < 0 ? gMid : gHi);
          if (S >= 2.2) this._p(fx + side * 3, ly - 1, gMid);
          side = -side;
        }
        if ((st === 3 || st === 4) && S >= 1.8) {
          this._p(fx - 1, stalkTop + 1, gHi);
          this._p(fx + 1, stalkTop + 1, gHi);
        }
        if (st === 4) {
          this._p(fx, stalkTop - 1, goldHi);
          this._p(fx - 1, stalkTop, gold);
          this._p(fx + 1, stalkTop, gold);
          const cobY = sy - Math.round(h * 0.42);
          this._p(fx + 1, cobY, goldHi);
          if (S >= 1.6) this._p(fx + 1, cobY + 1, gold);
        }
        return;
      }
      if (id === "auyama") {
        if (st === 1) { sprout(fx); return; }
        const w = st === 2 ? Math.max(1, U(1.0)) : st === 3 ? Math.max(2, U(1.7)) : Math.max(2, U(2.2));
        const rows = st === 2 ? 1 : st === 3 ? Math.max(2, U(1.3)) : Math.max(2, U(1.6));
        const lift = st === 4 ? 1 : 0;
        for (let r = 0; r < rows; r++) {
          const half = r >= rows - 1 ? Math.max(1, w - 1) : w;
          for (let dx = -half; dx <= half; dx++) {
            let col;
            if (r === 0) col = gDk;
            else if (r >= rows - 1) col = ((dx + r + idx) & 1) ? gHi : gMid;
            else col = ((dx + r) & 1) ? gMid : gDk;
            this._p(fx + dx, sy - lift - r, col);
          }
        }
        if (st === 2) {
          this._p(fx - w - 1, sy, gMid);
          this._p(fx + w + 1, sy - 1, gDk);
        }
        if (st === 3) this._p(fx + Math.max(1, w - 1), sy - rows, goldHi);
        if (st === 4) {
          // Big orange pumpkin resting on the soil under the leaves.
          const row1 = topY - 2, row2 = topY - 1;
          this._p(fx - 1, row2, orange);
          this._p(fx, row2, orange);
          this._p(fx + 1, row2, orange);
          this._p(fx - 1, row1, orangeHi);
          this._p(fx, row1, orange);
          this._p(fx + 1, row1, orange);
          this._p(fx, row1 - 1, gDk);
          if (S >= 1.8) {
            this._p(fx - 2, row1, orange);
            this._p(fx - 2, row2, orange);
            this._p(fx + 2, row1, orange);
            this._p(fx + 2, row2, orange);
          }
          if (idx % 2 === 0) this._p(fx + w + 1, sy - 2, gHi);
        }
        return;
      }
      if (id === "caraota" || id === "aji") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(2, Math.round((st === 2 ? 2.2 : st === 3 ? 3.0 : 3.4) * S));
        bush(fx, 1, h, idx);
        const top = sy - h + 1;
        if (id === "caraota") {
          if (st === 3) {
            this._p(fx - 1, top + 1, cream);
            this._p(fx + 1, top, cream);
            if (S >= 1.8) this._p(fx + 1, top - 1, goldHi);
          } else if (st === 4) {
            // Hanging pods around the bush.
            this._p(fx - 1, top + 1, cream);
            this._p(fx - 1, top + 2, cream);
            this._p(fx + 1, top + 2, cream);
            this._p(fx + 1, top + 3, gold);
            this._p(fx - 1, sy - 1, earth);
            if (S >= 1.8) this._p(fx + 2, top + 2, cream);
          }
        } else {
          if (st === 3) {
            this._p(fx - 1, top + 1, cream);
            this._p(fx + 1, top, cream);
          } else if (st === 4) {
            this._p(fx - 1, top + 1, redP);
            this._p(fx + 1, top + 2, goldHi);
            this._p(fx - 1, sy - 2, goldHi);
            this._p(fx + 1, sy - 3, redP);
            if (S >= 1.8) this._p(fx, top + 1, redHi);
          }
        }
        return;
      }
      if (id === "yuca") {
        const stemH = Math.max(1, Math.round([0, 1.5, 2.8, 4.1, 5.0][st] * S));
        const stemC = st === 1 ? earth : lin2(tutorC, 0.55, gDk, 0.45);
        for (let k = 0; k < stemH; k++) this._p(fx, sy - k, stemC);
        const top = sy - stemH + 1;
        if (st === 1) {
          this._p(fx - 1, top, gHi);
          this._p(fx + 1, top, gHi);
          this._p(fx, top - 1, gMid);
        } else {
          const sr = st >= 3 ? 2 : 1;
          starLeaf(fx, top - 1, sr, gHi, gMid);
          if (st >= 3) {
            const by = sy - Math.round(stemH * 0.55);
            this._p(fx + 1, by, stemC);
            starLeaf(fx + 2, by - 1, 1, gMid, gHi);
          }
          if (st === 4) {
            // Tubers peeking out at the base.
            this._p(fx - 1, sy, cream);
            this._p(fx + 1, sy, earth);
            this._p(fx - 1, sy - 1, cream);
            if (S >= 1.8) this._p(fx + 2, sy, cream);
          }
        }
        return;
      }
      if (id === "platano") {
        const stemH = Math.max(1, Math.round([0, 1.4, 2.0, 3.0, 3.9][st] * S));
        for (let k = 0; k < stemH; k++) {
          this._p(fx, sy - k, k < Math.ceil(stemH / 2) ? gDk : gMid);
          if (st >= 3 && S >= 2.0 && k > 0) this._p(fx + 1, sy - k, gDk);
        }
        const top = sy - stemH + 1;
        const frond = (side, len, lift) => {
          for (let k = 1; k <= len; k++) {
            const yy = top - lift + (k >= len ? 1 : 0);
            this._p(fx + side * k, yy, k === len ? gDk : (k >= len - 1 ? gHi : gMid));
            if (S >= 2.0) this._p(fx + side * k, yy + 1, gDk);
          }
        };
        if (st === 1) {
          this._p(fx - 1, top, gHi);
          this._p(fx + 1, top, gHi);
          this._p(fx, top - 1, gMid);
        } else if (st === 2) {
          frond(-1, Math.max(2, U(1.6)), 1);
          frond(1, Math.max(2, U(1.6)), 1);
        } else {
          const l1 = Math.max(2, U(st === 3 ? 2.2 : 2.8));
          const l2 = Math.max(2, U(1.5));
          frond(-1, l1, 2);
          frond(1, l1, 2);
          frond(-1, l2, 0);
          frond(1, l2, 0);
          if (st === 4) {
            frond(-1, Math.max(2, U(1.1)), -1);
            // Hanging bunch of bananas on the right side.
            const by = top + Math.max(1, U(0.8));
            this._p(fx + 1, by, gold);
            this._p(fx + 2, by, lin2(gold, 0.55, gHi, 0.45));
            this._p(fx + 2, by + 1, gold);
            this._p(fx + 1, by + 1, gDk);
            if (S >= 1.8) this._p(fx + 2, by + 2, goldHi);
          }
        }
        return;
      }
      if (id === "name") {
        if (st === 1) {
          for (let k = 0; k < Math.max(1, Math.round(1.2 * S)); k++) this._p(fx, sy - k, gDk);
          this._p(fx - 1, sy - 1, gHi);
          this._p(fx - 1, sy - 2, gMid);
          this._p(fx + 1, sy - 2, gHi);
          return;
        }
        const tutorH = Math.max(2, Math.round([0, 0, 2.6, 3.8, 4.6][st] * S));
        for (let k = 0; k < tutorH; k++) this._p(fx, sy - k, tutorC);
        const top = sy - tutorH + 1;
        // Vine winding around the tutor + heart leaves alternating sides.
        for (let k = 1; k < tutorH; k += Math.max(2, Math.round(1.4 * S))) {
          const side = (k & 1) ? 1 : -1;
          const yy = sy - k;
          this._p(fx + side, yy, gMid);
          this._p(fx + side, yy - 1, gHi);
          if (S >= 1.8) this._p(fx + side * 2, yy, gMid);
        }
        const leaf = (side, yy) => {
          this._p(fx + side, yy, gHi);
          this._p(fx + side * 2, yy, gMid);
          this._p(fx + side, yy + 1, gMid);
        };
        leaf(-1, top + 1);
        leaf(1, top + Math.max(1, Math.round(1.2 * S)));
        if (st >= 3) {
          leaf(1, top);
          leaf(-1, top + Math.max(2, Math.round(1.8 * S)));
        }
        if (st === 4) {
          leaf(-1, top - 1);
          leaf(1, top + Math.max(2, Math.round(2.2 * S)));
          // Tuber shoulders at the base.
          this._p(fx - 1, sy, cream);
          this._p(fx + 1, sy, earth);
          this._p(fx - 1, sy - 1, earth);
        }
        return;
      }
      if (id === "girasol") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(3, Math.round((st === 2 ? 3.0 : st === 3 ? 4.6 : 5.6) * S));
        for (let k = 0; k < h; k++) this._p(fx, sy - k, (k & 1) ? gDk : gMid);
        const top = sy - h + 1;
        const leafStep = Math.max(2, Math.round(1.5 * S));
        let side = -1;
        const leafLimit = st === 4 ? h - 3 : h - 1;
        for (let k = 2; k < leafLimit; k += leafStep) {
          const ly = sy - k;
          this._p(fx + side, ly, side < 0 ? gHi : gMid);
          if (S >= 1.6) this._p(fx + side * 2, ly, side < 0 ? gMid : gHi);
          side = -side;
        }
        if (st === 2) {
          this._p(fx, top - 1, gHi);
        } else if (st === 3) {
          this._p(fx, top - 1, gMid);
          this._p(fx, top - 2, gHi);
          this._p(fx + 1, top - 1, goldHi);
        } else {
          // Big yellow sunflower head: golden petals around a dark seed disc.
          const hy = top - 2;
          this._p(fx - 1, hy - 1, gold);
          this._p(fx, hy - 1, goldHi);
          this._p(fx + 1, hy - 1, gold);
          this._p(fx - 2, hy, gold);
          this._p(fx - 1, hy, earth);
          this._p(fx, hy, earth);
          this._p(fx + 1, hy, earth);
          this._p(fx + 2, hy, gold);
          this._p(fx - 1, hy + 1, gold);
          this._p(fx + 1, hy + 1, gold);
          if (S >= 1.8) {
            this._p(fx, hy - 2, goldHi);
            this._p(fx - 2, hy - 1, goldHi);
            this._p(fx + 2, hy - 1, goldHi);
          }
        }
        return;
      }
    };

    // Draw the crop plants (or the bare bed while sowing).
    const baseXs = CROP_LAYOUT[crop] || CROP_LAYOUT.maiz;
    const nPlants = baseXs.length;
    const harvestStart = 0.10;
    const harvestStep = nPlants > 1 ? 0.50 / nPlants : 0.50;
    const harvestAt = baseXs.map((_, i) => harvestStart + i * harvestStep);
    let harvested = 0;
    if (crop && (stage > 0 || harvesting)) {
      for (let i = 0; i < nPlants; i++) {
        const px = X(baseXs[i]);
        if (px < 0 || px >= W) continue;
        if (harvesting && prog >= harvestAt[i]) {
          harvested++;
          this._p(px, sy, soilDk); // stubble
          continue;
        }
        const sway = Math.round(Math.sin(t * 1.15 + i * 1.3) * 0.22 * S);
        drawPlant(crop, px + sway, harvesting ? MAX_STAGE : stage, i);
      }
    }

    // Conuco work faena: farmer walks the bed sowing or watering/tending.
    if (working) {
      const walk = this._boatEase(prog);
      const fx = X(159.2 + walk * 12.2);
      const fCol = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
      const hatCol = lin2(pal.sun_body, 0.78, pal.band, 0.22);
      this._drawFarmerAt(fx, HOR, fCol, hatCol);
      if (stage <= 0) {
        // Sowing: seeds already dropped behind him + a couple falling.
        for (let k = 0; k < 12; k++) {
          const sxC = 159.6 + k * 1.05;
          if (sxC > 159.2 + walk * 12.0) break;
          this._p(X(sxC), topY, (k & 1) ? cream : goldHi);
        }
        if (!paused) {
          for (let k = 0; k < 2; k++) {
            const ph = ((t * 1.6 + k * 0.45) % 1);
            const dx = Math.round(fx + (2 + ph * 1.2) * S);
            const dy = Math.round(sy - (2.4 - ph * 2.4) * S);
            if (dx >= x0 && dx <= x1) this._p(dx, dy, goldHi);
          }
        }
      } else {
        // Watering can + droplets falling onto the bed.
        const cxw = fx + Math.max(1, Math.round(2.2 * S));
        const cyw = HOR - Math.max(2, Math.round(4.0 * S));
        this._rect(cxw, cyw, cxw + Math.max(1, Math.round(1.2 * S)), cyw + 1, woodDark);
        const spoutX = cxw + Math.max(2, Math.round(2.6 * S));
        this._line(cxw + 1, cyw + 1, spoutX, cyw + Math.max(1, Math.round(1.2 * S)), woodDark);
        if (!paused) {
          for (let k = 0; k < 3; k++) {
            const ph = ((t * 1.8 + k * 0.34) % 1);
            const dx = Math.round(spoutX + (k - 1) * 0.5 * S + ph * 0.5 * S);
            const dy = Math.round(cyw + 1 + ph * Math.max(2, Math.round(2.6 * S)));
            if (dx >= x0 && dx <= x1) this._p(dx, dy, dropC);
          }
        }
      }
    }

    // Harvest work faena: farmer picks ripe plants; basket fills with produce.
    if (harvesting) {
      const walk = clamp(prog / 0.70, 0, 1);
      const fx = X(159.2 + this._boatEase(walk) * 12.2);
      const fCol = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
      const hatCol = lin2(pal.sun_body, 0.78, pal.band, 0.22);
      this._drawFarmerAt(fx, HOR, fCol, hatCol);
      const bxk = X(174.2);
      const bkCol = lin2(pal.house_trim, 0.72, pal.sun_body, 0.28);
      const bkDk = lin2(pal.house_trim, 0.55, pal.band, 0.45);
      const bw = Math.max(2, Math.round(1.5 * S));
      const bh = Math.max(2, Math.round(1.6 * S));
      const byk = HOR - 1;
      this._rect(bxk - bw, byk - bh + 1, bxk + bw, byk, bkCol);
      this._rect(bxk - bw, byk, bxk + bw, byk, bkDk);
      const pcols = produceCols[crop] || [goldHi, gold];
      for (let i = 0; i < harvested; i++) {
        const span = Math.max(1, bw * 2 - 1);
        const cxp = bxk - bw + 1 + Math.round((i * span) / Math.max(1, nPlants));
        this._p(cxp, byk - bh, pcols[i & 1]);
        if (S >= 1.9 && i === harvested - 1) this._p(cxp, byk - bh - 1, pcols[0]);
      }
    }
  }

  _drawFarmerAt(cx, baseY, col, hatCol) {
    const S = this.S;
    this._drawPerson(cx, baseY, col, true);
    const legH = Math.max(2, Math.round(2.4 * S));
    const torsoH = Math.max(3, Math.round(4.2 * S));
    const headH = Math.max(1, Math.round(1.6 * S));
    const hTop = baseY - legH - torsoH - headH;
    this._p(cx - 1, hTop - 1, hatCol);
    this._p(cx, hTop - 1, hatCol);
    this._p(cx + 1, hTop - 1, hatCol);
    this._p(cx, hTop - 2, hatCol);
  }

  // -------------------------------------------------------------- foreground
  _drawForeground() {
    const { pal, cond, sun, nightW, t, amb } = this.cur;
    const S = this.S, W = this.W, H = this.H, HOR = this.HOR, WB = this.WB, T = this.terrain;
    const bandC = pal.band;

    // 1. Left coastal promontory: smooth shaded silhouette + stone/moss flecks
    const promLit = lin2(bandC, 0.55, pal.mtn_shadow, 0.45);
    const promMid = lin2(bandC, 0.76, pal.mtn_shadow, 0.24);
    const promXMax = Math.min(W, Math.round(52 * S));
    const buf = this.buf;
    for (let x = 0; x < promXMax; x++) {
      const pt = T.promTop[x];
      const ft = T.fgTop[x];
      const span = Math.max(1, ft - pt);
      for (let y = pt; y < ft; y++) {
        const k = smoothstep(clamp01((y - pt) / span));
        let c0 = promLit[0] + (promMid[0] - promLit[0]) * k;
        let c1 = promLit[1] + (promMid[1] - promLit[1]) * k;
        let c2 = promLit[2] + (promMid[2] - promLit[2]) * k;
        if (y === pt && y > 0) {
          const cov = clamp(1 - (T.promTopF[x] - pt), 0, 1);
          if (cov < 0.995) {
            const oa = ((y - 1) * W + x) * 3;
            const inv = 1 - cov;
            c0 = c0 * cov + buf[oa] * inv;
            c1 = c1 * cov + buf[oa + 1] * inv;
            c2 = c2 * cov + buf[oa + 2] * inv;
          }
        }
        const o = (y * W + x) * 3;
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }
    for (const [rxR, dyR] of [[8, 2.2], [15, 3.5], [22, 2.0], [29, 3.0], [12, 5.5], [20, 6.0]]) {
      const pxM = Math.round(rxR * S);
      if (pxM >= W) continue;
      const pyM = T.promTop[pxM] + Math.round(dyR * S);
      if (pyM < T.fgTop[pxM]) this._rect(pxM, pyM, pxM + Math.max(1, Math.round(1.2 * S)), pyM, bandC);
    }

    // 2. Bank: clean dark silhouette with a smooth gradient into deeper navy
    const bankDeep = mul(bandC, 0.72);
    for (let x = 0; x < W; x++) {
      const top = T.fgTop[x];
      const span = Math.max(1, H - top);
      let o = (top * W + x) * 3;
      for (let y = top; y < H; y++, o += W * 3) {
        const k = smoothstep(clamp01((y - top) / span));
        let c0 = bandC[0] + (bankDeep[0] - bandC[0]) * k;
        let c1 = bandC[1] + (bankDeep[1] - bandC[1]) * k;
        let c2 = bandC[2] + (bankDeep[2] - bandC[2]) * k;
        if (y === top && y > 0) {
          const cov = clamp(1 - (T.fgTopF[x] - top), 0, 1);
          if (cov < 0.995) {
            const oa = ((y - 1) * W + x) * 3;
            const inv = 1 - cov;
            c0 = c0 * cov + buf[oa] * inv;
            c1 = c1 * cov + buf[oa + 1] * inv;
            c2 = c2 * cov + buf[oa + 2] * inv;
          }
        }
        buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
      }
    }

    // 2b. Accumulated snow on the bank edge (grows during snowfall, melts later)
    if (amb && amb.snowAccum > 0.15) {
      const snowC = pal.mtn_snow;
      for (let x = 0; x < W; x++) {
        const yy = T.waterLimitY[x];
        if (yy > HOR && yy < WB && ((x * 7 + yy * 3) % 4) !== 0) this._p(x, yy, snowC);
      }
    }

    // 3. Silhouette palms at the edges
    for (const pm of this.forePalms) this._drawPalm(pm, true, t, cond);

    // 4. Spaced blades and thin cattails
    const gust = amb ? amb.windBoost : 0;
    const windEff = 0.45 + 1.75 * Math.min(1, cond.wind + gust);
    for (const r of this.reeds) {
      const sway = Math.sin(t * 1.55 + r.phase) * r.amp * windEff * 0.75 * S;
      const tx = Math.round(r.x + r.lean0 + sway);
      const ty = Math.round(r.base - r.h);
      this._line(r.x, r.base, tx, ty, bandC);
    }
    const spikeLen = Math.max(5, Math.round(5.5 * S));
    const spikeOff = Math.max(2, Math.round(2.0 * S));
    for (const ct of this.cattails) {
      const bx = ct.x, by = ct.base, ch = ct.h;
      const sway = Math.sin(t * 1.25 + ct.phase) * windEff * (0.9 * S + ch * 0.03);
      const tipX = Math.round(bx + ct.lean0 + sway), tipY = by - ch;
      this._line(bx, by, tipX, tipY, bandC);
      const headTop = tipY + spikeOff;
      const headBot = Math.min(WB - 1, headTop + spikeLen);
      const spHw = S >= 1.4 ? 1 : 0;
      for (let hy = headTop; hy <= headBot; hy++) {
        const fracH = (by - hy) / Math.max(1, ch);
        const hx = Math.round(bx + (tipX - bx) * fracH);
        this._rect(hx - spHw, hy, hx + 1, hy, bandC);
      }
      const leafX = bx + Math.round((ct.lean0 >= 0 ? 3.2 * S : -3.2 * S) + sway * 0.5);
      const leafY = by - Math.floor(ch * 0.58);
      this._line(bx, by, leafX, leafY, bandC);
    }

    // 5. Daytime birds (sun only)
    if (sun && cond.rain < 0.08 && cond.snow < 0.08 && cond.fog < 0.6) {
      const bCol = lin2(pal.mtn_shadow, 0.72, bandC, 0.28);
      const wing = Math.max(2, Math.round(2.2 * S));
      const span = W + 24 * S;
      for (const b of this.birds) {
        const x = (((b.x0 + b.dir * t * b.speed) % span) + span) % span - 12 * S;
        if (!(wing + 1 <= x && x < W - wing - 1)) continue;
        const y = b.y + Math.sin(t * 0.75 + b.phase) * 2.2 * S;
        const xi = Math.round(x), yi = Math.round(y);
        const flap = Math.sin(t * 7.2 + b.phase);
        this._p(xi, yi, bCol);
        const dyTip = flap > 0.2 ? -1 : (flap < -0.25 ? 1 : 0);
        for (let st = 1; st <= wing; st++) {
          const wy = yi - ((flap > -0.25 && st < wing) ? 1 : 0) + (st === wing ? dyTip : 0);
          this._p(xi - st, wy, bCol);
          this._p(xi + st, wy, bCol);
        }
      }
    }

    // 6. Night fireflies among the reeds (crisp core + faint cross)
    if (nightW > 0.45 && cond.rain < 0.08 && cond.snow < 0.08 && cond.fog < 0.40) {
      const ffCore = [255, 246, 138], ffWarm = [150, 185, 78];
      for (const f of this.fireflies) {
        const raw = 0.5 + 0.5 * Math.sin(t * f.speed + f.phase);
        if (raw < 0.36) continue;
        const pulse = (raw - 0.36) / 0.64;
        const xi = Math.round(f.x + Math.sin(t * 0.55 + f.phase) * 3.2 * S);
        const yi = Math.round(f.y + Math.cos(t * 0.42 + f.phase * 1.6) * 2.2 * S);
        if (!(xi >= 2 && xi < W - 2 && yi > HOR && yi < WB - 2)) continue;
        if (pulse > 0.48) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const o = ((yi + dy) * W + (xi + dx)) * 3;
            this.buf[o] = this.buf[o] * 0.55 + ffWarm[0] * 0.45;
            this.buf[o + 1] = this.buf[o + 1] * 0.55 + ffWarm[1] * 0.45;
            this.buf[o + 2] = this.buf[o + 2] * 0.55 + ffWarm[2] * 0.45;
          }
          this._p(xi, yi, ffCore);
          if (S >= 1.6 && pulse > 0.78) this._p(xi + 1, yi, ffWarm);
        } else {
          this._p(xi, yi, ffWarm);
        }
      }
    }

    // 5b. V formation of waterbirds crossing at golden hour
    if (amb && amb.flock) {
      const fl = amb.flock;
      const fCol = lin2(pal.mtn_shadow, 0.72, bandC, 0.28);
      const wingS = Math.max(1, Math.round(1.4 * S));
      const span = W + 60 * S;
      const lead = fl.dir > 0 ? fl.p * span - 30 * S : W + 30 * S - fl.p * span;
      for (const bd of fl.list) {
        const xi = Math.round(lead + fl.dir * bd.bx);
        const yi = Math.round(fl.yBase + bd.by + Math.sin(t * 0.9 + bd.phase) * 1.4 * S);
        if (xi < 4 || xi >= W - 4 || yi < 3 || yi >= HOR - 2) continue;
        const flap = Math.sin(t * 6.2 + bd.phase);
        this._p(xi, yi, fCol);
        const tipY = flap > 0.15 ? yi - wingS : flap < -0.2 ? yi + 1 : yi;
        this._p(xi - wingS, tipY, fCol);
        this._p(xi + wingS, tipY, fCol);
      }
    }

    // 7. Araguaney petals drifting in the wind (Feb-May)
    if (amb && amb.petals) {
      const wI = Math.min(1, cond.wind + (amb.windBoost || 0));
      const pA = lin2(pal.sun_body, 0.80, pal.house_window_lit, 0.20);
      const pB = pal.sun_core;
      const drift = 0.35 + 1.15 * wI;
      const areaTop = HOR + 0.18 * (WB - HOR);
      const areaH = Math.max(1, (WB - 4 * S) - areaTop);
      const span = W + 12 * S;
      for (const pt of this.petals) {
        const x = (((pt.x + t * pt.drift * drift) % span) + span) % span - 6 * S
          + Math.sin(t * 1.4 + pt.phase) * 3.0 * S;
        const y = areaTop + (((pt.y - HOR) * 0.6 + t * pt.speed * (0.35 + 0.8 * wI)) % areaH + areaH) % areaH;
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 0 || xi >= W || yi <= HOR || yi >= WB) continue;
        this._p(xi, yi, pt.size > 1 ? pA : pB);
        if (pt.size > 1) this._p(xi + 1, yi, pB);
      }
    }
  }

  // -------------------------------------------------------------- weather
  _drawFog() {
    const { pal, cond, t } = this.cur;
    const W = this.W, WB = this.WB, S = this.S, HOR = this.HOR;
    const tone = lin2(pal.fog, 0.82, pal.sky_hor, 0.18);
    const rowB1 = new Float32Array(WB), rowB2 = new Float32Array(WB);
    for (let y = 0; y < WB; y++) {
      const yy = 96 + (y - HOR) / S; // equivalent logical y (horizon = 96)
      rowB1[y] = Math.exp(-(((yy - 94) / 13) ** 2));
      rowB2[y] = Math.exp(-(((yy - 114) / 10) ** 2)) * 0.72;
    }
    const wisp1 = new Float32Array(W), wisp2 = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = (x + 0.5) / S;
      wisp1[x] = 0.60 + 0.26 * Math.sin(xr * 0.040 - t * 0.30) + 0.12 * Math.cos(xr * 0.09 + t * 0.18);
      wisp2[x] = 0.52 + 0.30 * Math.sin(xr * 0.055 + t * 0.24 + 2.1);
    }
    for (let y = 0; y < WB; y++) {
      const b1 = rowB1[y], b2 = rowB2[y];
      if (b1 < 0.01 && b2 < 0.01) continue;
      for (let x = 0; x < W; x++) {
        const fogOpen = this.cur.amb ? this.cur.amb.fogOpen : 1;
        const density = clamp((b1 * wisp1[x] + b2 * wisp2[x]) * cond.fog * 0.74 * fogOpen, 0, 0.80);
        if (density <= 0.004) continue;
        // Smooth translucent mist: continuous alpha blend of the fog tone
        // over the scene (no quantized steps, no dithering).
        const a = density;
        const o = (y * W + x) * 3;
        const inv = 1 - a;
        this.buf[o] = this.buf[o] * inv + tone[0] * a;
        this.buf[o + 1] = this.buf[o + 1] * inv + tone[1] * a;
        this.buf[o + 2] = this.buf[o + 2] * inv + tone[2] * a;
      }
    }
  }

  // Conditioned chimney smoke + elliptical rain ripples on the lake
  _drawSurfaceWeather() {
    const { pal, cond, t, env } = this.cur;
    const W = this.W, HOR = this.HOR, S = this.S, T = this.terrain;
    // 1. Chimney smoke (cold, afternoon/night, rain, snow or heavy overcast)
    const hour = pseudoParts(this.cur.now).hour;
    const temp = env.temp;
    const heating = temp <= 24.5 || hour >= 18 || hour <= 7 || cond.snow > 0.08 || cond.rain > 0.25 || cond.cloud > 0.78;
    if (heating && cond.rain < 0.65 && this.cabinSmoke) {
      const smHi = lin2(pal.cloud_top, 0.82, pal.sky_hor, 0.18);
      const smLo = lin2(pal.cloud_mid, 0.72, pal.sky_low, 0.28);
      const driftX = (6.0 + 11.5 * cond.wind) * S;
      const cx0 = this.cabinSmoke.x;
      const cy0 = this.cabinSmoke.y;
      for (let i = 0; i < 8; i++) {
        const ph = (t * 0.16 + i / 8.0) % 1.0;
        const px = Math.round(cx0 + ph * driftX + Math.sin(ph * 5.5 + t * 1.1) * 1.4 * S);
        const py = Math.round(cy0 - ph * 22.0 * S);
        if (py < 2 || px >= W - 3) continue;
        if (ph < 0.28) this._rect(px, py, px + 1, py + 1, smHi);
        else if (ph < 0.62) {
          this._rect(px, py, px + 1, py, smHi);
          this._p(px + 1, py - 1, smLo);
          this._p(px - 1, py - 1, smLo);
        } else if (i % 2 === 0) this._p(px, py, smLo);
      }
    }
    // 2. Clean elliptical rain ripples on the lake (appear progressively)
    if (cond.rain > 0.04 && cond.snow < 0.3) {
      const ringHi = lin2(pal.water_light, 0.78, pal.ripple, 0.22);
      const ringLo = pal.ripple;
      const splashK = clamp((cond.rain - 0.04) / 0.55, 0, 1);
      const limit = Math.floor(this.splashes.length * splashK);
      for (let i = 0; i < limit; i++) {
        const sp = this.splashes[i];
        if (sp.y >= T.fgTop[sp.x] - 2) continue;
        const ph = ((t + sp.phase) % sp.period) / sp.period;
        if (ph > 0.58) continue;
        const prog = ph / 0.58;
        this._rippleRing(sp.x, sp.y, prog, ringHi, ringLo);
        if (prog < 0.16) this._p(sp.x, sp.y - 1, ringHi);
      }
    }
    // 3. Clean ripple rings for the passing sun shower
    const amb = this.cur.amb;
    if (amb && amb.sunShower > 0.06) {
      const hi = lin2(pal.water_light, 0.80, pal.sun_body, 0.20);
      const lo = pal.ripple;
      const n = Math.min(12, this.splashes.length);
      for (let i = 0; i < n; i++) {
        const sp = this.splashes[i];
        if (sp.y >= T.fgTop[sp.x] - 2) continue;
        const prog = ((t * 1.3 + sp.phase) % 0.6) / 0.6;
        if (prog <= 0.85) this._rippleRing(sp.x, sp.y, prog, hi, lo);
      }
    }
  }

  _drawWeatherParticles() {
    const { pal, cond, t } = this.cur;
    const W = this.W, WB = this.WB, S = this.S, HOR = this.HOR, H = this.H;
    this._drawSurfaceWeather();

    // 1. Rain: crisp 2-tone streaks, continuous density from 0
    if (cond.rain > 0.01) {
      const count = Math.floor(this.rainDrops.length * Math.min(1, cond.rain * 1.15));
      const rHi = lin2(pal.cloud_top, 0.65, [220, 236, 245], 0.35);
      const rLo = lin2(pal.ripple || pal.cloud_shadow, 0.72, pal.sky_low, 0.28);
      const wrapW = W + 30 * S, wrapH = WB + 20 * S;
      for (let i = 0; i < count; i++) {
        const d = this.rainDrops[i];
        const slantI = d.slant + 0.10;
        const xHead = ((d.x - t * d.speed * slantI) % wrapW + wrapW) % wrapW - 15 * S;
        const yHead = ((d.y + t * d.speed) % wrapH + wrapH) % wrapH - 10 * S;
        const colHead = d.bright ? rHi : rLo;
        const half = (d.steps >> 1) + 1;
        for (let st = 0; st < d.steps; st++) {
          const px = Math.round(xHead + st * slantI);
          const py = Math.round(yHead - st);
          if (px >= 0 && px < W && py >= 0 && py < WB) this._p(px, py, st < half ? colHead : rLo);
        }
      }
    }

    // 1b. Passing sun shower during the rainbow window
    const amb = this.cur.amb;
    if (amb && amb.sunShower > 0.04) {
      const shower = amb.sunShower;
      const count = Math.floor(56 * S * shower);
      const hi = lin2(pal.sun_body, 0.55, pal.cloud_top, 0.45);
      const lo = lin2(pal.sky_low, 0.50, pal.cloud_top, 0.50);
      const slant = 0.32;
      const nLen = Math.max(3, Math.round(3 * S));
      const wrapW = W + 30, wrapH = WB + 20;
      for (let i = 0; i < count; i++) {
        const sp = (115 + (i * 37) % 55) * S;
        const xh = ((((i * 73.1 * S) % wrapW) - t * sp * slant) % wrapW + wrapW) % wrapW - 15;
        const yh = (((i * 41.7 * S) % wrapH + t * sp) % wrapH + wrapH) % wrapH - 10;
        const col = i % 3 ? hi : lo;
        for (let st = 0; st < nLen; st++) {
          const px = Math.round(xh + st * slant);
          const py = Math.round(yh - st);
          if (px >= 0 && px < W && py >= 0 && py < WB) this._p(px, py, col);
        }
      }
    }

    // 2. Snow: crisp flakes
    if (cond.snow > 0.01) {
      const count = Math.floor(this.snowFlakes.length * Math.min(1, cond.snow * 1.25));
      const snHi = [248, 252, 255];
      const snLo = lin2(pal.cloud_top, 0.70, snHi, 0.30);
      for (let i = 0; i < count; i++) {
        const f = this.snowFlakes[i];
        const yi = Math.round(((f.y + t * f.speed) % (WB + 8) + (WB + 8)) % (WB + 8) - 4);
        const xi = Math.round((((f.x + Math.sin(t * f.freq + f.phase) * f.sway + t * f.drift) % W) + W) % W);
        if (!(xi >= 0 && xi < W && yi >= 0 && yi < WB)) continue;
        if (f.big) {
          this._p(xi, yi, snHi);
          this._p(xi + 1, yi, snLo); this._p(xi - 1, yi, snLo); this._p(xi, yi + 1, snLo);
        } else {
          this._p(xi, yi, snLo);
        }
      }
    }

    // 2b. Hail in strong storms
    if (cond.thunder && cond.rain > 0.55) {
      const hailCol = [242, 248, 255];
      const hailK = clamp((cond.rain - 0.55) / 0.35, 0, 1);
      const nHail = Math.round(28 * S * hailK);
      const wrapW2 = W + 20, wrapH2 = WB + 20;
      for (let i = 0; i < nHail; i++) {
        const sp = (155 + (i * 31) % 70) * S;
        const xHead = ((((i * 53.3 * S) % wrapW2) - t * sp * 0.16) % wrapW2 + wrapW2) % wrapW2 - 10;
        const yHead = ((((i * 29.1 * S) % wrapH2) + t * sp) % wrapH2 + wrapH2) % wrapH2 - 10;
        const xi = Math.round(xHead), yi = Math.round(yHead);
        if (xi >= 0 && xi < W && yi >= 0 && yi < WB) {
          this._p(xi, yi, hailCol);
          if (xi + 1 < W && yi + 1 < WB) this._p(xi + 1, yi, mul(hailCol, 0.8));
        }
      }
      for (let i = 0; i < 10; i++) {
        const ph = (t * 1.4 + i * 0.37) % 1.0;
        if (ph > 0.45) continue;
        const bx = Math.floor((i * 43 * S + 17) % (W - 20) + 10);
        const byWater = HOR + Math.round((8 + (i * 7) % 26) * S);
        const hop = Math.sin((Math.PI * ph) / 0.45) * (3.5 * S);
        const yi = Math.round(byWater - hop);
        if (bx >= 0 && bx < W && HOR < yi && yi < WB) this._p(bx, yi, hailCol);
      }
    }

    // 2c. Heat lightning far away (clear night, no storm): flat glow near the horizon
    const heat = this.cur.amb ? this.cur.amb.heatFlash : 0;
    if (heat > 0.02) {
      const flashC = lin2(pal.cloud_top, 0.55, pal.sky_hor, 0.45);
      const yc = HOR * 0.78, sig = HOR * 0.40;
      for (let y = 0; y < HOR; y++) {
        const band = Math.exp(-(((y - yc) / sig) ** 2));
        const q = Math.floor(Math.min(1, band * heat * 0.55) * 5 + 0.5) / 5;
        const a = q * 0.35;
        if (a <= 0) continue;
        for (let x = 0; x < W; x++) this._blendPx(x, y, flashC, a);
      }
    }

    // 3. Lightning (storm): deterministic flash + bolt
    if (cond.thunder) {
      const slot = Math.floor(t / 1.35);
      const r = rand01(slot * 7919 + 13);
      const local = t - slot * 1.35;
      if (r < 0.55 && local < 0.16) {
        const k = 1 - local / 0.16;
        const boltX = Math.round(W * (0.2 + rand01(slot * 31) * 0.6));
        let bx = boltX, by = 10;
        while (by < HOR - 30) {
          const ny = by + Math.round(8 + rand01(slot + by) * 10);
          const nx = bx + Math.round((rand01(slot * 3 + by) - 0.5) * 28);
          this._line(bx, by, nx, ny, [255, 252, 235]);
          for (let d = 1; d <= 2; d++) {
            this._p(nx + d, ny, [220, 228, 240]);
            this._p(nx - d, ny, [200, 214, 232]);
          }
          bx = nx; by = ny;
        }
        const addC = [46 * k, 54 * k, 68 * k];
        for (let y = 0; y < WB; y++) {
          const fac = y < HOR ? 1 : 0.45 * (1 - (y - HOR) / (WB - HOR));
          for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 3;
            this.buf[o] = Math.min(255, this.buf[o] + addC[0] * fac);
            this.buf[o + 1] = Math.min(255, this.buf[o + 1] + addC[1] * fac);
            this.buf[o + 2] = Math.min(255, this.buf[o + 2] + addC[2] * fac);
          }
        }
      }
    }
  }

  // ------------------------------------------------------- ambient events
  // ============================================================ AMBIENT EVENTS
  // Deterministic occasional details (port of ambient.py): meteor showers,
  // ISS, distant airplane, Venus, lunar halo/veil/eclipse, crepuscular rays,
  // heat lightning, rainbow + sun shower, fish jump, wind gusts, fog opening,
  // snow accumulation, Christmas garland, dusk bats, V flock and araguaney
  // petals (Feb-May).
  _updateAmbient(env, cond, sun, moon, nightW, t) {
    const S = this.S, W = this.W, HOR = this.HOR, WB = this.WB;
    const now = this.smoothNow ?? env.nowPseudo;
    const pp = pseudoParts(now);
    const dkey = dateKeyOf(now);
    const amb = {
      meteors: [], satellite: null, airplane: null, venus: null,
      halo: 0, moonVeil: 0, lunarEclipse: 0, godRays: 0, heatFlash: 0,
      windBoost: 0, fogOpen: 1, snowAccum: 0, sunShower: 0, rainbow: 0,
      fish: null, garland: false, bats: null, flock: null, petals: false,
    };
    const dt = this._ambLastT === null ? 0 : clamp(t - this._ambLastT, 0, 0.5);
    this._ambLastT = t;
    if (cond.snow > 0.05) this.snowAccum = Math.min(1, this.snowAccum + dt * (0.025 + 0.030 * cond.snow));
    else this.snowAccum = Math.max(0, this.snowAccum - dt * 0.06);
    amb.snowAccum = this.snowAccum;

    const calmSky = cond.rain < 0.05 && cond.snow < 0.05 && cond.fog < 0.42;

    // --- Shooting stars and dated meteor showers (night)
    if (nightW > 0.32 && cond.cloud < 0.58 && calmSky) {
      const inten = meteorIntensity(pp);
      let win = null;
      if (inten > 0.15) {
        const period = Math.max(2.3, 7.8 - 4.8 * inten);
        const w = cycleWindow("meteor_shower", t, period, 0.78, 0.92, dkey);
        if (w.p !== null) win = w;
      }
      if (!win) {
        const w = cycleWindow("meteor_single", t, 26.0, 0.85, 0.72, dkey);
        if (w.p !== null) win = w;
      }
      if (win) {
        const r = win.rng;
        const dir = r() < 0.72 ? 1 : -1;
        const x0 = dir > 0 ? (0.05 + r() * 0.62) * W : (0.30 + r() * 0.62) * W;
        const y0 = (0.04 + r() * 0.34) * HOR;
        let dx = dir * (18 + r() * 16) * S;
        const dy = (9 + r() * 9) * S;
        if (x0 + dx > W - 4 * S) dx = W - 4 * S - x0;
        if (x0 + dx < 4 * S) dx = 4 * S - x0;
        amb.meteors.push({
          x: x0, y: y0, dx, dy, p: win.p, trail: (10 + r() * 8) * S,
          bright: inten > 0.15 ? 0.85 + 0.15 * inten : 0.75,
        });
      }
    }

    // --- ISS satellite crossing a clear night sky
    if (nightW > 0.42 && cond.cloud < 0.40 && cond.fog < 0.30 && cond.rain < 0.04 && cond.snow < 0.04) {
      const w = cycleWindow("satellite", t, 130.0, 32.0, 0.60, dkey);
      if (w.p !== null) {
        const r = w.rng;
        const dir = r() < 0.5 ? 1 : -1;
        amb.satellite = {
          p: w.p,
          x0: dir > 0 ? -4 * S : W + 4 * S, x1: dir > 0 ? W + 4 * S : -4 * S,
          y0: (0.12 + r() * 0.20) * HOR, y1: (0.22 + r() * 0.28) * HOR,
        };
      }
    }

    // --- Distant airplane (dusk / night, calm sky)
    if ((nightW > 0.28 || (sun && sun.elev < 0.30)) && cond.cloud < 0.68 && cond.fog < 0.50
        && cond.rain < 0.20 && cond.snow < 0.15) {
      const w = cycleWindow("airplane", t, 150.0, 32.0, 0.55, dkey);
      if (w.p !== null) {
        const r = w.rng;
        const dir = r() < 0.5 ? 1 : -1;
        amb.airplane = {
          p: w.p,
          x0: dir > 0 ? -5 * S : W + 5 * S, x1: dir > 0 ? W + 5 * S : -5 * S,
          y0: (0.20 + r() * 0.24) * HOR, y1: (0.14 + r() * 0.22) * HOR,
        };
      }
    }

    // --- Venus (morning / evening star near the horizon)
    if (cond.cloud < 0.55 && cond.fog < 0.30 && cond.rain < 0.05 && cond.snow < 0.05) {
      if (env.sunrise != null) {
        const delta = (now - env.sunrise) / 1000;
        if (delta >= -45 * 60 && delta <= 25 * 60) {
          amb.venus = { x: this.tx(30), y: HOR * 0.55, phase: (delta + 2700) / 4200 };
        }
      }
      if (!amb.venus && env.sunset != null) {
        const delta = (now - env.sunset) / 1000;
        if (delta >= -20 * 60 && delta <= 50 * 60) {
          amb.venus = { x: this.tx(176), y: HOR * 0.53, phase: (delta + 1200) / 4200 };
        }
      }
    }

    // --- Lunar halo, thin cloud veil and lunar eclipses
    if (moon && !moon.day && nightW > 0.28) {
      if (moon.illum > 0.35 && cond.cloud > 0.04 && cond.cloud < 0.55 && cond.fog < 0.50
          && cond.rain < 0.05 && cond.snow < 0.12) {
        const w = cycleWindow("moon_halo", t, 150.0, 48.0, 0.55, dkey);
        amb.halo = envSin(w.p, 0.65);
      }
      const wv = cycleWindow("moon_veil", t, 105.0, 24.0, 0.45, dkey);
      amb.moonVeil = envSin(wv.p, 0.8);
      amb.lunarEclipse = LUNAR_ECLIPSES[dkey] || 0;
    }

    // --- Passing sun shower with rainbow
    if (sun && cond.precipProb >= 0.60 && sun.elev >= 0.10 && sun.elev <= 0.72
        && cond.cloud >= 0.18 && cond.cloud <= 0.82 && cond.rain < 0.05 && cond.snow < 0.02
        && cond.fog < 0.28) {
      const w = cycleWindow("rainbow", t, 140.0, 48.0, 0.82, dkey);
      if (w.p !== null) {
        const p = w.p;
        amb.rainbow = Math.max(0, Math.min(Math.min(1, p / 0.16), Math.min(1, (1 - p) / 0.16)));
        if (p < 0.38) {
          const sp = Math.min(1, p / 0.08) * Math.min(1, (0.38 - p) / 0.14);
          amb.sunShower = Math.max(0, sp) * 0.85;
        }
      }
    }

    // --- Crepuscular rays (low sun + some clouds)
    if (sun && sun.elev >= 0.05 && sun.elev <= 0.42 && cond.cloud >= 0.12 && cond.cloud <= 0.80
        && cond.rain < 0.05 && cond.snow < 0.05 && cond.fog < 0.25) {
      const w = cycleWindow("god_rays", t, 130.0, 32.0, 0.68, dkey);
      amb.godRays = envSin(w.p, 0.7) * (0.65 + 0.35 * cond.cloud);
    }

    // --- Heat lightning far away (clear night, no storm)
    if (nightW > 0.50 && cond.cloud < 0.55 && cond.rain < 0.04 && cond.snow < 0.04
        && cond.fog < 0.35 && !cond.thunder) {
      const w = cycleWindow("heat_lightning", t, 70.0, 0.55, 0.50, dkey);
      if (w.p !== null) {
        if (w.p < 0.36) amb.heatFlash = 1 - w.p / 0.36;
        else if (w.p >= 0.52 && w.p < 0.78) amb.heatFlash = 0.55 * (1 - (w.p - 0.52) / 0.26);
      }
    }

    // --- Occasional wind gust and opening fog bank
    const wg = cycleWindow("wind_gust", t, 60.0, 9.0, 0.62, dkey);
    amb.windBoost = wg.p !== null ? 0.34 * envSin(wg.p, 1.3) : 0;
    if (cond.fog > 0.20) {
      const wf = cycleWindow("fog_open", t, 140.0, 55.0, 0.70, dkey);
      if (wf.p !== null) amb.fogOpen = 1 - 0.48 * envSin(wf.p, 0.8);
    }

    // --- Fish jumping in the lake (short arc, then clean ripple rings)
    if (cond.rain < 0.55 && cond.snow < 0.20 && cond.fog < 0.60) {
      const w = cycleWindow("fish_jump", t, 15.0, 3.2, 0.66, dkey);
      if (w.p !== null) {
        const r = w.rng;
        const x = clamp(Math.round(this.tx(46 + r() * 104)), 6, W - 7);
        const limit = clamp(this.terrain.waterLimitY[x] - 8 * S, HOR + 8 * S, WB - 6 * S);
        const level = clamp(HOR + (0.32 + r() * 0.34) * (WB - HOR), HOR + 6 * S, limit);
        amb.fish = { p: w.p, x, y: level, vx: (r() * 20 - 10) * S, height: (5.0 + r() * 3.5) * S };
      }
    }

    // --- Christmas garland on the cabin (same dates as fireworks)
    amb.garland = (pp.month === 12 && (pp.day === 24 || pp.day === 25 || pp.day === 31))
      || (pp.month === 1 && pp.day === 1);

    // --- Bats leaving the grove at dusk / night
    if (nightW > 0.35 && cond.cloud < 0.72 && cond.rain < 0.10 && cond.snow < 0.10
        && cond.fog < 0.50 && !cond.thunder) {
      const w = cycleWindow("bats", t, 46.0, 12.0, 0.55, dkey);
      if (w.p !== null) {
        const r = w.rng;
        const dir = r() < 0.5 ? 1 : -1;
        const list = [];
        for (let i = 0; i < 3; i++) {
          list.push({
            dx: i * (3.2 + r() * 2.2) * S * (i % 2 ? 1 : -1) * dir,
            dy: (-i * 2.4 + r() * 2.4) * S,
            amp: (4 + r() * 5) * S,
            phase: r() * Math.PI * 2,
            freq: 14 + r() * 5,
            wobble: r() * Math.PI * 2,
          });
        }
        amb.bats = {
          p: w.p, dir, list,
          xStart: dir > 0 ? this.tx(40) : this.tx(170),
          yStart: HOR * (0.26 + r() * 0.14),
          span: (0.30 + r() * 0.25) * W,
        };
      }
    }

    // --- V formation of waterbirds crossing at golden hour
    if (sun && sun.elev >= 0.05 && sun.elev <= 0.45 && cond.cloud < 0.80
        && cond.rain < 0.10 && cond.snow < 0.10 && cond.fog < 0.50) {
      const w = cycleWindow("flock", t, 85.0, 34.0, 0.50, dkey);
      if (w.p !== null) {
        const r = w.rng;
        const dir = r() < 0.5 ? 1 : -1;
        const yBase = (0.16 + r() * 0.20) * HOR;
        const n = 5 + Math.floor(r() * 3);
        const list = [];
        for (let i = 0; i < n; i++) {
          const row = Math.ceil(i / 2);
          const side = i === 0 ? 0 : (i % 2 ? 1 : -1);
          list.push({ bx: -row * 4.5 * S, by: side * row * 2.4 * S, phase: r() * Math.PI * 2 });
        }
        amb.flock = { p: w.p, dir, yBase, list };
      }
    }

    // --- Araguaney petals drifting in the wind (Feb-May)
    amb.petals = pp.month >= 2 && pp.month <= 5 && cond.rain < 0.35 && cond.snow < 0.10;

    this.amb = amb;
    return amb;
  }

  // Sky ambient layer: drawn after stars and before sun/moon/clouds.
  _drawSkyAmbient() {
    const { pal, amb, t } = this.cur;
    if (!amb) return;
    const W = this.W, HOR = this.HOR, S = this.S;
    const starC = lin2(pal.star, 0.6, pal.sun_core, 0.4);
    const tailMid = lin2(starC, 0.65, pal.sky_low, 0.35);
    const tailDim = lin2(starC, 0.35, pal.sky_mid, 0.65);

    // Meteors: solid 3-step trail with a clean dotted tail
    for (const m of amb.meteors) {
      const p = m.p;
      const fade = Math.min(1, p / 0.10) * Math.min(1, (1 - p) / 0.25);
      if (fade <= 0.08) continue;
      const hx = m.x + m.dx * p, hy = m.y + m.dy * p;
      const dl = Math.max(1e-4, Math.hypot(m.dx, m.dy));
      const ux = m.dx / dl, uy = m.dy / dl;
      const steps = Math.max(4, Math.round(m.trail * fade));
      for (let st = 0; st <= steps; st++) {
        const frac = st / Math.max(1, steps);
        if (frac > 0.68 && (st & 1)) continue;
        const c = frac < 0.22 ? starC : frac < 0.60 ? tailMid : tailDim;
        this._p(Math.round(hx - ux * st), Math.round(hy - uy * st), c);
      }
    }

    // Slow satellite with a soft twinkle
    if (amb.satellite) {
      const s = amb.satellite;
      const px = Math.round(s.x0 + (s.x1 - s.x0) * s.p);
      const py = Math.round(s.y0 + (s.y1 - s.y0) * s.p);
      const tw = Math.sin(t * 3.6 + s.p * 18.0) > -0.3;
      this._p(px, py, tw ? starC : tailMid);
      if (S >= 1.8) this._p(px, py + 1, tailDim);
    }

    // Distant airplane: dotted trail + blinking red light
    if (amb.airplane) {
      const a = amb.airplane;
      const p = a.p;
      if (p > 0.04 && p < 0.96) {
        const px = a.x0 + (a.x1 - a.x0) * p;
        const py = a.y0 + (a.y1 - a.y0) * p;
        const prevP = Math.max(0, p - 0.018);
        const tx = a.x0 + (a.x1 - a.x0) * prevP;
        const ty = a.y0 + (a.y1 - a.y0) * prevP;
        let ux = px - tx, uy = py - ty;
        const ul = Math.hypot(ux, uy) || 1;
        ux /= ul; uy /= ul;
        const trailCol = lin2(pal.cloud_shadow, 0.45, pal.sky_mid, 0.55);
        const dots = [2.0, 4.2, 6.8, 9.8];
        for (let k = 0; k < dots.length; k++) {
          const d = dots[k] * S;
          const c = mix(trailCol, pal.sky_mid, 0.16 * k);
          this._p(Math.round(px - ux * d), Math.round(py - uy * d), c);
        }
        const xi = Math.round(px), yi = Math.round(py);
        const blink = Math.floor(t * 2.6) % 2 === 0;
        this._p(xi, yi, blink ? [255, 96, 86] : tailMid);
        this._p(xi - 1, yi, starC);
        if (S >= 1.8) {
          this._p(xi - 1, yi - 1, tailMid);
          this._p(xi + 1, yi, starC);
        }
      }
    }

    // Venus (lucero): bright core with pulsing four-point glint
    if (amb.venus) {
      const v = amb.venus;
      const vx = Math.round(v.x), vy = Math.round(v.y);
      const pulse = Math.sin(t * 0.8 + v.phase * 6.0) > -0.4;
      const core = pal.sun_core;
      const arm = lin2(core, 0.55, pal.sky_low, 0.45);
      this._p(vx, vy, core);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this._p(vx + dx, vy + dy, pulse ? core : arm);
      if (pulse) {
        for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) this._p(vx + dx, vy + dy, arm);
      }
    }

    // Lunar halo (22 deg ring + two parhelia), flat translucent layers
    if (amb.halo > 0.04 && this.cur.moon) {
      const moon = this.cur.moon;
      const cx = moon.x, cy = moon.y, R = moon.r * 2.45;
      const ringW = Math.max(1, 1.3 * S);
      const pad = Math.ceil(3.4 * S + 2);
      const y0 = Math.max(0, Math.floor(cy - R - pad)), y1 = Math.min(HOR, Math.ceil(cy + R + pad));
      const x0 = Math.max(0, Math.floor(cx - R - pad)), x1 = Math.min(W, Math.ceil(cx + R + pad));
      const haloCol = lin2(pal.moon_glow, 0.55, pal.cloud_top, 0.45);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const d = Math.hypot(px - cx, py - cy);
          let a = 0;
          const band = Math.abs(d - R);
          if (band <= ringW) a = 0.30;
          else if (band <= ringW * 2.1) a = 0.13;
          for (const side of [-1, 1]) {
            const d2 = Math.hypot(px - (cx + side * R), py - cy);
            if (d2 <= 1.6 * S) a = Math.max(a, 0.34);
            else if (d2 <= 3.0 * S) a = Math.max(a, 0.15);
          }
          if (a <= 0) continue;
          a = Math.floor(a * amb.halo * 6 + 0.5) / 6;
          if (a > 0) this._blendPx(x, y, haloCol, a);
        }
      }
    }
  }

  // Fish jump: small arc over the lake + clean expanding ripple rings.
  _drawFish() {
    const { amb, pal } = this.cur;
    if (!amb || !amb.fish) return;
    const S = this.S, W = this.W, HOR = this.HOR, WB = this.WB, T = this.terrain;
    const f = amb.fish;
    const ringHi = lin2(pal.water_light, 0.86, pal.ripple, 0.14);
    const ringLo = lin2(pal.ripple, 0.55, pal.water_light, 0.45);
    const jumpT = f.p / 0.45;
    const xAt = (u) => Math.round(f.x + f.vx * (u - 0.5) * 1.6);
    if (jumpT > 0 && jumpT < 1) {
      const xi = xAt(jumpT);
      const yi = Math.round(f.y - Math.sin(Math.PI * jumpT) * f.height);
      const fcol = lin2(pal.boat_light, 0.55, pal.cloud_top, 0.45);
      const tailDir = f.vx >= 0 ? -1 : 1;
      if (xi >= 2 && xi < W - 2 && yi > HOR && yi < Math.min(WB, T.waterLimitY[xi])) {
        this._rect(xi, yi, xi + (S >= 1.5 ? 1 : 0), yi + 1, fcol);
        this._p(xi + tailDir, yi + 1, mul(fcol, 0.78));
        this._p(xi + tailDir * 2, yi + 2, pal.ripple);
      }
    }
    const takeoffX = clamp(xAt(0), 2, W - 3);
    const landingX = clamp(xAt(1), 2, W - 3);
    const prog1 = f.p / 0.75;
    if (prog1 > 0 && prog1 < 1) this._rippleRing(takeoffX, f.y, prog1, ringHi, ringLo, false);
    const prog2 = (f.p - 0.45) / 0.55;
    if (prog2 > 0 && prog2 < 1) this._rippleRing(landingX, f.y, prog2, ringHi, ringLo, false);
    // Small clean splashes where the fish leaves and re-enters the water.
    const sy = Math.round(f.y);
    if (f.p > 0.02 && f.p < 0.16) {
      this._p(takeoffX - 1, sy - 1, ringHi); this._p(takeoffX + 1, sy - 1, ringHi); this._p(takeoffX, sy - 2, ringHi);
    }
    if (f.p > 0.42 && f.p < 0.56) {
      this._p(landingX - 1, sy - 1, ringHi); this._p(landingX + 1, sy - 1, ringHi); this._p(landingX, sy - 2, ringHi);
    }
  }

  // Front ambient layer (after clouds, before mountains): crepuscular rays,
  // rainbow, fireworks and bats.
  _drawAmbient() {
    const { pal, cond, sun, t, now, amb } = this.cur;
    const W = this.W, HOR = this.HOR, S = this.S;

    // --- Crepuscular rays: flat quantized beams from the low sun
    if (amb && amb.godRays > 0.04 && sun) {
      const sx = sun.x, sy = sun.y;
      const beamCol = lin2(pal.sun_body, 0.45, pal.sky_hor, 0.55);
      const nearR = 8 * S, rampR = 18 * S, farR = W * 0.72;
      const x0 = Math.max(0, Math.floor(sx - farR)), x1 = Math.min(W, Math.ceil(sx + farR));
      for (let y = 0; y < HOR - 1; y++) {
        const dy = y + 0.5 - sy;
        for (let x = x0; x < x1; x++) {
          const dx = x + 0.5 - sx;
          const dist = Math.hypot(dx, dy);
          if (dist < nearR || dist > farR) continue;
          const ang = Math.atan2(dy, dx);
          const pattern = 0.5 + 0.5 * Math.sin(ang * 13.0 + 0.7 * Math.sin(ang * 3.0) + t * 0.15);
          const beams = clamp01((pattern - 0.56) / 0.44);
          if (beams <= 0) continue;
          const near = clamp01((dist - nearR) / rampR);
          const far = clamp01(1 - dist / farR);
          const m = beams * near * far * amb.godRays * 0.55;
          const q = Math.floor(m * 5 + 0.5) / 5;
          if (q > 0) this._blendPx(x, y, beamCol, q * 0.5);
        }
      }
    }

    // --- Rainbow with a passing shower
    if (amb && amb.rainbow > 0.04) {
      const rb = amb.rainbow;
      const cx = W * 0.5, cy = HOR + 26 * S, rOut = 80 * S, bw = Math.max(1.5, 1.85 * S);
      const colors = [[255, 102, 92], [255, 166, 88], [255, 226, 118], [126, 214, 138], [98, 202, 236], [104, 148, 242], [168, 118, 224]];
      // Flat translucent arcs: uniform alpha per frame, no dithering.
      const alpha = clamp(rb * 0.62, 0, 0.62);
      const inv = 1 - alpha;
      for (let y = Math.max(0, Math.floor(cy - rOut - 4)); y < HOR - 2; y++) {
        for (let x = 0; x < W; x++) {
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          const band = Math.floor((rOut - dist) / bw);
          if (band < 0 || band >= 7) continue;
          const c = colors[band];
          const o = (y * W + x) * 3;
          this.buf[o] = this.buf[o] * inv + c[0] * alpha;
          this.buf[o + 1] = this.buf[o + 1] * inv + c[1] * alpha;
          this.buf[o + 2] = this.buf[o + 2] * inv + c[2] * alpha;
        }
      }
    }

    // --- Fireworks (24/25/31 Dec, 1 Jan; night)
    const pp = pseudoParts(now);
    const isFireworkDate = (pp.month === 12 && (pp.day === 24 || pp.day === 25 || pp.day === 31))
      || (pp.month === 1 && pp.day === 1);
    const mod = pp.hour * 60 + pp.minute;
    if (isFireworkDate && this.cur.nightW > 0.45 && cond.rain < 0.45 && cond.cloud < 0.92
        && (mod >= 19 * 60 || mod <= 60)) {
      const FW_COLORS = [[255, 214, 120], [255, 120, 108], [124, 224, 208], [255, 150, 198], [180, 160, 255]];
      for (let s = 0; s < 3; s++) {
        const period = 4.8 + s * 2.3;
        const slot = Math.floor((t + s * 2.1) / period);
        const lt = ((t + s * 2.1) % period) / 1.55;
        if (lt >= 1) continue;
        if (rand01(slot * 101 + s * 17) < 0.25) continue;
        const cx = W * (0.22 + rand01(slot * 57 + s) * 0.56);
        const cy = 26 + rand01(slot * 91 + s * 3) * (HOR * 0.42);
        const col = FW_COLORS[(slot + s) % FW_COLORS.length];
        const hi = col.map((v) => Math.min(255, v + 52));
        const fade = Math.pow(1 - lt, 1.05);
        const rad = (16 + rand01(slot * 13 + s) * 10) * S;
        const expand = 1 - Math.pow(1 - lt, 2.4);
        const rays = 16;
        for (let k = 0; k < rays; k++) {
          const ang = (2 * Math.PI * k) / rays;
          const rr = rad * expand * (0.8 + rand01(slot * 7 + k) * 0.25);
          const px = Math.round(cx + Math.cos(ang) * rr);
          const py = Math.round(cy + Math.sin(ang) * rr * 0.86 + 7 * S * lt * lt);
          if (py >= HOR - 2 || py < 0) continue;
          if (fade > 0.22) this._p(px, py, fade > 0.55 ? hi : col);
          const tx = Math.round(cx + (px - cx) * 0.45), ty = Math.round(cy + (py - cy) * 0.45);
          if (fade > 0.35) this._p(tx, ty, mix(col, pal.sky_mid, 0.4));
        }
      }
    }

    // --- Bats leaving the grove (dusk / night)
    if (amb && amb.bats) {
      const b = amb.bats;
      const col = lin2(pal.tree_dark, 0.72, pal.band, 0.28);
      for (const bat of b.list) {
        const x = b.xStart + b.dir * b.span * b.p + bat.dx + Math.sin(b.p * 14 + bat.wobble) * 2.5 * S;
        const y = b.yStart + bat.dy - Math.sin(Math.PI * b.p) * bat.amp + Math.sin(b.p * 24 + bat.wobble) * 1.5 * S;
        const xi = Math.round(x), yi = Math.round(y);
        if (yi < 2 || yi >= HOR - 2) continue;
        const flap = Math.sin(t * bat.freq + bat.phase);
        this._p(xi, yi, col);
        this._p(xi - 1, yi, col);
        this._p(xi + 1, yi, col);
        if (flap > 0.1) { this._p(xi - 2, yi - 1, col); this._p(xi + 2, yi - 1, col); }
        else if (flap < -0.1) { this._p(xi - 2, yi + 1, col); this._p(xi + 2, yi + 1, col); }
      }
    }
  }
}
