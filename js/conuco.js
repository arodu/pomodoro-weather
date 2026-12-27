// Pure conuco logic (no DOM): seasonal + daily crop pools, multi-day growth
// and harvest state. The scene draws the crops; app.js persists this state.

export const CROP_IDS = ["maiz", "auyama", "caraota", "aji", "yuca", "platano", "name", "girasol"];
export const MAX_STAGE = 4; // 0 bare soil, 1 sprouts, 2 young, 3 grown, 4 ripe

// Bimonthly pools; within a month the crop rotates day by day so consecutive
// days plant different crops. Every crop shows up at some point of the year.
export const CROP_POOLS = [
  ["aji", "yuca", "girasol"],     // Jan
  ["aji", "yuca", "girasol"],     // Feb
  ["yuca", "girasol", "name"],    // Mar
  ["yuca", "girasol", "name"],    // Apr
  ["maiz", "platano", "name"],    // May
  ["maiz", "platano", "name"],    // Jun
  ["maiz", "auyama", "platano"],  // Jul
  ["maiz", "auyama", "platano"],  // Aug
  ["auyama", "caraota", "name"],  // Sep
  ["auyama", "caraota", "name"],  // Oct
  ["caraota", "aji", "girasol"],  // Nov
  ["caraota", "aji", "girasol"],  // Dec
];

const clampMonth = (m) => Math.max(1, Math.min(12, Math.round(Number(m) || 1)));

export function cropPoolForMonth(month) {
  return CROP_POOLS[clampMonth(month) - 1].slice();
}

// Deterministic crop for a calendar day: absolute day number picks the pool
// slot, so tomorrow always rotates to the next crop. `avoid` skips the crop
// just harvested (new cycle).
export function cropForDay(year, month, day, avoid = null) {
  const m = clampMonth(month);
  const pool = CROP_POOLS[m - 1];
  const ms = Date.UTC(Math.round(Number(year) || 2026), m - 1, Math.max(1, Math.round(Number(day) || 1)));
  const dayNum = Math.floor(ms / 86400000);
  let idx = ((dayNum % pool.length) + pool.length) % pool.length;
  if (avoid && pool[idx] === avoid) idx = (idx + 1) % pool.length;
  return pool[idx];
}

export function emptyGarden() {
  return { crop: null, stage: 0, plantedDay: null, lastGrowDay: null, lastCrop: null };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeGardenState(input) {
  const lastCrop = input && CROP_IDS.includes(input.lastCrop) ? input.lastCrop : null;
  if (!input || typeof input !== "object") return emptyGarden();
  const stageRaw = Math.round(Number(input.stage) || 0);
  const stage = Math.max(0, Math.min(MAX_STAGE, stageRaw));
  const crop = CROP_IDS.includes(input.crop) ? input.crop : null;
  if (stage <= 0 || !crop) return { ...emptyGarden(), lastCrop };
  const plantedDay = typeof input.plantedDay === "string" && DAY_RE.test(input.plantedDay) ? input.plantedDay : null;
  const lastGrowDay = typeof input.lastGrowDay === "string" && DAY_RE.test(input.lastGrowDay) ? input.lastGrowDay : null;
  if (!plantedDay && !lastGrowDay) {
    // A crop without a valid day anchor cannot be tracked: start clean.
    return { ...emptyGarden(), lastCrop };
  }
  return {
    crop,
    stage,
    plantedDay: plantedDay || lastGrowDay,
    lastGrowDay: lastGrowDay || plantedDay,
    lastCrop,
  };
}

// Applies the outcome of a finished work session to the garden:
//  - "conuco": sow (stage 0 -> 1, crop chosen for that day) or tend the crop
//    (+1 stage per calendar day with a conuco session, never more than once
//    per day; stage 4 is ripe).
//  - "harvest": clears a ripe crop (remembers the harvested crop so the next
//    sowing picks a different one).
//  - anything else (boat, pier, shelter, null): unchanged.
export function gardenAfterWork(garden, { activity, dateKey, year, month, day }) {
  const g = sanitizeGardenState(garden);
  if (activity === "harvest") {
    if (g.stage >= MAX_STAGE) return { ...emptyGarden(), lastCrop: g.crop };
    return g;
  }
  if (activity !== "conuco") return g;
  if (g.stage <= 0) {
    const crop = cropForDay(year, month, day, g.lastCrop);
    return { crop, stage: 1, plantedDay: dateKey, lastGrowDay: dateKey, lastCrop: g.lastCrop };
  }
  if (g.stage >= MAX_STAGE) return g;
  if (g.lastGrowDay === dateKey) return g;
  return { ...g, stage: g.stage + 1, lastGrowDay: dateKey };
}
