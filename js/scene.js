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

// Fast smooth sine lookup for per-pixel water shimmer phases (1024 bins).
const SIN_N = 1024;
const SIN_STEP = SIN_N / (Math.PI * 2);
const SIN_LUT = new Float32Array(SIN_N);
for (let i = 0; i < SIN_N; i++) SIN_LUT[i] = Math.sin((i / SIN_N) * Math.PI * 2);
const sinFast = (a) => SIN_LUT[((a * SIN_STEP) | 0) & (SIN_N - 1)];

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
    this._initForegroundFlora();
  }

  // ================================================================ INIT
  _initStars() {
    const r = makeRng(1919);
    this.stars = [];
    // Keep the same star density in the wider landscape sky.
    const nStars = Math.max(140, Math.round((150 * this.W * this.HOR) / (VIEW_W * HORIZON)));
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

    // Milky Way: precomputed soft diagonal band with star dust and a dark rift
    // (only drawn on clear dark nights; crisp tiny stars on top for depth).
    const W = this.W, HOR = this.HOR;
    const mw = new Float32Array(W * HOR);
    const mwCurve = (nx) => 0.12 + 0.34 * nx + 0.055 * Math.sin(nx * 5.2 + 0.5) + 0.025 * Math.sin(nx * 11.0 + 1.8);
    for (let y = 0; y < HOR; y++) {
      const ny = y / Math.max(1, HOR - 1);
      for (let x = 0; x < W; x++) {
        const nx = x / Math.max(1, W - 1);
        const curve = mwCurve(nx);
        const width = 0.075 + 0.045 * nx;
        const dy = (ny - curve) / width;
        const band = Math.exp(-dy * dy * 0.5);
        if (band < 0.01) continue;
        const tex = 0.55 + 0.22 * Math.sin(x * 0.043 + y * 0.088 + 1.2 * Math.sin(y * 0.05))
          + 0.14 * Math.sin(x * 0.105 - y * 0.061 + 2.0) + 0.09 * Math.sin(y * 0.17 + x * 0.02);
        const rift = Math.exp(-(((ny - curve - 0.018 * Math.sin(nx * 12 + 1.1)) / (0.018 + 0.012 * nx)) ** 2));
        const darkRift = 0.55 * clamp01(0.5 + 0.5 * Math.sin(nx * 20 + 0.7));
        mw[y * W + x] = clamp01(band * (0.38 + 0.62 * tex) * (1 - 0.62 * rift * darkRift) * 0.82);
      }
    }
    this.milkyWay = mw;
    this.milkyStars = [];
    const rm = makeRng(2323);
    const nMilky = Math.max(70, Math.round((130 * W * HOR) / (VIEW_W * HORIZON)));
    for (let i = 0; i < nMilky; i++) {
      const nx = rm();
      const jitter = (rm() + rm() + rm() - 1.5) * 1.5;
      const ny = mwCurve(nx) + jitter * (0.075 + 0.045 * nx);
      if (ny < 0.02 || ny > 0.985) continue;
      this.milkyStars.push({
        x: Math.round(nx * (W - 1)),
        y: Math.round(ny * (HOR - 1)),
        b: 0.28 + rm() * 0.68,
        phase: rm() * Math.PI * 2,
        speed: 1.0 + rm() * 1.7,
        warm: rm() < 0.35,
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
      // Extra sunlit crown puffs for a fluffier cumulus silhouette.
      puffs.push([-R * (0.36 + r() * 0.24), -R * (1.06 + r() * 0.12), R * (0.38 + r() * 0.10)]);
      puffs.push([R * (0.38 + r() * 0.24), -R * (1.04 + r() * 0.12), R * (0.35 + r() * 0.10)]);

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
      const puffId = new Int16Array(w * h).fill(-1);
      for (let pi = 0; pi < puffs.length; pi++) {
        const [cx, cy, rad] = puffs[pi];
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
                puffId[idx] = pi;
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
      const edgeA = new Float32Array(ww * hh);
      const shade = new Float32Array(ww * hh);
      const nxArr = new Float32Array(ww * hh);
      const rim = new Uint8Array(ww * hh);
      const cid = new Int16Array(ww * hh).fill(-1);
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
          cid[dst] = puffId[src];
          const above = y > 0 ? inside[(y - 1 + y0) * w + (x + x0)] : 0;
          if (!above) rim[dst] = 1;
        }
      }
      // Crisp 1 px cloudy silhouette rim (fractional alpha from 8-neighbour
      // mask coverage) plus lobe crease/rim shading where puffs overlap.
      const lobe = new Float32Array(ww * hh);
      for (let y = 0; y < hh; y++) {
        for (let x = 0; x < ww; x++) {
          const dst = y * ww + x;
          if (!mask[dst]) continue;
          let nb = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const yy = y + dy, xx = x + dx;
              if (yy >= 0 && yy < hh && xx >= 0 && xx < ww && mask[yy * ww + xx]) nb++;
            }
          }
          edgeA[dst] = nb === 8 ? 1 : 0.64 + 0.36 * (nb / 8);
          const id = cid[dst];
          if (id >= 0) {
            let adj = 0;
            const up = y > 0 && mask[(y - 1) * ww + x];
            const dn = y + 1 < hh && mask[(y + 1) * ww + x];
            const lf = x > 0 && mask[y * ww + x - 1];
            const rt = x + 1 < ww && mask[y * ww + x + 1];
            if (up && cid[(y - 1) * ww + x] >= 0 && cid[(y - 1) * ww + x] !== id) adj += 0.18;
            else if (!up) adj += 0.04;
            if (dn && cid[(y + 1) * ww + x] >= 0 && cid[(y + 1) * ww + x] !== id) adj -= 0.26;
            if (lf && cid[y * ww + x - 1] >= 0 && cid[y * ww + x - 1] !== id) adj += 0.11;
            if (rt && cid[y * ww + x + 1] >= 0 && cid[y * ww + x + 1] !== id) adj -= 0.15;
            lobe[dst] = adj;
          }
        }
      }
      sprites.push({ w: ww, h: hh, mask, edgeA, shade, lobe, nx: nxArr, rim });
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

    // ---- Subtle foliage/hill texture maps (no hard lines on the cliffs).
    // Precomputed once so the soft leaf/grove mottling stays stable at every
    // canvas size (no per-frame trig, no dithering).
    const vegTex = new Int8Array(size);  // 1 lit leaf clump, -1 shaded clump
    const hillTex = new Int8Array(size); // 1 lit grove, -1 shaded grove
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        const xr = xs[x];
        if (midMask[idx]) {
          if (tonesL[idx] >= 6 || tonesR[idx] >= 6) {
            const dy = dyM[idx];
            const va = Math.sin(xr * 0.92 + 0.50 * Math.sin(dy * 0.39 + xr * 0.15) + 0.4);
            const vb = Math.sin(dy * 0.84 + 0.45 * Math.sin(xr * 0.36 + 1.2) + 0.9);
            const vv = va * vb + 0.18 * Math.sin(xr * 1.75 + dy * 1.10);
            vegTex[idx] = vv > 0.44 ? 1 : (vv < -0.46 ? -1 : 0);
          }
        } else if (hfMask[idx] || hbMask[idx]) {
          const isFront = !!hfMask[idx];
          const hdy = isFront ? dyF[idx] : dyB[idx];
          const ha = Math.sin(xr * 0.68 + 0.85 * Math.sin(hdy * 0.52 + xr * 0.11));
          const hb2 = Math.sin(hdy * 1.02 + 0.65 * Math.sin(xr * 0.42 + 1.2) + 0.7);
          const hv = ha * hb2 + 0.16 * Math.sin(xr * 1.50 - hdy * 0.60);
          hillTex[idx] = hv > 0.40 ? 1 : (hv < -0.42 ? -1 : 0);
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
      dyM, dyF, dyB, capZone, hazeMask, snowDepth, vegTex, hillTex, farTop, midTop, hbTop, hfTop,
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

  // Foreground flora: grass tufts, corner broad-leaf rosettes, small meadow
  // flowers and lily pads on the lake. Deterministic (seeded) and laid out in
  // canvas pixels so it fills any aspect width (portrait, wide, widget).
  _initForegroundFlora() {
    const r = makeRng(4242);
    const S = this.S, W = this.W, H = this.H, HOR = this.HOR, LW = this.LW, T = this.terrain;
    const X = (x) => clamp(Math.round(x), 0, W - 1);

    // 1. Grass tufts: low meadow along the ridge, tall lush blades at corners
    // and a deeper foreground row that fills the bank.
    this.fgGrass = [];
    const nTufts = Math.max(105, Math.round((175 * W) / 390));
    for (let i = 0; i < nTufts; i++) {
      const u = ((i + 0.15 + r() * 0.7) / nTufts) * LW;
      const xi = X(u * S);
      const edge = clamp01(Math.exp(-((u / 31) ** 2)) + Math.exp(-(((LW - u) / 31) ** 2)));
      const rowRoll = r();
      const top = T.fgTop[xi];
      const maxDepth = Math.max(0.5, (H - 1 - top) / S - 0.2);
      const deepProb = 0.20 + 0.40 * edge;
      const deepRow = rowRoll > 1 - deepProb;
      let depth = deepRow ? 4.5 + r() * 24.0 : (rowRoll < 0.52 ? 0.3 + r() * 1.5 : 1.8 + r() * 4.4);
      depth = Math.min(depth, maxDepth);
      const baseY = top + depth * S;
      const phase = r() * Math.PI * 2;
      const nBlades = 3 + Math.floor(r() * 3) + (edge > 0.45 ? 1 : 0);
      const blades = [];
      const hBase = deepRow
        ? (depth * 0.80 + 1.4 + r() * 2.4 + edge * (4.6 + r() * 4.8)) * S
        : (3.4 + r() * 3.2 + edge * (8.0 + r() * 10.0)) * S;
      const tall = !deepRow && rowRoll >= 0.56 ? 1.18 + r() * 0.46 : 1;
      for (let b = 0; b < nBlades; b++) {
        const leanPx = ((r() * 2 - 1) * 1.6 + (r() < 0.5 ? -1 : 1) * edge * 1.4) * S;
        const bh = hBase * (0.62 + r() * 0.62) * tall;
        blades.push({
          dx: (r() * 2 - 1) * 1.25 * S,
          h: bh,
          lean: leanPx,
          w: Math.max(0.9, (0.66 + r() * 0.36) * S),
          tone: r(),
          curve: 0.35 + r() * 0.35,
          deep: deepRow,
        });
      }
      this.fgGrass.push({ x: xi, baseY, phase, blades, edge, row: rowRoll });
    }
    this.fgGrass.sort((a, b) => a.baseY - b.baseY);

    // 2. Broad-leaf rosettes near the bottom corners.
    this.fgRosettes = [];
    const nCorner = Math.max(4, Math.round(4 * (LW / 210)));
    const perSide = nCorner >= 5 ? 3 : 2;
    const cornerU = [];
    for (let side = 0; side < 2; side++) {
      for (let k = 0; k < perSide; k++) {
        const u = side === 0 ? 1.8 + k * 6.4 + r() * 2.2 : LW - 2.6 - k * 6.4 - r() * 2.2;
        cornerU.push([side, u]);
      }
    }
    for (const [side, u] of cornerU) {
      const xi = X(u * S);
      if (T.fgTop[xi] >= H - 1) continue;
      const bankDepth = Math.max(6 * S, H - T.fgTop[xi]);
      const baseY = Math.min(H - 0.5 * S, Math.max(T.fgTop[xi] + 1.5 * S, H - (0.9 + r() * 2.4) * S));
      const maxL = clamp(bankDepth * (0.95 + r() * 0.42), 10 * S, 44 * S);
      const nLeaves = 10 + Math.floor(r() * 5);
      const leaves = [];
      for (let l = 0; l < nLeaves; l++) {
        const lt = nLeaves > 1 ? l / (nLeaves - 1) : 0.5;
        const spread = (lt * 2 - 1) * (0.98 + r() * 0.18);
        const ang = -Math.PI / 2 + spread + (side === 0 ? 0.14 : -0.14);
        const len = maxL * (0.52 + r() * 0.48) * (1 - 0.22 * Math.abs(spread));
        const width = Math.max(2.1, (1.12 + r() * 0.76) * S);
        const tone = r();
        const droop = (0.10 + r() * 0.22) * len * (l % 2 ? 1 : -0.5);
        leaves.push({ ang, len, width, tone, droop });
      }
      // Back (outer) leaves first, then inner leaves.
      leaves.sort((a, b) => Math.abs(b.ang + Math.PI / 2) - Math.abs(a.ang + Math.PI / 2));
      this.fgRosettes.push({ x: xi, baseY, leaves, side });
    }
    // 2b. Lakeside leaf fans rooted at the bank-top corners so they rise into
    // the visible lake above the HUD panel.
    for (let side = 0; side < 2; side++) {
      for (let k = 0; k < 2; k++) {
        const u = side === 0 ? 3.2 + k * 8.4 + r() * 1.8 : LW - 3.8 - k * 8.4 - r() * 1.8;
        const xi = X(u * S);
        const baseY = T.fgTop[xi] - (0.3 + r() * 0.9) * S;
        const maxL = (9.5 + r() * 9.5) * S;
        const nLeaves = 7 + Math.floor(r() * 3);
        const leaves = [];
        for (let l = 0; l < nLeaves; l++) {
          const lt = nLeaves > 1 ? l / (nLeaves - 1) : 0.5;
          const spread = (lt * 2 - 1) * (0.90 + r() * 0.16);
          const ang = -Math.PI / 2 + spread + (side === 0 ? 0.12 : -0.12);
          const len = maxL * (0.55 + r() * 0.45) * (1 - 0.18 * Math.abs(spread));
          const width = Math.max(1.45, (0.78 + r() * 0.52) * S);
          leaves.push({ ang, len, width, tone: r(), droop: (0.08 + r() * 0.16) * len * (l % 2 ? 1 : -0.4) });
        }
        leaves.sort((a, b) => Math.abs(b.ang + Math.PI / 2) - Math.abs(a.ang + Math.PI / 2));
        this.fgRosettes.push({ x: xi, baseY, leaves, side, edgeFan: true });
      }
    }

    // 3. Small meadow flowers on thin stems.
    this.fgFlowers = [];
    const nFlowers = Math.max(16, Math.round((26 * LW) / 210));
    for (let i = 0; i < nFlowers; i++) {
      const u = (0.06 + 0.88 * ((i + 0.2 + r() * 0.6) / nFlowers)) * LW;
      const xi = X(u * S);
      const top = T.fgTop[xi];
      const kk = r();
      const kind = kk < 0.42 ? 0 : (kk < 0.74 ? 1 : 2);
      this.fgFlowers.push({
        x: xi,
        baseY: top + (0.8 + r() * 3.6) * S,
        stemH: (3.4 + r() * 4.4) * S,
        kind,
        phase: r() * Math.PI * 2,
        size: (1.12 + r() * 0.62) * S,
        lean: (r() * 2 - 1) * 0.9 * S,
      });
    }

    // 3b. Tall foreground reeds/sedges framing the sides and rising above
    // the bank into the lake (with a few cattail heads on the tallest stems).
    this.fgTallReeds = [];
    const addReedClump = (u, n, hMin, hMax, withHead) => {
      const xi = X(clamp(u, 0.5, LW - 0.5) * S);
      const clump = {
        x: xi,
        baseY: T.fgTop[xi] + (0.3 + r() * 2.4) * S,
        phase: r() * Math.PI * 2,
        blades: [],
      };
      for (let b = 0; b < n; b++) {
        const hh = (hMin + r() * (hMax - hMin)) * S;
        const dir = r() < 0.5 ? -1 : 1;
        const k = hMax > 0 ? hh / (hMax * S) : 0.5;
        clump.blades.push({
          dx: (r() * 2 - 1) * 2.4 * S,
          h: hh,
          lean: dir * (1.0 + r() * 4.2) * S * (0.35 + k * 0.9),
          w: Math.max(1.0, (0.78 + r() * 0.48) * S),
          tone: r(),
          head: !!(withHead && b < 2 && k > 0.45),
          phase: r() * Math.PI * 2,
        });
      }
      this.fgTallReeds.push(clump);
    };
    const leftAnchors = [2.6, 6.2, 10.8, 16.2, 23.0, 31.5];
    const rightAnchors = leftAnchors.map((x) => LW - x);
    for (let i = 0; i < leftAnchors.length; i++) {
      addReedClump(leftAnchors[i], 5 + (i % 2), 14 - i * 1.2, 34 - i * 2.6, i < 3);
      addReedClump(rightAnchors[i], 5 + (i % 2), 14 - i * 1.2, 34 - i * 2.6, i < 3);
    }
    if (LW > 260) {
      addReedClump(1.6, 6, 16, 34, true);
      addReedClump(LW - 1.6, 6, 16, 34, true);
    }

    // 3c. Low broad-leaf ground cover scattered over the foreground bank.
    this.fgCover = [];
    const nCover = Math.max(42, Math.round((108 * LW) / 210));
    for (let i = 0; i < nCover; i++) {
      const u = ((i + 0.2 + r() * 0.6) / nCover) * LW;
      const xi = X(u * S);
      const top = T.fgTop[xi];
      const maxD = (H - 1 - top) / S - 1.2;
      if (maxD < 3) continue;
      const depth = 2.4 + r() * Math.max(1, maxD - 2.6);
      const size = (1.05 + r() * 1.15) * S;
      const nLeaf = 3 + Math.floor(r() * 2);
      const leaves = [];
      for (let l = 0; l < nLeaf; l++) {
        const ang = -Math.PI / 2 + (l - (nLeaf - 1) / 2) * 0.95 + (r() * 2 - 1) * 0.2;
        leaves.push({ ang, len: size * (0.8 + r() * 0.5), w: Math.max(0.85, size * (0.45 + r() * 0.22)), tone: r() });
      }
      this.fgCover.push({ x: xi, y: top + depth * S, leaves, phase: r() * Math.PI * 2 });
    }
    this.fgCover.sort((a, b) => a.y - b.y);

    // 4. Lily pads + lotus blossoms floating near the foreground banks.
    this.lilies = [];
    const C = this.X0;
    const addCluster = (uCenter, count, flower) => {
      for (let i = 0; i < count; i++) {
        const uu = clamp(uCenter + (r() * 2 - 1) * 6.5, 3, LW - 3);
        const xi = X(uu * S);
        const limit = T.waterLimitY[xi];
        if (limit <= HOR + 8 * S) continue;
        const rx = (2.0 + r() * 2.45) * S;
        const ry = Math.max(0.72, rx * (0.36 + r() * 0.08));
        const y = limit - (4.5 + r() * 25.0) * S;
        if (y - ry < HOR + 4 * S || y + ry > limit - 0.5) continue;
        this.lilies.push({
          x: uu * S, y, rx, ry,
          phase: r() * Math.PI * 2,
          notch: (r() * 2 - 1) * 0.8,
          tone: r(),
          flower: !!(flower && i === 0),
        });
      }
    };
    addCluster(C + 22, 4, false);
    addCluster(C + 37, 3, false);
    addCluster(C + 88, 4, true);
    addCluster(C + 141, 3, false);
    addCluster(C + 158, 4, true);
    addCluster(C + 173, 2, false);
    if (LW > 260) {
      addCluster(14, 3, false);
      addCluster(LW - 14, 3, true);
    }
    this.lilies.sort((a, b) => a.y - b.y);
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

  // Smooth radial glow: additive or alpha blend with quadratic falloff.
  _glow(cx, cy, r, col, k, additive = false) {
    if (r <= 0 || k <= 0) return;
    const W = this.W, H = this.H, buf = this.buf;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
    const invR = 1 / r;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= r) continue;
        const f = 1 - d * invR;
        const a = f * f * k;
        const o = (y * W + x) * 3;
        if (additive) {
          buf[o] += col[0] * a; buf[o + 1] += col[1] * a; buf[o + 2] += col[2] * a;
        } else {
          const inv = 1 - a;
          buf[o] = buf[o] * inv + col[0] * a;
          buf[o + 1] = buf[o + 1] * inv + col[1] * a;
          buf[o + 2] = buf[o + 2] * inv + col[2] * a;
        }
      }
    }
  }

  // Anti-aliased line segment with fractional distance coverage. Uses a fast
  // scanline coverage path (major axis rows/columns + round caps) and inlines
  // buffer writes; it is called thousands of times per frame by the foliage.
  _lineAA(x0, y0, x1, y1, c, width = 1, alpha = 1) {
    if (alpha <= 0.004) return;
    const W = this.W, H = this.H, buf = this.buf;
    const dx = x1 - x0, dy = y1 - y0;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const len = Math.sqrt(dx * dx + dy * dy);
    const half = Math.max(0.5, width * 0.5);
    const reach = half + 0.5;
    const c0 = c[0], c1 = c[1], c2 = c[2];
    const blend = (x, y, cov) => {
      const o = (y * W + x) * 3;
      if (cov >= 0.995) { buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2; }
      else { const inv = 1 - cov; buf[o] = buf[o] * inv + c0 * cov; buf[o + 1] = buf[o + 1] * inv + c1 * cov; buf[o + 2] = buf[o + 2] * inv + c2 * cov; }
    };
    if (len < 1e-4) {
      const xa = Math.max(0, Math.floor(x0 - reach)), xb = Math.min(W - 1, Math.ceil(x0 + reach));
      const ya = Math.max(0, Math.floor(y0 - reach)), yb = Math.min(H - 1, Math.ceil(y0 + reach));
      for (let y = ya; y <= yb; y++) {
        const ddy = y + 0.5 - y0;
        for (let x = xa; x <= xb; x++) {
          const ddx = x + 0.5 - x0;
          const cov = (reach - Math.sqrt(ddx * ddx + ddy * ddy)) * alpha;
          if (cov > 0.008) blend(x, y, cov > 1 ? 1 : cov);
        }
      }
      return;
    }
    if (ady >= adx) {
      const invDy = 1 / dy;
      const cosS = ady / len;
      const xRad = reach / cosS;
      const yA = Math.max(0, Math.floor(Math.min(y0, y1) - reach));
      const yB = Math.min(H - 1, Math.ceil(Math.max(y0, y1) + reach));
      for (let y = yA; y <= yB; y++) {
        const py = y + 0.5;
        const t = (py - y0) * invDy;
        if (t >= 0 && t <= 1) {
          const lx = x0 + dx * t;
          const xa = Math.max(0, Math.floor(lx - xRad)), xb = Math.min(W - 1, Math.ceil(lx + xRad));
          for (let x = xa; x <= xb; x++) {
            const covT = (reach - Math.abs(x + 0.5 - lx) * cosS);
            if (covT <= 0.008) continue;
            let cov = covT * alpha;
            if (cov > 1) cov = 1;
            blend(x, y, cov);
          }
        } else {
          const ex = t < 0 ? x0 : x1, ey = t < 0 ? y0 : y1;
          const ddy = py - ey;
          const rad2 = reach * reach - ddy * ddy;
          if (rad2 <= 0) continue;
          const rad = Math.sqrt(rad2);
          const xa = Math.max(0, Math.floor(ex - rad)), xb = Math.min(W - 1, Math.ceil(ex + rad));
          for (let x = xa; x <= xb; x++) {
            const ddx = x + 0.5 - ex;
            const covT = reach - Math.sqrt(ddx * ddx + ddy * ddy);
            if (covT <= 0.008) continue;
            let cov = covT * alpha;
            if (cov > 1) cov = 1;
            blend(x, y, cov);
          }
        }
      }
    } else {
      const invDx = 1 / dx;
      const cosS = adx / len;
      const yRad = reach / cosS;
      const xA = Math.max(0, Math.floor(Math.min(x0, x1) - reach));
      const xB = Math.min(W - 1, Math.ceil(Math.max(x0, x1) + reach));
      for (let x = xA; x <= xB; x++) {
        const px = x + 0.5;
        const t = (px - x0) * invDx;
        if (t >= 0 && t <= 1) {
          const ly = y0 + dy * t;
          const ya = Math.max(0, Math.floor(ly - yRad)), yb = Math.min(H - 1, Math.ceil(ly + yRad));
          for (let y = ya; y <= yb; y++) {
            const covT = (reach - Math.abs(y + 0.5 - ly) * cosS);
            if (covT <= 0.008) continue;
            let cov = covT * alpha;
            if (cov > 1) cov = 1;
            blend(x, y, cov);
          }
        } else {
          const ex = t < 0 ? x0 : x1, ey = t < 0 ? y0 : y1;
          const ddx = px - ex;
          const rad2 = reach * reach - ddx * ddx;
          if (rad2 <= 0) continue;
          const rad = Math.sqrt(rad2);
          const ya = Math.max(0, Math.floor(ey - rad)), yb = Math.min(H - 1, Math.ceil(ey + rad));
          for (let y = ya; y <= yb; y++) {
            const ddy = y + 0.5 - ey;
            const covT = reach - Math.sqrt(ddx * ddx + ddy * ddy);
            if (covT <= 0.008) continue;
            let cov = covT * alpha;
            if (cov > 1) cov = 1;
            blend(x, y, cov);
          }
        }
      }
    }
  }

  // Anti-aliased elliptical water ring (used by ripples, wake and fish rings).
  _ringAA(cx, cy, rx, ry, col, alpha, thickness = 1, dashPhase = -1) {
    const W = this.W, HOR = this.HOR, WB = this.WB, T = this.terrain;
    if (rx <= 0 || ry <= 0 || alpha <= 0.004) return;
    const pad = thickness + 2;
    const x0 = Math.max(0, Math.floor(cx - rx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + rx + pad));
    const y0 = Math.max(HOR + 1, Math.floor(cy - ry - pad)), y1 = Math.min(WB - 1, Math.ceil(cy + ry + pad));
    if (x0 > x1 || y0 > y1) return;
    const irx2 = 1 / (rx * rx), iry2 = 1 / (ry * ry);
    const irx4 = irx2 * irx2, iry4 = iry2 * iry2;
    const half = thickness * 0.5;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        if (y >= Math.min(WB, T.waterLimitY[x])) continue;
        const dx = x + 0.5 - cx;
        const rho = Math.sqrt(dx * dx * irx2 + dy * dy * iry2);
        const grad = Math.sqrt(dx * dx * irx4 + dy * dy * iry4);
        const dist = Math.abs(rho - 1) / Math.max(1e-6, grad);
        const cov = clamp(half + 0.6 - dist, 0, 1);
        if (cov <= 0.01) continue;
        let a = cov * alpha;
        if (dashPhase >= 0) {
          const ang = Math.atan2(dy / ry, dx / rx);
          const seg = Math.sin(ang * 18 + dashPhase);
          if (seg < -0.3) continue;
          a *= clamp(seg * 2.2 + 0.66, 0, 1);
        }
        this._blendPx(x, y, col, a);
      }
    }
  }

  // Anti-aliased filled ellipse with smooth two-tone volume shading
  // (32-bit primitive for plants, produce, fish, pellets and props).
  _ellipseAA(cx, cy, rx, ry, colLit, colShade = null, alpha = 1, rot = 0) {
    const W = this.W, H = this.H, buf = this.buf;
    if (rx <= 0 || ry <= 0 || alpha <= 0.004) return;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    // Tight AABB of the rotated ellipse (huge win for long, thin leaves).
    const ex = Math.sqrt(rx * rx * cr * cr + ry * ry * sr * sr) + 0.75;
    const ey = Math.sqrt(rx * rx * sr * sr + ry * ry * cr * cr) + 0.75;
    const x0 = Math.max(0, Math.floor(cx - ex)), x1 = Math.min(W - 1, Math.ceil(cx + ex));
    const y0 = Math.max(0, Math.floor(cy - ey)), y1 = Math.min(H - 1, Math.ceil(cy + ey));
    const invRx = 1 / rx, invRy = 1 / ry;
    const minR = Math.max(0.35, Math.min(rx, ry));
    const maxD = 1 + 0.6 / minR;
    const maxD2 = maxD * maxD;
    const specAmt = colShade ? clamp01((minR - 0.78) / 0.95) : 0;
    const c = [0, 0, 0];
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const lx = dx * cr + dy * sr;
        const ly = -dx * sr + dy * cr;
        const nx = lx * invRx, ny = ly * invRy;
        const d2 = nx * nx + ny * ny;
        if (d2 > maxD2) continue;
        const d = Math.sqrt(d2);
        const cov = clamp((1 - d) * minR + 0.5, 0, 1) * alpha;
        if (cov <= 0.008) continue;
        let col = colLit;
        if (colShade) {
          const lit = clamp01(0.58 - 0.36 * nx - 0.54 * ny);
          c[0] = colShade[0] + (colLit[0] - colShade[0]) * lit;
          c[1] = colShade[1] + (colLit[1] - colShade[1]) * lit;
          c[2] = colShade[2] + (colLit[2] - colShade[2]) * lit;
          // Soft studio highlight near the upper-left (fades out on tiny
          // ellipses so ripples/leaves do not turn into bright crescents).
          if (specAmt > 0.01 && d2 < 1) {
            const sx = nx + 0.34, sy = ny + 0.40;
            const sd2 = sx * sx + sy * sy;
            if (sd2 < 0.27) {
              const spec = clamp01(1 - Math.sqrt(sd2) / 0.52);
              const sk = spec * spec * 0.27 * specAmt;
              if (sk > 0.01) {
                c[0] += (255 - c[0]) * sk;
                c[1] += (255 - c[1]) * sk;
                c[2] += (255 - c[2]) * sk;
              }
            }
          }
          col = c;
        }
        const o = (y * W + x) * 3;
        if (cov >= 0.995) {
          buf[o] = col[0]; buf[o + 1] = col[1]; buf[o + 2] = col[2];
        } else {
          const inv = 1 - cov;
          buf[o] = buf[o] * inv + col[0] * cov;
          buf[o + 1] = buf[o + 1] * inv + col[1] * cov;
          buf[o + 2] = buf[o + 2] * inv + col[2] * cov;
        }
      }
    }
  }

  // Soft anti-aliased particle dot (snow, hail, sparks, petals) with an
  // optional bright core and radial gradient.
  _dotAA(cx, cy, r, col, alpha = 1, core = null) {
    if (r <= 0 || alpha <= 0.004) return;
    const W = this.W, H = this.H, buf = this.buf;
    const R = r + 1;
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(W - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(H - 1, Math.ceil(cy + R));
    const invR = 1 / r;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const d = Math.sqrt(dx * dx + dy * dy);
        const cov = clamp((r - d) + 0.5, 0, 1) * alpha;
        if (cov <= 0.008) continue;
        let c = col;
        if (core) {
          const k = clamp01(1 - d * invR);
          const kk = k * k;
          c = [col[0] + (core[0] - col[0]) * kk, col[1] + (core[1] - col[1]) * kk, col[2] + (core[2] - col[2]) * kk];
        }
        if (cov >= 0.995) {
          const o = (y * W + x) * 3;
          buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2];
        } else this._blendPx(x, y, c, cov);
      }
    }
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
    if (nightW > 0.05 && cond.cloud < 0.95 && cond.fog < 0.65) {
      this._drawMilkyWay();
      this._drawStars();
    }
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

  _drawMilkyWay() {
    const { pal, cond, nightW, t } = this.cur;
    const k = clamp01((nightW - 0.18) / 0.55) * clamp01(1 - cond.cloud * 1.05)
      * clamp01(1 - cond.fog * 0.70) * clamp01(1 - cond.snow * 0.60);
    if (k <= 0.02) return;
    const W = this.W, HOR = this.HOR, buf = this.buf, mw = this.milkyWay;
    const cool = lin2(pal.star, 0.46, pal.sky_mid, 0.54);
    const warm = lin2(pal.moon_core, 0.44, pal.cloud_mid, 0.56);
    const kGain = 0.50 * k;
    for (let y = 0; y < HOR; y++) {
      const ro = y * W * 3;
      for (let x = 0; x < W; x++) {
        const m = mw[y * W + x];
        if (m <= 0.012) continue;
        const wmix = m * m * 0.55;
        const a = m * kGain;
        const o = ro + x * 3;
        const r0 = cool[0] + (warm[0] - cool[0]) * wmix;
        const r1 = cool[1] + (warm[1] - cool[1]) * wmix;
        const r2 = cool[2] + (warm[2] - cool[2]) * wmix;
        buf[o] = Math.min(255, buf[o] + r0 * a);
        buf[o + 1] = Math.min(255, buf[o + 1] + r1 * a);
        buf[o + 2] = Math.min(255, buf[o + 2] + r2 * a);
      }
    }
    // Crisp fine star dust along the band.
    const starC = pal.star;
    for (const st of this.milkyStars) {
      if (st.x < 0 || st.x >= W || st.y < 0 || st.y >= HOR) continue;
      const tw = 0.55 + 0.45 * Math.sin(t * st.speed + st.phase);
      const a = clamp01(st.b * tw * k);
      if (a <= 0.03) continue;
      const col = st.warm ? warm : starC;
      this._blendPx(st.x, st.y, col, Math.min(0.95, a * 0.88));
      if (st.b > 0.82 && a > 0.55 && W >= 300) {
        this._blendPx(st.x + 1, st.y, col, a * 0.35);
        this._blendPx(st.x - 1, st.y, col, a * 0.35);
        this._blendPx(st.x, st.y + 1, col, a * 0.35);
        this._blendPx(st.x, st.y - 1, col, a * 0.35);
      }
    }
  }

  _drawStars() {
    const { pal, cond, nightW, t } = this.cur;
    const vis = nightW * Math.max(0, 1 - cond.cloud * 1.1) * (1 - cond.fog * 0.6);
    const starC = pal.star;
    const dimC = mix(pal.sky_low, starC, 0.55);
    const S = this.S;
    for (const st of this.stars) {
      const tw = 0.5 + 0.5 * Math.sin(t * st.speed + st.phase);
      const strength = st.b * tw * vis;
      const a = clamp01((strength - 0.20) * 1.9);
      if (a <= 0.02) continue;
      const cx = st.x + 0.5, cy = st.y + 0.5;
      if (st.cross && strength > 0.58) {
        // Soft cross glint with a gentle halo instead of hard cross pixels.
        this._glow(cx, cy, Math.max(2.4, 2.8 * S), starC, 0.30 * strength, true);
        const armL = Math.max(2.0, 2.4 * S);
        this._lineAA(cx - armL, cy, cx + armL, cy, dimC, 0.85, 0.62 * a);
        this._lineAA(cx, cy - armL, cx, cy + armL, dimC, 0.85, 0.62 * a);
      }
      this._dotAA(cx, cy, Math.max(0.55, 0.78 * S), dimC, a, starC);
    }
  }

  _drawSun() {
    const { pal, cond, sun, t } = this.cur;
    const dim = 1 - 0.78 * cond.cloud - 0.45 * cond.fog - 0.45 * cond.rain;
    if (dim < 0.32) return;
    const S = this.S;
    const col = sun.elev < 0.38 ? mix(pal.sun_core, pal.sun_body, 0.22) : pal.sun_body;
    const vis = clamp01((dim - 0.32) / 0.55);
    // Warm corona + crisp sun rays (32-bit style spoked glow around the disc).
    const glowC = pal.sun_glow || pal.sun_body;
    this._glow(sun.x, sun.y, Math.max(sun.r * 4.6, 15 * S), glowC, 0.16 * vis, true);
    this._glow(sun.x, sun.y, Math.max(sun.r * 2.4, 7 * S), pal.sun_core, 0.22 * vis, true);
    const rays = 12;
    const lowK = clamp01(1 - sun.elev * 1.4);
    const rayBase = (0.21 + 0.12 * lowK) * vis * (1 - 0.45 * cond.rain) * (1 - 0.4 * cond.fog);
    const rayC = lin2(pal.sun_core, 0.72, pal.sun_body, 0.28);
    for (let i = 0; i < rays; i++) {
      const ang = (i / rays) * Math.PI * 2 + i * 0.37 + 0.10 * Math.sin(t * 0.18 + i * 1.9);
      const len = (i % 2 ? 5.2 + 1.2 * Math.sin(t * 0.55 + i) : 8.6 + 1.8 * Math.sin(t * 0.47 + i * 1.4)) * S * (1 + 0.55 * lowK);
      const a0 = sun.r * 1.02;
      const x0 = sun.x + Math.cos(ang) * a0, y0 = sun.y + Math.sin(ang) * a0;
      const x1 = sun.x + Math.cos(ang) * (a0 + len), y1 = sun.y + Math.sin(ang) * (a0 + len);
      this._lineAA(x0, y0, x1, y1, rayC, Math.max(0.85, 0.86 * S), rayBase * (i % 2 ? 0.62 : 1));
    }
    this._disc(sun.x, sun.y, sun.r, col, this.HOR);
    if (sun.elev >= 0.38) {
      this._disc(sun.x, sun.y, Math.max(1.0, sun.r - Math.max(1.5, 1.8 * S)), pal.sun_core, this.HOR);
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
      [0.00, mix(cTop, [255, 255, 255], 0.16)],
      [0.24, cTop],
      [0.50, mix(cTop, cMid, 0.75)],
      [0.74, cMid],
      [0.90, cShd],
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
      // Continuous ceiling ramp (top light -> shaded underside), 64 steps.
      const DECK_N = 64;
      const deckLut = new Float32Array((DECK_N + 1) * 3);
      const dStops = [[0, cTop], [0.24, mix(cTop, cMid, 0.72)], [0.52, cShd], [0.82, mix(cShd, cDep, 0.65)], [1, cDep]];
      for (let i = 0; i <= DECK_N; i++) {
        const u = i / DECK_N;
        let si = 0;
        while (si < dStops.length - 2 && u > dStops[si + 1][0]) si++;
        const [u0, dc0] = dStops[si], [u1, dc1] = dStops[si + 1];
        const kk = smoothstep(clamp01((u - u0) / Math.max(1e-5, u1 - u0)));
        deckLut[i * 3] = dc0[0] + (dc1[0] - dc0[0]) * kk;
        deckLut[i * 3 + 1] = dc0[1] + (dc1[1] - dc0[1]) * kk;
        deckLut[i * 3 + 2] = dc0[2] + (dc1[2] - dc0[2]) * kk;
      }
      const colD = [0, 0, 0];
      for (let x = 0; x < W; x++) {
        const ux = x / S;
        const wave = 0.55 * Math.sin(ux * 0.050 + 1.1) + 0.30 * Math.sin(ux * 0.115 + 2.7)
          + 0.15 * Math.sin(ux * 0.200 + 0.4);
        const edge = -3 * S + kDeck * (HOR + 10 * S) + wave * (2.5 + 7.0 * kDeck) * S;
        const yEnd = Math.min(HOR - 1, Math.floor(edge + 0.5));
        if (yEnd < 0) continue;
        // The dark underside rim scales with the deck thickness so a thin
        // ceiling sliver near cover 0.70 stays light instead of a dark bar.
        const rimH = Math.max(1, Math.min((2.0 + 3.5 * kDeck) * S, Math.max(0, edge) * 0.30));
        const invEdge = 1 / Math.max(1, edge);
        // Slight column tilt of the strata ramp: organic ceiling, zero per-pixel trig.
        const wob = 0.035 * Math.sin(ux * 0.06 + 0.8) + 0.02 * Math.sin(ux * 0.13 + 2.4);
        for (let y = 0; y <= yEnd; y++) {
          const v = clamp01(y * invEdge + 0.035 * wob);
          const li = Math.round(v * DECK_N) * 3;
          colD[0] = deckLut[li]; colD[1] = deckLut[li + 1]; colD[2] = deckLut[li + 2];
          // Smooth darkening toward the underside rim.
          const rimT = clamp01(1 - (edge - y) / rimH);
          const rimK = rimT * rimT * (3 - 2 * rimT);
          if (rimK > 0.005) {
            colD[0] += (cDep[0] - colD[0]) * rimK;
            colD[1] += (cDep[1] - colD[1]) * rimK;
            colD[2] += (cDep[2] - colD[2]) * rimK;
          }
          // AA feather at the scalloped lower edge.
          const cov = clamp(edge - y + 0.5, 0, 1);
          if (cov >= 0.995) this._p(x, y, colD);
          else if (cov > 0.008) this._blendPx(x, y, colD, cov);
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
            const sh = clamp01(sp.shade[idx] + sp.lobe[idx] + sunBias * sp.nx[idx]);
            const shPos = clamp01(sh * (1 + 0.30 * deepK));
            const li = Math.round(shPos * CLOUD_N) * 3;
            let c0 = cloudLut[li], c1 = cloudLut[li + 1], c2 = cloudLut[li + 2];
            if (nearSun && rimCol && sp.rim[idx] && rimK > 0.02) {
              c0 += (rimCol[0] - c0) * rimK;
              c1 += (rimCol[1] - c1) * rimK;
              c2 += (rimCol[2] - c2) * rimK;
            }
            const ea = alpha * sp.edgeA[idx];
            const o = (yy * W + bx) * 3;
            if (ea >= 0.995) {
              buf[o] = c0; buf[o + 1] = c1; buf[o + 2] = c2;
            } else {
              const inv = 1 - ea;
              buf[o] = buf[o] * inv + c0 * ea;
              buf[o + 1] = buf[o + 1] * inv + c1 * ea;
              buf[o + 2] = buf[o + 2] * inv + c2 * ea;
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
    const rockCrackCol = mix(cDeep, pal.band, 0.28);
    const rockHiCol = mix(cLit, pal.mtn_rim, 0.46);
    const vegRimCol = mix(vegLit, hLight, 0.55);
    const vegClumpLit = mix(vegLit, hLight, 0.42);
    const vegClumpShd = mix(vegShd, cDeep, 0.40);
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
          const toneMix = (altN - 0.50) * 0.20;
          if (!isVeg) {
            // Crisp sunlit crest line (narrower and brighter than a soft haze)
            const crest = 1 - smoothstep(clamp01(T.dyM[idx] / 1.7));
            const kc = crest * (0.46 - 0.18 * flatWeather);
            c0 += (crestCol[0] - c0) * kc; c1 += (crestCol[1] - c1) * kc; c2 += (crestCol[2] - c2) * kc;
            // Crisp facet boundaries and sunlit/shaded plane edges (no lines).
            if (x > 0 && T.midMask[idx - 1]) {
              const lt = tones[idx - 1];
              if (lt < 6 && lt !== tone) {
                const lit = tone === 1 || tone === 4;
                const ec = lit ? rockHiCol : rockCrackCol;
                const k = lit ? 0.38 : 0.32;
                c0 += (ec[0] - c0) * k; c1 += (ec[1] - c1) * k; c2 += (ec[2] - c2) * k;
              }
            }
            if (y > r0 && T.midMask[idx - W]) {
              const ut = tones[idx - W];
              if (ut < 6 && ut !== tone) {
                const lit = tone === 1 || tone === 4;
                const ec = lit ? rockHiCol : rockCrackCol;
                const k = lit ? 0.34 : 0.24;
                c0 += (ec[0] - c0) * k; c1 += (ec[1] - c1) * k; c2 += (ec[2] - c2) * k;
              }
            }
            // Crisp cast shadow under the vegetation line
            if (y + 1 < HOR) {
              const dn = idx + W;
              if (T.midMask[dn] && tones[dn] >= 6) {
                const k = 0.40;
                c0 += (rockCrackCol[0] - c0) * k; c1 += (rockCrackCol[1] - c1) * k; c2 += (rockCrackCol[2] - c2) * k;
              }
            }
          } else {
            // Crisp leaf-clump texture on the mountain vegetation
            const vt = T.vegTex[idx];
            if (vt > 0) {
              const k = 0.18;
              c0 += (vegClumpLit[0] - c0) * k; c1 += (vegClumpLit[1] - c1) * k; c2 += (vegClumpLit[2] - c2) * k;
            } else if (vt < 0) {
              const k = 0.22;
              c0 += (vegClumpShd[0] - c0) * k; c1 += (vegClumpShd[1] - c1) * k; c2 += (vegClumpShd[2] - c2) * k;
            }
            // Lit foliage rim where the scrub meets the rock face above.
            if (y > r0) {
              const up = idx - W;
              if (T.midMask[up] && tones[up] < 6) {
                const k = 0.60;
                c0 += (vegRimCol[0] - c0) * k; c1 += (vegRimCol[1] - c1) * k; c2 += (vegRimCol[2] - c2) * k;
              }
            }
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
          const topK = (1 - smoothstep(clamp01(hdy / 2.3))) * 0.46;
          const deepK2 = smoothstep(clamp01((hdy - 2.0) / 11.0)) * 0.30;
          const hTopC = isFront ? hTopFront : hTopBack;
          const hDeepC = isFront ? hDeepFront : hDeepBack;
          c0 += (hTopC[0] - c0) * topK; c1 += (hTopC[1] - c1) * topK; c2 += (hTopC[2] - c2) * topK;
          c0 += (hDeepC[0] - c0) * deepK2; c1 += (hDeepC[1] - c1) * deepK2; c2 += (hDeepC[2] - c2) * deepK2;
          // Crisp grove clumps on the rolling hills
          const ht = T.hillTex[idx];
          if (ht > 0) {
            const k = 0.17;
            c0 += (hTopC[0] - c0) * k; c1 += (hTopC[1] - c1) * k; c2 += (hTopC[2] - c2) * k;
          } else if (ht < 0) {
            const k = 0.21;
            c0 += (hDeepC[0] - c0) * k; c1 += (hDeepC[1] - c1) * k; c2 += (hDeepC[2] - c2) * k;
          }
        } else {
          // Far range: smooth atmospheric fade toward the horizon.
          const baseK = (1 - smoothstep(clamp01(((HOR - y) / S) / 26))) * 0.30;
          c0 += (farBaseCol[0] - c0) * baseK;
          c1 += (farBaseCol[1] - c1) * baseK;
          c2 += (farBaseCol[2] - c2) * baseK;
        }
        if (snowOn) {
          // Snow caps: smooth cold shading from lit crest to blue-grey base
          // (32-bit volume instead of a flat white fill).
          const snowShade = mix(snowCol, cDeep, 0.36);
          const snowLit = mix(snowCol, pal.cloud_top, 0.35);
          if (T.midMask[idx] && T.dyM[idx] < T.snowDepth[x] * snowF) {
            const sf = 1 - clamp01(T.dyM[idx] / Math.max(0.001, T.snowDepth[x] * snowF));
            const sk = smoothstep(sf);
            c0 = snowShade[0] + (snowLit[0] - snowShade[0]) * sk;
            c1 = snowShade[1] + (snowLit[1] - snowShade[1]) * sk;
            c2 = snowShade[2] + (snowLit[2] - snowShade[2]) * sk;
          } else if (hillSnow > 0 && T.hfMask[idx] && T.dyF[idx] < hillSnow) {
            const sf = 1 - clamp01(T.dyF[idx] / Math.max(0.001, hillSnow));
            const sk = smoothstep(sf);
            c0 = (snowShade[0] * 0.92) + (snowCol[0] * 0.96 - snowShade[0] * 0.92) * sk;
            c1 = (snowShade[1] * 0.92) + (snowCol[1] * 0.96 - snowShade[1] * 0.92) * sk;
            c2 = (snowShade[2] * 0.92) + (snowCol[2] * 0.96 - snowShade[2] * 0.92) * sk;
          } else if (hillSnow > 0 && T.hbMask[idx] && T.dyB[idx] < hillSnow) {
            const sf = 1 - clamp01(T.dyB[idx] / Math.max(0.001, hillSnow));
            const sk = smoothstep(sf);
            c0 = (snowShade[0] * 0.92) + (snowCol[0] * 0.96 - snowShade[0] * 0.92) * sk;
            c1 = (snowShade[1] * 0.92) + (snowCol[1] * 0.96 - snowShade[1] * 0.92) * sk;
            c2 = (snowShade[2] * 0.92) + (snowCol[2] * 0.96 - snowShade[2] * 0.92) * sk;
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
    const puffId = new Int16Array(sh * sw).fill(-1);
    for (let ci = 0; ci < clusters.length; ci++) {
      const [dx, dy, rxx, ryy] = clusters[ci];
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
              puffId[idx] = ci;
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
    const shade = new Float32Array(sh * sw);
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
          let shVal = clamp01(val);
          const topEdge = y === 0 || !filled[(y - 1) * sw + x];
          if (topEdge) {
            if (val > 0.50) { code = 6; shVal = Math.max(shVal, 0.93); }
            snow[idx] = 1;
            if (y + 1 < sh && filled[(y + 1) * sw + x]) snow[(y + 1) * sw + x] = 1;
          }
          canopy[idx] = code;
          shade[idx] = shVal;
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
    // Crisp overlapping lobe edges: bright rims on the lit upper-left side of
    // each leaf cluster and dark creases where a front cluster overlaps one
    // behind it (keeps the 32-bit shaded volume while restoring definition).
    const lobe = new Float32Array(sh * sw);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const idx = y * sw + x;
        if (!filled[idx]) continue;
        const id = puffId[idx];
        if (id < 0) continue;
        let adj = 0;
        const up = y > 0 && filled[idx - sw];
        const dn = y + 1 < sh && filled[idx + sw];
        const lf = x > 0 && filled[idx - 1];
        const rt = x + 1 < sw && filled[idx + 1];
        if (up && puffId[idx - sw] >= 0 && puffId[idx - sw] !== id) adj += 0.11;
        if (dn && puffId[idx + sw] >= 0 && puffId[idx + sw] !== id) adj -= 0.17;
        if (lf && puffId[idx - 1] >= 0 && puffId[idx - 1] !== id) adj += 0.07;
        if (rt && puffId[idx + 1] >= 0 && puffId[idx + 1] !== id) adj -= 0.10;
        lobe[idx] = adj;
      }
    }
    const tmpl = { kind, trunk, canopy, canopyA, snow, shade, lobe, sw, sh, ax, ay };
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
    // Continuous canopy shade ramp (dark -> mid -> light -> rim) for 32-bit
    // style volume inside each tree crown.
    const SHN = 40;
    const shadeLut = new Float32Array((SHN + 1) * 3);
    const shStops = [[0, dark], [0.34, midC], [0.66, light], [0.84, rimC], [1, rimC]];
    for (let i = 0; i <= SHN; i++) {
      const u = i / SHN;
      let s = 0;
      while (s < shStops.length - 2 && u > shStops[s + 1][0]) s++;
      const [u0, sc0] = shStops[s], [u1, sc1] = shStops[s + 1];
      const k = smoothstep((u - u0) / Math.max(1e-5, u1 - u0));
      shadeLut[i * 3] = sc0[0] + (sc1[0] - sc0[0]) * k;
      shadeLut[i * 3 + 1] = sc0[1] + (sc1[1] - sc0[1]) * k;
      shadeLut[i * 3 + 2] = sc0[2] + (sc1[2] - sc0[2]) * k;
    }
    const colTmp = [0, 0, 0];
    const blit = (codes, shiftX, overrideColor, alphaMap, shadeMap) => {
      const x0 = ox + shiftX;
      for (let sy = 0; sy < sh; sy++) {
        const yy = oy + sy;
        if (yy < 0 || yy >= H) continue;
        for (let sx = 0; sx < sw; sx++) {
          const idx = sy * sw + sx;
          const code = codes[idx];
          if (!code) continue;
          const xx = x0 + sx;
          if (xx < 0 || xx >= w) continue;
          let c;
          if (shadeMap) {
            const sli = Math.round(clamp01(shadeMap[idx] + tmpl.lobe[idx]) * SHN) * 3;
            colTmp[0] = shadeLut[sli]; colTmp[1] = shadeLut[sli + 1]; colTmp[2] = shadeLut[sli + 2];
            c = colTmp;
          } else c = overrideColor || lut[code];
          const a = alphaMap ? alphaMap[idx] : 1;
          if (a <= 0.02) continue;
          if (a >= 0.995) this._p(xx, yy, c);
          else this._blendPx(xx, yy, c, a);
        }
      }
    };
    blit(tmpl.trunk, 0);
    blit(tmpl.canopy, dxSway, null, tmpl.canopyA, tmpl.shade);
    if (showSnow) blit(tmpl.snow, dxSway, snowC, tmpl.canopyA);
    void sunRight;
  }

  _drawPalm(pm, silhouette, t, cond) {
    const { pal } = this.cur;
    const S = this.S;
    const bx = pm.x, by = Math.round(pm.base), h = Math.round(pm.h);
    const gust = this.cur.amb ? this.cur.amb.windBoost : 0;
    const windEff = pm.amp * (0.45 + 1.55 * Math.min(1, cond.wind + gust));
    const sway = Math.sin(t * 1.3 + pm.phase) * windEff * 1.4 * S;
    const trunkDk = silhouette ? pal.band : lin2(pal.house_trim, 0.58, pal.band, 0.42);
    const trunkHi = silhouette ? pal.band : lin2(pal.house_trim, 0.72, pal.tree_light, 0.28);
    const frondDk = silhouette ? pal.band : pal.tree_dark;
    const frondMid = silhouette ? pal.band : pal.tree_mid;
    const frondHi = silhouette ? pal.band : lin2(pal.tree_light, 0.78, pal.sun_body, 0.22);
    const trunkW = Math.max(1.1, 1.15 * S);
    // Curved trunk: AA segments with a bottom-dark to top-light gradient.
    const tSteps = Math.max(4, Math.round(h / 2));
    let prevX = bx, prevY = by;
    for (let i = 1; i <= tSteps; i++) {
      const u = i / tSteps;
      const xx = bx + (pm.lean + sway) * Math.pow(u, 1.35);
      const yy = by - h * u;
      const col = [trunkDk[0] + (trunkHi[0] - trunkDk[0]) * u, trunkDk[1] + (trunkHi[1] - trunkDk[1]) * u, trunkDk[2] + (trunkHi[2] - trunkDk[2]) * u];
      this._lineAA(prevX, prevY, xx, yy, col, trunkW * (1 - 0.35 * u), silhouette ? 0.9 : 1);
      prevX = xx; prevY = yy;
    }
    const topX = prevX, topY = prevY;
    // Smooth arching fronds with AA edges and a light-to-dark gradient.
    const frondLen = Math.max(6, Math.round(h * 0.36));
    const angles = [-2.70, -2.15, -1.58, -1.02, -0.45, 0.12];
    for (let idx = 0; idx < angles.length; idx++) {
      const ang = angles[idx] + (sway / Math.max(1, S)) * 0.04;
      const lit = idx >= 1 && idx <= 3;
      const fSteps = Math.max(4, Math.round(frondLen * 0.75));
      let pxPrev = topX, pyPrev = topY;
      for (let step = 1; step <= fSteps; step++) {
        const us = step / fSteps;
        const dist = frondLen * us;
        const fx = topX + Math.cos(ang) * dist;
        const fy = topY + Math.sin(ang) * dist * 0.65 + (2.6 * S) * us * us;
        const baseCol = lit ? lin2(frondMid, 0.5, frondHi, 0.5) : frondMid;
        const tipCol = frondDk;
        const kc = Math.pow(us, 0.8);
        const col = [
          baseCol[0] + (tipCol[0] - baseCol[0]) * kc,
          baseCol[1] + (tipCol[1] - baseCol[1]) * kc,
          baseCol[2] + (tipCol[2] - baseCol[2]) * kc,
        ];
        const width = Math.max(0.9, (1.45 - 0.75 * us) * S);
        this._lineAA(pxPrev, pyPrev, fx, fy, col, width, silhouette ? 0.92 : 1);
        if (lit && !silhouette) {
          // Soft sunlit upper edge.
          this._lineAA(pxPrev, pyPrev - 0.7 * S, fx, fy - 0.7 * S, frondHi, Math.max(0.7, 0.55 * S), 0.55 * (1 - 0.5 * us));
        }
        pxPrev = fx; pyPrev = fy;
      }
    }
    void trunkDk; void trunkHi;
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
    const farLutN = 20;
    const farLut = new Float32Array((farLutN + 1) * 3);
    for (let i = 0; i <= farLutN; i++) {
      const u = i / farLutN;
      let c;
      if (u < 0.55) c = mix(farDark, farMid, smoothstep(u / 0.55));
      else c = mix(farMid, farHi, smoothstep((u - 0.55) / 0.45));
      farLut[i * 3] = c[0]; farLut[i * 3 + 1] = c[1]; farLut[i * 3 + 2] = c[2];
    }
    const farColTmp = [0, 0, 0];
    for (let x = 0; x < W; x++) {
      const th = T.farTreelineH[x];
      if (th <= 0.01) continue;
      const maxDy = Math.min(HOR, Math.ceil(th));
      for (let dy = 0; dy < maxDy; dy++) {
        const yy = HOR - 1 - dy;
        if (yy < 0 || yy >= HOR) continue;
        const cov = clamp(th - dy, 0, 1);
        if (cov <= 0.01) continue;
        const u = clamp01((dy + 0.5) / Math.max(0.001, th));
        const li = Math.round(u * farLutN) * 3;
        farColTmp[0] = farLut[li]; farColTmp[1] = farLut[li + 1]; farColTmp[2] = farLut[li + 2];
        if (cov >= 0.995) this._p(x, yy, farColTmp);
        else this._blendPx(x, yy, farColTmp, cov);
      }
    }
    // Distant palms: AA curved trunks and soft miniature crowns.
    for (const [pX, pH] of T.farPalms) {
      const bx = pX + 0.5, by = HOR - 0.5;
      const tx = bx + Math.max(0.8, pH * 0.08), ty = by - pH;
      this._lineAA(bx, by, (bx + tx) * 0.5 + 0.35, (by + ty) * 0.5, farDark, Math.max(1.0, 0.75 * S), 0.94);
      this._lineAA((bx + tx) * 0.5 + 0.35, (by + ty) * 0.5, tx, ty, farMid, Math.max(0.85, 0.62 * S), 0.92);
      const fr = Math.max(2.4, 2.5 * Math.max(0.7, S * 0.75));
      for (let k = 0; k < 5; k++) {
        const ang = -Math.PI + (k + 0.5) * (Math.PI / 5) + 0.25;
        const lx = tx + Math.cos(ang) * fr * 0.62;
        const ly = ty + Math.sin(ang) * fr * 0.46 + 0.28 * fr;
        this._ellipseAA(lx, ly, fr * 0.58, Math.max(0.55, 0.42 * S), farMid, farDark, 0.93, ang);
      }
      this._glow(tx, ty, Math.max(2.0, 1.8 * S), farHi, 0.18, false);
    }

    // 2. Soft AA shorelines at the horizon (feathered ends, shaded top edge)
    const endL = X(43) - 1;
    for (let x = 0; x < endL; x++) {
      const cov = clamp((endL - x + 0.5) / Math.max(1.5, 1.8 * S), 0, 1);
      this._blendPx(x, HOR - 1, pal.tree_dark, 0.90 * cov);
      this._blendPx(x, HOR - 2, lin2(pal.tree_dark, 0.55, farDark, 0.45), 0.52 * cov);
      this._blendPx(x, HOR, mul(pal.tree_dark, 0.75), 0.35 * cov);
    }
    const startR = X(128);
    for (let x = startR; x < W; x++) {
      const cov = clamp((x - startR + 0.5) / Math.max(1.5, 1.8 * S), 0, 1);
      this._blendPx(x, HOR - 1, pal.tree_dark, 0.94 * cov);
      this._blendPx(x, HOR, mul(pal.tree_dark, 0.78), 0.85 * cov);
      this._blendPx(x, HOR - 2, lin2(pal.tree_dark, 0.55, pal.tree_mid, 0.45), 0.50 * cov);
    }

    // 3. Trees behind the cabin
    for (const tr of this.backTrees) this._stampTree(tr, sunRight, t);

    // 4. Right-shore Venezuelan grove (saman, ceiba, cuji, palms and 1 araguaney)
    for (const tr of [...this.midTrees].sort((a, b) => b.h - a.h)) this._stampTree(tr, sunRight, t);
    for (const pm of this.midPalms) this._drawPalm(pm, false, t, cond);
    // Smooth shaded dome bushes with AA rims (32-bit foliage instead of steps)
    const bushStops = [[0, pal.tree_dark], [0.45, pal.tree_mid], [0.86, pal.tree_light], [1, pal.tree_rim]];
    const bushN = 24;
    const bushLut = new Float32Array((bushN + 1) * 3);
    for (let i = 0; i <= bushN; i++) {
      const u = i / bushN;
      let s = 0;
      while (s < bushStops.length - 2 && u > bushStops[s + 1][0]) s++;
      const [u0, bc0] = bushStops[s], [u1, bc1] = bushStops[s + 1];
      const k = smoothstep((u - u0) / Math.max(1e-5, u1 - u0));
      bushLut[i * 3] = bc0[0] + (bc1[0] - bc0[0]) * k;
      bushLut[i * 3 + 1] = bc0[1] + (bc1[1] - bc0[1]) * k;
      bushLut[i * 3 + 2] = bc0[2] + (bc1[2] - bc0[2]) * k;
    }
    const bushCol = [0, 0, 0];
    for (const b of this.shoreBushes) {
      const rx = Math.max(1.8, b.bw * 1.15);
      const ry = Math.max(1.4, b.bw * 0.88);
      const cx = b.x;
      const cy = b.base - ry * 0.58;
      const x0 = Math.max(0, Math.floor(cx - rx - 1)), x1 = Math.min(W - 1, Math.ceil(cx + rx + 1));
      const y0 = Math.max(0, Math.floor(cy - ry - 1)), y1 = Math.min(HOR - 1, Math.ceil(cy + ry + 1));
      for (let yy = y0; yy <= y1; yy++) {
        const ny = (yy + 0.5 - cy) / ry;
        for (let xx = x0; xx <= x1; xx++) {
          const nx = (xx + 0.5 - cx) / rx;
          const d = Math.sqrt(nx * nx + ny * ny);
          const cov = clamp((1 - d) * Math.min(rx, ry) + 0.5, 0, 1);
          if (cov <= 0.01) continue;
          const clump = Math.sin(xx * 0.55 + yy * 0.37 + cx * 0.03) * Math.sin(yy * 0.63 - xx * 0.21 + cy * 0.05);
          let sh = 0.38 + 0.40 * (-ny) + 0.13 * (-nx) + 0.10 * (1 - d);
          if (clump > 0.34) sh += 0.10;
          else if (clump < -0.36) sh -= 0.12;
          if (ny < -0.74) sh += 0.12;
          sh = clamp01(sh);
          const li = Math.round(sh * bushN) * 3;
          bushCol[0] = bushLut[li]; bushCol[1] = bushLut[li + 1]; bushCol[2] = bushLut[li + 2];
          if (cov >= 0.98) this._p(xx, yy, bushCol);
          else this._blendPx(xx, yy, bushCol, cov);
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
      const spanW = Math.max(1, right - left);
      for (let x = Math.max(0, left); x <= Math.min(W - 1, right); x++) {
        const kx = clamp01((x - left) / spanW);
        // Smooth horizontal modelling: lit side toward the sun, gentle falloff away.
        const hs = (sunOnRight ? (1 - kx) : kx) * 0.12;
        let c0 = base0 * (1 - hs), c1 = base1 * (1 - hs), c2 = base2 * (1 - hs);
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
      const sideSpan = Math.max(1, sx1 - sx0);
      for (let x = Math.max(0, sx0); x <= Math.min(W - 1, sx1); x++) {
        const kx = clamp01((x - sx0) / sideSpan);
        const hs = (sunOnRight ? kx : (1 - kx)) * 0.14;
        let c0 = b0 * (1 - hs), c1 = b1 * (1 - hs), c2 = b2 * (1 - hs);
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

    // --- Window helper: frame, gradient 2x2 panes, glints, shutters, sill ---
    const fw = Math.max(1, Math.round(0.55 * S));
    const fillGlass = (x0, y0, x1, y1) => {
      const gw = Math.max(1, x1 - x0), gh = Math.max(1, y1 - y0);
      for (let y = Math.max(0, y0); y <= Math.min(HOR - 1, y1); y++) {
        const vy = 1 - (y - y0) / gh;
        for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
          const vx = 1 - (x - x0) / gw;
          const k = clamp01((0.72 * vy + 0.28 * vx) * 0.55);
          this._p(x, y, [
            wPane[0] + (wPaneHi[0] - wPane[0]) * k,
            wPane[1] + (wPaneHi[1] - wPane[1]) * k,
            wPane[2] + (wPaneHi[2] - wPane[2]) * k,
          ]);
        }
      }
    };
    const drawWindow = (cx, y0, y1, hw, shutW) => {
      if (y1 - y0 < 3) return;
      const L = cx - hw - fw, R = cx + hw + fw;
      this._rect(L, y0, R, y1, wFrame);
      fillGlass(L + fw, y0 + fw, R - fw, y1 - fw);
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
      // Soft warm halo spilling from a lit window onto frame and wall.
      if (litWindows) {
        const gx = cx + 0.5, gy = (y0 + y1) * 0.5 + 0.5;
        this._glow(gx, gy, Math.max(4.6, 4.4 * S), pal.house_window_lit, 0.15, true);
        this._glow(gx, gy, Math.max(2.0, 1.8 * S), wPaneHi, 0.20, true);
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
    fillGlass(gcx - aw, ay0 + 1, gcx + aw, ay1 - 1);
    if (litWindows) this._glow(gcx + 0.5, (ay0 + ay1) * 0.5 + 0.5, Math.max(3.6, 3.2 * S), pal.house_window_lit, 0.16, true);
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
      for (let i = 0; i + 1 < pts.length; i++) {
        this._lineAA(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], trimDk, Math.max(0.65, 0.45 * S), 0.55);
      }
      for (let i = 0; i < pts.length; i++) {
        const tw = 0.55 + 0.45 * Math.pow(Math.sin(t * 2.1 + i * 1.1), 2);
        const col = cols[i % cols.length];
        const px = pts[i][0] + 0.5, py = pts[i][1] + 0.5;
        this._glow(px, py, Math.max(2.4, 2.5 * S), col, 0.30 * tw, true);
        this._dotAA(px, py, Math.max(0.78, 0.62 * S), mul(col, 0.86), 0.96, mix(col, [255, 255, 250], 0.42 * tw));
      }
    }

    // Wooden dock (x_ref = 112..131) on the shoreline: soft AA plank + shadow
    const dkL = X(112), dkR = gx0 - 1;
    const plankW = Math.max(1, dkR - dkL);
    for (let x = dkL; x <= dkR; x++) {
      const edge = clamp(Math.min(x - dkL + 0.5, dkR - x + 0.5) / 1.2, 0, 1);
      const seam = ((x - dkL) % Math.max(2, Math.round(2.1 * S))) === 0;
      this._blendPx(x, yb, seam ? mul(pal.dock_top, 0.76) : pal.dock_top, 0.96 * edge);
      this._blendPx(x, yb + 1, pal.dock_dark, 0.38 * edge);
      if (x % Math.max(3, Math.round(3.2 * S)) === 0) {
        this._dotAA(x, yb + 0.4, Math.max(0.5, 0.42 * S), mul(pal.dock_top, 0.7), 0.55);
      }
    }
  }

  // ------------------------------------------------------------------- water
  _drawWater() {
    const { pal, cond, sun, moon, t } = this.cur;
    const W = this.W, HOR = this.HOR, WB = this.WB, S = this.S, T = this.terrain;
    const hWater = WB - HOR;
    const rain = cond.rain;

    // 1-2. Continuous water depth gradient + silky planar mirror reflection
    const wFar = pal.water_far, wMid = pal.water_mid, wNear = pal.water_near;
    const glintC = lin2(pal.water_light, 0.62, pal.water_mid, 0.38);
    for (let dy = 0; dy < hWater; dy++) {
      const y = HOR + dy;
      const dep = dy / Math.max(1, hWater - 1);
      // Smooth depth gradient (water_far -> water_mid -> water_near)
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
      // Reflection fades smoothly into the water gradient toward the shore.
      const fade = smoothstep(clamp((dep - 0.56) / 0.44 + 0.30 * rain, 0, 1));
      const invFade = 1 - fade;
      const amp = (0.45 + 2.15 * dep) * S;
      const glintK0 = smoothstep(clamp01((dy - 2 * S) / Math.max(1, 3 * S)));
      const phA = dy * 0.50 - t * 2.0;
      const phB = dy * 0.24 + t * 1.35;
      const phC = dy * 0.38 + t * 1.2;
      const glXK = 0.22 / Math.max(1, S);
      for (let x = 0; x < W; x++) {
        // Per-pixel smooth wave displacement (no row-quantized zig bands).
        const zig = (sinFast(phA + x * 0.043) + 0.45 * sinFast(phB - x * 0.021)) * amp;
        const sx = clamp(Math.round(x + zig), 0, W - 1);
        const vy = clamp(srcY + ((sinFast(phC + x * 0.048) * amp * 0.45) | 0), 0, HOR - 1);
        const si = (vy * W + sx) * 3;
        const o = (y * W + x) * 3;
        const r0 = this.buf[si] * 0.82 + wc0 * 0.18;
        const r1 = this.buf[si + 1] * 0.82 + wc1 * 0.18;
        const r2 = this.buf[si + 2] * 0.82 + wc2 * 0.18;
        let c0 = r0 * invFade + wc0 * fade;
        let c1 = r1 * invFade + wc1 * fade;
        let c2 = r2 * invFade + wc2 * fade;
        // Soft shimmer patches layered over the mirror: two crossed waves
        // interfere so highlights stay as scattered glints, never a hatch.
        if (glintK0 > 0.01) {
          const gl = 0.62 * sinFast(x * glXK + dy * 0.58 - t * 1.55)
            + 0.38 * sinFast(x * glXK * 0.47 - dy * 0.33 + t * 0.85 + 1.7);
          const gph = clamp01((gl - 0.68) / 0.27);
          const g = gph * gph * (3 - 2 * gph) * glintK0 * (0.16 + 0.40 * dep) * (0.50 + 0.50 * rain);
          if (g > 0.004) {
            c0 += (glintC[0] - c0) * g;
            c1 += (glintC[1] - c1) * g;
            c2 += (glintC[2] - c2) * g;
          }
        }
        this.buf[o] = c0; this.buf[o + 1] = c1; this.buf[o + 2] = c2;
      }
    }

    // 3. Bright horizon line (open shore only) with feathered AA ends
    const horLineCol = lin2(pal.sky_hor, 0.62, pal.water_light, 0.38);
    const X0 = this.X0;
    for (let x = 0; x < W; x++) {
      const xr = (x + 0.5) / S - X0; // classic scene coordinate
      // Smooth edges at the headlands and at the narrow gap around x=62..66.
      const openL = smoothstep(clamp01((xr - 42.4) / 1.4));
      const openR = smoothstep(clamp01((112.6 - xr) / 1.4));
      const gap = smoothstep(clamp01((xr - 61.2) / 1.0)) * smoothstep(clamp01((67.2 - xr) / 1.0));
      const openK = openL * openR * (1 - gap) * 0.95;
      const o = (HOR * W + x) * 3;
      const shadowK = (1 - openK) * 0.30;
      this.buf[o] = this.buf[o] * (1 - shadowK) + pal.band[0] * shadowK;
      this.buf[o + 1] = this.buf[o + 1] * (1 - shadowK) + pal.band[1] * shadowK;
      this.buf[o + 2] = this.buf[o + 2] * (1 - shadowK) + pal.band[2] * shadowK;
      if (openK > 0.01) {
        const inv = 1 - openK;
        this.buf[o] = this.buf[o] * inv + horLineCol[0] * openK;
        this.buf[o + 1] = this.buf[o + 1] * inv + horLineCol[1] * openK;
        this.buf[o + 2] = this.buf[o + 2] * inv + horLineCol[2] * openK;
        // Soft bloom on the row below for a 32-bit shimmer.
        const ob = ((HOR + 1) * W + x) * 3;
        const ba = openK * 0.20;
        if (HOR + 1 < WB) {
          this.buf[ob] = this.buf[ob] * (1 - ba) + horLineCol[0] * ba;
          this.buf[ob + 1] = this.buf[ob + 1] * (1 - ba) + horLineCol[1] * ba;
          this.buf[ob + 2] = this.buf[ob + 2] * (1 - ba) + horLineCol[2] * ba;
        }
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
      const endRow = hWater - Math.round(3 * S);
      for (let dRow = 1; dRow < endRow; dRow++) {
        const u = dRow / hWater;
        const dRef = dRow / S;
        const waveS = Math.sin(dRef * 1.25 - t * 2.3 + 0.6 * Math.sin(dRef * 0.35 + t));
        const rowK = smoothstep(clamp01((waveS + 0.64) / 0.62));
        if (rowK <= 0.01) continue;
        const wob = Math.sin(dRef * 0.55 - t * 1.5) * (0.6 + 1.8 * u) * S;
        const baseHw = body.bodyR * 0.65 * (1.0 - 0.45 * u) + (2.0 + 9.0 * Math.pow(u, 0.85)) * S;
        const halfW = baseHw * Math.min(1.0, 0.48 + 0.62 * body.vis) * (0.76 + 0.24 * waveS);
        if (halfW <= 0.5) continue;
        const rowCx = body.cx + wob;
        const y = HOR + dRow;
        const x0 = Math.max(0, Math.floor(rowCx - halfW - 1));
        const x1 = Math.min(W - 1, Math.ceil(rowCx + halfW + 1));
        const midA = 0.37 * rowK;
        const hiA = 0.43 * rowK * clamp01((waveS + 0.2) / 0.8);
        const soft = Math.max(1.0, 1.05 * S);
        for (let x = x0; x <= x1; x++) {
          const dx = Math.abs(x + 0.5 - rowCx);
          const e = clamp((halfW - dx) / soft, 0, 1);
          if (e <= 0.01) continue;
          const prof = e * e * (3 - 2 * e);
          this._blendPx(x, y, body.mid, midA * prof);
          const ce = clamp((halfW * 0.62 - dx) / soft, 0, 1);
          let cprof = 0;
          if (ce > 0.01 && hiA > 0.01) {
            cprof = ce * ce * (3 - 2 * ce);
            this._blendPx(x, y, body.hi, hiA * cprof);
          }
          // Gentle vertical bleed above/below: smooth silky shimmer, no bars.
          if (prof > 0.10) {
            if (dRow + 1 < WB) this._blendPx(x, y + 1, body.mid, midA * prof * 0.42);
            if (dRow > 1) this._blendPx(x, y - 1, body.mid, midA * prof * 0.20);
            if (ce > 0.01 && dRow + 1 < WB) this._blendPx(x, y + 1, body.hi, hiA * cprof * 0.38);
          }
        }
        // Soft horizontal glints / tongues fanning out from the column.
        const bandIdx = Math.floor(dRow / Math.max(1, 1.4 * S));
        if (bandIdx % 3 === 0 && u < 0.78) {
          const side = bandIdx % 2 === 0 ? 1 : -1;
          const tabLen = (3.0 + 4.5 * (1.0 - u)) * S;
          const tx = rowCx + side * (halfW + 1.6 * S + tabLen * 0.5);
          this._ellipseAA(tx, y + 0.5, Math.max(1.2, tabLen * 0.55), Math.max(0.62, 0.55 * S), body.mid, null, 0.42 * rowK);
          this._ellipseAA(tx - side * tabLen * 0.10, y + 0.5, Math.max(0.8, tabLen * 0.25), Math.max(0.52, 0.40 * S), body.hi, null, 0.28 * rowK);
        }
      }

      // Crisp 4-point star glints sparkling along the light path (clear
      // weather): bright cores + AA cross arms over the soft column.
      const clearK = clamp01(1 - cond.rain * 1.2 - cond.fog * 0.7) * clamp01((body.vis - 0.12) / 0.72);
      if (clearK > 0.03) {
        const starC = lin2(body.hi, 0.62, [255, 255, 255], 0.38);
        const nGlint = 24;
        for (let i = 0; i < nGlint; i++) {
          const rr = (i * 0.61803398875 + 0.13) % 1;
          const u = 0.17 + 0.80 * rr;
          const dRow = Math.round(u * hWater);
          const y = HOR + dRow;
          if (y <= HOR + 2 || y >= WB - 2) continue;
          const baseHw = body.bodyR * 0.65 * (1.0 - 0.45 * u) + (2.0 + 9.0 * Math.pow(u, 0.85)) * S;
          const colHalf = baseHw * Math.min(1.0, 0.48 + 0.62 * body.vis);
          const wobX = Math.sin((dRow / S) * 0.55 - t * 1.5) * (0.6 + 1.8 * u) * S;
          const off = Math.sin(i * 2.39 + 0.7) * colHalf * (0.35 + 0.85 * ((i * 0.37 + 0.11) % 1));
          const x = body.cx + wobX + off;
          if (x < 3 * S || x > W - 3 * S) continue;
          const xi = clamp(Math.round(x), 0, W - 1);
          if (y >= T.waterLimitY[xi] - 1.4 * S) continue;
          const pulse = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * (1.5 + (i % 4) * 0.38) + i * 1.7), 1.6);
          const a = pulse * clearK;
          if (a < 0.07) continue;
          const size = (0.88 + 0.66 * ((i * 0.73 + 0.2) % 1)) * S * (0.78 + 0.56 * pulse);
          this._glow(x, y, Math.max(2.6, size * 2.9), body.hi, 0.28 * a, true);
          this._lineAA(x - size * 1.85, y, x + size * 1.85, y, starC, Math.max(0.78, 0.64 * S), 0.92 * a);
          this._lineAA(x, y - size * 1.35, x, y + size * 1.35, starC, Math.max(0.78, 0.64 * S), 0.92 * a);
          this._lineAA(x - size * 0.72, y - size * 0.72, x + size * 0.72, y + size * 0.72, starC, Math.max(0.6, 0.42 * S), 0.55 * a);
          this._lineAA(x - size * 0.72, y + size * 0.72, x + size * 0.72, y - size * 0.72, starC, Math.max(0.6, 0.42 * S), 0.55 * a);
          this._dotAA(x, y, Math.max(0.8, 0.72 * S), starC, a, [255, 255, 255]);
        }
      }
    }

    // 5. Soft water ripples + crisp glints on the brightest ones
    const glintHi = lin2(pal.water_light, 0.7, [255, 255, 255], 0.3);
    for (let ri = 0; ri < this.ripples.length; ri++) {
      const rp = this.ripples[ri];
      const dRow = rp.y - HOR;
      if (dRow < 2 || dRow >= hWater - 2) continue;
      const st = Math.sin(t * rp.speed + rp.phase);
      const k = clamp01((st - 0.34) / 0.48);
      if (k <= 0.01) continue;
      const bright = rp.bright && st > 0.75 && cond.rain < 0.25 && cond.cloud < 0.75;
      const col = bright ? pal.water_light : pal.ripple;
      const shade = lin2(col, 0.52, pal.water_mid, 0.48);
      const len = Math.max(2, rp.len);
      const rx = Math.min(4.6 * S, len * 0.62) * (0.85 + 0.25 * k);
      const ry = Math.max(0.70, (0.56 + 0.15 * k) * S);
      const cx = rp.x + len * 0.5;
      const cy = rp.y + 0.5 + Math.sin(rp.phase * 2.3) * 0.4;
      this._ellipseAA(cx, cy, rx, ry, col, shade, (bright ? 0.34 : 0.19) * k);
      if (bright) {
        // Crisp thin highlight line on the ripple crest.
        this._lineAA(cx - rx * 0.72, cy - ry * 0.35, cx + rx * 0.52, cy - ry * 0.35, glintHi, Math.max(0.6, 0.46 * S), 0.52 * k);
        if ((ri % 2 === 0 || ri % 5 === 1) && k > 0.42) {
          const arm = (1.05 + 0.65 * k) * S;
          this._lineAA(cx - arm * 1.4, cy - ry * 0.35, cx + arm * 1.4, cy - ry * 0.35, glintHi, Math.max(0.7, 0.55 * S), 0.78 * k);
          this._lineAA(cx, cy - ry * 0.35 - arm * 0.8, cx, cy - ry * 0.35 + arm * 0.8, glintHi, Math.max(0.7, 0.55 * S), 0.78 * k);
          this._dotAA(cx, cy - ry * 0.35, Math.max(0.7, 0.55 * S), [255, 255, 255], 0.88 * k);
        }
      }
    }
  }

  // ------------------------------------------- lake props: dock & rowboat
  _drawLakeProps() {
    const { pal } = this.cur;
    const HOR = this.HOR, S = this.S, W = this.W, T = this.terrain;
    const X = (v) => Math.round(this.tx(v));
    // 1. Shaded wooden dock beam + pilings with soft reflection (32-bit look)
    const dockHi = pal.dock_top, dockC = pal.dock_dark;
    const dockMid = lin2(dockHi, 0.42, dockC, 0.58);
    const dockDk = mul(dockC, 0.72);
    const dx0 = X(112), dx1 = X(131);
    const beamH = Math.max(1, Math.round(0.85 * S));
    const plankStep = Math.max(2, Math.round(2.4 * S));
    const colTmp = [0, 0, 0];
    for (let x = dx0; x <= dx1; x++) {
      this._p(x, HOR, dockHi);
      const seam = (x - dx0) % plankStep === 0;
      for (let k = 1; k <= beamH; k++) {
        const f = k / (beamH + 0.5);
        if (seam) { colTmp[0] = dockDk[0]; colTmp[1] = dockDk[1]; colTmp[2] = dockDk[2]; }
        else {
          colTmp[0] = dockMid[0] + (dockC[0] - dockMid[0]) * f;
          colTmp[1] = dockMid[1] + (dockC[1] - dockMid[1]) * f;
          colTmp[2] = dockMid[2] + (dockC[2] - dockMid[2]) * f;
        }
        this._p(x, HOR + k, colTmp);
      }
      if (beamH > 0) this._blendPx(x, HOR + beamH + 1, dockDk, 0.35);
    }
    const pilingH = Math.max(3, this.px(2.8));
    for (const pRef of [113, 117, 121, 125, 129]) {
      const pX = X(pRef);
      const wide = S >= 1.9 ? 2 : 1;
      for (let dy = 0; dy <= pilingH; dy++) {
        const f = dy / Math.max(1, pilingH);
        colTmp[0] = dockMid[0] + (dockDk[0] - dockMid[0]) * f;
        colTmp[1] = dockMid[1] + (dockDk[1] - dockMid[1]) * f;
        colTmp[2] = dockMid[2] + (dockDk[2] - dockMid[2]) * f;
        this._p(pX, HOR + dy, dy === 0 ? dockHi : colTmp);
        if (wide > 1) this._p(pX + 1, HOR + dy, lin2(colTmp, 0.55, dockC, 0.45));
      }
      // Soft broken reflection fading below each piling.
      for (let r = 1; r <= 3; r++) {
        const yy = HOR + pilingH + r * 2;
        if (yy < this.WB && yy < T.waterLimitY[clamp(pX, 0, W - 1)]) {
          this._blendPx(pX, yy, dockC, 0.34 - r * 0.08);
        }
      }
    }
    // Soft AA shore lip under the right grove (continues across the extension)
    const lipX0 = X(158);
    const lipH = Math.max(1, Math.round(0.9 * S));
    const lipC = pal.tree_dark;
    const lipHi = lin2(lipC, 0.50, pal.tree_mid, 0.50);
    for (let x = lipX0; x < W; x++) {
      const cov = clamp((x - lipX0 + 0.5) / Math.max(1.5, 1.8 * S), 0, 1);
      for (let k = 0; k <= lipH; k++) {
        const a = cov * (k === 0 ? 0.95 : 0.78 - 0.10 * k);
        this._blendPx(x, HOR + k, k === 0 ? lipHi : lipC, a);
      }
    }
    // 2. Conuco plot next to the cabin (persistent garden tied to the pomodoro)
    this._drawGarden();
    // 3. Single boat actor (tied, crossing, fishing or pomodoro trip) + wake
    this._drawBoatActor();
    // 4. Occasional fish jump with clean ripple rings + foreground lily pads
    this._drawFish();
    this._drawLilyPads();
  }

  _rippleRing(sx, sy, prog, ringHi, ringLo, dashed = true, scale = 1) {
    const HOR = this.HOR, WB = this.WB, S = this.S;
    if (!(sy > HOR && sy < WB) || prog <= 0 || prog > 1) return;
    const depScale = (0.55 + 0.78 * ((sy - HOR) / Math.max(1, WB - HOR))) * S;
    const rx = Math.max(0.8, (1.0 + 6.2 * prog) * depScale * scale);
    const ry = Math.max(0.5, (0.45 + 1.7 * prog) * depScale * scale);
    const col = prog < 0.34 ? ringHi : ringLo;
    const fadeIn = prog < 0.10 ? prog / 0.10 : 1;
    const alpha = clamp(fadeIn * (0.92 - 0.45 * prog), 0, 1);
    this._ringAA(sx, sy, rx, ry, col, alpha, Math.max(0.8, 1.0 * scale), dashed && prog > 0.38 ? prog * 9 : -1);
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
    const pal = this.cur.pal;
    const hw = Math.max(0, Math.round(0.6 * S));
    const rw = Math.max(1, hw);
    const headH = Math.max(1, Math.round(1.6 * S));
    const hi = lin2(col, 0.70, pal.cloud_top, 0.30);
    const shd = mul(col, 0.76);
    const bodyHi = (x0, x1, y0, y1) => {
      this._rect(x0, y0, x1, y1, col);
      // Soft directional shading: lit left/top edge, shadow right/bottom edge.
      for (let y = y0; y <= y1; y++) {
        this._p(x0, y, hi);
        if (x1 > x0) this._p(x1, y, shd);
      }
      this._rect(x0, y1, x1, y1, shd);
      // AA fringe against the background.
      for (let y = y0 + 1; y < y1; y++) {
        this._blendPx(x0 - 1, y, col, 0.42);
        this._blendPx(x1 + 1, y, col, 0.42);
      }
    };
    if (standing) {
      const legH = Math.max(2, Math.round(2.4 * S));
      for (const lx of [cx - hw, cx + rw]) {
        this._rect(lx, baseY - legH, lx, baseY - 1, col);
        for (let y = baseY - legH; y < baseY; y++) {
          this._p(lx, y, lx < cx ? hi : shd);
          if (lx < cx) this._blendPx(lx - 1, y, col, 0.35);
          else this._blendPx(lx + 1, y, col, 0.35);
        }
      }
      const tBot = baseY - legH - 1;
      const torsoH = Math.max(3, Math.round(4.2 * S));
      const tTop = tBot - torsoH + 1;
      bodyHi(cx - hw, cx + rw, tTop, tBot);
      const hBot = tTop - 1;
      const hTop = hBot - headH + 1;
      bodyHi(cx - hw, cx + rw, hTop, hBot);
      for (let x = cx - hw - 1; x <= cx + rw + 1; x++) this._p(x, hTop, col);
      this._blendPx(cx - hw - 2, hTop, col, 0.38);
      this._blendPx(cx + rw + 2, hTop, col, 0.38);
      this._blendPx(cx, hTop - 1, col, 0.40);
    } else {
      const torsoH = Math.max(3, Math.round(4.0 * S));
      const tBot = baseY - 1;
      const tTop = tBot - torsoH + 1;
      bodyHi(cx - hw, cx + rw, tTop, tBot);
      const hBot = tTop - 1;
      const hTop = hBot - headH + 1;
      bodyHi(cx - hw, cx + rw, hTop, hBot);
      for (let x = cx - hw - 1; x <= cx + rw + 1; x++) this._p(x, hTop, col);
      this._blendPx(cx - hw - 2, hTop, col, 0.38);
      this._blendPx(cx + rw + 2, hTop, col, 0.38);
      this._blendPx(cx, hTop - 1, col, 0.40);
    }
  }

  _drawRowboat(bx, by, facing = 1, rower = false, rowing = false, oarAng = 0, lantern = 0) {
    const { pal } = this.cur;
    const S = this.S, W = this.W, HOR = this.HOR, WB = this.WB, T = this.terrain;
    const bxi = Math.round(bx), byi = Math.round(by);
    const hullHi = pal.boat_light, hullDk = pal.boat_dark;
    const hullMid = lin2(hullHi, 0.55, hullDk, 0.45);
    const hullDeep = mul(hullDk, 0.72);
    const reflC = lin2(pal.band, 0.55, hullDk, 0.45);
    const hwTop = Math.max(5, Math.round(5.6 * S));
    const hwBot = Math.max(4, Math.round(4.4 * S));
    const hullH = Math.max(1, Math.round(1.6 * S));
    const colTmp = [0, 0, 0];
    // Lit gunwale with a subtle center-to-ends gradient and AA ends.
    for (let x = -hwTop; x <= hwTop; x++) {
      const e = Math.abs(x) / hwTop;
      const k = e * e * 0.40;
      colTmp[0] = hullHi[0] + (hullMid[0] - hullHi[0]) * k;
      colTmp[1] = hullHi[1] + (hullMid[1] - hullHi[1]) * k;
      colTmp[2] = hullHi[2] + (hullMid[2] - hullHi[2]) * k;
      this._p(bxi + x, byi, colTmp);
    }
    this._blendPx(bxi - hwTop - 1, byi, hullMid, 0.65);
    this._blendPx(bxi + hwTop + 1, byi, hullMid, 0.65);
    this._p(bxi - hwTop - 1, byi - 1, hullHi);
    this._p(bxi + hwTop + 1, byi - 1, hullHi);
    this._blendPx(bxi - hwTop - 2, byi - 1, hullHi, 0.4);
    this._blendPx(bxi + hwTop + 2, byi - 1, hullHi, 0.4);
    // Shaded hull with vertical + horizontal tone gradient, plank seams and ribs.
    for (let dy = 1; dy <= hullH; dy++) {
      const ky = (dy - 1) / Math.max(1, hullH);
      const half = Math.max(2, hwBot - (dy === hullH && hullH > 1 ? 1 : 0));
      for (let x = -half; x <= half; x++) {
        const e = Math.abs(x) / half;
        const k = clamp(0.35 + 0.55 * ky + 0.22 * e * e, 0, 1);
        colTmp[0] = hullMid[0] + (hullDeep[0] - hullMid[0]) * k;
        colTmp[1] = hullMid[1] + (hullDeep[1] - hullMid[1]) * k;
        colTmp[2] = hullMid[2] + (hullDeep[2] - hullMid[2]) * k;
        this._p(bxi + x, byi + dy, colTmp);
        if ((x % Math.max(3, Math.round(2.4 * S))) === 0) this._blendPx(bxi + x, byi + dy, hullDk, 0.28);
      }
      this._blendPx(bxi - half - 1, byi + dy, hullMid, 0.42);
      this._blendPx(bxi + half + 1, byi + dy, hullDk, 0.42);
    }
    this._p(bxi - 1, byi - 1, hullDk);
    this._blendPx(bxi, byi - 1, hullHi, 0.35);
    // Soft fading reflection under the keel (gradient instead of flat bars).
    const reflRows = 4;
    for (let r = 0; r < reflRows; r++) {
      const ry = byi + hullH + Math.max(1, Math.round((1.2 + r * 1.5) * S));
      const wFac = 0.82 - r * 0.17;
      const rw = Math.max(1, Math.round(hwBot * wFac));
      const a = Math.max(0.12, 0.46 - r * 0.10);
      if (bxi - rw >= 0 && bxi + rw < W && ry > HOR && ry < Math.min(WB, T.waterLimitY[bxi])) {
        for (let x = -rw; x <= rw; x++) {
          const edge = Math.abs(x) / rw;
          this._blendPx(bxi + x, ry, r === 0 ? reflC : hullDk, a * (1 - 0.35 * edge));
        }
      }
    }
    // Soft AA water glints at bow and stern.
    for (const sideS of [-1, 1]) {
      const rxW = bxi + sideS * (hwTop + 2);
      if (rxW >= 0 && rxW < W && byi + 1 < WB) this._blendPx(rxW, byi + 1, pal.ripple, 0.75);
    }
    if (rower) {
      const rcol = lin2(pal.band, 0.82, pal.tree_dark, 0.18);
      this._drawPerson(bxi, byi, rcol, false);
      if (rowing) {
        const ox = bxi + (facing * 2.0 + Math.cos(oarAng) * 5.0) * S;
        const oy = byi + (-2.0 + Math.sin(oarAng) * 2.0) * S;
        const oy2 = oy + Math.max(1, 2 * S);
        this._lineAA(bxi, byi - Math.max(2, 3 * S), ox, oy2, hullDk, Math.max(1.1, 0.9 * S));
        this._lineAA(ox, oy, ox, oy2 + 0.5, hullDk, Math.max(1.4, 1.5 * S), 0.95);
        this._p(Math.round(ox), Math.round(oy2), hullHi);
      }
    }
    if (lantern > 0.05) {
      const lx = bxi + facing * hwTop;
      const ly = byi - Math.max(2, Math.round(2 * S));
      this._drawLampGlow(lx, ly, pal.house_window_lit);
    }
  }

  // Smooth warm radial glow (boat lantern, dock post, cabin eave shelter).
  _drawLampGlow(lx, ly, lamp) {
    const S = this.S;
    const px0 = Math.round(lx), py0 = Math.round(ly);
    const rad = Math.max(4, 5.4 * S);
    this._glow(px0 + 0.5, py0 + 0.5, rad, lamp, 0.40, false);
    this._glow(px0 + 0.5, py0 + 0.5, rad * 0.52, lin2(lamp, 0.72, [255, 252, 238], 0.28), 0.45, false);
    this._glow(px0 + 0.5, py0 + 0.5, rad * 0.34, [255, 248, 224], 0.35, true);
    const core = lin2(lamp, 0.72, [255, 252, 238], 0.28);
    this._ellipseAA(px0 + 0.5, py0 + 0.5, Math.max(0.85, 0.75 * S), Math.max(1.0, 0.9 * S), core, lamp, 1);
    this._dotAA(px0 + 0.5, py0 + 0.5, Math.max(0.55, 0.48 * S), [255, 252, 238], 0.92);
  }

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
      this._rippleRing(bxi, byi + Math.max(2, 3 * S), ap, ringHi, ringLo);
    }
    const bite = plan.paused ? 0 : (plan.bite || 0);
    const rodBaseX = bxi + facing * 1.2 * S;
    const rodBaseY = byi - 4.0 * S;
    const tipX = bxi + facing * 12.0 * S;
    const tipY = byi - 8.0 * S;
    // Anti-aliased rod with a thin lit edge.
    this._lineAA(rodBaseX, rodBaseY, tipX, tipY, pal.boat_dark, Math.max(1.0, 0.86 * S), 0.97);
    this._lineAA(rodBaseX - facing * 0.25 * S, rodBaseY - 0.3 * S, tipX - facing * 0.2 * S, tipY - 0.15 * S,
      lin2(pal.boat_dark, 0.52, pal.house_trim, 0.48), Math.max(0.5, 0.40 * S), 0.60);
    const bobX = tipX + (plan.paused ? 0 : Math.sin(t * 1.3)) * 0.62 * S;
    const bobY = byi + (4 + bite * 1.4) * S;
    const lineC = lin2(pal.house_trim, 0.55, pal.band, 0.45);
    this._lineAA(tipX, tipY, bobX, bobY - 0.9 * S, lineC, Math.max(0.65, 0.55 * S), 0.86);
    // Soft glowing float: warm top, red waterline, specular glint.
    this._glow(bobX, bobY, Math.max(2.0, 2.3 * S), pal.house_window_lit, 0.26, true);
    this._ellipseAA(bobX, bobY, Math.max(0.85, 0.66 * S), Math.max(1.35, 1.12 * S), pal.house_window_lit, [235, 96, 84], 1);
    this._dotAA(bobX, bobY - 0.35 * S, Math.max(0.5, 0.38 * S), [255, 246, 214], 0.88);
    if (bite > 0.18) {
      this._rippleRing(bobX, bobY + 1.8 * S, Math.min(0.9, bite * 0.9), ringHi, ringLo);
      if (bite > 0.78) {
        const fc = lin2(pal.cloud_top, 0.55, pal.boat_light, 0.45);
        const k = (bite - 0.78) / 0.22;
        this._dotAA(bobX - 2.1 * S, bobY - 1.5 * S, Math.max(0.6, 0.55 * S), fc, 0.85 * k, pal.cloud_top);
        this._dotAA(bobX - 1.0 * S, bobY - 2.6 * S, Math.max(0.7, 0.65 * S), fc, 0.90 * k, pal.cloud_top);
        this._dotAA(bobX + 0.5 * S, bobY - 2.0 * S, Math.max(0.55, 0.48 * S), fc, 0.78 * k, pal.cloud_top);
        this._glow(bobX, bobY - 1.4 * S, Math.max(3.0, 3.5 * S), pal.water_light, 0.16 * k, true);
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
    const legHi = lin2(legCol, 0.55, pal.cloud_top, 0.22);
    // Seated on the dock plank (bottom row at HOR-1) with dangling feet.
    this._drawPerson(cx, HOR, col, false);
    const legLen = Math.max(2.2, 2.0 * S);
    const hw = Math.max(0.85, 0.62 * S);
    const lx0 = cx - hw, lx1 = cx + hw;
    const sway = S >= 1.5 && !paused ? Math.sin(t * 1.7 + pierClassic) * 0.28 * S : 0;
    for (const lx of [lx0, lx1]) {
      const footX = lx + sway;
      const footY = HOR + legLen;
      this._lineAA(lx, HOR, footX, footY, legCol, Math.max(1.1, 0.70 * S), 0.97);
      this._lineAA(lx - 0.18 * S, HOR + 0.2, footX - 0.18 * S, footY - 0.2, legHi, Math.max(0.45, 0.35 * S), 0.48);
      if (S >= 1.5) this._ellipseAA(footX + 0.20 * S, footY + 0.15 * S, Math.max(0.85, 0.62 * S), Math.max(0.6, 0.45 * S), legCol, mul(legCol, 0.72), 0.95);
    }
    if (fishing) {
      const ringHi = lin2(pal.water_light, 0.80, pal.ripple, 0.20);
      const ringLo = pal.ripple;
      const rodBaseX = cx + 1.5 * S, rodBaseY = HOR - 3.0 * S;
      const rodTipX = cx + 6.5 * S, rodTipY = HOR - 6.0 * S;
      this._lineAA(rodBaseX, rodBaseY, rodTipX, rodTipY, pal.boat_dark, Math.max(1.0, 0.84 * S), 0.97);
      this._lineAA(rodBaseX, rodBaseY - 0.28 * S, rodTipX, rodTipY - 0.25 * S,
        lin2(pal.boat_dark, 0.55, pal.house_trim, 0.45), Math.max(0.5, 0.38 * S), 0.60);
      const limit = T.waterLimitY[clamp(Math.round(rodTipX), 0, W - 1)] - 3 * S;
      const by = clamp(HOR + 9 * S, HOR + 4 * S, Math.max(HOR + 4 * S, limit));
      const durSec = Math.max(10, Number(pomo.duration) || 1500);
      const ft = clamp(Number(pomo.progress) || 0, 0, 1) * durSec;
      const bp = (ft + 1.2) % 7.5;
      const bite = paused ? 0 : (bp < 1.5 ? Math.sin((Math.PI * bp) / 1.5) : 0);
      const bx = rodTipX + (paused ? 0 : Math.sin(t * 1.3 + 0.7)) * 0.58 * S;
      const bobY = by + bite * 1.2 * S;
      const lineC = lin2(pal.house_trim, 0.55, pal.band, 0.45);
      this._lineAA(rodTipX, rodTipY, bx, bobY - 0.9 * S, lineC, Math.max(0.65, 0.55 * S), 0.86);
      this._glow(bx, bobY, Math.max(2.0, 2.3 * S), pal.house_window_lit, 0.25, true);
      this._ellipseAA(bx, bobY, Math.max(0.85, 0.66 * S), Math.max(1.3, 1.08 * S), pal.house_window_lit, [235, 96, 84], 1);
      this._dotAA(bx, bobY - 0.35 * S, Math.max(0.5, 0.38 * S), [255, 246, 214], 0.88);
      if (bite > 0.18) {
        this._rippleRing(bx, bobY + 1.8 * S, Math.min(0.9, bite * 0.9), ringHi, ringLo);
        if (bite > 0.78) {
          const fc = lin2(pal.cloud_top, 0.55, pal.boat_light, 0.45);
          const k = (bite - 0.78) / 0.22;
          this._dotAA(bx - 2.1 * S, bobY - 1.5 * S, Math.max(0.6, 0.55 * S), fc, 0.85 * k, pal.cloud_top);
          this._dotAA(bx - 1.0 * S, bobY - 2.6 * S, Math.max(0.7, 0.65 * S), fc, 0.90 * k, pal.cloud_top);
          this._dotAA(bx + 0.5 * S, bobY - 2.0 * S, Math.max(0.55, 0.48 * S), fc, 0.78 * k, pal.cloud_top);
          this._glow(bx, bobY - 1.4 * S, Math.max(3.0, 3.5 * S), pal.water_light, 0.16 * k, true);
        }
      }
    } else {
      // Resting on the dock: soft shaded bucket beside him.
      const bxk = cx + 5.0 * S;
      const bkCol = lin2(pal.boat_light, 0.70, pal.cloud_top, 0.30);
      const bkDk = pal.boat_dark;
      const bw = Math.max(1.25, 1.1 * S);
      const bh = Math.max(2.4, 2.0 * S);
      const byk = HOR - 0.5;
      this._ellipseAA(bxk, byk - bh * 0.45, bw, bh * 0.62, bkCol, bkDk, 0.97);
      this._ellipseAA(bxk, byk - bh * 0.94, bw * 1.05, Math.max(0.7, 0.48 * S), lin2(bkCol, 0.55, pal.cloud_top, 0.45), bkCol, 0.97);
      this._lineAA(bxk - bw * 0.82, byk - bh * 0.18, bxk + bw * 0.82, byk - bh * 0.18, bkDk, Math.max(0.75, 0.52 * S), 0.58);
      this._lineAA(bxk - bw * 0.55, byk - bh * 0.78, bxk - bw * 0.70, byk - bh * 0.22, pal.cloud_top, Math.max(0.5, 0.36 * S), 0.45);
    }
    // Dock lantern post (night / dim weather): AA post + warm glow.
    if (lantern > 0.05) {
      const lx = X(130);
      const topY = HOR - Math.max(4, 4.6 * S);
      this._lineAA(lx, HOR - 0.5, lx, topY, pal.dock_dark, Math.max(1.1, 0.86 * S), 0.96);
      this._lineAA(lx - 0.24 * S, HOR - 1, lx - 0.24 * S, topY + 0.5, lin2(pal.dock_dark, 0.55, pal.dock_top, 0.45), Math.max(0.5, 0.36 * S), 0.50);
      this._lineAA(lx, topY, lx + 1.4 * S, topY - 0.6 * S, pal.dock_dark, Math.max(0.9, 0.7 * S), 0.94);
      this._drawLampGlow(lx + 1.4 * S, topY + 0.2 * S, pal.house_window_lit);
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
    const legHi = lin2(legCol, 0.55, pal.cloud_top, 0.22);
    const cx = X(131.8);
    this._drawPerson(cx, HOR, col, false);
    const legH = Math.max(1.6, 1.5 * S);
    const hw = Math.max(0.85, 0.62 * S);
    for (const lx of [cx - hw, cx + hw]) {
      this._lineAA(lx, HOR, lx, HOR + legH, legCol, Math.max(1.05, 0.68 * S), 0.96);
      this._lineAA(lx - 0.18 * S, HOR, lx - 0.18 * S, HOR + legH, legHi, Math.max(0.42, 0.32 * S), 0.45);
      this._ellipseAA(lx + 0.18 * S, HOR + legH, Math.max(0.8, 0.58 * S), Math.max(0.55, 0.42 * S), legCol, mul(legCol, 0.72), 0.95);
    }
    // Warm lantern rim light along the figure's left edge (soft AA stroke).
    const rimC = lin2(pal.house_window_lit, 0.55, col, 0.45);
    const rimX = cx - Math.max(1.1, hw + 0.8);
    const torsoH = Math.max(3, Math.round(4.0 * S));
    const headH = Math.max(1, Math.round(1.6 * S));
    this._lineAA(rimX, HOR - torsoH - headH - 0.5, rimX, HOR - 1, rimC, Math.max(0.75, 0.58 * S), 0.72);
    this._glow(rimX, HOR - torsoH * 0.55, Math.max(4.0, 4.5 * S), pal.house_window_lit, 0.14, true);

    // Hanging fishing net on the wall right of the front window shutters:
    // soft AA mesh instead of hard pixel dashes.
    const netC = lin2(pal.house_trim, 0.66, pal.sky_low, 0.34);
    const netHi = lin2(netC, 0.52, pal.cloud_top, 0.48);
    const nx0 = this.tx(140.9), nx1 = this.tx(142.4);
    const ny0 = wallTop + 1.1 * S, ny1 = yb - 1.5 * S;
    const mesh = Math.max(1.9, 1.55 * S);
    this._lineAA(nx0, ny0, nx1, ny0, netHi, Math.max(0.85, 0.65 * S), 0.80);
    this._lineAA(nx0, ny0, nx0, ny1, netC, Math.max(0.8, 0.58 * S), 0.72);
    this._lineAA(nx1, ny0, nx1, ny1, netC, Math.max(0.8, 0.58 * S), 0.72);
    this._lineAA(nx0, ny1, nx1, ny1, netC, Math.max(0.8, 0.58 * S), 0.66);
    for (let xx = nx0 + mesh; xx < nx1 - 0.2; xx += mesh) {
      this._lineAA(xx, ny0, xx, ny1, netC, Math.max(0.65, 0.42 * S), 0.50);
    }
    for (let yy = ny0 + mesh; yy < ny1 - 0.2; yy += mesh) {
      this._lineAA(nx0, yy, nx1, yy, netC, Math.max(0.65, 0.42 * S), 0.50);
    }
    const netW = nx1 - nx0, netH = ny1 - ny0;
    for (let s = -(netH - mesh); s <= netW - mesh; s += mesh * 1.6) {
      const ax = s >= 0 ? nx0 + s : nx0, ay = s >= 0 ? ny0 : ny0 - s;
      const endX = nx0 + s + netH;
      const bx = endX <= nx1 ? endX : nx1, by = endX <= nx1 ? ny1 : ny0 + (nx1 - (nx0 + s));
      if (bx > ax + 0.3 && by > ay + 0.3) this._lineAA(ax, ay, bx, by, netC, Math.max(0.55, 0.36 * S), 0.34);
    }
    // Small cork floats along the top line.
    for (let k = 0; k <= 3; k++) {
      this._dotAA(nx0 + ((nx1 - nx0) * k) / 3, ny0, Math.max(0.65, 0.45 * S), lin2(pal.house_trim, 0.3, pal.sun_body, 0.7), 0.9, pal.sun_core);
    }

    // Lantern hanging from the eave above the figure: chain + warm glow.
    const lx = cx + 0.2;
    const ly = wallTop + 1.3 * S;
    this._lineAA(lx, wallTop, lx, ly - 0.9 * S, pal.house_trim, Math.max(0.85, 0.62 * S), 0.95);
    this._lineAA(lx - 0.18 * S, wallTop, lx - 0.18 * S, ly - 0.9 * S, lin2(pal.house_trim, 0.55, pal.sun_core, 0.45), Math.max(0.45, 0.32 * S), 0.55);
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
    const soilDk = mul(soil, 0.66);
    const soilHi = lin2(pal.house_trim, rainy ? 0.70 : 0.80, pal.sky_hor, rainy ? 0.30 : 0.20);
    const soilMid = mix(soilDk, soil, 0.62);

    // 1. Terrace bed: smooth shaded loam with AA side edges and soft furrows.
    const furrowPx = Math.max(2.2, 2.0 * S);
    for (let x = x0; x <= x1; x++) {
      const covX = clamp(Math.min(x - x0 + 0.55, x1 - x + 0.55), 0, 1);
      const fur = 0.5 + 0.5 * Math.cos(((x - x0 + 0.5) / furrowPx) * Math.PI * 2);
      for (let r = 0; r < bedRows; r++) {
        const yy = yb - r;
        if (yy < 0 || yy >= HOR) continue;
        const v = bedRows > 1 ? r / (bedRows - 1) : 1;
        const base = v < 0.5
          ? mix(soilDk, soilMid, smoothstep(v / 0.5))
          : mix(soilMid, soilHi, smoothstep((v - 0.5) / 0.5));
        const ridge = 0.80 + 0.20 * fur;
        const c = [base[0] * ridge, base[1] * ridge, base[2] * ridge];
        const covY = r === bedRows - 1 ? 0.88 : (r === 0 ? 0.92 : 1);
        const a = covX * covY;
        if (a >= 0.995) this._p(x, yy, c);
        else this._blendPx(x, yy, c, a);
      }
    }

    // 2. Rounded wooden stakes at both ends of the plot (AA, shaded).
    const stakeC = lin2(pal.house_trim, 0.78, pal.band, 0.22);
    const stakeHi = lin2(stakeC, 0.55, pal.cloud_top, 0.25);
    const stakeH = Math.max(2.4, 2.4 * S);
    const stakeTop = yb - bedRows - stakeH + 1.5 * S;
    for (const sx of [x0 - 0.55, x1 + 0.55]) {
      this._lineAA(sx, yb, sx, stakeTop, stakeC, Math.max(1.15, 0.85 * S), 0.96);
      this._lineAA(sx - 0.24 * S, yb - 0.6, sx - 0.24 * S, stakeTop + 0.3, stakeHi, Math.max(0.5, 0.38 * S), 0.55);
      this._ellipseAA(sx, stakeTop, Math.max(0.85, 0.66 * S), Math.max(0.85, 0.60 * S), stakeHi, stakeC, 0.95);
    }

    const topY = yb - bedRows + 1; // top soil row
    const sy = topY - 1;           // first row above the soil (plant base)
    const U = (k) => Math.max(1.5, k * S);

    // Palette-derived crop colours with shade counterparts (32-bit volumes).
    const gDk = lin2(pal.tree_dark, 0.68, pal.tree_mid, 0.32);
    const gDeep = mul(gDk, 0.80);
    const gMid = pal.tree_mid;
    const gHi = lin2(pal.tree_light, 0.72, pal.sun_body, 0.28);
    const gSpec = lin2(gHi, 0.62, [250, 252, 224], 0.38);
    const gold = lin2(pal.sun_body, 0.72, [230, 160, 46], 0.28);
    const goldHi = lin2(pal.sun_core, 0.55, gold, 0.45);
    const goldShade = mul(gold, 0.72);
    const earth = lin2(pal.house_trim, 0.46, pal.band, 0.54);
    const earthDk = mul(earth, 0.72);
    const cream = lin2(pal.house_trim, 0.78, [244, 236, 206], 0.22);
    const creamDk = lin2(earth, 0.72, pal.house_trim, 0.28);
    const orange = lin2(pal.sun_body, 0.50, [232, 122, 50], 0.50);
    const orangeHi = lin2(pal.sun_core, 0.50, [255, 178, 86], 0.50);
    const orangeDk = mul(orange, 0.70);
    const redP = [224, 74, 58];
    const redHi = lin2(pal.sun_core, 0.55, redP, 0.45);
    const redDk = [156, 42, 38];
    const tutorC = lin2(pal.house_trim, 0.62, pal.band, 0.38);
    const tutorHi = lin2(tutorC, 0.55, pal.sky_hor, 0.45);
    const dropC = lin2(pal.water_light, 0.72, pal.cloud_top, 0.28);
    const dropHi = lin2(dropC, 0.55, [255, 255, 255], 0.45);
    const woodDark = lin2(pal.house_trim, 0.50, pal.band, 0.50);
    const woodHi = lin2(woodDark, 0.55, pal.sun_body, 0.45);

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

    // ---- Shared 32-bit plant primitives -----------------------------------
    const leaf = (cx, cy, rx, ry, lit, shade, rot = 0, alpha = 1) => {
      this._ellipseAA(cx, cy, Math.max(0.6, rx), Math.max(0.45, ry), lit, shade, alpha, rot);
    };
    const sprout = (fx, tall = 1) => {
      const h = Math.max(1.7, 1.7 * S * tall);
      this._lineAA(fx, sy + 0.4, fx + 0.1 * S, sy - h, gMid, Math.max(0.9, 0.78 * S), 0.98);
      this._lineAA(fx - 0.18 * S, sy, fx - 0.08 * S, sy - h, gHi, Math.max(0.45, 0.36 * S), 0.48);
      const ly = sy - h * 0.82;
      leaf(fx - 0.88 * S, ly, 1.15 * S, 0.58 * S, gHi, gMid, -0.55);
      leaf(fx + 0.95 * S, ly - 0.12 * S, 1.15 * S, 0.58 * S, gHi, gMid, 0.55);
      this._dotAA(fx + 0.1 * S, sy - h, Math.max(0.55, 0.48 * S), gHi, 0.96, gSpec);
    };
    const bush = (fx, rx, h) => {
      const R = Math.max(1.35, rx);
      const Hh = Math.max(2.4, h);
      leaf(fx, sy - Hh * 0.30, R, Hh * 0.42, gMid, gDeep, 0);
      leaf(fx - R * 0.58, sy - Hh * 0.44, R * 0.78, Hh * 0.34, gMid, gDeep, -0.35);
      leaf(fx + R * 0.58, sy - Hh * 0.50, R * 0.78, Hh * 0.34, gHi, gMid, 0.35);
      leaf(fx + R * 0.10, sy - Hh * 0.72, R * 0.82, Hh * 0.32, gHi, gMid, 0.08);
      this._dotAA(fx - R * 0.25, sy - Hh * 0.82, Math.max(0.55, 0.42 * S), gHi, 0.62, gSpec);
    };
    const starLeaf = (cx, cy, r, colA, colB) => {
      const R = Math.max(1.6, r * 1.05 * S);
      this._dotAA(cx, cy, Math.max(0.9, 0.62 * S), colA, 0.96, colB);
      for (let k = 0; k < 5; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI * 2) / 5 + 0.14;
        const lx = cx + Math.cos(ang) * R * 0.78;
        const ly = cy + Math.sin(ang) * R * 0.64;
        leaf(lx, ly, R * 0.64, Math.max(0.55, 0.42 * S), colA, colB, ang);
      }
    };

    const drawPlant = (id, fx, st, idx) => {
      if (st <= 0) return;
      if (id === "maiz") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(2.2 * S, (st === 2 ? 2.7 : st === 3 ? 3.9 : 4.8) * S);
        const goldFrom = st === 4 ? h * 0.64 : h;
        // Stalk: shaded green base with a golden ripe top and soft highlight.
        this._lineAA(fx, sy + 0.5, fx - 0.15 * S, sy - goldFrom, gDk, Math.max(0.95, 0.84 * S), 1);
        if (goldFrom < h) {
          this._lineAA(fx - 0.15 * S, sy - goldFrom, fx, sy - h, goldShade, Math.max(0.95, 0.84 * S), 1);
          this._lineAA(fx, sy - h * 0.72, fx + 0.05 * S, sy - h, gold, Math.max(0.75, 0.62 * S), 0.95);
        } else {
          this._lineAA(fx, sy - h * 0.35, fx, sy - h, gMid, Math.max(0.85, 0.72 * S), 0.92);
        }
        this._lineAA(fx - 0.24 * S, sy - 0.5, fx - 0.28 * S, sy - h * 0.92, gHi, Math.max(0.45, 0.36 * S), 0.46);
        const limit = st === 4 ? h * 0.64 : h * 0.90;
        let side = -1;
        for (let k = Math.max(1.6, 1.3 * S); k < limit; k += Math.max(1.9, 1.45 * S)) {
          const ly = sy - k;
          leaf(fx + side * 1.05 * S, ly, Math.max(1.25, 1.22 * S), Math.max(0.5, 0.45 * S),
            side < 0 ? gHi : gMid, gDk, side * -0.52);
          this._lineAA(fx, ly + 0.25 * S, fx + side * 0.65 * S, ly, gMid, Math.max(0.6, 0.55 * S), 0.85);
          side = -side;
        }
        if (st >= 3) {
          const tc = st === 4 ? gold : gMid, thc = st === 4 ? goldHi : gHi;
          this._lineAA(fx, sy - h, fx + 0.12 * S, sy - h - 0.9 * S, tc, Math.max(0.85, 0.75 * S), 0.95);
          leaf(fx + 0.12 * S, sy - h - 1.15 * S, Math.max(0.9, 0.72 * S), Math.max(0.75, 0.6 * S), thc, tc, 0.12);
          leaf(fx - 0.55 * S, sy - h - 0.55 * S, Math.max(0.8, 0.62 * S), Math.max(0.6, 0.48 * S), thc, tc, -0.6);
          leaf(fx + 0.72 * S, sy - h - 0.50 * S, Math.max(0.8, 0.62 * S), Math.max(0.6, 0.48 * S), thc, tc, 0.6);
        }
        if (st === 4) {
          // Ripe cob bulging out of the husk with golden kernels.
          const cobY = sy - h * 0.42;
          leaf(fx + 1.05 * S, cobY, Math.max(0.95, 0.84 * S), Math.max(1.45, 1.5 * S), goldHi, gold, 0.16);
          for (let j = -1; j <= 1; j++) {
            this._dotAA(fx + (1.05 + j * 0.22) * S, cobY - 0.55 * S, Math.max(0.42, 0.32 * S), goldHi, 0.6, [255, 250, 200]);
            this._dotAA(fx + (1.05 - j * 0.22) * S, cobY + 0.25 * S, Math.max(0.42, 0.32 * S), goldHi, 0.55, [255, 250, 200]);
          }
          leaf(fx + 1.85 * S, cobY + 0.22 * S, Math.max(0.55, 0.42 * S), Math.max(1.25, 1.35 * S), gHi, gMid, 0.28);
        }
        return;
      }
      if (id === "auyama") {
        if (st === 1) { sprout(fx); return; }
        const spread = (st === 2 ? 1.35 : st === 3 ? 2.0 : 2.35) * S;
        const lr = Math.max(1.35, (st === 2 ? 1.08 : 1.42) * S);
        const lry = Math.max(0.75, 0.60 * S);
        // Trailing vine along the soil.
        this._lineAA(fx - spread * 0.40, sy, fx + spread * 0.40, sy - 0.35 * S, gMid, Math.max(0.85, 0.72 * S), 0.92);
        leaf(fx - spread * 0.58, sy - 0.58 * S, lr, lry, gMid, gDk, -0.20);
        leaf(fx + spread * 0.58, sy - 0.70 * S, lr, lry, gHi, gMid, 0.24);
        leaf(fx - 0.05 * S, sy - 0.98 * S, lr * 0.96, lry * 1.05, gHi, gMid, 0.04);
        if (st === 2) {
          this._dotAA(fx - spread * 0.45, sy - 0.22 * S, Math.max(0.55, 0.45 * S), gMid, 0.85);
        }
        if (st === 3) {
          this._lineAA(fx + spread * 0.3, sy - 0.95 * S, fx + spread * 0.42, sy - 1.45 * S, gMid, Math.max(0.65, 0.55 * S), 0.9);
          leaf(fx + spread * 0.46, sy - 1.62 * S, Math.max(0.9, 0.68 * S), Math.max(0.7, 0.55 * S), goldHi, gold, 0.35);
        }
        if (st === 4) {
          // Big ribbed orange pumpkin resting on the soil, leaves in front.
          const py = topY - 0.62 * S;
          const prx = Math.max(2.2, 2.05 * S), pry = Math.max(1.4, 1.28 * S);
          this._ellipseAA(fx, py, prx, pry, orangeHi, orange, 1);
          this._lineAA(fx - prx * 0.44, py - pry * 0.56, fx - prx * 0.48, py + pry * 0.58, orangeDk, Math.max(0.55, 0.45 * S), 0.42);
          this._lineAA(fx + prx * 0.44, py - pry * 0.56, fx + prx * 0.48, py + pry * 0.58, orangeDk, Math.max(0.55, 0.45 * S), 0.42);
          this._lineAA(fx, py - pry * 0.42, fx, py + pry * 0.78, orange, Math.max(0.5, 0.4 * S), 0.32);
          this._dotAA(fx - prx * 0.34, py - pry * 0.35, Math.max(0.65, 0.5 * S), orangeHi, 0.55, [255, 236, 190]);
          this._lineAA(fx, py - pry * 0.80, fx + 0.28 * S, py - pry - 0.55 * S, gDk, Math.max(0.85, 0.72 * S), 0.96);
          leaf(fx - 1.35 * S, topY - 1.38 * S, Math.max(1.15, 1.02 * S), Math.max(0.6, 0.5 * S), gHi, gMid, -0.46);
          leaf(fx + 1.40 * S, topY - 1.28 * S, Math.max(1.15, 1.02 * S), Math.max(0.6, 0.5 * S), gHi, gMid, 0.48);
        }
        return;
      }
      if (id === "caraota" || id === "aji") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(2.0 * S, (st === 2 ? 2.2 : st === 3 ? 3.0 : 3.4) * S);
        bush(fx, Math.max(1.35, 1.18 * S), h);
        const pod = (cx, cy, lit, shade, rx, ry, rot, tipC) => {
          this._ellipseAA(cx, cy, Math.max(0.55, rx), Math.max(1.0, ry), lit, shade, 1, rot);
          this._dotAA(cx - Math.sin(rot) * ry * 0.62, cy - Math.cos(rot) * ry * 0.62, Math.max(0.42, 0.34 * S), tipC || lit, 0.9, lit);
        };
        if (id === "caraota") {
          if (st === 3) {
            this._lineAA(fx - 0.55 * S, sy - h * 0.55, fx - 1.12 * S, sy - h * 0.48, gMid, 0.55 * S, 0.9);
            pod(fx - 1.18 * S, sy - h * 0.42, cream, creamDk, 0.5 * S, 0.95 * S, -0.45, cream);
            pod(fx + 1.05 * S, sy - h * 0.58, cream, creamDk, 0.5 * S, 0.9 * S, 0.38, goldHi);
            pod(fx + 0.18 * S, sy - h * 0.28, cream, creamDk, 0.48 * S, 0.85 * S, 0.15, cream);
          } else if (st === 4) {
            this._lineAA(fx - 0.55 * S, sy - h * 0.58, fx - 1.15 * S, sy - h * 0.50, gMid, 0.55 * S, 0.9);
            this._lineAA(fx + 0.55 * S, sy - h * 0.62, fx + 1.15 * S, sy - h * 0.58, gMid, 0.55 * S, 0.9);
            pod(fx - 1.22 * S, sy - h * 0.42, cream, creamDk, 0.55 * S, 1.08 * S, -0.42, goldHi);
            pod(fx + 1.20 * S, sy - h * 0.52, cream, creamDk, 0.55 * S, 1.05 * S, 0.40, goldHi);
            pod(fx - 0.42 * S, sy - h * 0.24, cream, creamDk, 0.5 * S, 0.95 * S, -0.18, earth);
            pod(fx + 0.46 * S, sy - h * 0.20, cream, creamDk, 0.5 * S, 0.92 * S, 0.20, gold);
            pod(fx + 1.55 * S, sy - h * 0.28, cream, creamDk, 0.45 * S, 0.8 * S, 0.55, cream);
          }
        } else {
          if (st === 3) {
            this._lineAA(fx - 0.45 * S, sy - h * 0.55, fx - 1.02 * S, sy - h * 0.50, gMid, 0.55 * S, 0.9);
            pod(fx - 1.05 * S, sy - h * 0.38, redHi, redDk, 0.5 * S, 0.92 * S, -0.34, goldHi);
            pod(fx + 0.98 * S, sy - h * 0.52, redP, redDk, 0.48 * S, 0.88 * S, 0.32, goldHi);
          } else if (st === 4) {
            this._lineAA(fx - 0.55 * S, sy - h * 0.60, fx - 1.08 * S, sy - h * 0.52, gMid, 0.55 * S, 0.9);
            this._lineAA(fx + 0.50 * S, sy - h * 0.64, fx + 1.08 * S, sy - h * 0.58, gMid, 0.55 * S, 0.9);
            pod(fx - 1.12 * S, sy - h * 0.40, redHi, redDk, 0.56 * S, 1.05 * S, -0.32, goldHi);
            pod(fx + 1.12 * S, sy - h * 0.50, redP, redDk, 0.56 * S, 1.05 * S, 0.34, goldHi);
            pod(fx - 0.28 * S, sy - h * 0.26, redHi, redDk, 0.5 * S, 0.95 * S, -0.12, gold);
            pod(fx + 0.42 * S, sy - h * 0.22, redP, redDk, 0.5 * S, 0.95 * S, 0.15, goldHi);
            pod(fx + 0.06 * S, sy - h * 0.66, redHi, redDk, 0.46 * S, 0.85 * S, 0.05, goldHi);
          }
        }
        return;
      }
      if (id === "yuca") {
        const stemH = Math.max(1.8, [0, 1.5, 2.8, 4.1, 5.0][st] * S);
        const stemCol = st === 1 ? earth : lin2(tutorC, 0.55, gDk, 0.45);
        this._lineAA(fx, sy + 0.5, fx + 0.1 * S, sy - stemH, stemCol, Math.max(1.0, 0.82 * S), 0.97);
        this._lineAA(fx - 0.22 * S, sy, fx - 0.12 * S, sy - stemH, lin2(stemCol, 0.55, gMid, 0.45), Math.max(0.5, 0.38 * S), 0.52);
        const top = sy - stemH + 0.3 * S;
        if (st === 1) {
          leaf(fx - 0.78 * S, top, Math.max(0.95, 0.85 * S), Math.max(0.65, 0.55 * S), gHi, gMid, -0.45);
          leaf(fx + 0.82 * S, top - 0.15 * S, Math.max(0.95, 0.85 * S), Math.max(0.65, 0.55 * S), gHi, gMid, 0.45);
          this._dotAA(fx + 0.1 * S, top - 0.65 * S, Math.max(0.6, 0.5 * S), gHi, 0.95, gSpec);
        } else {
          const sr = st >= 3 ? 2 : 1;
          starLeaf(fx + 0.05 * S, top - 0.55 * S, sr, gHi, gMid);
          if (st >= 3) {
            const by = sy - stemH * 0.55;
            this._lineAA(fx, by, fx + 1.45 * S, by - 0.55 * S, gMid, Math.max(0.8, 0.68 * S), 0.94);
            starLeaf(fx + 1.62 * S, by - 0.72 * S, 1, gHi, gMid);
            this._lineAA(fx, sy - stemH * 0.38, fx - 1.25 * S, sy - stemH * 0.44, gMid, Math.max(0.75, 0.62 * S), 0.9);
            starLeaf(fx - 1.42 * S, sy - stemH * 0.56, 1, gHi, gMid);
          }
          if (st === 4) {
            // Tubers pushing out of the soil with cream flesh and brown skin.
            this._ellipseAA(fx - 1.0 * S, sy + 0.22 * S, Math.max(1.15, 0.95 * S), Math.max(0.75, 0.62 * S), cream, creamDk, 1, -0.25);
            this._ellipseAA(fx + 1.05 * S, sy + 0.25 * S, Math.max(1.0, 0.85 * S), Math.max(0.7, 0.58 * S), earth, earthDk, 1, 0.22);
            this._dotAA(fx - 1.18 * S, sy + 0.05 * S, Math.max(0.55, 0.45 * S), cream, 0.6, [255, 255, 244]);
            this._dotAA(fx + 0.92 * S, sy + 0.08 * S, Math.max(0.5, 0.4 * S), earthDk, 0.55);
          }
        }
        return;
      }
      if (id === "platano") {
        const stemH = Math.max(1.8, [0, 1.4, 2.0, 3.0, 3.9][st] * S);
        const stemW = Math.max(1.0, (st >= 3 ? 1.05 : 0.82) * S);
        this._lineAA(fx, sy + 0.5, fx + 0.12 * S, sy - stemH, gDk, stemW, 0.99);
        this._lineAA(fx - 0.25 * S, sy - stemH * 0.35, fx - 0.12 * S, sy - stemH, gMid, Math.max(0.65, stemW * 0.62), 0.88);
        this._lineAA(fx - 0.38 * S, sy - 0.6, fx - 0.28 * S, sy - stemH * 0.92, gHi, Math.max(0.45, 0.34 * S), 0.48);
        const top = sy - stemH + 0.5 * S;
        const frond = (side, len, lift) => {
          const x0f = fx + 0.1 * S, y0f = top - lift * S;
          const x1 = x0f + side * len * 0.52, y1 = y0f - len * 0.24;
          const x2 = x0f + side * len, y2 = y0f - len * 0.02 + 0.55 * S;
          this._lineAA(x0f, y0f, x1, y1, gMid, Math.max(1.0, 0.86 * S), 0.98);
          this._lineAA(x1, y1, x2, y2, gHi, Math.max(0.85, 0.70 * S), 0.95);
          this._lineAA(x0f, y0f + 0.5 * S, x1, y1 + 0.55 * S, gDk, Math.max(0.75, 0.60 * S), 0.55);
          this._lineAA(x1, y1 + 0.55 * S, x2, y2 + 0.55 * S, gDk, Math.max(0.65, 0.50 * S), 0.5);
          leaf(x2, y2, Math.max(0.85, 0.68 * S), Math.max(0.5, 0.42 * S), gHi, gMid, Math.atan2(y2 - y1, x2 - x1));
        };
        if (st === 1) {
          leaf(fx - 0.8 * S, top, Math.max(1.0, 0.85 * S), Math.max(0.7, 0.58 * S), gHi, gMid, -0.5);
          leaf(fx + 0.82 * S, top - 0.1 * S, Math.max(1.0, 0.85 * S), Math.max(0.7, 0.58 * S), gHi, gMid, 0.5);
          this._dotAA(fx + 0.12 * S, top - 0.6 * S, Math.max(0.6, 0.5 * S), gHi, 0.9, gSpec);
        } else if (st === 2) {
          frond(-1, U(1.65), 0.9);
          frond(1, U(1.65), 0.9);
          this._lineAA(fx + 0.1 * S, top, fx + 0.16 * S, top - 1.0 * S, gHi, Math.max(0.75, 0.6 * S), 0.9);
        } else {
          const l1 = U(st === 3 ? 2.25 : 2.85);
          const l2 = U(1.55);
          frond(-1, l1, 1.25);
          frond(1, l1, 1.25);
          frond(-1, l2, 0.15);
          frond(1, l2, 0.15);
          this._lineAA(fx + 0.1 * S, top, fx + 0.16 * S, top - Math.max(1.2, 1.25 * S), gHi, Math.max(0.75, 0.6 * S), 0.92);
          if (st === 4) {
            frond(-1, U(1.15), 1.85);
            // Hanging bunch of ripe bananas on the right of the stem.
            const bx = fx + 1.25 * S, by = top + 1.35 * S;
            this._lineAA(fx + 0.15 * S, top + 0.35 * S, bx, by - 0.85 * S, gDk, Math.max(0.8, 0.62 * S), 0.92);
            for (let j = 0; j < 4; j++) {
              const cx = bx + ((j % 2) ? 0.42 : -0.12) * S;
              const cy = by - 0.25 * S + j * 0.52 * S;
              const lit = j === 0 ? goldHi : (j === 2 ? goldShade : gold);
              this._ellipseAA(cx, cy, Math.max(0.62, 0.46 * S), Math.max(1.0, 0.92 * S), lit, goldShade, 1, 0.38);
              this._dotAA(cx - 0.15 * S, cy - 0.25 * S, Math.max(0.42, 0.3 * S), goldHi, 0.55);
            }
          }
        }
        return;
      }
      if (id === "name") {
        if (st === 1) {
          const h = Math.max(1.6, 1.3 * S);
          this._lineAA(fx, sy + 0.4, fx, sy - h, gDk, Math.max(0.85, 0.72 * S), 0.95);
          leaf(fx - 0.85 * S, sy - h * 0.85, Math.max(0.95, 0.82 * S), Math.max(0.65, 0.55 * S), gHi, gMid, -0.62);
          leaf(fx + 0.85 * S, sy - h * 0.78, Math.max(0.95, 0.82 * S), Math.max(0.65, 0.55 * S), gHi, gMid, 0.62);
          return;
        }
        const tutorH = Math.max(2.2, [0, 0, 2.6, 3.8, 4.6][st] * S);
        this._lineAA(fx, sy + 0.5, fx, sy - tutorH, tutorC, Math.max(1.1, 0.86 * S), 0.97);
        this._lineAA(fx - 0.26 * S, sy, fx - 0.26 * S, sy - tutorH, tutorHi, Math.max(0.5, 0.36 * S), 0.55);
        const top = sy - tutorH + 0.5 * S;
        const wraps = st === 2 ? 2 : (st === 3 ? 3 : 4);
        for (let i = 0; i < wraps; i++) {
          const frac = wraps > 1 ? i / (wraps - 1) : 0.5;
          const yy = sy - tutorH * (0.30 + 0.50 * frac);
          const side = i % 2 ? 1 : -1;
          const lx = fx + side * (1.28 + 0.12 * frac) * S;
          const ly = yy - 0.22 * S;
          // Vine looping from the tutor to the leaf.
          this._lineAA(fx, yy + 0.2 * S, fx + side * 0.62 * S, yy - 0.42 * S, gMid, Math.max(0.7, 0.56 * S), 0.92);
          this._lineAA(fx + side * 0.62 * S, yy - 0.42 * S, lx, ly, gHi, Math.max(0.68, 0.52 * S), 0.92);
          // Two-lobed heart leaf with a soft highlight.
          leaf(lx, ly, Math.max(0.98, 0.86 * S), Math.max(0.68, 0.60 * S), gHi, gMid, side * 0.36);
          leaf(lx + side * 0.56 * S, ly + 0.30 * S, Math.max(0.75, 0.64 * S), Math.max(0.55, 0.48 * S), gHi, gMid, side * 0.82);
          this._dotAA(lx - side * 0.15 * S, ly - 0.18 * S, Math.max(0.42, 0.33 * S), gHi, 0.55, gSpec);
        }
        this._lineAA(fx, sy - tutorH * 0.78, fx + 0.5 * S, top - 0.6 * S, gMid, Math.max(0.65, 0.52 * S), 0.9);
        leaf(fx + 0.65 * S, top - 0.85 * S, Math.max(0.9, 0.76 * S), Math.max(0.65, 0.55 * S), gHi, gMid, 0.55);
        if (st === 4) {
          // Tuber shoulders at the base.
          this._ellipseAA(fx - 1.05 * S, sy + 0.2 * S, Math.max(1.05, 0.9 * S), Math.max(0.75, 0.62 * S), cream, creamDk, 1, -0.22);
          this._ellipseAA(fx + 1.08 * S, sy + 0.25 * S, Math.max(0.95, 0.82 * S), Math.max(0.7, 0.58 * S), earth, earthDk, 1, 0.22);
          this._dotAA(fx - 1.2 * S, sy + 0.02 * S, Math.max(0.5, 0.4 * S), cream, 0.6, [255, 255, 244]);
        }
        return;
      }
      if (id === "girasol") {
        if (st === 1) { sprout(fx); return; }
        const h = Math.max(2.4 * S, (st === 2 ? 3.0 : st === 3 ? 4.6 : 5.6) * S);
        this._lineAA(fx, sy + 0.5, fx, sy - h, gDk, Math.max(1.0, 0.84 * S), 0.98);
        this._lineAA(fx, sy - h * 0.28, fx, sy - h, gMid, Math.max(0.82, 0.68 * S), 0.9);
        this._lineAA(fx - 0.24 * S, sy - 0.5, fx - 0.24 * S, sy - h * 0.94, gHi, Math.max(0.45, 0.36 * S), 0.46);
        const limit = st === 4 ? h - 2.9 * S : h * 0.86;
        let side = -1;
        for (let k = Math.max(1.7, 1.4 * S); k < limit; k += Math.max(2.0, 1.48 * S)) {
          const ly = sy - k;
          leaf(fx + side * 1.08 * S, ly, Math.max(1.22, 1.12 * S), Math.max(0.55, 0.48 * S),
            side < 0 ? gHi : gMid, gDk, side * -0.50);
          this._lineAA(fx, ly + 0.22 * S, fx + side * 0.68 * S, ly, gMid, Math.max(0.6, 0.52 * S), 0.86);
          side = -side;
        }
        const top = sy - h;
        if (st === 2) {
          leaf(fx, top - 0.35 * S, Math.max(1.05, 0.9 * S), Math.max(1.0, 0.82 * S), gHi, gMid, 0.12);
          this._dotAA(fx - 0.22 * S, top - 0.62 * S, Math.max(0.45, 0.36 * S), gHi, 0.55, gSpec);
        } else if (st === 3) {
          // Half-open bud: green sepals around emerging golden petals.
          const hy = top - 1.05 * S;
          for (let k = 0; k < 5; k++) {
            const ang = -Math.PI / 2 + (k - 2) * 0.52;
            leaf(fx + Math.cos(ang) * 0.95 * S, hy + Math.sin(ang) * 0.78 * S,
              Math.max(0.75, 0.62 * S), Math.max(0.55, 0.44 * S), k === 2 ? goldHi : gHi, k === 2 ? gold : gMid, ang);
          }
          this._ellipseAA(fx, hy + 0.15 * S, Math.max(0.85, 0.68 * S), Math.max(0.8, 0.64 * S), gMid, gDk, 0.85);
          this._ellipseAA(fx, hy + 0.25 * S, Math.max(0.55, 0.42 * S), Math.max(0.55, 0.40 * S), earth, earthDk, 0.85);
        } else {
          // Ripe sunflower head: layered golden petals around a soft seed disc.
          const hy = top - 1.45 * S;
          const prx = Math.max(1.25, 1.10 * S), pry = Math.max(0.62, 0.54 * S);
          for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4 + 0.16;
            const px = fx + Math.cos(ang) * 1.48 * S;
            const py = hy + Math.sin(ang) * 1.32 * S;
            leaf(px, py, prx, pry, k % 2 ? gold : goldHi, goldShade, ang);
          }
          this._ellipseAA(fx, hy, Math.max(1.25, 1.04 * S), Math.max(1.15, 0.98 * S), lin2(earth, 0.42, gold, 0.22), earthDk, 1);
          for (const [ox, oy] of [[-0.3, -0.28], [0.28, -0.12], [-0.08, 0.26], [0.2, 0.34]]) {
            this._dotAA(fx + ox * S, hy + oy * S, Math.max(0.4, 0.30 * S), earthDk, 0.65);
          }
          this._dotAA(fx - 0.35 * S, hy - 0.38 * S, Math.max(0.45, 0.34 * S), goldHi, 0.50);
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
          // Soft stubble speck left on the soil after harvesting.
          this._dotAA(px + 0.5, sy + 0.4, Math.max(0.7, 0.62 * S), soilDk, 0.85, soilHi);
          continue;
        }
        const sway = Math.sin(t * 1.15 + i * 1.3) * 0.22 * S;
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
        // Sowing: soft seeds resting on the soil + a couple falling.
        for (let k = 0; k < 12; k++) {
          const sxC = 159.6 + k * 1.05;
          if (sxC > 159.2 + walk * 12.0) break;
          const sx = this.tx(sxC);
          this._dotAA(sx, topY + 0.4 * S, Math.max(0.65, 0.55 * S), (k & 1) ? cream : goldHi, 0.9, goldHi);
        }
        if (!paused) {
          for (let k = 0; k < 3; k++) {
            const ph = ((t * 1.6 + k * 0.34) % 1);
            const dx = fx + (1.8 + ph * 1.4 + k * 0.25) * S;
            const dy = sy - (2.5 - ph * 2.6) * S;
            if (dx >= x0 && dx <= x1) {
              this._lineAA(dx + 0.5 * S, dy - 1.4 * S, dx, dy, gold, Math.max(0.6, 0.53 * S), 0.65 * (1 - 0.4 * ph));
              this._dotAA(dx, dy, Math.max(0.65, 0.52 * S), gold, 0.92, goldHi);
            }
          }
        }
      } else {
        // Watering can + soft droplets falling onto the bed.
        const cw = Math.max(2.2, 1.6 * S), ch = Math.max(1.8, 1.3 * S);
        const cxw = fx + Math.max(1.5, 1.9 * S);
        const cyw = HOR - Math.max(2.5, 3.6 * S);
        this._ellipseAA(cxw + cw * 0.45, cyw, cw, ch, lin2(woodDark, 0.55, pal.metal || pal.sky_hor, 0.45), woodDark, 0.96);
        this._lineAA(cxw - 0.2 * S, cyw - 0.35 * S, cxw + cw * 0.9, cyw - ch * 0.75, woodHi, Math.max(0.6, 0.45 * S), 0.5);
        const spoutX = cxw + cw * 1.9;
        const spoutY = cyw + 0.15 * S;
        this._lineAA(cxw + cw * 1.25, cyw + 0.3 * S, spoutX, spoutY, woodDark, Math.max(1.0, 0.78 * S), 0.96);
        this._lineAA(cxw + cw * 1.25, cyw + 0.15 * S, spoutX, spoutY - 0.15 * S, woodHi, Math.max(0.55, 0.40 * S), 0.50);
        this._ellipseAA(cxw + cw * 0.5, cyw - ch * 0.72, Math.max(0.7, 0.48 * S), Math.max(0.65, 0.42 * S), woodHi, woodDark, 0.9, -0.35);
        if (!paused) {
          for (let k = 0; k < 4; k++) {
            const ph = ((t * 1.8 + k * 0.26) % 1);
            const dx = spoutX + (k - 1.5) * 0.52 * S + ph * 0.65 * S;
            const dy = spoutY + ph * Math.max(2.2, 2.8 * S);
            if (dx >= x0 && dx <= x1) {
              this._lineAA(dx, dy - 1.0 * S, dx, dy, dropC, Math.max(0.55, 0.45 * S), 0.55 * (1 - 0.35 * ph));
              this._dotAA(dx, dy, Math.max(0.65, 0.52 * S), dropC, 0.92, dropHi);
            }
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
      const bxk = X(174.2);
      const bkCol = lin2(pal.house_trim, 0.72, pal.sun_body, 0.28);
      const bkDk = lin2(pal.house_trim, 0.55, pal.band, 0.45);
      const bkHi = lin2(bkCol, 0.55, pal.sun_core, 0.45);
      const bw = Math.max(2.2, 1.55 * S);
      const byk = HOR - 0.5;
      const bh = Math.max(2.4, 1.9 * S);
      // Soft tapered basket with rim highlight and shadow base.
      this._ellipseAA(bxk, byk - bh * 0.48, bw, bh * 0.58, bkCol, bkDk, 0.98);
      this._ellipseAA(bxk, byk - bh * 0.94, bw * 1.10, Math.max(0.65, 0.50 * S), bkHi, bkCol, 0.98);
      this._lineAA(bxk - bw * 0.86, byk - bh * 0.18, bxk + bw * 0.86, byk - bh * 0.18, bkDk, Math.max(0.75, 0.55 * S), 0.55);
      this._lineAA(bxk - bw * 0.65, byk - bh * 0.75, bxk - bw * 0.78, byk - bh * 0.20, bkHi, Math.max(0.55, 0.42 * S), 0.45);
      this._drawFarmerAt(fx, HOR, fCol, hatCol);
      const pcols = produceCols[crop] || [goldHi, gold];
      for (let i = 0; i < harvested; i++) {
        const span = Math.max(1.5, bw * 2 - 1.6);
        const cxp = bxk - bw + 1.0 + (span * (i + 0.5)) / Math.max(1, nPlants);
        const cyp = byk - bh - 0.15 * S - ((i % 2) * 0.35 * S);
        this._dotAA(cxp, cyp, Math.max(0.72, 0.58 * S), pcols[i & 1], 0.96, pcols[0]);
      }
    }
  }

  _drawFarmerAt(cx, baseY, col, hatCol) {
    const S = this.S;
    const pal = this.cur.pal;
    this._drawPerson(cx, baseY, col, true);
    const legH = Math.max(2, Math.round(2.4 * S));
    const torsoH = Math.max(3, Math.round(4.2 * S));
    const headH = Math.max(1, Math.round(1.6 * S));
    const hTop = baseY - legH - torsoH - headH;
    // Straw hat: soft shaded brim + crown with AA rim instead of flat pixels.
    const hatShade = mul(hatCol, 0.68);
    const hatHi = lin2(hatCol, 0.45, pal.cloud_top, 0.30);
    this._ellipseAA(cx, hTop - 0.05 * S, Math.max(1.9, 1.75 * S), Math.max(0.62, 0.52 * S), hatCol, hatShade, 0.96, 0);
    this._ellipseAA(cx, hTop - 0.72 * S, Math.max(1.05, 0.9 * S), Math.max(0.78, 0.62 * S), hatHi, hatCol, 0.97, 0);
    this._lineAA(cx - 0.72 * S, hTop - 0.55 * S, cx + 0.72 * S, hTop - 0.55 * S, lin2(hatCol, 0.55, mul(hatCol, 0.7), 0.45), Math.max(0.6, 0.45 * S), 0.55);
  }

  // Lily pads with crisp rims, veins, V-notches and occasional lotus blooms.
  _drawLilyPads() {
    if (!this.lilies || !this.lilies.length) return;
    const { pal, nightW, t } = this.cur;
    const S = this.S;
    const padDark = lin2(pal.tree_dark, 0.68, pal.water_mid, 0.32);
    const padMid = lin2(pal.tree_mid, 0.62, pal.hill_light, 0.38);
    const padLit = lin2(pal.tree_light, 0.45, pal.hill_light, 0.55);
    const padHi = lin2(pal.tree_rim, 0.48, pal.hill_light, 0.52);
    const waterC = mix(pal.water_mid, pal.water_near, 0.45);
    const nightDim = clamp01((nightW - 0.35) / 0.5);
    const petalBase = lin2(pal.cloud_top, 0.75, pal.sky_hor, 0.25);
    const petalMid = mix(petalBase, pal.band, 0.38 * nightDim);
    const petalEdge = lin2(petalMid, 0.55, pal.house_window_lit, 0.45);
    const petalHi = lin2(petalMid, 0.5, pal.cloud_top, 0.5);
    for (const lp of this.lilies) {
      const bob = Math.sin(t * 0.85 + lp.phase) * 0.20 * S;
      const cx = lp.x, cy = lp.y + bob, rx = lp.rx, ry = lp.ry;
      // Soft dark pad shadow on the water below.
      this._ellipseAA(cx, cy + ry * 0.58, rx * 0.92, ry * 0.62, padDark, null, 0.34);
      this._ellipseAA(cx, cy, rx, ry, padMid, padDark, 0.97, 0);
      // Crisp upper rim + radial veins.
      this._lineAA(cx - rx * 0.70, cy - ry * 0.12, cx - rx * 0.26, cy - ry * 0.66, padHi, Math.max(0.65, 0.55 * S), 0.74);
      this._lineAA(cx + rx * 0.28, cy - ry * 0.64, cx + rx * 0.72, cy - ry * 0.12, padLit, Math.max(0.6, 0.45 * S), 0.52);
      for (let k = -2; k <= 2; k++) {
        const a = lp.notch + Math.PI + k * 0.42;
        this._lineAA(cx, cy, cx + Math.cos(a) * rx * 0.82, cy + Math.sin(a) * ry * 0.82, padLit, Math.max(0.5, 0.38 * S), 0.34);
      }
      // V-shaped cut showing the water through the pad.
      const na = lp.notch;
      this._lineAA(cx, cy, cx + Math.cos(na) * rx * 1.02, cy + Math.sin(na) * ry * 0.95, waterC, Math.max(0.7, 0.55 * S), 0.88);
      this._lineAA(cx, cy, cx + Math.cos(na + 0.18) * rx * 0.92, cy + Math.sin(na + 0.18) * ry * 0.95, waterC, Math.max(0.58, 0.42 * S), 0.74);
      this._dotAA(cx, cy, Math.max(0.65, 0.45 * S), padHi, 0.72);
      if (lp.flower) {
        const fx = cx + rx * 0.15, fy = cy - ry * 0.72;
        // Warmed lotus: back petals, front petals, golden heart.
        for (let k = 0; k < 6; k++) {
          const ang = -Math.PI / 2 + (k - 2.5) * 0.50;
          this._ellipseAA(fx + Math.cos(ang) * 0.92 * S, fy + Math.sin(ang) * 0.56 * S,
            Math.max(1.15, 1.02 * S), Math.max(0.62, 0.48 * S), petalMid, petalEdge, 0.96, ang);
        }
        for (let k = 0; k < 4; k++) {
          const ang = -Math.PI / 2 + (k - 1.5) * 0.48;
          this._ellipseAA(fx + Math.cos(ang) * 0.58 * S, fy + Math.sin(ang) * 0.42 * S + 0.12 * S,
            Math.max(0.92, 0.78 * S), Math.max(0.55, 0.42 * S), petalHi, petalMid, 0.97, ang);
        }
        this._dotAA(fx, fy + 0.10 * S, Math.max(0.65, 0.48 * S), pal.sun_body, 0.95, pal.sun_core);
      }
    }
  }

  // Foreground meadow: crisp grass tufts, broad corner leaves and flowers.
  _drawForegroundFlora(t, windEff, nightW) {
    const { pal } = this.cur;
    const S = this.S, W = this.W;
    const ink = lin2(pal.band, 0.70, pal.tree_dark, 0.30);
    const dark = lin2(pal.band, 0.46, pal.tree_dark, 0.54);
    const mid = lin2(pal.band, 0.22, pal.tree_mid, 0.78);
    const mid2 = lin2(pal.tree_mid, 0.74, pal.tree_light, 0.26);
    const lit = lin2(pal.tree_light, 0.64, pal.hill_light, 0.36);
    const hi = lin2(pal.tree_rim, 0.52, pal.hill_light, 0.48);

    // 0. Low broad-leaf ground cover on the bank front.
    for (const cv of this.fgCover) {
      const sw = Math.sin(t * 1.05 + cv.phase) * windEff * 0.14 * S;
      for (const lf of cv.leaves) {
        const ang = lf.ang + sw / Math.max(0.5, lf.len);
        const cx = cv.x + Math.cos(ang) * lf.len * 0.55;
        const cy = cv.y + Math.sin(ang) * lf.len * 0.50;
        const litC = lf.tone > 0.52 ? mid2 : (lf.tone > 0.24 ? mid : dark);
        const shadeC = lf.tone > 0.36 ? dark : ink;
        this._ellipseAA(cx, cy, Math.max(1.5, lf.len * 0.62), Math.max(1.0, lf.w), litC, shadeC, 0.96, ang);
        this._lineAA(cv.x, cv.y, cv.x + Math.cos(ang) * lf.len * 0.9, cv.y + Math.sin(ang) * lf.len * 0.86, mid2, Math.max(0.55, 0.4 * S), 0.55);
        this._lineAA(cx - Math.sin(ang) * lf.w * 0.4 - Math.cos(ang) * lf.len * 0.30,
          cy + Math.cos(ang) * lf.w * 0.4 - Math.sin(ang) * lf.len * 0.30,
          cx - Math.sin(ang) * lf.w * 0.4 + Math.cos(ang) * lf.len * 0.28,
          cy + Math.cos(ang) * lf.w * 0.4 + Math.sin(ang) * lf.len * 0.28, hi, Math.max(0.55, 0.36 * S), 0.65);
      }
    }

    // 0b. Tall corner reeds/sedges with a few crisp cattail heads.
    for (const cl of this.fgTallReeds) {
      const cSway = Math.sin(t * 1.25 + cl.phase) * windEff * 0.80 * S;
      for (const bl of cl.blades) {
        const bx = cl.x + bl.dx;
        if (bx < -3 * S || bx > W + 3 * S) continue;
        const by = cl.baseY;
        const tipX = bx + bl.lean + cSway * (0.75 + bl.h * 0.012);
        const tipY = by - bl.h;
        const mx = bx + (tipX - bx) * 0.42;
        const my = by + (tipY - by) * 0.58;
        const bodyC = bl.tone < 0.30 ? ink : (bl.tone < 0.68 ? dark : mid);
        const edgeC = bl.tone < 0.42 ? mid : (bl.tone < 0.78 ? mid2 : lit);
        const w = bl.w;
        this._lineAA(bx, by, mx, my, ink, w, 0.97);
        this._lineAA(mx, my, tipX, tipY, bodyC, Math.max(0.8, w * 0.82), 0.96);
        this._lineAA(mx - 0.28 * S, my, tipX - 0.26 * S, tipY, edgeC, Math.max(0.6, w * 0.45), bl.tone > 0.35 ? 0.74 : 0.48);
        if (bl.head) {
          // Cattail spike: shaded capsule + bright edge and warm tip glint.
          const hx = mx + (tipX - mx) * 0.78, hy = my + (tipY - my) * 0.78;
          const hh = Math.max(2.4, 2.6 * S), hw = Math.max(1.15, 0.95 * S);
          const rot = Math.atan2(tipX - mx, -(tipY - my));
          this._ellipseAA(hx, hy, hw, hh, lin2(pal.house_trim, 0.60, pal.tree_mid, 0.40), lin2(pal.band, 0.78, pal.tree_dark, 0.22), 0.97, rot);
          this._lineAA(hx - hw * 0.35, hy - hh * 0.72, hx - hw * 0.35, hy + hh * 0.72, hi, Math.max(0.55, 0.42 * S), 0.62);
          this._dotAA(hx + hw * 0.15, hy - hh * 0.55, Math.max(0.55, 0.4 * S), pal.sun_body, 0.42);
        }
      }
    }

    // 1. Grass tufts (sorted back-to-front at init).
    for (const cl of this.fgGrass) {
      const cSway = Math.sin(t * 1.35 + cl.phase) * windEff * 0.55 * S;
      for (const bl of cl.blades) {
        const bx = cl.x + bl.dx;
        if (bx < -2 * S || bx > W + 2 * S) continue;
        const by = cl.baseY;
        const tipX = bx + bl.lean + cSway * (0.7 + bl.h * 0.01);
        const tipY = by - bl.h;
        const mx = bx + (tipX - bx) * bl.curve;
        const my = by - bl.h * (0.55 + 0.15 * bl.curve);
        const baseDarkC = bl.tone < 0.35 ? ink : dark;
        const bodyC = bl.tone < 0.55 ? dark : mid;
        const edgeC = bl.tone < 0.70 ? mid2 : lit;
        const w = bl.w;
        this._lineAA(bx, by, mx, my, baseDarkC, w, 0.96);
        this._lineAA(mx, my, tipX, tipY, bodyC, Math.max(0.75, w * 0.82), 0.95);
        if (bl.h > 2.4 * S) {
          this._lineAA(mx + 0.20 * S, my, tipX + 0.18 * S, tipY, edgeC, Math.max(0.55, w * 0.46), bl.tone > 0.45 ? 0.68 : 0.42);
        }
      }
    }

    // 2. Broad-leaf corner rosettes in front of the grass (layered leaves).
    for (const ros of this.fgRosettes) {
      const sway = Math.sin(t * 1.15 + ros.x * 0.011) * windEff * 0.30 * S;
      for (const lf of ros.leaves) {
        const ang = lf.ang + (sway / Math.max(0.001, lf.len)) * 0.8;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const tipX = ros.x + ca * lf.len + Math.cos(ang + 1.2) * lf.droop;
        const tipY = ros.baseY + sa * lf.len + Math.sin(ang + 0.2) * lf.droop * 0.4 + Math.abs(lf.droop) * 0.15;
        const midX = (ros.x + tipX) * 0.5, midY = (ros.baseY + tipY) * 0.5;
        const lenPx = Math.hypot(tipX - ros.x, tipY - ros.baseY);
        const rot = Math.atan2(tipY - ros.baseY, tipX - ros.x);
        const litC = lf.tone > 0.66 ? mid2 : (lf.tone > 0.30 ? mid : dark);
        const bodyC = lf.tone > 0.55 ? mid : dark;
        const shadeC = lf.tone > 0.42 ? dark : ink;
        this._ellipseAA(midX, midY, Math.max(2.2, lenPx * 0.53), lf.width, litC, shadeC, 0.98, rot);
        this._lineAA(ros.x + ca * lf.len * 0.10, ros.baseY + sa * lf.len * 0.10,
          ros.x + ca * lf.len * 0.88, ros.baseY + sa * lf.len * 0.88, bodyC, Math.max(0.7, 0.5 * S), 0.62);
        // Crisp lit leaf edge + glossy ridge.
        this._lineAA(ros.x + ca * lf.len * 0.16, ros.baseY + sa * lf.len * 0.16 - lf.width * 0.38,
          ros.x + ca * lf.len * 0.82, ros.baseY + sa * lf.len * 0.82 - lf.width * 0.46, hi, Math.max(0.65, 0.46 * S), 0.78);
        this._lineAA(ros.x + ca * lf.len * 0.26, ros.baseY + sa * lf.len * 0.26 - lf.width * 0.25,
          ros.x + ca * lf.len * 0.60, ros.baseY + sa * lf.len * 0.60 - lf.width * 0.30, lit, Math.max(0.55, 0.38 * S), 0.50);
      }
    }

    // 3. Small meadow flowers on stems (dimmed slightly at night).
    const nightDim = clamp01((nightW - 0.35) / 0.5);
    let fWhite = lin2(pal.cloud_top, 0.80, pal.sky_hor, 0.20);
    let fYellow = pal.sun_body;
    let fPink = lin2(pal.cloud_top, 0.62, [238, 143, 170], 0.38);
    fWhite = lin2(fWhite, 0.62, pal.band, 0.38 * nightDim);
    fYellow = lin2(fYellow, 0.62, pal.band, 0.38 * nightDim);
    fPink = lin2(fPink, 0.62, pal.band, 0.38 * nightDim);
    const fPinkSh = lin2(fPink, 0.50, pal.sky_low, 0.50);
    const fWhiteSh = lin2(fWhite, 0.55, dark, 0.45);
    const fYellowSh = lin2(fYellow, 0.55, pal.sun_body, 0.45);
    for (const fl of this.fgFlowers) {
      const sw = Math.sin(t * 1.6 + fl.phase) * windEff * 0.35 * S;
      const tx = fl.x + fl.lean + sw;
      const ty = fl.baseY - fl.stemH;
      this._lineAA(fl.x, fl.baseY, tx, ty, dark, Math.max(0.8, 0.6 * S), 0.95);
      this._lineAA(fl.x + 0.25 * S, fl.baseY, tx + 0.25 * S, ty, mid2, Math.max(0.5, 0.38 * S), 0.55);
      const petalC = fl.kind === 0 ? fWhite : (fl.kind === 1 ? fYellow : fPink);
      const petalEdge = fl.kind === 0 ? fWhiteSh : (fl.kind === 1 ? fYellowSh : fPinkSh);
      const rr = fl.size;
      for (let k = 0; k < 5; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI * 2) / 5 + 0.2;
        this._ellipseAA(tx + Math.cos(ang) * rr * 0.82, ty + Math.sin(ang) * rr * 0.66,
          Math.max(0.85, rr * 0.66), Math.max(0.58, rr * 0.42), petalC, petalEdge, 0.96, ang);
      }
      this._dotAA(tx, ty, Math.max(0.62, rr * 0.45), pal.sun_body, 0.95, pal.sun_core);
    }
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
    const rockC = lin2(promMid, 0.52, pal.mtn_shadow, 0.48);
    for (const [rxR, dyR] of [[8, 2.2], [15, 3.5], [22, 2.0], [29, 3.0], [12, 5.5], [20, 6.0]]) {
      const pxF = rxR * S;
      const pxM = Math.round(pxF);
      if (pxM >= W) continue;
      const pyM = T.promTop[pxM] + dyR * S;
      if (pyM < T.fgTop[pxM]) {
        // Smooth mossy rock patches instead of flat pixel dashes.
        this._ellipseAA(pxF, pyM, Math.max(1.2, 1.9 * S), Math.max(0.75, 0.95 * S), rockC, bandC, 0.58, -0.18);
        this._ellipseAA(pxF - 0.5 * S, pyM - 0.35 * S, Math.max(0.6, 0.9 * S), Math.max(0.4, 0.5 * S), lin2(rockC, 0.5, pal.mtn_shadow, 0.5), null, 0.35, -0.18);
      }
    }

    // 2. Bank: dark silhouette with a smooth gradient into deeper navy and a
    // subtle green-teal top edge that blends into the meadow above.
    const bankDeep = mul(bandC, 0.72);
    const bankTopC = lin2(bandC, 0.66, pal.tree_mid, 0.34);
    for (let x = 0; x < W; x++) {
      const top = T.fgTop[x];
      const span = Math.max(1, H - top);
      let o = (top * W + x) * 3;
      for (let y = top; y < H; y++, o += W * 3) {
        const k = smoothstep(clamp01((y - top) / span));
        let c0 = bankTopC[0] + (bankDeep[0] - bankTopC[0]) * k;
        let c1 = bankTopC[1] + (bankDeep[1] - bankTopC[1]) * k;
        let c2 = bankTopC[2] + (bankDeep[2] - bankTopC[2]) * k;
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
      const snowHi = lin2(snowC, 0.55, pal.cloud_top, 0.45);
      const snowK = clamp01((amb.snowAccum - 0.15) / 0.55);
      for (let x = 0; x < W; x++) {
        const yy = T.waterLimitY[x];
        if (!(yy > HOR && yy < WB)) continue;
        const patch = 0.5 + 0.5 * Math.sin(x * 0.72 + yy * 0.31);
        if (patch < 0.28) continue;
        const a = snowK * (0.45 + 0.55 * patch);
        this._ellipseAA(x + 0.5, yy + 0.35, Math.max(0.85, 1.25 * S), Math.max(0.55, 0.72 * S), snowHi, lin2(snowC, 0.55, pal.water_mid, 0.45), a);
      }
    }

    // 3. Silhouette palms at the edges
    for (const pm of this.forePalms) this._drawPalm(pm, true, t, cond);

    // 4. Spaced blades and thin cattails
    const gust = amb ? amb.windBoost : 0;
    const windEff = 0.45 + 1.75 * Math.min(1, cond.wind + gust);
    const reedInk = lin2(bandC, 0.72, pal.tree_dark, 0.28);
    const reedC = lin2(bandC, 0.42, pal.tree_dark, 0.58);
    const reedMid = lin2(bandC, 0.25, pal.tree_mid, 0.75);
    const reedHi = lin2(pal.tree_light, 0.58, pal.hill_light, 0.42);
    for (const r of this.reeds) {
      const sway = Math.sin(t * 1.55 + r.phase) * r.amp * windEff * 0.75 * S;
      const tx = r.x + r.lean0 + sway;
      const ty = r.base - r.h;
      // Tapered two-tone blade: deep ink base, green body, crisp lit edge.
      const mx = r.x + (tx - r.x) * 0.45, my = r.base + (ty - r.base) * 0.58;
      this._lineAA(r.x, r.base, mx, my, reedC, Math.max(1.0, 1.05 * S), 0.96);
      this._lineAA(mx, my, tx, ty, reedMid, Math.max(0.85, 0.85 * S), 0.94);
      this._lineAA(r.x + 0.18 * S, r.base, mx + 0.16 * S, my, reedInk, Math.max(0.65, 0.52 * S), 0.45);
      if (S >= 1.15 && r.h > 3.2 * S) this._lineAA(mx - 0.35 * S, my, tx - 0.30 * S, ty, reedHi, Math.max(0.55, 0.34 * S), 0.55);
    }
    const spikeLen = Math.max(5, 5.5 * S);
    const spikeOff = Math.max(2, 2.0 * S);
    for (const ct of this.cattails) {
      const bx = ct.x, by = ct.base, ch = ct.h;
      const sway = Math.sin(t * 1.25 + ct.phase) * windEff * (0.9 * S + ch * 0.03);
      const tipX = bx + ct.lean0 + sway, tipY = by - ch;
      this._lineAA(bx, by, tipX, tipY, bandC, Math.max(1.0, 1.0 * S), 0.95);
      const headTop = tipY + spikeOff;
      const headBot = Math.min(WB - 2, headTop + spikeLen);
      const hMid = (headTop + headBot) * 0.5;
      const hH = Math.max(1.2, (headBot - headTop) * 0.5);
      const hW = Math.max(0.95, 0.85 * S);
      const fracH = (by - hMid) / Math.max(1, ch);
      const hx = bx + (tipX - bx) * fracH;
      const rot = Math.atan2(tipX - bx, Math.max(1, by - tipY));
      const headLit = lin2(pal.house_trim, 0.62, pal.tree_mid, 0.38);
      const headDark = lin2(pal.band, 0.78, pal.tree_dark, 0.22);
      this._ellipseAA(hx, hMid, hW, hH, headLit, headDark, 0.96, rot);
      if (hW > 1.05) this._lineAA(hx - hW * 0.30, headTop + 0.6, hx - hW * 0.30, headBot - 0.6, reedHi, Math.max(0.55, 0.5 * S), 0.55);
      if (hW > 1.05) this._dotAA(hx - hW * 0.28, headTop + 0.9 * S, Math.max(0.5, 0.4 * S), pal.sun_body, 0.35);
      for (const dirSign of [1, -1]) {
        const leafX = bx + ((ct.lean0 >= 0 ? 3.2 * S : -3.2 * S) * dirSign + (dirSign < 0 ? -1.2 * S : 1.2 * S)) + sway * 0.5 * dirSign;
        const leafY = by - ch * (dirSign > 0 ? 0.58 : 0.42);
        const lmx = bx + (leafX - bx) * 0.5, lmy = by + (leafY - by) * 0.72;
        this._lineAA(bx, by, lmx, lmy, reedC, Math.max(0.95, 0.92 * S), 0.93);
        this._lineAA(lmx, lmy, leafX, leafY, reedMid, Math.max(0.8, 0.76 * S), 0.9);
        if (S >= 1.15) this._lineAA(lmx - 0.18 * S, lmy, leafX - 0.16 * S, leafY, reedHi, Math.max(0.55, 0.36 * S), 0.45);
      }
    }
    this._drawForegroundFlora(t, windEff, nightW);

    // 5. Daytime birds (sun only)
    if (sun && cond.rain < 0.08 && cond.snow < 0.08 && cond.fog < 0.6) {
      const bCol = lin2(pal.mtn_shadow, 0.72, bandC, 0.28);
      const wing = Math.max(2, Math.round(2.2 * S));
      const span = W + 24 * S;
      const wingF = 2.3 * S;
      for (const b of this.birds) {
        const x = (((b.x0 + b.dir * t * b.speed) % span) + span) % span - 12 * S;
        if (!(wingF + 2 <= x && x < W - wingF - 2)) continue;
        const y = b.y + Math.sin(t * 0.75 + b.phase) * 2.2 * S;
        const flap = Math.sin(t * 7.2 + b.phase);
        const tipY = y - flap * 1.25 * S;
        const midY = y - 0.15 * S - flap * 0.65 * S;
        this._lineAA(x - wingF, tipY, x - wingF * 0.52, midY, bCol, Math.max(0.85, 0.9 * S), 0.94);
        this._lineAA(x - wingF * 0.52, midY, x, y, bCol, Math.max(0.95, 1.0 * S), 0.96);
        this._lineAA(x, y, x + wingF * 0.52, midY, bCol, Math.max(0.95, 1.0 * S), 0.96);
        this._lineAA(x + wingF * 0.52, midY, x + wingF, tipY, bCol, Math.max(0.85, 0.9 * S), 0.94);
        this._dotAA(x, y, Math.max(0.65, 0.8 * S), bCol, 0.95);
      }
    }

    // 6. Night fireflies among the reeds (crisp core + faint cross)
    if (nightW > 0.45 && cond.rain < 0.08 && cond.snow < 0.08 && cond.fog < 0.40) {
      const ffCore = [255, 246, 138], ffWarm = [150, 185, 78];
      for (const f of this.fireflies) {
        const raw = 0.5 + 0.5 * Math.sin(t * f.speed + f.phase);
        if (raw < 0.36) continue;
        const pulse = (raw - 0.36) / 0.64;
        const fx = f.x + Math.sin(t * 0.55 + f.phase) * 3.2 * S;
        const fy = f.y + Math.cos(t * 0.42 + f.phase * 1.6) * 2.2 * S;
        if (!(fx >= 2 && fx < W - 2 && fy > HOR + 1 && fy < WB - 2)) continue;
        // Smooth bioluminescent halo + soft core (no hard cross pixels).
        const glowK = pulse * pulse;
        this._glow(fx, fy, (3.2 + 3.4 * pulse) * S, ffWarm, 0.34 * glowK, true);
        this._glow(fx, fy, (1.8 + 1.4 * pulse) * S, ffCore, 0.36 * glowK, true);
        const coreC = mix(ffWarm, ffCore, clamp01(pulse * 1.25));
        this._dotAA(fx, fy, Math.max(0.75, (0.75 + 0.35 * pulse) * S), coreC, 0.55 + 0.45 * pulse, ffCore);
      }
    }

    // 5b. V formation of waterbirds crossing at golden hour
    if (amb && amb.flock) {
      const fl = amb.flock;
      const fCol = lin2(pal.mtn_shadow, 0.72, bandC, 0.28);
      const wingS = Math.max(1, Math.round(1.4 * S));
      const span = W + 60 * S;
      const lead = fl.dir > 0 ? fl.p * span - 30 * S : W + 30 * S - fl.p * span;
      const wingF = Math.max(1.4, 1.7 * S);
      for (const bd of fl.list) {
        const x = lead + fl.dir * bd.bx;
        const y = fl.yBase + bd.by + Math.sin(t * 0.9 + bd.phase) * 1.4 * S;
        if (x < 4 || x >= W - 4 || y < 3 || y >= HOR - 2) continue;
        const flap = Math.sin(t * 6.2 + bd.phase);
        const tipY = y - flap * 1.05 * S;
        const midY = y - 0.15 * S - flap * 0.45 * S;
        this._lineAA(x - wingF, tipY, x - wingF * 0.45, midY, fCol, Math.max(0.8, 0.8 * S), 0.90);
        this._lineAA(x - wingF * 0.45, midY, x, y, fCol, Math.max(0.85, 0.85 * S), 0.92);
        this._lineAA(x, y, x + wingF * 0.45, midY, fCol, Math.max(0.85, 0.85 * S), 0.92);
        this._lineAA(x + wingF * 0.45, midY, x + wingF, tipY, fCol, Math.max(0.8, 0.8 * S), 0.90);
        this._dotAA(x, y, Math.max(0.55, 0.65 * S), fCol, 0.92);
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
      const pShade = lin2(pB, 0.55, pal.band, 0.45);
      for (const pt of this.petals) {
        const x = (((pt.x + t * pt.drift * drift) % span) + span) % span - 6 * S
          + Math.sin(t * 1.4 + pt.phase) * 3.0 * S;
        const y = areaTop + (((pt.y - HOR) * 0.6 + t * pt.speed * (0.35 + 0.8 * wI)) % areaH + areaH) % areaH;
        if (x < 1 || x >= W - 2 || y <= HOR + 1 || y >= WB - 1) continue;
        const size = pt.size > 1 ? 1.25 : 0.85;
        const rot = t * (0.9 + 0.5 * wI) + pt.phase * 2.1;
        const flip = 0.55 + 0.45 * Math.abs(Math.cos(t * 1.6 + pt.phase));
        this._ellipseAA(x, y, Math.max(1.05, 1.85 * size * S), Math.max(0.55, 0.95 * size * S * flip),
          pt.size > 1 ? pA : pB, pShade, 0.88, rot);
        if (S >= 1.6) {
          this._dotAA(x - 0.35 * S, y - 0.25 * S, 0.5 * S, pal.sun_core, 0.55);
        }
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
    // 1. Chimney smoke (cold, afternoon/night, rain, snow or heavy overcast):
    // soft billowing puffs with continuous fade-in/out instead of square puffs.
    const hour = pseudoParts(this.cur.now).hour;
    const temp = env.temp;
    const heating = temp <= 24.5 || hour >= 18 || hour <= 7 || cond.snow > 0.08 || cond.rain > 0.25 || cond.cloud > 0.78;
    if (heating && cond.rain < 0.65 && this.cabinSmoke) {
      const smHi = lin2(pal.cloud_top, 0.82, pal.sky_hor, 0.18);
      const smLo = lin2(pal.cloud_mid, 0.72, pal.sky_low, 0.28);
      const driftX = (6.0 + 11.5 * cond.wind) * S;
      const cx0 = this.cabinSmoke.x;
      const cy0 = this.cabinSmoke.y;
      for (let i = 0; i < 9; i++) {
        const ph = (t * 0.16 + i / 9.0) % 1.0;
        const px = cx0 + ph * driftX + Math.sin(ph * 5.5 + t * 1.1) * 1.6 * S;
        const py = cy0 - ph * 22.0 * S;
        if (py < 2 || px >= W - 2) continue;
        const envK = Math.sin(Math.PI * clamp01(ph * 1.06)) * (1 - 0.55 * ph);
        if (envK <= 0.02) continue;
        const rad = (0.85 + 2.4 * ph) * S;
        const col = mix(smHi, smLo, smoothstep(clamp01(ph * 1.15)));
        this._glow(px, py, rad * 1.75, col, 0.20 * envK, false);
        this._dotAA(px, py, Math.max(0.75, rad * 0.62), col, 0.34 * envK, smHi);
      }
    }
    // 2. Clean elliptical rain ripples on the lake (soft AA rings + splash)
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
        if (prog < 0.22) {
          const a = 1 - prog / 0.22;
          this._dotAA(sp.x, sp.y - 1.1 * S, Math.max(0.75, 0.9 * S), ringHi, 0.88 * a, pal.cloud_top);
        }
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

    // 1. Rain: anti-aliased tapered streaks with continuous density from 0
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
        const steps = Math.max(2, d.steps);
        const mid = steps * 0.5;
        const xTail = xHead + (steps - 1) * slantI, yTail = yHead - (steps - 1);
        const xMid = xHead + mid * slantI, yMid = yHead - mid;
        if ((xHead < -6 * S && xTail < -6 * S) || (xHead > W + 6 * S && xTail > W + 6 * S)) continue;
        this._lineAA(xTail, yTail, xMid, yMid, rLo, Math.max(0.6, 0.62 * S), 0.34);
        this._lineAA(xMid, yMid, xHead, yHead, colHead, Math.max(0.75, 0.8 * S), d.bright ? 0.82 : 0.62);
      }
    }

    // 1b. Passing sun shower during the rainbow window (soft golden rain)
    const amb = this.cur.amb;
    if (amb && amb.sunShower > 0.04) {
      const shower = amb.sunShower;
      const count = Math.floor(56 * S * shower);
      const hi = lin2(pal.sun_body, 0.55, pal.cloud_top, 0.45);
      const lo = lin2(pal.sky_low, 0.50, pal.cloud_top, 0.50);
      const slant = 0.32;
      const nLen = Math.max(2, 3 * S);
      const wrapW = W + 30, wrapH = WB + 20;
      for (let i = 0; i < count; i++) {
        const sp = (115 + (i * 37) % 55) * S;
        const xh = ((((i * 73.1 * S) % wrapW) - t * sp * slant) % wrapW + wrapW) % wrapW - 15;
        const yh = (((i * 41.7 * S) % wrapH + t * sp) % wrapH + wrapH) % wrapH - 10;
        const col = i % 3 ? hi : lo;
        this._lineAA(xh + nLen * slant, yh - nLen, xh, yh, col, Math.max(0.65, 0.7 * S), 0.62);
        this._lineAA(xh + nLen * slant * 0.5, yh - nLen * 0.5, xh, yh, hi, Math.max(0.7, 0.75 * S), 0.55);
      }
    }

    // 2. Snow: soft round flakes with shaded cores and gentle halos
    if (cond.snow > 0.01) {
      const count = Math.floor(this.snowFlakes.length * Math.min(1, cond.snow * 1.25));
      const snHi = [250, 253, 255];
      const snMid = lin2(pal.cloud_top, 0.55, snHi, 0.45);
      const snLo = lin2(pal.cloud_top, 0.35, pal.sky_low, 0.65);
      for (let i = 0; i < count; i++) {
        const f = this.snowFlakes[i];
        const y = ((f.y + t * f.speed) % (WB + 8) + (WB + 8)) % (WB + 8) - 4;
        const x = ((f.x + Math.sin(t * f.freq + f.phase) * f.sway + t * f.drift) % W + W) % W;
        if (!(x >= -2 && x < W + 2 && y >= -2 && y < WB + 2)) continue;
        if (f.big) {
          const r = Math.max(1.05, 1.3 * S);
          this._glow(x, y, r * 2.0, snHi, 0.14, false);
          this._dotAA(x, y, r, snMid, 0.95, snHi);
        } else {
          this._dotAA(x, y, Math.max(0.6, 0.72 * S), snLo, 0.88, snMid);
        }
      }
    }

    // 2b. Hail in strong storms: shaded pellets with highlights + water hops
    if (cond.thunder && cond.rain > 0.55) {
      const hailCol = [242, 248, 255];
      const hailShade = [168, 194, 222];
      const hailK = clamp((cond.rain - 0.55) / 0.35, 0, 1);
      const nHail = Math.round(28 * S * hailK);
      const wrapW2 = W + 20, wrapH2 = WB + 20;
      for (let i = 0; i < nHail; i++) {
        const sp = (155 + (i * 31) % 70) * S;
        const xHead = ((((i * 53.3 * S) % wrapW2) - t * sp * 0.16) % wrapW2 + wrapW2) % wrapW2 - 10;
        const yHead = ((((i * 29.1 * S) % wrapH2) + t * sp) % wrapH2 + wrapH2) % wrapH2 - 10;
        if (xHead < -3 || xHead > W + 3 || yHead < -3 || yHead > WB + 3) continue;
        const r = Math.max(0.85, 0.95 * S);
        this._lineAA(xHead + 0.3 * S, yHead - 2.2 * S, xHead, yHead, hailShade, Math.max(0.6, 0.6 * S), 0.30);
        this._dotAA(xHead, yHead, r, hailCol, 0.95, [255, 255, 255]);
        this._blendPx(Math.round(xHead + r * 0.35), Math.round(yHead + r * 0.35), hailShade, 0.55);
      }
      for (let i = 0; i < 10; i++) {
        const ph = (t * 1.4 + i * 0.37) % 1.0;
        if (ph > 0.45) continue;
        const bx = (i * 43 * S + 17) % (W - 20) + 10;
        const byWater = HOR + (8 + (i * 7) % 26) * S;
        const hop = Math.sin((Math.PI * ph) / 0.45) * (3.5 * S);
        const yi = byWater - hop;
        if (bx >= 0 && bx < W && HOR < yi && yi < WB) {
          this._rippleRing(bx, byWater, clamp01(ph / 0.45), lin2(pal.water_light, 0.6, hailCol, 0.4), pal.ripple);
          this._dotAA(bx, yi, Math.max(0.75, 0.85 * S), hailCol, 0.95 * (1 - ph / 0.6), [255, 255, 255]);
        }
      }
    }

    // 2c. Heat lightning far away (clear night): smooth horizon glow, no steps
    const heat = this.cur.amb ? this.cur.amb.heatFlash : 0;
    if (heat > 0.02) {
      const flashC = lin2(pal.cloud_top, 0.55, pal.sky_hor, 0.45);
      const yc = HOR * 0.78, sig = HOR * 0.40;
      for (let y = 0; y < HOR; y++) {
        const band = Math.exp(-(((y - yc) / sig) ** 2));
        const a = Math.min(1, band * heat * 0.55) * 0.35;
        if (a <= 0.002) continue;
        const fx = 0.75 + 0.25 * Math.cos(((y - yc) / HOR) * Math.PI * 1.5);
        for (let x = 0; x < W; x++) this._blendPx(x, y, flashC, a * fx);
      }
    }

    // 3. Lightning (storm): deterministic flash + smooth glowing AA bolt
    if (cond.thunder) {
      const slot = Math.floor(t / 1.35);
      const r = rand01(slot * 7919 + 13);
      const local = t - slot * 1.35;
      if (r < 0.55 && local < 0.16) {
        const k = 1 - local / 0.16;
        const boltX = W * (0.2 + rand01(slot * 31) * 0.6);
        const segs = [];
        let bx = boltX, by = 10;
        while (by < HOR - 30) {
          const ny = by + 8 + rand01(slot + by) * 10;
          const nx = bx + (rand01(slot * 3 + by) - 0.5) * 28;
          segs.push([bx, by, nx, ny, Math.min(1.0, 0.72 + 0.34 * rand01(slot * 11 + by))]);
          bx = nx; by = ny;
        }
        for (const [x0, y0, x1, y1, wf] of segs) {
          this._lineAA(x0, y0, x1, y1, [176, 198, 255], Math.max(2.2, (3.4 * wf) * S), 0.16 * k);
          this._lineAA(x0, y0, x1, y1, [214, 228, 250], Math.max(1.4, (1.8 * wf) * S), 0.42 * k);
        }
        for (const [x0, y0, x1, y1, wf] of segs) {
          this._lineAA(x0, y0, x1, y1, [255, 252, 235], Math.max(0.9, 1.05 * wf * S), 0.96 * k);
        }
        this._glow(boltX, 12, Math.max(8, 11 * S), [236, 240, 255], 0.30 * k, true);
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

    // Meteors: anti-aliased streaking trail with a glowing head.
    for (const m of amb.meteors) {
      const p = m.p;
      const fade = Math.min(1, p / 0.10) * Math.min(1, (1 - p) / 0.25);
      if (fade <= 0.08) continue;
      const hx = m.x + m.dx * p, hy = m.y + m.dy * p;
      const dl = Math.max(1e-4, Math.hypot(m.dx, m.dy));
      const ux = m.dx / dl, uy = m.dy / dl;
      const trail = m.trail * (0.35 + 0.65 * fade);
      const segs = 9;
      for (let seg = 0; seg < segs; seg++) {
        const f0 = seg / segs, f1 = (seg + 1) / segs;
        const a = Math.pow(1 - f0, 1.7) * fade;
        const c0 = mix(tailDim, tailMid, clamp01(1 - f0 * 2.2));
        const c = f0 < 0.18 ? lin2(c0, 0.55, starC, 0.45) : c0;
        this._lineAA(
          hx - ux * trail * f0, hy - uy * trail * f0,
          hx - ux * trail * f1, hy - uy * trail * f1,
          c, Math.max(0.8, (1.7 - 1.0 * f0) * S), a * 0.92,
        );
      }
      this._glow(hx, hy, Math.max(3.5, 4.8 * S), starC, 0.42 * fade * m.bright, true);
      this._dotAA(hx, hy, Math.max(0.9, 1.15 * S), starC, fade, [255, 255, 255]);
    }

    // Slow satellite with a soft twinkle
    if (amb.satellite) {
      const s = amb.satellite;
      const px = s.x0 + (s.x1 - s.x0) * s.p;
      const py = s.y0 + (s.y1 - s.y0) * s.p;
      const tw = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(t * 3.6 + s.p * 18.0));
      this._glow(px, py, Math.max(2.6, 3.2 * S), starC, 0.26 * tw, true);
      if (S >= 1.6) {
        // Subtle solar panels catching the light.
        this._lineAA(px - 1.5 * S, py, px + 1.5 * S, py, tailDim, Math.max(0.8, 0.7 * S), 0.55 * tw);
      }
      this._dotAA(px, py, Math.max(0.75, 0.85 * S), tailMid, 1, starC);
    }

    // Distant airplane: soft tapering trail + glowing blinking beacon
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
          const c = mix(trailCol, pal.sky_mid, 0.18 * k);
          this._dotAA(Math.round(px - ux * d), Math.round(py - uy * d), Math.max(0.6, (1.0 - 0.13 * k) * S), c, 0.62 - 0.12 * k);
        }
        const blink = 0.5 + 0.5 * Math.cos(t * 2.6 * Math.PI);
        // Anti-aliased fuselage glint.
        this._lineAA(px - ux * 2.0 * S, py - uy * 2.0 * S, px, py, starC, Math.max(0.8, 0.8 * S), 0.7);
        this._glow(px, py, Math.max(2.4, 3.0 * S), [255, 96, 86], 0.48 * (0.25 + 0.75 * blink), true);
        this._dotAA(px, py, Math.max(0.7, 0.8 * S), tailMid, 0.95, mix(tailMid, [255, 110, 96], blink));
      }
    }

    // Venus (lucero): glowing core with a smooth pulsing four-point glint
    if (amb.venus) {
      const v = amb.venus;
      const vx = v.x, vy = v.y;
      const pulseK = 0.55 + 0.45 * Math.sin(t * 0.8 + v.phase * 6.0);
      const core = pal.sun_core;
      const arm = lin2(core, 0.55, pal.sky_low, 0.45);
      this._glow(vx, vy, Math.max(6.0, 7.0 * S), core, 0.28 + 0.10 * pulseK, true);
      this._glow(vx, vy, Math.max(2.6, 3.0 * S), core, 0.36, true);
      const armLen = (1.4 + 1.6 * pulseK) * S;
      this._lineAA(vx - armLen, vy, vx + armLen, vy, arm, Math.max(0.75, 0.7 * S), 0.70 * pulseK);
      this._lineAA(vx, vy - armLen, vx, vy + armLen, arm, Math.max(0.75, 0.7 * S), 0.70 * pulseK);
      if (pulseK > 0.72) {
        const dLen = (2.6 + 1.2 * pulseK) * S;
        this._lineAA(vx - dLen, vy, vx + dLen, vy, arm, Math.max(0.6, 0.55 * S), 0.35 * (pulseK - 0.72) / 0.28);
        this._lineAA(vx, vy - dLen, vx, vy + dLen, arm, Math.max(0.6, 0.55 * S), 0.35 * (pulseK - 0.72) / 0.28);
      }
      this._dotAA(vx, vy, Math.max(0.9, 1.05 * S), core, 1, [255, 255, 255]);
    }

    // Lunar halo (22 deg ring + two parhelia): smooth gaussian glow, no steps
    if (amb.halo > 0.04 && this.cur.moon) {
      const moon = this.cur.moon;
      const cx = moon.x, cy = moon.y, R = moon.r * 2.45;
      const sigma = Math.max(1.25, 1.55 * S);
      const pad = Math.ceil(sigma * 4.2 + R * 0.1 + 2);
      const y0 = Math.max(0, Math.floor(cy - R - pad)), y1 = Math.min(HOR, Math.ceil(cy + R + pad));
      const x0 = Math.max(0, Math.floor(cx - R - pad)), x1 = Math.min(W, Math.ceil(cx + R + pad));
      const haloCol = lin2(pal.moon_glow, 0.55, pal.cloud_top, 0.45);
      const parSigma = Math.max(1.1, 1.35 * S);
      for (let y = y0; y < y1; y++) {
        const py = y + 0.5;
        for (let x = x0; x < x1; x++) {
          const px = x + 0.5;
          const d = Math.hypot(px - cx, py - cy);
          let a = 0.34 * Math.exp(-(((d - R) / sigma) ** 2));
          a += 0.10 * Math.exp(-(((d - R * 0.80) / (sigma * 2.0)) ** 2));
          // Soft interior fill toward the moon.
          if (d < R) a += 0.05 * Math.exp(-(((d - R * 0.62) / (sigma * 3.2)) ** 2));
          for (const side of [-1, 1]) {
            const d2 = Math.hypot(px - (cx + side * R), py - cy);
            const p1 = 0.40 * Math.exp(-((d2 / parSigma) ** 2));
            const p2 = 0.13 * Math.exp(-((d2 / (parSigma * 2.5)) ** 2));
            if (p1 + p2 > a) a = p1 + p2;
          }
          a *= amb.halo;
          if (a > 0.005) this._blendPx(x, y, haloCol, clamp(a, 0, 0.8));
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
    const xAt = (u) => f.x + f.vx * (u - 0.5) * 1.6;
    if (jumpT > 0 && jumpT < 1) {
      const fx = xAt(jumpT);
      const fy = f.y - Math.sin(Math.PI * jumpT) * f.height;
      const xi = clamp(Math.round(fx), 2, W - 3);
      const fcol = lin2(pal.boat_light, 0.55, pal.cloud_top, 0.45);
      const fShade = lin2(pal.mtn_shadow, 0.45, pal.band, 0.55);
      const fHi = lin2(fcol, 0.58, [255, 255, 246], 0.42);
      if (xi >= 2 && xi < W - 2 && fy > HOR && fy < Math.min(WB, T.waterLimitY[xi])) {
        // Smooth shaded fish body aligned with its leap, with AA tail fin.
        const dirX = f.vx >= 0 ? 1 : -1;
        const angle = Math.atan2(-Math.cos(Math.PI * jumpT) * Math.PI * f.height, f.vx * 1.6 || 0.001);
        const rx = Math.max(1.8, 2.5 * S), ry = Math.max(0.9, 1.05 * S);
        this._ellipseAA(fx, fy, rx, ry, fcol, fShade, 1, angle);
        if (rx > 2) this._lineAA(fx - Math.cos(angle) * rx * 0.35, fy - Math.sin(angle) * rx * 0.35 - ry * 0.3,
          fx + Math.cos(angle) * rx * 0.45, fy + Math.sin(angle) * rx * 0.45 - ry * 0.3, fHi, Math.max(0.7, 0.65 * S), 0.72);
        const tx = fx - dirX * (rx + 0.5 * S);
        const ty = fy + 0.35 * S;
        this._lineAA(fx - dirX * rx * 0.7, fy, tx, ty - 1.2 * S, fcol, Math.max(0.9, 0.95 * S), 0.95);
        this._lineAA(fx - dirX * rx * 0.7, fy, tx, ty + 1.2 * S, fShade, Math.max(0.9, 0.95 * S), 0.95);
      }
    }
    const takeoffX = clamp(xAt(0), 2, W - 3);
    const landingX = clamp(xAt(1), 2, W - 3);
    const prog1 = f.p / 0.75;
    if (prog1 > 0 && prog1 < 1) this._rippleRing(takeoffX, f.y, prog1, ringHi, ringLo, false);
    const prog2 = (f.p - 0.45) / 0.55;
    if (prog2 > 0 && prog2 < 1) this._rippleRing(landingX, f.y, prog2, ringHi, ringLo, false);
    // Soft AA splash droplets where the fish leaves and re-enters the water.
    const splashes = [
      [0.02, 0.16, takeoffX], [0.42, 0.56, landingX],
    ];
    for (const [p0, p1, sx] of splashes) {
      if (f.p <= p0 || f.p >= p1) continue;
      const k = (f.p - p0) / (p1 - p0);
      const lift = Math.sin(Math.PI * k) * 2.6 * S;
      const a = Math.sin(Math.PI * k);
      for (const side of [-1, 1]) {
        const dx = sx + side * (1.2 + 1.2 * k) * S;
        const dy = f.y - 0.5 * S - lift * (side > 0 ? 1.0 : 0.72);
        this._dotAA(dx, dy, Math.max(0.65, 0.8 * S), ringHi, 0.85 * a, pal.cloud_top);
      }
      this._dotAA(sx, f.y - 1.2 * S - lift * 1.15, Math.max(0.75, 0.9 * S), pal.cloud_top, 0.9 * a, [255, 255, 255]);
    }
  }

  // Front ambient layer (after clouds, before mountains): crepuscular rays,
  // rainbow, fireworks and bats.
  _drawAmbient() {
    const { pal, cond, sun, t, now, amb } = this.cur;
    const W = this.W, HOR = this.HOR, S = this.S;

    // --- Crepuscular rays: smooth feathered blades with continuous falloff
    // (angular + radial LUTs: one atan2 per covered pixel, no per-pixel trig)
    if (amb && amb.godRays > 0.04 && sun) {
      const sx = sun.x, sy = sun.y;
      const beamCol = lin2(pal.sun_body, 0.45, pal.sky_hor, 0.55);
      const nearR = 8 * S, rampR = 18 * S, farR = W * 0.72;
      const near2 = nearR * nearR, far2 = farR * farR;
      const AN = 512, RN = 128;
      const angLut = new Float32Array(AN);
      for (let i = 0; i < AN; i++) {
        const ang = -Math.PI + (i + 0.5) * (2 * Math.PI / AN);
        const pattern = 0.5 + 0.5 * Math.sin(ang * 13.0 + 0.7 * Math.sin(ang * 3.0) + t * 0.15);
        angLut[i] = smoothstep(clamp01((pattern - 0.48) / 0.40));
      }
      const radLut = new Float32Array(RN);
      for (let i = 0; i < RN; i++) {
        const u = Math.sqrt((i + 0.5) / RN); // distribute by squared radius
        const dist = nearR + u * (farR - nearR);
        const near = smoothstep(clamp01((dist - nearR) / rampR));
        const far = Math.pow(clamp01(1 - dist / farR), 1.5);
        radLut[i] = near * far;
      }
      const x0 = Math.max(0, Math.floor(sx - farR));
      const x1 = Math.min(W - 1, Math.ceil(sx + farR));
      const kBase = amb.godRays * 0.60;
      const angScale = AN / (2 * Math.PI);
      const rScale = RN / Math.max(1e-6, far2 - near2);
      for (let y = 0; y < HOR - 1; y++) {
        const dy = y + 0.5 - sy;
        const dy2 = dy * dy;
        if (dy2 > far2) continue;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - sx;
          const r2 = dx * dx + dy2;
          if (r2 < near2 || r2 > far2) continue;
          const ai = ((Math.atan2(dy, dx) + Math.PI) * angScale) | 0;
          const aBeam = angLut[ai < 0 ? 0 : (ai >= AN ? AN - 1 : ai)];
          if (aBeam <= 0.004) continue;
          const ri = ((r2 - near2) * rScale) | 0;
          const a = aBeam * radLut[ri < 0 ? 0 : (ri >= RN ? RN - 1 : ri)] * kBase;
          if (a > 0.003) this._blendPx(x, y, beamCol, a);
        }
      }
    }

    // --- Rainbow with a passing shower: continuous 7-stop spectrum
    if (amb && amb.rainbow > 0.04) {
      const rb = amb.rainbow;
      const cx = W * 0.5, cy = HOR + 26 * S, rOut = 80 * S, bw = Math.max(1.5, 1.85 * S);
      const colors = [[255, 102, 92], [255, 166, 88], [255, 226, 118], [126, 214, 138], [98, 202, 236], [104, 148, 242], [168, 118, 224]];
      const peak = clamp(rb * 0.62, 0, 0.62);
      const yStart = Math.max(0, Math.floor(cy - rOut - 6));
      for (let y = yStart; y < HOR - 2; y++) {
        const dy = y + 0.5 - cy;
        for (let x = 0; x < W; x++) {
          const dx = x + 0.5 - cx;
          const dist = Math.hypot(dx, dy);
          const u = (rOut - dist) / bw; // 0 outer red .. 7 inner violet
          if (u <= 0 || u >= 7) continue;
          const edge = smoothstep(clamp01(u / 0.85)) * smoothstep(clamp01((7 - u) / 0.85));
          const ci = Math.min(6, Math.floor(u));
          const k = smoothstep(clamp01(u - ci));
          const c0 = colors[ci], c1 = colors[Math.min(6, ci + 1)];
          const alpha = peak * edge * (0.88 + 0.12 * Math.sin(u * Math.PI));
          if (alpha <= 0.004) continue;
          const a = alpha;
          const inv = 1 - a;
          const o = (y * W + x) * 3;
          this.buf[o] = this.buf[o] * inv + (c0[0] + (c1[0] - c0[0]) * k) * a;
          this.buf[o + 1] = this.buf[o + 1] * inv + (c0[1] + (c1[1] - c0[1]) * k) * a;
          this.buf[o + 2] = this.buf[o + 2] * inv + (c0[2] + (c1[2] - c0[2]) * k) * a;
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
        if (fade > 0.08) {
          this._glow(cx, cy, rad * 0.55 * expand + 3 * S, col, 0.16 * fade, true);
          this._glow(cx, cy, 5.5 * S, hi, 0.28 * fade, true);
        }
        for (let k = 0; k < rays; k++) {
          const ang = (2 * Math.PI * k) / rays;
          const rr = rad * expand * (0.8 + rand01(slot * 7 + k) * 0.25);
          const ex = cx + Math.cos(ang) * rr;
          const ey = cy + Math.sin(ang) * rr * 0.86 + 7 * S * lt * lt;
          if (ey >= HOR - 2 || ey < 0) continue;
          const sx = cx + Math.cos(ang) * rr * 0.30;
          const sy = cy + Math.sin(ang) * rr * 0.86 * 0.30 + 7 * S * lt * lt * 0.30;
          const mx = cx + Math.cos(ang) * rr * 0.68;
          const my = cy + Math.sin(ang) * rr * 0.86 * 0.68 + 7 * S * lt * lt * 0.68;
          if (fade > 0.18) {
            this._lineAA(sx, sy, mx, my, col, Math.max(0.8, 1.0 * S), 0.42 * fade);
            this._lineAA(mx, my, ex, ey, col, Math.max(0.85, 1.1 * S), 0.70 * fade);
            this._lineAA(mx, my, ex, ey, hi, Math.max(0.65, 0.7 * S), 0.62 * fade);
            this._glow(ex, ey, Math.max(2.0, 2.6 * S), hi, 0.46 * fade, true);
            this._dotAA(ex, ey, Math.max(0.7, 0.9 * S), hi, 0.95 * fade);
          } else if (fade > 0.04) {
            this._dotAA(ex, ey, Math.max(0.55, 0.7 * S), col, 0.55 * fade / 0.18);
          }
        }
      }
    }

    // --- Bats leaving the grove (dusk / night): AA silhouettes
    if (amb && amb.bats) {
      const b = amb.bats;
      const col = lin2(pal.tree_dark, 0.72, pal.band, 0.28);
      for (const bat of b.list) {
        const x = b.xStart + b.dir * b.span * b.p + bat.dx + Math.sin(b.p * 14 + bat.wobble) * 2.5 * S;
        const y = b.yStart + bat.dy - Math.sin(Math.PI * b.p) * bat.amp + Math.sin(b.p * 24 + bat.wobble) * 1.5 * S;
        if (y < 2 || y >= HOR - 2) continue;
        const flap = Math.sin(t * bat.freq + bat.phase);
        const span = 2.6 * S;
        const tipY = y + flap * 1.25 * S;
        const midY = y - 0.35 * S - flap * 0.45 * S;
        this._lineAA(x, y, x - span * 0.55, midY, col, Math.max(0.9, 0.95 * S), 0.94);
        this._lineAA(x - span * 0.55, midY, x - span, tipY, col, Math.max(0.75, 0.8 * S), 0.90);
        this._lineAA(x, y, x + span * 0.55, midY, col, Math.max(0.9, 0.95 * S), 0.94);
        this._lineAA(x + span * 0.55, midY, x + span, tipY, col, Math.max(0.75, 0.8 * S), 0.90);
        this._dotAA(x, y, Math.max(0.75, 0.85 * S), col, 1);
      }
    }
  }
}
