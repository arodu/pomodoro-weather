// Motor de escena hi-bit VERTICAL (240x420 lógicos) para la PWA.
// Porta la filosofía del escritorio (scene.py + landscapes/morros.py):
//  - cielo por bandas planas con costuras de ordered Bayer
//  - sol/luna de disco limpio, estrellas, nubes cel-shaded con ciclo de vida
//  - Los Morros completos en bloques planos (mapa de tonos precalculado)
//  - lago con reflexión geométrica, línea de horizonte y columna de sol/luna
//  - cabaña, muelle, bote, árboles venezolanos (araguaney florido feb-may), juncos
//  - lluvia/nieve/niebla/relámpagos, arcoíris con lluvia probable, fuegos artificiales
//  - transiciones suaves de clima y hora (nunca saltos; nubes entran desde el borde)
// Regla: NUNCA mutar las paletas base.

import { buildPalettes, PALETTE_NAMES, PALETTE_KEYS, UNADJUSTED_KEYS, mix, scale as cscale } from "./palettes.js";
import { pseudoParts } from "./weather.js";

export const VIEW_W = 240;
export const VIEW_H = 420;
export const HORIZON = 226;
export const WATER_BOTTOM = 420;
export const REF_W = 210;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => clamp(v, 0, 1);
const smoothstep = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16));
const bayerAt = (x, y) => BAYER4[y & 3][x & 3];

// Hash determinista (para eventos y nubes)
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

const MOON_REF = Date.UTC(2000, 0, 6, 18, 14);
export function moonPhaseFraction(utcMs) {
  const days = (utcMs - MOON_REF) / 86400000;
  const f = (days / 29.530588853) % 1;
  return f < 0 ? f + 1 : f;
}

const ECLIPSES = { "2026-03-03": 1.0, "2026-08-28": 0.55, "2027-02-20": 0.35, "2027-07-18": 0.45, "2027-08-17": 0.35 };

// Copia las paletas extra (claves _hex ya convertidas por buildPalettes)
const BASE_PALETTES = buildPalettes();

export class SceneRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.W = VIEW_W;
    this.H = VIEW_H;
    this.HOR = HORIZON;
    this.WB = WATER_BOTTOM;
    this.S = this.W / REF_W;
    this.px = (v) => Math.round(v * this.S);
    this.ctx = canvas.getContext("2d");
    canvas.width = this.W;
    canvas.height = this.H;
    this.imageData = this.ctx.createImageData(this.W, this.H);
    this.data = this.imageData.data;
    this.buf = new Float32Array(this.W * this.H * 3); // buffer RGB float (para reflejos)
    this.bandColor = [10, 34, 48];

    this.palettes = BASE_PALETTES;
    this.palNames = PALETTE_NAMES;

    // Estado de transiciones
    this.smoothCond = null;
    this.smoothNow = null;
    this.lastT = null;

    // Nubes
    this.clouds = [];
    this.cloudState = null;

    // Partículas / eventos deterministas
    this._initStars();
    this._initClouds();
    this._initTerrain();
    this._initWater();
    this._initTrees();
    this._initParticles();
  }

  // ================================================================ INIT
  _initStars() {
    const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const r = rng(1919);
    this.stars = [];
    for (let i = 0; i < 85; i++) {
      this.stars.push({
        x: Math.floor(2 + r() * (this.W - 4)),
        y: Math.floor(3 + Math.pow(r(), 1.35) * (this.HOR - 26)),
        b: 0.35 + r() * 0.65,
        phase: r() * Math.PI * 2,
        speed: 0.7 + r() * 1.3,
        cross: r() < 0.08,
      });
    }
  }

  _initClouds() {
    const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const r = rng(7373);
    const s = this.S;
    const specs = [
      [13.0, 1.0], [10.0, 1.12], [14.5, 1.02], [9.0, 1.18], [12.0, 1.06], [8.2, 1.24],
    ];
    this.cloudSprites = [];
    for (const [R0, flat] of specs) {
      const R = R0 * s * 1.55;
      const puffs = [
        [0, -R * 0.78, R * 1.02],
        [-R * (0.78 + r() * 0.2), -R * (0.46 + r() * 0.16), R * (0.66 + r() * 0.14)],
        [R * (0.75 + r() * 0.22), -R * (0.44 + r() * 0.18), R * (0.62 + r() * 0.16)],
        [-R * (1.4 + r() * 0.3), -R * (0.2 + r() * 0.14), R * (0.44 + r() * 0.12)],
        [R * (1.38 + r() * 0.32), -R * (0.18 + r() * 0.16), R * (0.42 + r() * 0.12)],
        [R * (r() * 0.5 - 0.25), -R * (1.0 + r() * 0.16), R * (0.46 + r() * 0.12)],
      ];
      let minX = 1e9, maxX = -1e9, minY = 1e9;
      for (const [cx, cy, rad] of puffs) {
        minX = Math.min(minX, cx - rad * flat);
        maxX = Math.max(maxX, cx + rad * flat);
        minY = Math.min(minY, cy - rad);
      }
      const pad = 3;
      const w = Math.ceil(maxX - minX) + pad * 2 + 8;
      const baseY = Math.ceil(-minY) + 3;
      const h = baseY + 3;
      const offX = pad - minX;
      const mask = new Uint8Array(w * h);
      const shade = new Float32Array(w * h);
      const bestZ = new Float32Array(w * h).fill(-1);
      const bestNy = new Float32Array(w * h);
      for (const [cx, cy, rad] of puffs) {
        for (let y = 0; y < baseY; y++) {
          for (let x = 0; x < w; x++) {
            const px = (x - (cx + offX)) / (rad * flat);
            const py = (y - (baseY + cy)) / rad;
            const d2 = px * px + py * py;
            if (d2 <= 1) {
              const idx = y * w + x;
              const pz = Math.sqrt(Math.max(0, 1 - d2)) * rad;
              if (pz > bestZ[idx]) {
                bestZ[idx] = pz;
                bestNy[idx] = -py;
                mask[idx] = 1;
              }
            }
          }
        }
      }
      // base recta + pequeñas lengüetas
      for (let i = 0; i < w; i++) {
        mask[baseY * w + i] = 0;
        shade[baseY * w + i] = 0;
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (!mask[idx]) continue;
          const ny = bestNy[idx];
          const relY = y / Math.max(1, baseY - 1);
          let sh = 0.56 * (1 - clamp01(ny * 0.8 + 0.36)) + 0.44 * clamp01(relY);
          if (y >= baseY - 2) sh = Math.max(sh, 0.82);
          shade[idx] = sh;
        }
      }
      this.cloudSprites.push({ w, h, baseY, mask, shade });
    }
    this.cloudLayout = [
      { sprite: 0, x0: 175, y: 22, speed: 0.65, enter: 26 },
      { sprite: 1, x0: 18, y: 36, speed: 0.78, enter: 29 },
      { sprite: 2, x0: 110, y: 14, speed: 0.92, enter: 27 },
      { sprite: 3, x0: 150, y: 60, speed: 0.48, enter: 25 },
      { sprite: 4, x0: 66, y: 48, speed: 0.85, enter: 28 },
      { sprite: 5, x0: 8, y: 74, speed: 0.58, enter: 31 },
    ];
    const sLogical = this.S;
    this.cloudInstances = this.cloudLayout.map((c, i) => ({
      sprite: c.sprite,
      x0: c.x0 * sLogical,
      y: Math.round(c.y * sLogical) + 4,
      speed: c.speed * sLogical,
      enterSpeed: (c.enter + (i % 3) * 2) * sLogical,
    }));
  }

  _initTerrain() {
    const W = this.W, H = this.H, HOR = this.HOR, S = this.S;
    // Control points (unidades lógicas de 210, igual que el escritorio)
    const farCtrl = [
      [0, 14], [8, 17], [16, 20], [24, 16], [34, 14], [48, 11],
      [88, 14], [104, 18], [118, 15], [190, 13], [202, 16], [210, 15],
    ];
    const morrosCtrl = [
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
    const xs = new Float32Array(W);
    for (let x = 0; x < W; x++) xs[x] = (x + 0.5) / S;

    // Capa lejana
    const farTop = new Int32Array(W);
    const farSlope = new Float32Array(W);
    const farH = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      farH[x] = interp(xs[x], farCtrl) * S;
      farTop[x] = Math.round(HOR - clamp(farH[x], 2 * S, 24 * S));
    }
    for (let x = 0; x < W; x++) farSlope[x] = (farH[Math.min(W - 1, x + 1)] - farH[Math.max(0, x - 1)]) / 2;

    // Los Morros
    let mh = new Float32Array(W);
    for (let x = 0; x < W; x++) mh[x] = interp(xs[x], morrosCtrl) * S;
    for (let it = 0; it < 2; it++) {
      const cp = mh.slice();
      for (let x = 0; x < W; x++) {
        const a = cp[Math.max(0, x - 1)], b = cp[x], c = cp[Math.min(W - 1, x + 1)];
        mh[x] = a * 0.22 + b * 0.56 + c * 0.22;
      }
    }
    const midTop = new Int32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      const jag = (0.35 * Math.sin(xr * 1.25 + 0.4) + 0.20 * Math.sin(xr * 2.5 + 1.7)) * S * clamp(mh[x] / (32 * S), 0.04, 1);
      const h = mh[x] > S ? mh[x] + jag : 0;
      midTop[x] = clamp(Math.round(HOR - clamp(h, 0, 61 * S)), Math.round(30 * S), HOR);
    }

    // Colinas
    const hb = new Float32Array(W), hf = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      hb[x] = (9.0
        + 8.5 * Math.exp(-(((xr - 34) / 22) ** 2))
        + 10.5 * Math.exp(-(((xr - 82) / 16) ** 2))
        + 15.5 * Math.exp(-(((xr - 134) / 24) ** 2))
        + 9.5 * Math.exp(-(((xr - 186) / 20) ** 2))) * S;
      hf[x] = (6.2
        + 6.0 * Math.exp(-(((xr - 18) / 18) ** 2))
        + 7.2 * Math.exp(-(((xr - 64) / 17) ** 2))
        + 9.5 * Math.exp(-(((xr - 118) / 20) ** 2))
        + 8.5 * Math.exp(-(((xr - 164) / 21) ** 2))
        + 6.5 * Math.exp(-(((xr - 202) / 16) ** 2))) * S;
    }
    const hbC = hb.map((v) => clamp(v, 3 * S, 26 * S));
    const hfC = hf.map((v) => clamp(v, 2 * S, 17 * S));
    const hbTop = new Int32Array(W), hfTop = new Int32Array(W);
    for (let x = 0; x < W; x++) {
      hbTop[x] = Math.round(HOR - hbC[x]);
      hfTop[x] = Math.round(HOR - hfC[x]);
    }
    const hbSlope = new Float32Array(W), hfSlope = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - 1), xb = Math.min(W - 1, x + 1);
      hbSlope[x] = -(hbC[xb] - hbC[xa]) / (2 * S);
      hfSlope[x] = -(hfC[xb] - hfC[xa]) / (2 * S);
    }

    // Región de montañas+colinas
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

    // Facetas de Los Morros (mismas aristas que el escritorio)
    const ridgeX = (x0, slopeV, amp, freq, ph, xr, dy) => {
      const tri = Math.asin(Math.sin(dy * freq + ph)) * (2 / Math.PI);
      return x0 + slopeV * dy + amp * tri;
    };
    // Vegetación y cumbres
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
          const litL = farSlope[x] > 0 ? 16 : 17; // luz desde izquierda (mañana)
          const litR = farSlope[x] < 0 ? 16 : 17; // luz desde derecha (tarde)
          tonesL[idx] = litL; tonesR[idx] = litR;
          continue;
        }
        if (midMask[idx]) {
          const xr = xs[x];
          const dy = dyM[idx];
          const rMog = ridgeX(13.5, -0.10, 0.8, 0.25, 0.4, xr, dy);
          const rTw = ridgeX(53.0, -0.12, 1.2, 0.22, 0.3, xr, dy);
          const rFarSub = ridgeX(62.5, -0.15, 0.9, 0.24, 1.5, xr, dy);
          const rFaro = ridgeX(71.2, -0.10, 1.5, 0.18, 1.1, xr, dy);
          const rTooth = ridgeX(82.0, 0.12, 0.8, 0.25, 0.8, xr, dy);
          const rDomeL = ridgeX(135.5, -0.14, 1.3, 0.20, 0.6, xr, dy);
          const rDomeM = ridgeX(149.0, 0.08, 1.4, 0.19, 1.8, xr, dy);
          const rDomeR = ridgeX(161.0, 0.14, 1.1, 0.22, 0.9, xr, dy);
          const rWing = ridgeX(172.0, 0.16, 1.0, 0.23, 2.1, xr, dy);
          const rMini = ridgeX(194.2, 0.10, 0.7, 0.26, 0.5, xr, dy);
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
          const b2 = bayerAt(x, y) < 0.5;
          for (let dir = 0; dir < 2; dir++) {
            const fromRight = dir === 1;
            const lit = fromRight ? slp > -0.05 : slp < 0.05;
            let code = midC;
            if (hdy > dDeep) code = darkC;
            if (lit && hdy < dCrest) code = hiC;
            if (lit && hdy >= dCrest && hdy < dCrest + 1.4 && b2) code = hiC;
            if (dir === 0) tonesL[idx] = code; else tonesR[idx] = code;
          }
        }
      }
    }

    // Mapa de bruma Bayer solo en la base de la montaña
    const hazeBand = 20 * S;
    const hazeMask = new Uint8Array(size);
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      const ht = clamp((y - (HOR - hazeBand)) / Math.max(1, hazeBand), 0, 1);
      const hq = Math.floor(ht * 4) / 4;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        if (midMask[idx] && hq * 0.78 > bayerAt(x, y)) hazeMask[idx] = 1;
      }
    }
    // Profundidad de nieve por columna
    const snowDepth = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const xr = xs[x];
      const d = clamp(5.5 + 2.5 * Math.sin(xr * 0.8 + 1.3) + 1.8 * Math.sin(xr * 1.9 + 0.4), 1.5, 10);
      snowDepth[x] = ((HOR - midTop[x]) / S) > 22 ? d : 0;
    }

    this.terrain = {
      r0, rows, size, tonesL, tonesR, farMask, midMask, hbMask, hfMask,
      dyM, dyF, dyB, capZone, hazeMask, snowDepth, farTop, midTop, hbTop, hfTop,
    };
  }

  _initWater() {
    const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const r = rng(104);
    this.ripples = [];
    for (let i = 0; i < 26; i++) {
      const y = Math.floor(lerp(this.HOR + 6, this.HOR + 105 * this.S, r()));
      const x = Math.floor(lerp(6, this.W - 26, r()));
      this.ripples.push({
        x, y,
        len: Math.max(3, Math.round(lerp(3, 11, r()))),
        phase: r() * Math.PI * 2,
        speed: 0.7 + r() * 0.9,
      });
    }
  }

  _initTrees() {
    const S = this.S;
    const hor = this.HOR;
    // Árboles de la orilla derecha (samán, ceiba, cují, araguaney) + palmas
    this.trees = [
      { x: 112, h: 17, kind: "samán", phase: 0.2, amp: 0.7 },
      { x: 126, h: 20, kind: "ceiba", phase: 1.4, amp: 0.7 },
      { x: 141, h: 16, kind: "samán", phase: 2.5, amp: 0.65 },
      { x: 180, h: 18, kind: "araguaney", phase: 0.9, amp: 0.7 },
      { x: 193, h: 21, kind: "ceiba", phase: 3.1, amp: 0.75 },
      { x: 205, h: 18, kind: "samán", phase: 4.0, amp: 0.7 },
      { x: 216, h: 16, kind: "cují", phase: 5.2, amp: 0.65 },
      { x: 8, h: 15, kind: "samán", phase: 1.8, amp: 0.65 },
      { x: 22, h: 18, kind: "ceiba", phase: 2.9, amp: 0.7 },
    ];
    this.trees = this.trees.map((tr) => ({
      ...tr,
      xPx: Math.round(tr.x * S),
      base: hor + Math.round(1 * S),
    }));
    // Palmas / chaguaramos
    this.palms = [
      { x: 34, h: 19, lean: -3, phase: 0.5, amp: 0.7 },
      { x: 222, h: 21, lean: 4, phase: 2.1, amp: 0.8 },
      { x: 101, h: 15, lean: 2.5, phase: 1.3, amp: 0.65 },
    ].map((p) => ({ ...p, xPx: Math.round(p.x * S), base: hor + Math.round(1 * S), hPx: Math.round(p.h * S) }));
  }

  _initParticles() {
    const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const r = rng(909);
    this.rainDrops = [];
    for (let i = 0; i < 90; i++) {
      this.rainDrops.push({
        x: r() * (this.W + 30), y: r() * (this.H + 20),
        speed: 120 + r() * 90, len: 2 + Math.floor(r() * 3),
        slant: 0.12 + r() * 0.16, bright: r() < 0.4,
      });
    }
    this.snowFlakes = [];
    for (let i = 0; i < 70; i++) {
      this.snowFlakes.push({
        x: r() * this.W, y: r() * this.H, speed: 18 + r() * 26,
        sway: 4 + r() * 10, freq: 0.5 + r() * 1.2, phase: r() * 6.28,
        drift: -3 + r() * 9, big: r() < 0.35,
      });
    }
    this.fireflies = [];
    for (let i = 0; i < 6; i++) {
      this.fireflies.push({ x: 20 + r() * 60, y: this.H - 82 - r() * 42, phase: r() * 6.28, speed: 0.5 + r() });
    }
  }

  // ============================================================ TRANSICIONES
  // Suaviza clima y hora (nunca reinicia ante saltos: todo cambio es transitorio).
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
      const sunY = (HOR - 4 * S) - Math.pow(elev, 0.78) * (HOR * 0.62);
      const sunR = (10.5 + 5.5 * (1 - elev) ** 2) * S;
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
    // Luna
    const utcNow = now - (env.utcOffsetSeconds || 0) * 1000;
    const phase = moonPhaseFraction(utcNow);
    const illum = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
    if (illum > 0.02) {
      for (const dayShift of [0, -1]) {
        const rise = sunrise + (phase * 24 + 24 * dayShift) * 3600000;
        const qq = (now - rise) / (12 * 3600000);
        if (qq >= 0 && qq <= 1) {
          const mx = 22 * S + qq * (W - 44 * S);
          const my = (HOR - 6 * S) - Math.pow(Math.sin(Math.PI * qq), 0.82) * (HOR * 0.60);
          moon = { x: mx, y: my, q: qq, phase, illum, r: 9.5 * S, day: sun !== null };
          break;
        }
      }
    }
    return { pal, sun, moon, nightW, daylight };
  }

  // Ajuste de paleta continuo (idéntico al escritorio; devuelve SIEMPRE copias)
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
  /** Escribe un píxel RGB en el buffer float principal */
  _p(x, y, c) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
    const i = (y * this.W + x) * 3;
    this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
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
    const r2 = r * r;
    for (let y = Math.max(0, y0); y < Math.min(this.H, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(this.W, x1); x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) this._p(x, y, c);
      }
    }
  }

  // ================================================================ RENDER
  render(env, t) {
    const cond = this._smooth(env, t);
    const { pal: rawPal, sun, moon, nightW, daylight } = this._lighting(env);
    const pal = this._adjustPalette(rawPal, cond, nightW, daylight);
    this.bandColor = pal.band;
    this.cur = { env, cond, pal, rawPal, sun, moon, nightW, daylight, t, now: this.smoothNow };
    this._clearBuf(pal);
    this._drawSky();
    if (nightW > 0.05 && cond.cloud < 0.95 && cond.fog < 0.65) this._drawStars();
    if (this.cur.sun) this._drawSun();
    if (this.cur.moon) this._drawMoon();
    this._drawClouds();
    this._drawWeatherSky();
    this._drawMountains();
    this._drawShoreCabinTrees();
    this._drawWater();
    this._drawForeground();
    if (cond.fog > 0.02) this._drawFog();
    this._drawWeatherParticles();
    this._drawAmbient();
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
    const W = this.W, HOR = this.HOR;
    const stops = [
      [0.0, pal.sky_top], [0.38, pal.sky_mid], [0.74, pal.sky_low], [1.0, pal.sky_hor],
    ];
    const n = 7;
    const ramp = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      for (let s = 0; s < stops.length - 1; s++) {
        const [u0, c0] = stops[s], [u1, c1] = stops[s + 1];
        if (u <= u1 + 1e-5) {
          ramp.push(mix(c0, c1, smoothstep((u - u0) / Math.max(1e-5, u1 - u0))));
          break;
        }
      }
    }
    const hasSun = !!sun, hasMoon = !sun && !!moon;
    const glowVis = hasSun
      ? Math.max(0, 1 - 0.85 * cond.cloud - 0.45 * cond.fog - 0.5 * cond.rain)
      : hasMoon ? Math.max(0, 1 - 0.85 * cond.cloud - 0.5 * cond.fog) * 0.14 * moon.illum : 0;
    for (let y = 0; y < HOR; y++) {
      const baseU = clamp01(y / (HOR - 1));
      for (let x = 0; x < W; x++) {
        let u = baseU;
        if (hasSun) {
          const dx = (x - sun.x) / (W * 0.42), dy = (y - sun.y) / (HOR * 0.52);
          u = clamp01(u + Math.exp(-(dx * dx + dy * dy)) * (0.24 + 0.14 * (1 - sun.elev)) * glowVis);
        } else if (hasMoon && glowVis > 0) {
          const dx = (x - moon.x) / (W * 0.34), dy = (y - moon.y) / (HOR * 0.46);
          u = clamp01(u + Math.exp(-(dx * dx + dy * dy)) * glowVis);
        }
        const scaled = u * (n - 1);
        const seg = Math.floor(scaled);
        const frac = scaled - seg;
        const seam = clamp((frac - 0.6) / 0.4, 0, 1);
        const seamQ = Math.floor(seam * 4 + 0.5) / 4;
        let idx = seg;
        if (seamQ > bayerAt(x, y) && seg < n - 1) idx = seg + 1;
        this._p(x, y, ramp[clamp(idx, 0, n - 1)]);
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
    if (sun.elev >= 0.38) this._disc(sun.x, sun.y, Math.max(1.5, sun.r - 2.2 * this.S), pal.sun_core, this.HOR);
  }

  _drawMoon() {
    const { pal, cond, moon } = this.cur;
    if (cond.cloud > 0.93 || cond.fog > 0.75) return;
    const r = moon.r;
    const cx = moon.x, cy = moon.y;
    if (cy - r >= this.HOR) return;
    const vis = Math.max(0, 1 - 0.8 * cond.cloud);
    const core = mix(pal.sky_low, pal.moon_core, vis);
    const crater = mix(pal.sky_low, pal.moon_crater, vis);
    const earth = mix(pal.sky_low, pal.sky_hor, 0.35);
    const alpha = Math.PI * (1 - 2 * moon.phase);
    const craters = [[-0.28, -0.2, 0.2], [0.22, 0.12, 0.16], [-0.05, 0.34, 0.13], [0.3, -0.32, 0.1]];
    for (let y = Math.max(0, Math.floor(cy - r - 1)); y < Math.min(this.HOR, Math.ceil(cy + r + 1)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r - 1)); x < Math.min(this.W, Math.ceil(cx + r + 1)); x++) {
        const nx = (x + 0.5 - cx) / r, ny = (y + 0.5 - cy) / r;
        const d2 = nx * nx + ny * ny;
        if (d2 > 1) continue;
        const nz = Math.sqrt(Math.max(0, 1 - d2));
        const lit = nx * Math.sin(alpha) + nz * Math.cos(alpha) > 0;
        let c = lit ? core : earth;
        if (lit) {
          for (const [ccx, ccy, cr] of craters) {
            if ((nx - ccx) ** 2 + (ny - ccy) ** 2 < cr * cr) { c = crater; break; }
          }
        }
        this._p(x, y, c);
      }
    }
  }

  // ------------------------------------------------------------------ clouds
  _drawClouds() {
    const { pal, cond, sun, t } = this.cur;
    const W = this.W, HOR = this.HOR;
    const cover = cond.cloud;
    const n = this.cloudInstances.length;
    const thresholds = [0.03, 0.12, 0.21, 0.30, 0.39, 0.48];
    const drift = 0.32 + 1.05 * Math.min(1, cond.wind) + 0.45 * cond.rain;
    if (!this.cloudState) {
      this.cloudState = this.cloudInstances.map((_, i) => ({
        pos: this.cloudInstances[i].x0,
        vis: clamp01((cover - thresholds[i % thresholds.length]) / 0.22),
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
          const tgt = clamp01((cover - thresholds[i % thresholds.length]) / 0.22);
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
    if (maxVis <= 0.02 && cover <= 0.68) return;

    let cTop = pal.cloud_top, cMid = pal.cloud_mid, cShd = pal.cloud_shadow, cDep = pal.cloud_deep;
    const stormK = Math.min(0.75, 0.30 * Math.max(0, cover - 0.7) / 0.3 + 0.50 * cond.rain);
    if (stormK > 0.001) {
      cTop = mix(cTop, cMid, stormK * 0.7);
      cMid = mix(cMid, cShd, stormK);
      cShd = mix(cShd, cDep, stormK);
    }
    const ramp = [cTop, cMid, cShd, cDep];

    // Techo estratificado (revelado Bayer continuo desde cover 0.68)
    if (cover > 0.68) {
      const kDeck = clamp01((cover - 0.68) / 0.26);
      for (let y = 0; y < HOR; y++) {
        const v = y / HOR;
        for (let x = 0; x < W; x++) {
          const und = 0.5 + 0.5 * Math.sin(x * 0.048 + 0.7 * Math.sin(y * 0.09));
          const shade = clamp01(0.26 + 0.46 * v + 0.26 * (und - 0.5));
          const sc = shade * 3;
          const seg = Math.floor(sc);
          const seam = clamp((sc - seg - 0.62) / 0.38, 0, 1);
          const seamQ = Math.floor(seam * 4 + 0.5) / 4;
          const dIdx = clamp(seg + ((seamQ > bayerAt(x, y) && seg < 3) ? 1 : 0), 0, 3);
          if (kDeck >= 0.96 || kDeck > bayerAt(x, y)) this._p(x, y, ramp[dIdx]);
        }
      }
    }

    const sunX = sun ? sun.x : -9999;
    for (let i = 0; i < n; i++) {
      const inst = this.cloudInstances[i], st = this.cloudState[i];
      const opacity = st.vis;
      if (opacity <= 0.03) continue;
      const sp = this.cloudSprites[inst.sprite];
      const ww = sp.w, hh = sp.h;
      const x = ((st.pos % (W + ww)) + (W + ww)) % (W + ww) - ww;
      const y = inst.y;
      const cx = x + ww * 0.5;
      const sunDir = sun ? clamp((sunX - cx) / (60 * this.S), -1, 1) : 0;
      const deepK = clamp01(Math.max((cond.rain - 0.15) / 0.45, (cover - 0.72) / 0.22));
      const rimK = sun ? clamp01((0.5 - cond.rain) / 0.2) : 0;
      const nearSun = sun && Math.abs(cx - sunX) < 85 * this.S;
      for (let sy = 0; sy < hh; sy++) {
        const yy = y + sy;
        if (yy < 0 || yy >= HOR) continue;
        for (let sx = 0; sx < ww; sx++) {
          const idx = sy * ww + sx;
          if (!sp.mask[idx]) continue;
          const bx = Math.round(x) + sx;
          if (bx < 0 || bx >= W) continue;
          if (opacity < 0.96 && opacity <= bayerAt(bx, yy)) continue;
          const sh = clamp01(sp.shade[idx]);
          let tone = sh < 0.30 ? 0 : sh < 0.72 ? 1 : 2;
          if (deepK > 0.01 && sh > 1 - 0.16 * deepK) tone = 3;
          let c = ramp[tone];
          if (nearSun && rimK > 0.02 && sy <= 1) {
            c = mix(c, mix(pal.sun_core, cTop, 0.35), rimK);
          }
          this._p(bx, yy, c);
        }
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
    const snowOn = cond.snow > 0.01;
    const snowF = cond.snow * (2 - cond.snow);
    const hillSnow = cond.snow > 0.02 ? (1.4 + 2.6 * cond.snow) * Math.min(1, cond.snow / 0.12) : 0;
    const snowCol = pal.mtn_snow;
    const hazeCol = mix(cMid, pal.mtn_far, 0.28);
    for (let y = r0; y < HOR; y++) {
      const ry = y - r0;
      for (let x = 0; x < W; x++) {
        const idx = ry * W + x;
        const tone = tones[idx];
        if (!tone) continue;
        let c0 = LUT[tone * 3], c1 = LUT[tone * 3 + 1], c2 = LUT[tone * 3 + 2];
        if (snowOn) {
          if (T.midMask[idx] && T.dyM[idx] < T.snowDepth[x] * snowF) {
            c0 = snowCol[0]; c1 = snowCol[1]; c2 = snowCol[2];
          } else if (hillSnow > 0 && T.hfMask[idx] && T.dyF[idx] < hillSnow) {
            c0 = snowCol[0] * 0.92; c1 = snowCol[1] * 0.92; c2 = snowCol[2] * 0.92;
          } else if (hillSnow > 0 && T.hbMask[idx] && T.dyB[idx] < hillSnow) {
            c0 = snowCol[0] * 0.92; c1 = snowCol[1] * 0.92; c2 = snowCol[2] * 0.92;
          }
        }
        if (T.hazeMask[idx]) {
          c0 = hazeCol[0]; c1 = hazeCol[1]; c2 = hazeCol[2];
        }
        const o = (y * W + x) * 3;
        this.buf[o] = c0; this.buf[o + 1] = c1; this.buf[o + 2] = c2;
      }
    }
  }

  // ---------------------------------------------------- shore, cabin & trees
  _drawShoreCabinTrees() {
    const { pal, cond, sun, nightW, t, now } = this.cur;
    const S = this.S, W = this.W, HOR = this.HOR;
    // Orilla fina en el horizonte
    this._rect(0, HOR - 1, W - 1, HOR - 1, mix(pal.hill_front, pal.mtn_far, 0.35));

    // Árboles (detrás de la cabaña)
    const windEff = cond.wind;
    for (const tr of this.trees) {
      this._drawTree(tr, pal, cond, now, windEff, t);
    }
    for (const pm of this.palms) this._drawPalm(pm, pal, cond, t, windEff);

    // Cabaña (x lógica 163 → centro)
    const cx = this.px(163);
    const baseY = HOR;
    const bodyW = Math.round(9.5 * S), bodyH = Math.round(8.5 * S);
    const wallTop = baseY - bodyH;
    const lit = nightW > 0.22 || cond.rain > 0.25 || cond.cloud > 0.78 || (sun && sun.elev < 0.22);
    const roofC = mix(pal.house_roof, pal.house_trim, 0.22), roofHi = pal.house_roof_hi;
    // cuerpo
    this._rect(cx - bodyW, wallTop, cx + bodyW, baseY - 1, pal.house_lit);
    this._rect(cx + bodyW - Math.max(1, Math.round(3 * S)), wallTop, cx + bodyW, baseY - 1, pal.house_side);
    // techo a dos aguas con alero
    const over = Math.round(2.4 * S);
    const peakY = wallTop - Math.round(8 * S);
    for (let yy = peakY; yy < wallTop; yy++) {
      const tt = (yy - peakY) / Math.max(1, wallTop - peakY - 1);
      const hw = Math.round((tt * 0.85 + 0.15) * (bodyW + over));
      this._rect(cx - hw, yy, cx + hw, yy, yy <= peakY + 1 ? roofHi : roofC);
    }
    this._rect(cx - bodyW - over, wallTop, cx + bodyW + over, wallTop, roofHi);
    // ventanas con cruceta
    const wC = lit ? pal.house_window_lit : pal.house_window_dark;
    const frame = lit ? mix(pal.house_window_lit, pal.house_trim, 0.48) : mix(pal.house_lit, pal.house_trim, 0.4);
    const ww = Math.max(2, Math.round(1.8 * S)), wh = Math.max(2, Math.round(2.8 * S));
    for (const wx of [cx - Math.round(5.2 * S), cx + Math.round(1.4 * S)]) {
      const wy0 = wallTop + Math.round(2.6 * S);
      this._rect(wx - 1, wy0 - 1, wx + ww + 1, wy0 + wh + 1, frame);
      this._rect(wx, wy0, wx + ww, wy0 + wh, wC);
      this._line(wx + Math.floor(ww / 2), wy0, wx + Math.floor(ww / 2), wy0 + wh, frame);
      this._line(wx, wy0 + Math.floor(wh / 2), wx + ww, wy0 + Math.floor(wh / 2), frame);
    }
    // puerta
    const doorW = Math.max(1, Math.round(1.5 * S));
    this._rect(cx - doorW, baseY - Math.round(4.6 * S), cx + doorW, baseY - 1, pal.house_trim);

    // Muelle y bote amarrado (se dibujan antes del agua para reflejarse)
    const dockY = HOR;
    const dockX0 = cx - Math.round(30 * S), dockX1 = cx - Math.round(11 * S);
    this._rect(dockX0, dockY, dockX1, dockY + Math.max(1, Math.round(1.4 * S)), pal.dock_top);
    for (let xx = dockX0 + 2; xx < dockX1; xx += Math.max(4, Math.round(4.5 * S))) {
      this._rect(xx, dockY, xx, dockY + Math.round(3 * S), pal.dock_dark);
    }
    const boatX = dockX0 - Math.round(6 * S);
    const bobY = Math.round(Math.sin(t * 1.8) * 0.8 * S);
    this._rect(boatX - Math.round(6 * S), dockY + Math.round(2.2 * S) + bobY, boatX + Math.round(6 * S), dockY + Math.round(3.4 * S) + bobY, pal.boat_dark);
    this._rect(boatX - Math.round(4 * S), dockY + Math.round(1.4 * S) + bobY, boatX + Math.round(4 * S), dockY + Math.round(2.1 * S) + bobY, pal.boat_light);
    this._line(boatX, dockY + Math.round(1.2 * S) + bobY, boatX + Math.round(1 * S), dockY - Math.round(1 * S), pal.dock_dark);

    // chimenea + humo condicionado
    const chX = cx + Math.round(5.2 * S), chTop = peakY - Math.round(1.5 * S);
    this._rect(chX, chTop, chX + Math.max(2, Math.round(2 * S)), chTop + Math.round(6 * S), mix(pal.house_roof, pal.house_trim, 0.35));
    const hour = pseudoParts(now).hour;
    const temp = this.cur.env.temp;
    const heating = temp <= 24.5 || hour >= 18 || hour <= 7 || cond.snow > 0.08 || cond.rain > 0.25 || cond.cloud > 0.78;
    if (heating && cond.rain < 0.65) {
      const smHi = mix(pal.cloud_top, pal.sky_hor, 0.18), smLo = mix(pal.cloud_mid, pal.sky_low, 0.28);
      const driftX = (6 + 11.5 * windEff) * S;
      for (let i = 0; i < 7; i++) {
        const ph = (t * 0.16 + i / 7) % 1;
        const px = Math.round(chX + 1 + ph * driftX + Math.sin(ph * 5.5 + t * 1.1) * 1.4 * S);
        const py = Math.round(chTop - ph * 22 * S);
        if (ph < 0.28) this._rect(px, py, px + 1, py + 1, smHi);
        else if (ph < 0.62) { this._p(px, py, smHi); this._p(px + 1, py - 1, smLo); this._p(px - 1, py - 1, smLo); }
        else if (i % 2 === 0) this._p(px, py, smLo);
      }
    }
  }

  _drawTree(tr, pal, cond, now, windEff, t) {
    const S = this.S;
    const month = pseudoParts(now).month;
    const aragFull = tr.kind === "araguaney" && (month === 3 || month === 4);
    const aragPart = tr.kind === "araguaney" && (month === 2 || month === 5);
    const wind = tr.amp * (0.45 + 1.55 * windEff);
    const dx = Math.round(clamp(Math.sin(t * 1.15 + tr.phase) * wind * 0.7 * S, -2 * S, 2 * S));
    const h = Math.round(tr.h * S);
    const x = tr.xPx, base = tr.base;
    const trunkC = mix(pal.house_trim, pal.tree_dark, 0.45);
    // tronco
    this._rect(x - 1, base - Math.round(h * 0.45), x, base - 1, trunkC);
    // follaje: 3 tonos en racimos
    let dark = pal.tree_dark, mid = pal.tree_mid, light = pal.tree_light, rim = pal.tree_rim;
    if (aragFull) {
      const gold = pal.sun_body, warm = pal.house_window_lit, bark = pal.house_trim;
      dark = mix(mix(bark, gold, 0.32), pal.band, 0.2); mid = mix(mix(gold, warm, 0.2), bark, 0.15); light = gold; rim = pal.sun_core;
    } else if (aragPart) {
      dark = mix(pal.tree_dark, pal.sun_body, 0.25); mid = mix(pal.tree_mid, pal.sun_body, 0.35);
      light = mix(pal.tree_light, pal.sun_body, 0.45); rim = mix(pal.sun_body, pal.sun_core, 0.4);
    }
    const cy = base - Math.round(h * 0.68);
    const crownW = Math.round(h * 0.62);
    const crownH = Math.round(h * 0.42);
    // racimos de copa (elipse superior + 2 laterales)
    const blobs = [
      [x + dx, cy - Math.round(crownH * 0.25), crownW * 0.78, crownH * 0.72],
      [x + dx - Math.round(crownW * 0.55), cy + Math.round(crownH * 0.1), crownW * 0.55, crownH * 0.5],
      [x + dx + Math.round(crownW * 0.55), cy + Math.round(crownH * 0.12), crownW * 0.55, crownH * 0.5],
    ];
    for (let yy = Math.round(cy - crownH * 1.25); yy <= Math.round(cy + crownH); yy++) {
      for (let xx = Math.round(x + dx - crownW); xx <= Math.round(x + dx + crownW); xx++) {
        let best = -1, shadeV = 0;
        for (const [bcx, bcy, brx, bry] of blobs) {
          const u = (xx + 0.5 - bcx) / brx, v = (yy + 0.5 - bcy) / bry;
          const d = u * u + v * v;
          if (d <= 1) {
            const z = 1 - d;
            if (z > best) {
              const diag = (-u - v) * 0.25 + 0.1; // luz superior izquierda
              best = z;
              shadeV = clamp01(0.45 - 0.35 * v + diag + (r01(tr.x, xx, yy, 0, 0) - 0.5) * 0.06);
            }
          }
        }
        if (best < 0) continue;
        let c = shadeV < 0.3 ? dark : shadeV < 0.68 ? mid : light;
        if (shadeV > 0.86 && yy < cy) c = rim;
        this._p(xx, yy, c);
      }
    }
  }

  _drawPalm(pm, pal, cond, t, windEff) {
    const S = this.S;
    const wind = pm.amp * (0.45 + 1.55 * windEff);
    const sway = Math.sin(t * 1.3 + pm.phase) * wind * 1.2 * S;
    const bx = pm.xPx, base = pm.base, h = pm.hPx;
    const trunkC = mix(pal.house_trim, pal.tree_dark, 0.55);
    const trunkHi = mix(pal.house_trim, pal.tree_mid, 0.35);
    const topX = bx + pm.lean * S * 0.55 + sway;
    const topY = base - h;
    for (let yy = base; yy > topY; yy--) {
      const u = (base - yy) / h;
      const xx = Math.round(bx + (topX - bx) * (u * u) + Math.sin(u * 2.6 + pm.phase) * 0.9 * S * (1 - u));
      this._p(xx, yy, trunkC);
      this._p(xx + 1, yy, yy % 3 === 0 ? trunkHi : trunkC);
    }
    // pencas arqueadas y caídas
    const fronds = [[-1.0, 8.5], [-0.62, 10.5], [-0.25, 11.5], [0.15, 11.0], [0.55, 10.0], [0.92, 8.0]];
    for (let fi = 0; fi < fronds.length; fi++) {
      const [dir, len0] = fronds[fi];
      const len = Math.round(len0 * S);
      const colA = fi % 2 === 0 ? pal.tree_dark : pal.tree_mid;
      const colB = fi % 2 === 0 ? pal.tree_light : pal.tree_dark;
      const flutter = Math.sin(t * 1.6 + pm.phase + fi) * 0.6 * S * wind;
      for (let k = 0; k <= len; k++) {
        const u = k / len;
        const xx = Math.round(topX + dir * k * 0.9 + flutter * u * u * 2);
        const yy = Math.round(topY + Math.sin(u * Math.PI * 0.5) * len * 0.18 + u * u * len * 0.62 - (1 - u) * 1.5 * S);
        this._p(xx, yy, u < 0.55 ? colB : colA);
        if (u > 0.2 && u < 0.9 && k % 2 === 0) this._p(xx, yy + 1, colA);
      }
    }
    // cogollo
    this._rect(Math.round(topX) - 1, Math.round(topY) - 1, Math.round(topX) + 1, Math.round(topY), pal.tree_mid);
    this._p(Math.round(topX), Math.round(topY) - 1, pal.tree_rim);
  }

  // ------------------------------------------------------------------- water
  _drawWater() {
    const { pal, cond, sun, moon, nightW, t } = this.cur;
    const W = this.W, HOR = this.HOR, WB = this.WB, S = this.S;
    const hWater = WB - HOR;
    const rain = cond.rain;
    for (let dy = 0; dy < hWater; dy++) {
      const y = HOR + dy;
      const dep = dy / Math.max(1, hWater - 1);
      const scaled = dep * 2;
      const seg = Math.floor(scaled);
      const seam = clamp(((scaled - seg) - 0.58) / 0.42, 0, 1);
      const seamQ = Math.floor(seam * 4 + 0.5) / 4;
      const srcY = clamp(HOR - 1 - Math.round(dy * 1.08), 0, HOR - 1);
      const rippleRow = (dy % Math.max(3, Math.round(3.5 * S))) === 0;
      const fade = clamp01((dep - 0.56) / 0.44 + 0.30 * rain);
      const fadeQ = Math.floor(fade * 4 + 0.5) / 4;
      const slitPeriod = Math.max(4, Math.round(4.5 * S));
      const slitPhase = dy % slitPeriod === 0;
      for (let x = 0; x < W; x++) {
        const b4 = bayerAt(x, y);
        const wIdx = clamp(seg + ((seamQ > b4 && seg < 2) ? 1 : 0), 0, 2);
        const waterC = wIdx === 0 ? pal.water_far : wIdx === 1 ? pal.water_mid : pal.water_near;
        const zig = rippleRow ? Math.round(Math.sin(dy / S * 0.65 - t * 2.0 + x / S * 0.05) * (1.8 * S * (0.3 + 0.7 * dep))) : 0;
        const sx = clamp(x + zig, 0, W - 1);
        const si = (srcY * W + sx) * 3;
        const refl = [this.buf[si] * 0.78 + pal.water_mid[0] * 0.22, this.buf[si + 1] * 0.78 + pal.water_mid[1] * 0.22, this.buf[si + 2] * 0.78 + pal.water_mid[2] * 0.22];
        const slits = slitPhase && dy >= 2 * S && Math.sin(x / S * 0.07 + dy / S * 0.5 - t * 1.6) > (0.32 - 0.35 * dep);
        const useBase = (fadeQ > b4) || slits;
        this._p(x, y, useBase ? waterC : refl);
      }
    }
    // Línea de horizonte brillante
    const hl = mix(pal.water_light, pal.water_far, 0.35);
    this._rect(0, HOR - 1, W - 1, HOR - 1, pal.water_light);
    this._rect(W * 0.42, HOR - 2, W * 0.58, HOR - 2, hl);
    // Olas / rizos
    for (const rp of this.ripples) {
      const a = 0.5 + 0.5 * Math.sin(t * rp.speed + rp.phase);
      if (a < 0.35) continue;
      const col = a > 0.75 ? mix(pal.water_light, pal.ripple, 0.35) : pal.ripple;
      this._rect(rp.x + Math.sin(t * 0.4 + rp.phase) * 2, rp.y, rp.x + rp.len, rp.y, col);
    }
    // Columna de sol / luna en franjas horizontales limpias
    const src = sun || moon;
    if (src) {
      const strength = sun
        ? Math.max(0, 1 - 0.72 * cond.cloud - 0.4 * cond.rain - 0.4 * cond.fog)
        : Math.max(0, 1 - 0.75 * cond.cloud - 0.35 * cond.fog) * 0.85;
      if (strength > 0.2) {
        const colC = mix(pal.water_light, pal.water_mid, 1 - strength * 0.8);
        const colWarm = mix(pal.water_light, pal.sun_body, 0.25);
        const colSlice = sun ? colWarm : colC;
        const cxBase = src.x;
        const maxDepth = Math.round(hWater * 0.78 * (0.55 + 0.45 * strength));
        const step = Math.max(3, Math.round(3.6 * S));
        for (let dy = 4; dy < maxDepth; dy += step) {
          const rel = dy / maxDepth;
          if (Math.sin(dy * 0.9 + t * 1.4) < -0.55 + rel * 0.4) continue;
          const halfW = (4 + 15 * rel) * S * (0.75 + 0.25 * Math.sin(dy * 0.7 + t * 1.1));
          const jitter = Math.sin(dy * 0.33 + t * 1.3) * 4 * S * rel;
          const cy = HOR + dy;
          const h = Math.max(2, Math.round((1.2 + 1.8 * (1 - rel)) * S * 0.6));
          for (let ty = 0; ty < h; ty++) {
            const yy = cy + ty;
            if (yy >= WB) break;
            for (let x = Math.round(cxBase + jitter - halfW); x <= Math.round(cxBase + jitter + halfW); x++) {
              const nx = (x - (cxBase + jitter)) / Math.max(1, halfW);
              if (Math.abs(nyc(ty, h)) + nx * nx <= 1.05) this._p(x, yy, ty === 0 ? colSlice : colC);
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------- foreground
  _drawForeground() {
    const { pal, cond, t, nightW } = this.cur;
    const W = this.W, H = this.H, S = this.S;
    const dark = pal.band;
    const damp = mix(pal.water_near, dark, 0.5);
    // Banco inferior con montículos en las esquinas
    const fgTop = (x) => 392 - 30 * S * Math.exp(-(((x - 6 * S) / (26 * S)) ** 2)) - 30 * S * Math.exp(-(((x - (W - 8 * S)) / (26 * S)) ** 2)) + Math.sin(x / S * 0.45 + 0.6) * 1.2 * S;
    for (let x = 0; x < W; x++) {
      const y0 = Math.round(fgTop(x));
      this._rect(x, y0, x, H - 1, dark);
      this._rect(x, y0, x, y0 + Math.max(1, Math.round(1.4 * S)), mix(pal.tree_dark, dark, 0.3));
    }
    // Promontorio izquierdo (bulto que emerge del banco)
    for (let x = 0; x < Math.round(78 * S); x++) {
      const y1 = Math.round(fgTop(x));
      const bump = Math.round(30 * S * Math.exp(-(((x - 4 * S) / (22 * S)) ** 2)));
      const y0 = y1 - bump;
      if (bump <= 0) continue;
      this._rect(x, y0, x, y1, damp);
      this._rect(x, y0, x, y0 + Math.max(1, Math.round(1.6 * S)), mix(pal.tree_dark, dark, 0.35));
    }
    // Juncos y totoras (balanceo por viento)
    const windE = 0.45 + 1.75 * cond.wind;
    const reeds = 34;
    for (let i = 0; i < reeds; i++) {
      const side = i % 2 === 0 ? 0 : 1;
      const rx = side === 0 ? (18 + (i * 7.3) % 46) * S : W - (18 + (i * 5.9) % 48) * S;
      if (rx < 2 || rx >= W - 2) continue;
      const baseY = Math.round(fgTop(rx)) + 2;
      const hReed = (7 + ((i * 13) % 9)) * S;
      const sway = Math.sin(t * 1.55 + i * 0.7) * (1.2 * windE) * S;
      const col = i % 3 === 0 ? mix(pal.tree_dark, pal.tree_mid, 0.5) : pal.tree_dark;
      this._line(rx, baseY, rx + sway, baseY - hReed, col);
      if (i % 4 === 0) {
        const tx = Math.round(rx + sway), ty = Math.round(baseY - hReed);
        this._rect(tx - 1, ty, tx, ty + Math.round(2.2 * S), pal.house_trim);
      }
    }
    // Luciérnagas de noche
    if (nightW > 0.45 && cond.rain < 0.1 && cond.snow < 0.12 && cond.fog < 0.5) {
      for (const f of this.fireflies) {
        if (Math.sin(t * f.speed * 1.7 + f.phase) < 0.15) continue;
        const fx = Math.round(f.x * S + Math.sin(t * 0.31 * f.speed + f.phase) * 8 * S);
        const fy = Math.round(f.y + Math.cos(t * 0.43 * f.speed + f.phase * 1.7) * 5 * S);
        this._p(fx, fy, pal.house_window_lit);
        this._p(fx + 1, fy, mix(pal.house_window_lit, pal.tree_dark, 0.5));
      }
    }
  }

  // -------------------------------------------------------------- weather
  _drawFog() {
    const { pal, cond, t } = this.cur;
    const W = this.W, H = this.H, HOR = this.HOR;
    const fogC = pal.fog;
    const tone = mix(fogC, pal.sky_hor, 0.18);
    for (let y = 0; y < H * 0.82; y++) {
      const yy = y / this.S;
      const b1 = Math.exp(-(((yy - 96) / 13) ** 2)) * (0.6 + 0.26 * Math.sin(t * 0.3));
      const b2 = Math.exp(-(((yy - 146) / 12) ** 2)) * (0.52 + 0.3 * Math.sin(t * 0.24 + 2.1)) * 0.72;
      const density = clamp01((b1 + b2) * cond.fog * 0.74) * 0.8;
      if (density <= 0.01) continue;
      for (let x = 0; x < W; x++) {
        const und = 0.5 + 0.5 * Math.sin(x / this.S * 0.04 + t * 0.2 + yy * 0.05);
        const q = Math.floor(clamp01(density * (0.55 + 0.45 * und)) * 4 + 0.5) / 4;
        if (q > bayerAt(x, y)) this._p(x, y, tone);
      }
    }
  }

  _drawWeatherSky() {
    // Lluvia/nieve se dibujan al final (sobre el paisaje) en _drawWeatherParticles
  }

  _drawWeatherParticles() {
    const { pal, cond, t } = this.cur;
    const W = this.W, H = this.H, S = this.S;
    // Lluvia
    if (cond.rain > 0.01) {
      const count = Math.floor(this.rainDrops.length * Math.min(1, cond.rain * 1.15));
      const hi = mix(pal.cloud_top, [220, 236, 245], 0.35);
      const lo = mix(pal.ripple || pal.cloud_shadow, pal.sky_low, 0.28);
      const wrapW = W + 30 * S, wrapH = H + 20 * S;
      for (let i = 0; i < count; i++) {
        const d = this.rainDrops[i];
        const xh = ((d.x - t * d.speed * (d.slant + 0.1)) % wrapW + wrapW) % wrapW - 15 * S;
        const yh = ((d.y + t * d.speed) % wrapH + wrapH) % wrapH - 10 * S;
        const col = d.bright ? hi : lo;
        for (let k = 0; k < d.len; k++) {
          const px = Math.round(xh + k * (d.slant + 0.1));
          const py = Math.round(yh - k);
          if (px >= 0 && px < W && py >= 0 && py < H) this._p(px, py, k < 2 ? col : lo);
        }
      }
      // Salpicaduras en el lago
      if (cond.rain > 0.15) {
        const n = Math.floor(10 * Math.min(1, cond.rain));
        for (let i = 0; i < n; i++) {
          const ph = ((t * 0.9 + i * 0.37) % 1);
          const sx = Math.round((i * 53 + 20) % (W - 20) + 10);
          const sy = Math.round(HORIZON + 12 + ((i * 37) % (WATER_BOTTOM - HORIZON - 18)));
          const rad = 1 + Math.round(ph * 3 * S);
          const a = 1 - ph;
          const c = a > 0.4 ? mix(pal.water_light, pal.ripple, 0.3) : pal.ripple;
          this._p(sx - rad, sy, c); this._p(sx + rad, sy, c);
          if (rad > 1) { this._p(sx, sy - 1, c); this._p(sx, sy + 1, c); }
        }
      }
    }
    // Nieve
    if (cond.snow > 0.01) {
      const count = Math.floor(this.snowFlakes.length * Math.min(1, cond.snow * 1.25));
      const hi = [248, 252, 255];
      const lo = mix(pal.cloud_top, hi, 0.3);
      for (let i = 0; i < count; i++) {
        const f = this.snowFlakes[i];
        const yi = Math.round(((f.y + t * f.speed) % (H + 8) + (H + 8)) % (H + 8) - 4);
        const xi = Math.round((((f.x + Math.sin(t * f.freq + f.phase) * f.sway + t * f.drift) % W) + W) % W);
        if (f.big) {
          this._p(xi, yi, hi);
          this._p(xi + 1, yi, lo); this._p(xi - 1, yi, lo); this._p(xi, yi + 1, lo);
        } else this._p(xi, yi, lo);
      }
    }
    // Relámpago (tormenta): flash determinista
    if (cond.thunder) {
      const slot = Math.floor(t / 1.35);
      const r = rand01(slot * 7919 + 13);
      const local = t - slot * 1.35;
      if (r < 0.55 && local < 0.16) {
        const k = 1 - local / 0.16;
        const boltX = Math.round(W * (0.2 + rand01(slot * 31) * 0.6));
        let bx = boltX, by = 10;
        while (by < HORIZON - 30) {
          const ny = by + Math.round(8 + rand01(slot + by) * 10);
          const nx = bx + Math.round((rand01(slot * 3 + by) - 0.5) * 28);
          this._line(bx, by, nx, ny, [255, 252, 235]);
          // resplandor
          for (let d = 1; d <= 2; d++) { this._p(nx + d, ny, [220, 228, 240]); this._p(nx - d, ny, [200, 214, 232]); }
          bx = nx; by = ny;
        }
        // iluminar cielo brevemente
        const addC = [46 * k, 54 * k, 68 * k];
        const lim = Math.round(HORIZON * 0.7);
        for (let y = 0; y < lim; y++) {
          for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 3;
            this.buf[o] = Math.min(255, this.buf[o] + addC[0]);
            this.buf[o + 1] = Math.min(255, this.buf[o + 1] + addC[1]);
            this.buf[o + 2] = Math.min(255, this.buf[o + 2] + addC[2]);
          }
        }
      }
    }
  }

  // ------------------------------------------------------- eventos ambientales
  _drawAmbient() {
    const { pal, cond, sun, nightW, t, now } = this.cur;
    const W = this.W, HOR = this.HOR, H = this.H, S = this.S;
    const seg = Math.floor(t / 7.0);
    const local = (t % 7.0) / 7.0;

    // Estrellas fugaces de noche despejada
    if (nightW > 0.45 && cond.cloud < 0.5 && cond.rain < 0.05) {
      const r = rand01(seg * 977 + 5);
      if (r < 0.55 && local < 0.18) {
        const p = local / 0.18;
        const x0 = 30 + rand01(seg * 131) * (W * 0.6), y0 = 20 + rand01(seg * 71) * 60;
        const dx = 26 + (rand01(seg * 53)) * 24, dy = 10 + rand01(seg * 37) * 10;
        const cx = x0 + dx * p, cy = y0 + dy * p;
        const bright = [255, 250, 232];
        for (let k = 1; k <= 9; k++) {
          const q = Math.max(0, p - k * 0.012);
          const xx = Math.round(x0 + dx * q), yy = Math.round(y0 + dy * q);
          if (yy < HOR - 4) this._p(xx, yy, k < 4 ? bright : mix(bright, pal.sky_mid, k / 9));
        }
        this._p(Math.round(cx), Math.round(cy), bright);
      }
    }

    // Arcoíris con chubasco pasajero (solo si la lluvia es probable)
    if (sun && cond.precipProb >= 0.6 && sun.elev >= 0.1 && sun.elev <= 0.72 &&
        cond.cloud >= 0.18 && cond.cloud <= 0.82 && cond.rain < 0.05 && cond.fog < 0.28) {
      const rb = Math.max(0, Math.sin(t * 0.045 + 1.2)); // 0..1 lento
      if (rb > 0.15) {
        const cx = W * 0.5, cy = HOR + 26 * S, rOut = 80 * S, bw = 1.8 * S;
        const colors = [[255, 102, 92], [255, 166, 88], [255, 226, 118], [126, 214, 138], [98, 202, 236], [104, 148, 242], [168, 118, 224]];
        for (let y = Math.max(0, Math.floor(cy - rOut - 4)); y < HOR - 2; y++) {
          for (let x = 0; x < W; x++) {
            const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
            const band = Math.floor((rOut - dist) / bw);
            if (band < 0 || band >= 7) continue;
            if (rb * 0.62 > bayerAt(x, y) * 0.9 + 0.05) this._p(x, y, mix(this.cur.pal.sky_mid, colors[band], 0.62));
          }
        }
      }
    }

    // Fuegos artificiales (24/25/31 dic, 1 ene; noche)
    const pp = pseudoParts(now);
    const isFireworkDate = (pp.month === 12 && (pp.day === 24 || pp.day === 25 || pp.day === 31)) || (pp.month === 1 && pp.day === 1);
    const mod = pp.hour * 60 + pp.minute;
    if (isFireworkDate && nightW > 0.45 && cond.rain < 0.45 && cond.cloud < 0.92 && (mod >= 19 * 60 || mod <= 60)) {
      const FW_COLORS = [[255, 214, 120], [255, 120, 108], [124, 224, 208], [255, 150, 198], [180, 160, 255]];
      for (let s = 0; s < 3; s++) {
        const period = 4.8 + s * 2.3;
        const slot = Math.floor((t + s * 2.1) / period);
        const lt = ((t + s * 2.1) % period) / 1.55;
        if (lt >= 1) continue;
        if (rand01(slot * 101 + s * 17) < 0.25) continue;
        const cx = W * (0.22 + rand01(slot * 57 + s) * 0.56);
        const cy = 36 + rand01(slot * 91 + s * 3) * 70;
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
  }
}

// Ruido posicional determinista para el sombreado de copas
function r01(a, x, y, bx, by) {
  const s = Math.sin(a * 12.9898 + x * 78.233 + y * 37.719 + bx * 3.1 + by * 7.7) * 43758.5453;
  return s - Math.floor(s);
}

// Helper circunflejo para la columna de reflejo
function nyc(ty, h) {
  return (ty + 0.5 - h / 2) / Math.max(1, h / 2);
}

