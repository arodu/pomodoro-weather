// Smoke tests for the pure modules (Node >= 20): npm test
import assert from "node:assert/strict";
import {
  defaultConfig, sanitizeConfig, loadConfig, saveConfig, CONFIG_KEY, DEFAULT_LOCATION,
  GARDEN_KEY, sanitizeGarden, loadGarden, saveGarden,
} from "../js/config.js";
import {
  describeWeather, weatherConditions, effectiveCode, skyCodeForCloud, precipRateLevel,
  cloudForCode, fallbackState, fetchForecast,
  geocodeCity, reverseGeocode, buildRenderContext, haversineKm, shouldRelocate,
  parseCityIso, pseudoParts, cityNowPseudo, formatCityTime, formatCityDate,
  saveWeatherCache, loadWeatherCache,
} from "../js/weather.js";
import { PomodoroTimer } from "../js/pomodoro.js";
import {
  CROP_IDS, MAX_STAGE, CROP_POOLS, cropPoolForMonth, cropForDay,
  emptyGarden, sanitizeGardenState, gardenAfterWork,
} from "../js/conuco.js";
import { buildPalettes, blendPal, PALETTE_NAMES, PALETTE_KEYS, BASE_PALETTES_HEX } from "../js/palettes.js";
import {
  moonPhaseFraction, sceneCanvasSize, layoutModeFor,
  lakeWeatherOk, pomodoroActivity, pomodoroSpot,
} from "../js/scene.js";
import {
  SUPPORTED_LANGS, STRINGS, detectBrowserLanguage, resolveLanguage, translate, makeTranslator,
} from "../js/i18n.js";

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("  ok -", name);
}
async function testAsync(name, fn) {
  await fn();
  passed++;
  console.log("  ok -", name);
}

console.log("config");
test("defaults and sanitizing", () => {
  const d = defaultConfig();
  assert.equal(d.location, null);
  assert.equal(d.times.work, 25);
  const s = sanitizeConfig({
    times: { work: -5, break: 999, longBreak: "abc" },
    longBreakInterval: 0,
    colors: { Work: "#ABCDEF", Break: "red" },
    location: { name: "X", latitude: 200, longitude: 0 },
    followLocation: false,
  });
  assert.equal(s.times.work, 1);
  assert.equal(s.times.break, 90);
  assert.equal(s.times.longBreak, 15);
  assert.equal(s.longBreakInterval, 1);
  assert.equal(s.colors.Work, "#abcdef");
  assert.equal(s.colors.Break, "#77dd77");
  assert.equal(s.location, null);
  assert.equal(s.followLocation, false);
  assert.equal(s.display.hour12, false);
  assert.equal(sanitizeConfig({ display: { hour12: true } }).display.hour12, true);
});
test("empty numeric fields use the default value (not the minimum)", () => {
  const s = sanitizeConfig({
    times: { work: "", break: null, longBreak: "   " },
    travelThresholdKm: "",
    longBreakInterval: "",
    weather: { refreshMinutes: "" },
    sounds: { volume: "" },
  });
  assert.equal(s.times.work, 25);
  assert.equal(s.times.break, 5);
  assert.equal(s.times.longBreak, 15);
  assert.equal(s.travelThresholdKm, 25);
  assert.equal(s.longBreakInterval, 4);
  assert.equal(s.weather.refreshMinutes, 10);
  assert.equal(s.sounds.volume, 0.7);
});
test("language setting: default auto, accepts auto/en/es only", () => {
  assert.equal(defaultConfig().language, "auto");
  assert.equal(sanitizeConfig({}).language, "auto");
  assert.equal(sanitizeConfig({ language: "es" }).language, "es");
  assert.equal(sanitizeConfig({ language: "en" }).language, "en");
  assert.equal(sanitizeConfig({ language: "fr" }).language, "auto");
  assert.equal(sanitizeConfig({ language: "auto" }).language, "auto");
});
test("localStorage load/save", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const cfg = sanitizeConfig({ ...defaultConfig(), location: { ...DEFAULT_LOCATION, source: "gps" }, times: { work: 50, break: 10, longBreak: 20 } });
  saveConfig(cfg, storage);
  assert.ok(mem.has(CONFIG_KEY));
  const loaded = loadConfig(storage);
  assert.equal(loaded.times.work, 50);
  assert.equal(loaded.location.source, "gps");
});

console.log("weather / WMO");
test("day/night descriptions", () => {
  assert.equal(describeWeather(0, true, 12), "Clear");
  assert.equal(describeWeather(0, false, 23), "Clear night");
  assert.equal(describeWeather(1, false, 23), "Mainly clear night");
  assert.equal(describeWeather(2, true, 12), "Partly cloudy");
  assert.equal(describeWeather(3, true, 12), "Overcast");
  assert.equal(describeWeather(45, true, 6), "Morning mist");
  assert.equal(describeWeather(45, true, 18), "Fog");
  assert.equal(describeWeather(63, true, 12), "Rain");
  assert.equal(describeWeather(95, true, 12), "Thunderstorm");
  assert.equal(describeWeather(null, true, 12), "No data");
});
test("Spanish descriptions and dates", () => {
  assert.equal(describeWeather(0, true, 12, "es"), "Despejado");
  assert.equal(describeWeather(0, false, 23, "es"), "Noche despejada");
  assert.equal(describeWeather(1, false, 23, "es"), "Noche clara");
  assert.equal(describeWeather(3, true, 12, "es"), "Nublado");
  assert.equal(describeWeather(45, true, 6, "es"), "Bruma matinal");
  assert.equal(describeWeather(45, true, 18, "es"), "Niebla");
  assert.equal(describeWeather(63, true, 12, "es"), "Lluvia");
  assert.equal(describeWeather(95, true, 12, "es"), "Tormenta");
  assert.equal(describeWeather(null, true, 12, "es"), "Sin datos");
  assert.equal(describeWeather(0, true, 12), "Clear"); // default English
  assert.equal(formatCityDate(parseCityIso("2026-12-25T18:16"), "es"), "vie 25 dic");
});
test("condition mapping", () => {
  const c = weatherConditions(63, 92, 55);
  assert.equal(c.rain, 0.78);
  assert.equal(c.cloud, 0.92);
  assert.equal(c.wind, 1);
  assert.equal(c.thunder, false);
  assert.equal(weatherConditions(95, 100, 0).thunder, true);
  assert.equal(weatherConditions(73, 90, 0).snow, 0.72);
  assert.equal(weatherConditions(45, 60, 0).fog, 1);
  // Cloud cover is the real cloud_cover value (no forced minimums by code);
  // cloudForCode is only the fallback when cloud cover is missing.
  assert.ok(Math.abs(weatherConditions(51, 40, 0).cloud - 0.40) < 1e-9);
  assert.ok(Math.abs(weatherConditions(51, 90, 0).cloud - 0.90) < 1e-9);
  assert.ok(Math.abs(weatherConditions(1, 14, 12).cloud - 0.14) < 1e-9);
  assert.equal(weatherConditions(1, 14, 12).rain, 0);
  assert.equal(weatherConditions(3, null, 0).cloud, 0.95);
  // Measured precipitation rate drives the visual rain/snow intensity.
  assert.equal(precipRateLevel(0), 0);
  assert.equal(precipRateLevel(0.2), 0.32);
  assert.equal(precipRateLevel(1.2), 0.55);
  assert.equal(precipRateLevel(5), 0.78);
  assert.equal(precipRateLevel(12), 1.0);
  assert.equal(weatherConditions(61, 80, 0, 1.5).rain, 0.55);
  assert.equal(weatherConditions(63, 80, 0, 0.5).rain, 0.32);
  assert.equal(weatherConditions(63, 80, 0, 12).rain, 1.0);
  assert.equal(weatherConditions(73, 90, 0, 5).snow, 0.78);
  assert.equal(weatherConditions(45, 60, 0, 0).fog, 1);
  assert.equal(cloudForCode(0), 5);
  assert.equal(cloudForCode(2), 55);
  assert.equal(cloudForCode(3), 95);
});
test("effective code matches cloud cover, precipitation rate and temperature", () => {
  assert.equal(skyCodeForCloud(0), 0);
  assert.equal(skyCodeForCloud(12), 0);
  assert.equal(skyCodeForCloud(13), 1);
  assert.equal(skyCodeForCloud(37), 1);
  assert.equal(skyCodeForCloud(38), 2);
  assert.equal(skyCodeForCloud(74), 2);
  assert.equal(skyCodeForCloud(75), 3);
  // Trace drizzle -> sky code from the real cloud cover (real case 2026-12-27).
  assert.equal(effectiveCode(51, 0.03, 14, 15), 1);
  assert.equal(effectiveCode(51, 0.03, 5, 15), 0);
  assert.equal(effectiveCode(51, 0.03, 50, 15), 2);
  assert.equal(effectiveCode(51, 0.03, 90, 15), 51); // overcast drizzle is kept
  assert.equal(effectiveCode(51, 0.5, 14, 15), 51);  // 2 mm/h: real drizzle stays
  assert.equal(effectiveCode(53, 0.2, 10, 60), 0);   // 0.2 mm/h trace
  assert.equal(effectiveCode(53, 0.5, 10, 60), 53);  // 0.5 mm/h drizzle stays
  assert.equal(effectiveCode(61, 0.04, 30, 15), 1);
  // Sky codes 0..3 always follow the real cloud bands.
  assert.equal(effectiveCode(0, 0, 16, 15), 1);
  assert.equal(effectiveCode(1, 0, 47, 15), 2);
  assert.equal(effectiveCode(2, 0, 78, 15), 3);
  assert.equal(effectiveCode(3, 0, 60, 15), 2);
  assert.equal(effectiveCode(0, 0, 0, 15), 0);
  assert.equal(effectiveCode(3, 0, 95, 15), 3);
  // Practically dry: any precipitation code becomes the sky code.
  assert.equal(effectiveCode(63, 0, 10, 15), 0);
  assert.equal(effectiveCode(63, 0.5, 10, 15), 63);  // 2 mm/h: real rain stays
  assert.equal(effectiveCode(95, 0, 90, 15), 3);
  assert.equal(effectiveCode(95, 0.5, 90, 15), 95);
  assert.equal(effectiveCode(81, 0, 90, 15), 3);
  assert.equal(effectiveCode(71, 0, 90, 15), 3);
  // Freezing / snow codes under warm surface temperatures become liquid.
  assert.equal(effectiveCode(73, 0.5, 90, 15, 32), 63);
  assert.equal(effectiveCode(75, 0.5, 90, 15, 32), 65);
  assert.equal(effectiveCode(71, 0.5, 90, 15, 32), 61);
  assert.equal(effectiveCode(56, 0.5, 90, 15, 32), 51);
  assert.equal(effectiveCode(66, 0.5, 90, 15, 32), 61);
  assert.equal(effectiveCode(56, 0.0, 90, 15, 32), 3);
  assert.equal(effectiveCode(73, 0.5, 90, 15, -2), 73);
  assert.equal(effectiveCode(56, 0.5, 90, 15, 2), 56);
  // Fog and unknown codes are untouched.
  assert.equal(effectiveCode(45, 0, 60, 15), 45);
  assert.equal(effectiveCode(null, 0, 0, 15), null);
});
test("city dates and times", () => {
  const ms = parseCityIso("2026-12-25T18:16");
  const p = pseudoParts(ms);
  assert.equal(p.hour, 18);
  assert.equal(p.minute, 16);
  assert.equal(formatCityTime(ms, { hour12: false }), "18:16");
  assert.equal(formatCityTime(ms, { hour12: true }), "6:16 pm");
  assert.equal(formatCityDate(ms), "Fri 25 Dec");
});
test("offline fallback uses the city offset", () => {
  const st = fallbackState(DEFAULT_LOCATION, -14400, "America/Caracas");
  assert.equal(st.utcOffsetSeconds, -14400);
  assert.equal(st.fetchedOk, false);
  const nowP = cityNowPseudo(st, Date.now());
  const live = Date.now();
  assert.ok(Math.abs((nowP - live) / 3600000 + 4) < 0.01);
  const ctx = buildRenderContext(st, null, Date.now());
  assert.equal(ctx.text, "Offline");
  const ctxEs = buildRenderContext(st, null, Date.now(), "es");
  assert.equal(ctxEs.text, "Sin conexión");
});

console.log("render context");
test("preview interpolates temperature and uses the hourly cloud cover", () => {
  const sunrise = Date.UTC(2026, 11, 25, 6, 43);
  const sunset = Date.UTC(2026, 11, 25, 18, 16);
  const st = {
    city: "San Juan de los Morros", utcOffsetSeconds: -14400, temp: 34, code: 0, cloudCover: 10,
    windSpeed: 8, fetchedOk: true, error: null, sunrise, sunset,
    nextSunrise: sunrise + 86400000, nextSunset: sunset + 86400000,
    hourlyTemps: new Array(24).fill(20).map((_, h) => 20 + h * 0.5),
    hourlyCodes: new Array(24).fill(0).map((_, h) => (h === 17 ? 3 : 2)),
    hourlyCloud: new Array(24).fill(40).map((_, h) => (h === 17 ? 95 : 40)),
    hourlyPrecipProb: new Array(24).fill(10).map((_, h) => (h === 17 ? 80 : 10)),
    hourlyPrecip: new Array(24).fill(0).map((_, h) => (h === 17 ? 5 : 0)),
    hourlyWind: new Array(24).fill(8).map((_, h) => h * 2),
    nextDayTemp: 18,
  };
  const preview = Date.UTC(2026, 11, 25, 17, 30);
  const ctx = buildRenderContext(st, preview, 0);
  assert.equal(ctx.code, 3);
  assert.equal(ctx.cloudPct, 95);
  assert.equal(ctx.cond.cloud, 0.95);
  assert.equal(ctx.cond.precipProb, 0.8);
  assert.equal(ctx.windKmh, 34);
  assert.ok(Math.abs(ctx.temp - 28.75) < 1e-6);
  assert.equal(ctx.text, "Overcast");
  assert.equal(ctx.isPreview, true);
  // Without hourly cloud cover (legacy state) it falls back to cloudForCode.
  const legacy = { ...st, hourlyCloud: null };
  const ctxLegacy = buildRenderContext(legacy, preview, 0);
  assert.equal(ctxLegacy.cond.cloud, 0.95);
  // 23:30 interpolates between today 23:00 and tomorrow 00:00 (nextDayTemp),
  // not today's 00:00.
  const pv23 = buildRenderContext(st, Date.UTC(2026, 11, 25, 23, 30), 0);
  assert.ok(Math.abs(pv23.temp - (31.5 + 18) / 2) < 1e-6);
  const noNext = { ...st, nextDayTemp: null };
  const pv23b = buildRenderContext(noNext, Date.UTC(2026, 11, 25, 23, 30), 0);
  assert.equal(pv23b.temp, 31.5);
});

console.log("i18n");
test("language resolution: browser first, English fallback", () => {
  assert.deepEqual(SUPPORTED_LANGS, ["en", "es"]);
  assert.equal(detectBrowserLanguage(["fr-FR", "es-MX", "en-US"]), "es");
  assert.equal(detectBrowserLanguage(["pt-BR", "en-GB"]), "en");
  assert.equal(detectBrowserLanguage(["fr", "de"]), "en");
  assert.equal(detectBrowserLanguage([]), "en");
  assert.equal(detectBrowserLanguage("es-AR"), "es");
  assert.equal(resolveLanguage("auto", ["es-ES", "en"]), "es");
  assert.equal(resolveLanguage("auto", ["fr-FR"]), "en");
  assert.equal(resolveLanguage("en", ["es-ES"]), "en");
  assert.equal(resolveLanguage("es", ["en-US"]), "es");
  assert.equal(resolveLanguage(undefined, ["es-ES"]), "es");
});
test("translations: placeholders, fallback and complete tables", () => {
  assert.equal(translate("es", "location.updated", { name: "Caracas" }), "Ubicación actualizada: Caracas");
  assert.equal(translate("en", "timeline.preview", { time: "17:40" }), "Preview · 17:40");
  assert.equal(translate("en", "missing.key"), "missing.key");
  assert.equal(makeTranslator("fr")("settings.saved"), "Settings saved"); // unknown lang -> English
  const esKeys = Object.keys(STRINGS.es);
  const enKeys = Object.keys(STRINGS.en);
  for (const k of enKeys) assert.ok(k in STRINGS.es, `missing es key ${k}`);
  for (const k of esKeys) assert.ok(k in STRINGS.en, `missing en key ${k}`);
  assert.equal(esKeys.length, enKeys.length);
});
test("sceneCanvasSize: portrait vs landscape/wide", () => {
  // Portrait renders 1:1 CSS pixels (crisp uniform grid, more detail).
  assert.deepEqual(sceneCanvasSize(390 / 844, 844), { width: 390, height: 844, mode: "portrait" });
  assert.deepEqual(sceneCanvasSize(360 / 640, 640), { width: 360, height: 640, mode: "portrait" });
  assert.deepEqual(sceneCanvasSize(460 / 1000, 1000), { width: 460, height: 1000, mode: "portrait" });
  // Wide picks an integer CSS upscale factor (2x 720p, 3x 1080p).
  assert.deepEqual(sceneCanvasSize(1280 / 720, 720), { width: 640, height: 360, mode: "wide" });
  assert.deepEqual(sceneCanvasSize(800 / 480, 480), { width: 400, height: 240, mode: "wide" });
  assert.deepEqual(sceneCanvasSize(1920 / 1080, 1080), { width: 640, height: 360, mode: "wide" });
  assert.deepEqual(sceneCanvasSize(1200 / 630, 630), { width: 600, height: 315, mode: "wide" });
  assert.deepEqual(sceneCanvasSize(844 / 390, 390), { width: 422, height: 195, mode: "wide" });
  assert.deepEqual(sceneCanvasSize(2560 / 1440, 1440), { width: 640, height: 360, mode: "wide" });
});
test("sceneCanvasSize: desktop widget (1:1) and mini (2x canvas)", () => {
  assert.deepEqual(sceneCanvasSize(1, 340, "widget"), { width: 340, height: 340, mode: "widget" });
  assert.deepEqual(sceneCanvasSize(420 / 420, 420, "widget"), { width: 420, height: 420, mode: "widget" });
  assert.deepEqual(sceneCanvasSize(420 / 520, 520, "widget"), { width: 420, height: 520, mode: "widget" });
  assert.deepEqual(sceneCanvasSize(1, 120, "widget"), { width: 240, height: 240, mode: "widget" });
  assert.deepEqual(sceneCanvasSize(1, 180, "widget"), { width: 240, height: 240, mode: "widget" });
});
test("layoutModeFor: browser vs desktop host", () => {
  assert.equal(layoutModeFor(390, 844, false), "portrait");
  assert.equal(layoutModeFor(1280, 720, false), "wide");
  assert.equal(layoutModeFor(800, 480, false), "wide");
  assert.equal(layoutModeFor(340, 340, true), "widget");
  assert.equal(layoutModeFor(420, 420, true), "widget");
  assert.equal(layoutModeFor(300, 500, true), "portrait");
  assert.equal(layoutModeFor(120, 120, true), "mini");
  assert.equal(layoutModeFor(180, 160, true), "mini");
  assert.equal(layoutModeFor(1280, 720, true), "wide");
  assert.equal(layoutModeFor(390, 844, true), "portrait");
  // browser/PWA small windows also get widget/mini (installed desktop PWA)
  assert.equal(layoutModeFor(100, 100, false), "mini");
  assert.equal(layoutModeFor(160, 120, false), "mini");
  assert.equal(layoutModeFor(340, 340, false), "widget");
  assert.equal(layoutModeFor(420, 420, false), "widget");
  assert.equal(layoutModeFor(600, 600, false), "widget");
  assert.equal(layoutModeFor(100, 100, true), "mini");
  assert.equal(layoutModeFor(900, 900, false), "wide");
  assert.equal(layoutModeFor(768, 1024, false), "portrait");
  assert.equal(layoutModeFor(844, 390, false), "wide");
});

console.log("distance / travel");
test("haversine and relocation", () => {
  assert.ok(haversineKm(9.9115, -67.3583, 9.9115, -67.3583) < 0.001);
  const caracas = { latitude: 10.4806, longitude: -66.9036 };
  const d = haversineKm(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, caracas.latitude, caracas.longitude);
  assert.ok(d > 60 && d < 90);
  assert.equal(shouldRelocate(DEFAULT_LOCATION, caracas, 25), true);
  assert.equal(shouldRelocate(DEFAULT_LOCATION, { latitude: 9.92, longitude: -67.36 }, 25), false);
});

console.log("pomodoro");
test("work -> break -> work cycle and long break", () => {
  const p = new PomodoroTimer({ times: { work: 25, break: 5, longBreak: 15 }, longBreakInterval: 2, autoStartBreak: true, autoStartWork: false });
  const t0 = 1_000_000_000;
  p.toggle(t0);
  assert.equal(p.running, true);
  assert.equal(p.accentKey, "Work");
  assert.equal(p.timeTextAt(t0), "25:00");
  // work 1 ends -> break starts automatically
  let ev = p.tick(t0 + 25 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "break");
  assert.equal(p.running, true);
  // break ends -> idle in work mode
  ev = p.tick(t0 + 30 * 60 * 1000);
  assert.equal(ev.kind, "break_finished");
  assert.equal(p.active, false);
  assert.equal(p.mode, "work");
  // second work -> long break
  p.toggle(t0 + 31 * 60 * 1000);
  ev = p.tick(t0 + 56 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "longBreak");
  assert.equal(p.duration, 15 * 60);
});
test("a late tick keeps the next phase schedule", () => {
  const p = new PomodoroTimer({ times: { work: 25, break: 5, longBreak: 15 }, longBreakInterval: 2, autoStartBreak: true, autoStartWork: true });
  const t0 = 3_000_000_000;
  p.start(t0);
  // The tick arrives 3 min late (background tab): the break already started 3 min ago.
  const ev = p.tick(t0 + 28 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "break");
  assert.ok(Math.abs(p.remainingAt(t0 + 28 * 60 * 1000) - 120) < 1e-6);
  assert.ok(Math.abs(p.deadline - (t0 / 1000 + 30 * 60)) < 1e-6);
  // At exactly 30 min the break ends and work starts with a chained deadline.
  const ev2 = p.tick(t0 + 30 * 60 * 1000);
  assert.equal(ev2.kind, "break_finished");
  assert.equal(p.mode, "work");
  assert.ok(Math.abs(p.deadline - (t0 / 1000 + 55 * 60)) < 1e-6);
});
test("pause/resume keeps duration and progress", () => {
  const p = new PomodoroTimer({ times: { work: 10, break: 5, longBreak: 15 } });
  const t0 = 2_000_000_000;
  p.start(t0);
  p.tick(t0 + 60000); // 1 min
  p.pause(t0 + 60000);
  assert.equal(p.paused, true);
  assert.equal(p.accentKey, "Paused");
  assert.ok(Math.abs(p.progressAt(t0 + 999999) - 0.1) < 1e-6);
  assert.ok(Math.abs(p.remainingAt(t0 + 999999) - 540) < 1e-3);
  p.toggle(t0 + 70000);
  assert.equal(p.running, true);
  assert.equal(p.duration, 600);
  p.tick(t0 + 70000 + 540000);
  assert.equal(p.mode, "break");
  p.reset();
  assert.equal(p.active, false);
  assert.equal(p.completedWork, 0);
});

console.log("palettes");
test("complete palettes and no mutation of the base ones", () => {
  const pals = buildPalettes();
  for (const name of PALETTE_NAMES) {
    for (const k of PALETTE_KEYS) assert.ok(Array.isArray(pals[name][k]) && pals[name][k].length === 3, `${name}.${k}`);
  }
  assert.equal(PALETTE_NAMES.length, 6);
  assert.ok(Object.keys(BASE_PALETTES_HEX.day).includes("sky_top"));
  const before = JSON.stringify(pals.night.sky_mid);
  const nightCopy = blendPal(pals.dusk, pals.night, 1);
  nightCopy.sky_mid[0] = -999;
  assert.equal(JSON.stringify(pals.night.sky_mid), before);
  const same = blendPal(pals.day, pals.day, 0);
  same.sky_top[0] = 0;
  assert.notEqual(pals.day.sky_top[0], 0);
});
test("moon phase in range", () => {
  const f = moonPhaseFraction(Date.UTC(2026, 11, 25, 21, 0));
  assert.ok(f >= 0 && f < 1);
});

console.log("pomodoro scene activities");
test("sceneActivities setting default and sanitizing", () => {
  assert.equal(defaultConfig().sceneActivities, true);
  assert.equal(sanitizeConfig({}).sceneActivities, true);
  assert.equal(sanitizeConfig({ sceneActivities: "yes" }).sceneActivities, true);
  assert.equal(sanitizeConfig({ sceneActivities: false }).sceneActivities, false);
});
test("persistent conuco storage", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.deepEqual(loadGarden(storage), emptyGarden());
  const saved = saveGarden({ crop: "maiz", stage: 2, plantedDay: "2026-05-10", lastGrowDay: "2026-05-11", lastCrop: "aji" }, storage);
  assert.ok(mem.has(GARDEN_KEY));
  assert.deepEqual(loadGarden(storage), saved);
  assert.deepEqual(saved, { crop: "maiz", stage: 2, plantedDay: "2026-05-10", lastGrowDay: "2026-05-11", lastCrop: "aji" });
  // Legacy { sessions } states and invalid values reset to an empty garden.
  assert.deepEqual(sanitizeGarden({ sessions: 3 }), emptyGarden());
  assert.deepEqual(sanitizeGarden(null), emptyGarden());
  assert.deepEqual(sanitizeGarden({ crop: "maiz", stage: 9, plantedDay: "2026-05-10", lastGrowDay: "2026-05-10" }).stage, MAX_STAGE);
  assert.deepEqual(sanitizeGarden({ crop: "unknown", stage: 2, plantedDay: "2026-05-10" }), emptyGarden());
  // A crop without a valid day anchor cannot be tracked.
  assert.deepEqual(sanitizeGarden({ crop: "maiz", stage: 2 }), emptyGarden());
  assert.equal(sanitizeGarden({ crop: "maiz", stage: 2, plantedDay: "2026-05-10" }).lastGrowDay, "2026-05-10");
});
test("lake weather guard: no boat in storms, heavy rain, snow or fog", () => {
  const c = (o) => ({ rain: 0, snow: 0, fog: 0, thunder: false, ...o });
  assert.equal(lakeWeatherOk(c({})), true);
  assert.equal(lakeWeatherOk(c({ rain: 0.32 })), true);   // drizzle
  assert.equal(lakeWeatherOk(c({ rain: 0.55 })), true);   // light rain
  assert.equal(lakeWeatherOk(c({ rain: 0.78 })), false);  // moderate/heavy rain
  assert.equal(lakeWeatherOk(c({ rain: 0.2, thunder: true })), false);
  assert.equal(lakeWeatherOk(c({ snow: 0.45 })), false);
  assert.equal(lakeWeatherOk(c({ fog: 1 })), false);
  assert.equal(lakeWeatherOk(null), false);
});
test("pomodoro activity: boat/pier/conuco rotation, harvest priority, shelter and rest", () => {
  const dry = { rain: 0, snow: 0, fog: 0, thunder: false };
  const storm = { rain: 0.8, snow: 0, fog: 0, thunder: true };
  const base = {
    enabled: true, active: true, mode: "work", completedWork: 0, stage: 0, crop: null,
    paused: false, running: true, progress: 0.5, duration: 1500,
  };
  assert.equal(pomodoroActivity(null, dry), null);
  assert.equal(pomodoroActivity({ ...base, enabled: false }, dry), null);
  assert.equal(pomodoroActivity({ ...base, active: false }, dry), null);
  // Work rotation: boat -> pier -> conuco by completedWork % 3.
  assert.equal(pomodoroActivity({ ...base, completedWork: 0 }, dry), "boat");
  assert.equal(pomodoroActivity({ ...base, completedWork: 1 }, dry), "pier");
  assert.equal(pomodoroActivity({ ...base, completedWork: 2 }, dry), "conuco");
  assert.equal(pomodoroActivity({ ...base, completedWork: 3 }, dry), "boat");
  assert.equal(pomodoroActivity({ ...base, completedWork: 4 }, dry), "pier");
  assert.equal(pomodoroActivity({ ...base, completedWork: 5 }, dry), "conuco");
  // Bad weather shelters every work variant (no lake, no conuco, no harvest).
  assert.equal(pomodoroActivity(base, storm), "shelter");
  assert.equal(pomodoroActivity({ ...base, completedWork: 2 }, storm), "shelter");
  assert.equal(pomodoroActivity({ ...base, stage: 4, crop: "maiz" }, storm), "shelter");
  // A ripe crop takes priority over the rotation: next work session harvests.
  assert.equal(pomodoroActivity({ ...base, stage: 4, crop: "maiz" }, dry), "harvest");
  assert.equal(pomodoroActivity({ ...base, completedWork: 1, stage: 4, crop: "aji" }, dry), "harvest");
  assert.equal(pomodoroActivity({ ...base, completedWork: 2, stage: 4, crop: "yuca" }, dry), "harvest");
  // Ripe stage during a conuco rotation slot without crop data still harvests.
  assert.equal(pomodoroActivity({ ...base, completedWork: 5, stage: 4, crop: "girasol" }, dry), "harvest");
  // Breaks (short and long) always rest on the dock, even with a ripe crop.
  assert.equal(pomodoroActivity({ ...base, mode: "break" }, dry), "rest");
  assert.equal(pomodoroActivity({ ...base, mode: "longBreak" }, dry), "rest");
  assert.equal(pomodoroActivity({ ...base, mode: "longBreak", stage: 4, crop: "maiz" }, dry), "rest");
  // Unripe conuco stays in the conuco slot.
  assert.equal(pomodoroActivity({ ...base, completedWork: 2, stage: 3, crop: "maiz" }, dry), "conuco");
});
test("pomodoroSpot rotates through all lake spots across boat sessions", () => {
  // Boat sessions are work indexes 0, 3, 6, 9, 12, 15...
  const ids = [0, 3, 6, 9, 12, 15].map((i) => pomodoroSpot(i).id);
  assert.equal(new Set(ids).size, 6);
  assert.equal(pomodoroSpot(0).id, "center");
  assert.equal(pomodoroSpot(3).id, "dock");
  assert.equal(pomodoroSpot(6).id, "pool");
  assert.equal(pomodoroSpot(9).id, "morros");
  assert.equal(pomodoroSpot(12).id, "shore");
  assert.equal(pomodoroSpot(15).id, "cove");
  assert.deepEqual(pomodoroSpot(50), pomodoroSpot(50));
  for (const s of ids.map((_, i) => pomodoroSpot(i * 3))) {
    assert.ok(s.x > 40 && s.x < 160 && s.depth > 0.2 && s.depth < 0.7);
  }
});
console.log("conuco: seasonal pools and multi-day growth");
test("seasonal pools: 3 crops per month, 8 crops overall, daily rotation", () => {
  assert.equal(CROP_IDS.length, 8);
  assert.equal(CROP_POOLS.length, 12);
  const seen = new Set();
  for (let m = 1; m <= 12; m++) {
    const pool = cropPoolForMonth(m);
    assert.equal(pool.length, 3);
    for (const id of pool) {
      assert.ok(CROP_IDS.includes(id));
      seen.add(id);
    }
    // Deterministic and consecutive days rotate to a different crop.
    const days = [10, 11, 12, 13, 14, 15];
    const picks = days.map((d) => cropForDay(2026, m, d));
    for (let i = 0; i < picks.length; i++) {
      assert.ok(pool.includes(picks[i]));
      assert.equal(picks[i], cropForDay(2026, m, days[i]));
      if (i > 0) assert.notEqual(picks[i], picks[i - 1]);
    }
  }
  assert.equal(seen.size, 8);
  assert.deepEqual(cropPoolForMonth(5), ["maiz", "platano", "name"]);
  assert.deepEqual(cropPoolForMonth(12), ["caraota", "aji", "girasol"]);
  assert.deepEqual(cropPoolForMonth(13), CROP_POOLS[11]); // clamps to December
  // `avoid` skips the crop just harvested.
  for (let d = 1; d <= 28; d++) {
    const first = cropForDay(2026, 5, d);
    const second = cropForDay(2026, 5, d, first);
    assert.notEqual(second, first);
  }
});
test("conuco growth: sow, one stage per day, ripe at day 4, harvest clears", () => {
  const day = (n) => `2026-05-${String(n).padStart(2, "0")}`;
  const info = (n) => ({ dateKey: day(n), year: 2026, month: 5, day: n });
  let g = emptyGarden();
  // Other work variants do not touch the garden.
  g = gardenAfterWork(g, { activity: "boat", ...info(1) });
  g = gardenAfterWork(g, { activity: "pier", ...info(1) });
  g = gardenAfterWork(g, { activity: "shelter", ...info(1) });
  assert.deepEqual(g, emptyGarden());
  // Day 1: conuco session sows the crop of the day.
  g = gardenAfterWork(g, { activity: "conuco", ...info(1) });
  assert.equal(g.stage, 1);
  assert.equal(g.crop, cropForDay(2026, 5, 1));
  assert.equal(g.plantedDay, day(1));
  assert.equal(g.lastGrowDay, day(1));
  // Same day: another conuco session tends, but does not advance growth.
  g = gardenAfterWork(g, { activity: "conuco", ...info(1) });
  assert.equal(g.stage, 1);
  // Day 2, 3, 4: one stage per day with a conuco session.
  g = gardenAfterWork(g, { activity: "conuco", ...info(2) });
  assert.equal(g.stage, 2);
  g = gardenAfterWork(g, { activity: "conuco", ...info(3) });
  assert.equal(g.stage, 3);
  // A ripe crop ignores further conuco tending (it waits for harvest).
  g = gardenAfterWork(g, { activity: "conuco", ...info(4) });
  assert.equal(g.stage, MAX_STAGE);
  g = gardenAfterWork(g, { activity: "conuco", ...info(5) });
  assert.equal(g.stage, MAX_STAGE);
  // Harvest before ripe (should not happen) leaves the crop untouched.
  let unripe = gardenAfterWork(emptyGarden(), { activity: "conuco", ...info(1) });
  assert.equal(gardenAfterWork(unripe, { activity: "harvest", ...info(1) }).stage, 1);
  // Harvesting a ripe crop clears the bed and remembers the crop.
  const crop = g.crop;
  const after = gardenAfterWork(g, { activity: "harvest", ...info(5) });
  assert.deepEqual(after, { ...emptyGarden(), lastCrop: crop });
  // The next sowing avoids the just-harvested crop.
  const next = gardenAfterWork(after, { activity: "conuco", ...info(5) });
  assert.equal(next.stage, 1);
  assert.notEqual(next.crop, crop);
});
console.log("simulated HTTP");
const fixture = {
  utc_offset_seconds: -14400,
  timezone: "America/Caracas",
  current: {
    temperature_2m: 33.5, apparent_temperature: 36, is_day: 1, precipitation: 0,
    weather_code: 1, cloud_cover: 20, wind_speed_10m: 12.4,
  },
  daily: {
    time: ["2026-12-25", "2026-12-26"],
    sunrise: ["2026-12-25T06:43", "2026-12-26T06:43"],
    sunset: ["2026-12-25T18:16", "2026-12-26T18:17"],
  },
  hourly: {
    time: Array.from({ length: 72 }, (_, i) => {
      const d = i < 24 ? "2026-12-25" : "2026-12-26";
      return `${d}T${String(i % 24).padStart(2, "0")}:00`;
    }),
    temperature_2m: Array.from({ length: 72 }, (_, i) => 22 + (i % 24) * 0.5),
    weather_code: Array.from({ length: 72 }, (_, i) => (i % 24 === 17 ? 3 : 0)),
    precipitation_probability: Array.from({ length: 72 }, (_, i) => (i % 24)),
    precipitation: Array.from({ length: 72 }, () => 0),
    cloud_cover: Array.from({ length: 72 }, (_, i) => (i % 24 === 17 ? 95 : (i % 24) * 2)),
    wind_speed_10m: Array.from({ length: 72 }, (_, i) => 5 + (i % 24)),
  },
};
const fakeFetch = async (url) => ({
  ok: true,
  json: async () => {
    if (url.includes("geocoding")) return { results: [{ name: "Caracas", country: "Venezuela", country_code: "VE", admin1: "Distrito Capital", latitude: 10.48, longitude: -66.9 }] };
    if (url.includes("bigdatacloud")) return { city: "Valencia", countryName: "Venezuela", countryCode: "VE" };
    return fixture;
  },
});

// Pin the clock to 2026-12-25 15:00 UTC-4 so the fixture matches "today"
const RealDateNow = Date.now;
Date.now = () => Date.UTC(2026, 11, 25, 19, 0, 0);
await testAsync("fetchForecast parses current, hourly, wind and hourly wind", async () => {
  const st = await fetchForecast({ ...DEFAULT_LOCATION }, { fetchImpl: fakeFetch });
  assert.equal(st.fetchedOk, true);
  assert.equal(st.utcOffsetSeconds, -14400);
  assert.equal(st.temp, 33.5);
  assert.equal(st.code, 1);
  assert.equal(st.rawCode, 1);
  assert.equal(st.cloudCover, 20);
  assert.equal(st.windSpeed, 12.4);
  assert.equal(st.hourlyTemps.length, 24);
  assert.equal(st.hourlyTemps[17], 30.5);
  assert.equal(st.hourlyCodes[17], 3);
  assert.equal(st.hourlyCodes[7], 1); // raw code 0 but 14 % cloud -> mainly clear
  assert.equal(st.nextDayTemp, 22);   // 2026-12-26T00:00
  assert.equal(st.precipRate, 0);
  assert.equal(st.hourlyCloud[17], 95);
  assert.equal(st.hourlyPrecipProb[17], 17);
  assert.equal(st.hourlyWind[17], 22);
  assert.equal(pseudoParts(st.sunset).hour, 18);
  const ctx = buildRenderContext(st, Date.UTC(2026, 11, 25, 17, 0));
  assert.equal(ctx.code, 3);
  assert.equal(ctx.cloudPct, 95);
  assert.equal(ctx.cond.cloud, 0.95);
  assert.equal(ctx.cond.precipProb, 0.17);
  assert.equal(ctx.windKmh, 22);
  const ctx23 = buildRenderContext(st, Date.UTC(2026, 11, 25, 23, 30));
  assert.ok(Math.abs(ctx23.temp - (33.5 + 22) / 2) < 1e-6);
});
await testAsync("trace drizzle becomes the effective sky code for label, scene and cloud cover", async () => {
  const trace = {
    utc_offset_seconds: -14400,
    timezone: "America/Caracas",
    current: {
      time: "2026-12-25T11:30", interval: 900, temperature_2m: 32.1, apparent_temperature: 32.7,
      is_day: 1, precipitation: 0.03, weather_code: 51, cloud_cover: 14, wind_speed_10m: 17.6,
    },
    daily: fixture.daily,
    hourly: {
      time: fixture.hourly.time,
      temperature_2m: fixture.hourly.temperature_2m,
      weather_code: fixture.hourly.time.map((_, i) => ([12, 13, 16, 17].includes(i % 24) ? 51 : 0)),
      precipitation_probability: fixture.hourly.precipitation_probability,
      precipitation: fixture.hourly.time.map((_, i) => ({ 12: 0.1, 13: 0.2, 16: 0.1, 17: 1.2 }[i % 24] ?? 0)),
      cloud_cover: fixture.hourly.time.map((_, i) => ({ 12: 9, 13: 8, 16: 19, 17: 90 }[i % 24] ?? 10)),
      wind_speed_10m: fixture.hourly.wind_speed_10m,
    },
  };
  const f = async () => ({ ok: true, json: async () => trace });
  const st = await fetchForecast({ ...DEFAULT_LOCATION }, { fetchImpl: f });
  assert.equal(st.rawCode, 51);
  assert.equal(st.code, 1);
  assert.equal(st.cloudCover, 14);
  assert.equal(st.hourlyCodes[12], 0);  // 0.1 mm/h + 9% cloud
  assert.equal(st.hourlyCodes[13], 0);  // 0.2 mm/h + 8% cloud
  assert.equal(st.hourlyCodes[16], 1);  // 0.1 mm/h + 19% cloud
  assert.equal(st.hourlyCodes[17], 51); // 1.2 mm/h: real drizzle stays
  assert.ok(Math.abs(st.precipRate - 0.12) < 1e-9); // 0.03 mm / 15 min
  assert.equal(st.hourlyPrecip[17], 1.2);
  const live = buildRenderContext(st, null, Date.UTC(2026, 11, 25, 15, 30), "es");
  assert.equal(live.code, 1);
  assert.equal(live.text, "Mayormente despejado");
  assert.equal(live.cond.rain, 0);
  assert.ok(Math.abs(live.cond.cloud - 0.14) < 1e-9);
  assert.equal(live.cloudPct, 14);
  const pv = buildRenderContext(st, Date.UTC(2026, 11, 25, 17, 0));
  assert.equal(pv.code, 51);
  assert.equal(pv.cond.rain, 0.55); // 1.2 mm/h light rain intensity
  assert.ok(Math.abs(pv.cond.cloud - 0.90) < 1e-9);
  assert.equal(pv.cloudPct, 90);
  const pv12 = buildRenderContext(st, Date.UTC(2026, 11, 25, 12, 0));
  assert.equal(pv12.code, 0);
  assert.equal(pv12.text, "Clear");
  assert.equal(pv12.cond.cloud, 0.09);
  assert.equal(pv12.cloudPct, 9);
});
await testAsync("fetchForecast indexes hourly/daily with the API date, not the device clock", async () => {
  // Device clock is a day ahead; the API still reports 2026-12-25.
  const saved = Date.now;
  Date.now = () => Date.UTC(2026, 11, 26, 19, 0, 0);
  try {
    const dated = { ...fixture, current: { ...fixture.current, time: "2026-12-25T15:00" } };
    const st = await fetchForecast({ ...DEFAULT_LOCATION }, { fetchImpl: async () => ({ ok: true, json: async () => dated }) });
    assert.equal(st.localDateISO, "2026-12-25");
    assert.equal(st.hourlyTemps[17], 30.5);
    assert.equal(st.hourlyCodes[17], 3);
    assert.equal(pseudoParts(st.sunrise).hour, 6);
    assert.equal(st.nextDayTemp, 22);
  } finally {
    Date.now = saved;
  }
});
await testAsync("geocodeCity / reverseGeocode", async () => {
  const urls = [];
  const spy = async (url, init) => { urls.push(url); return fakeFetch(url, init); };
  const list = await geocodeCity("Caracas", { fetchImpl: spy, lang: "es" });
  assert.equal(list.length, 1);
  assert.equal(list[0].latitude, 10.48);
  assert.ok(urls[0].includes("language=es"), urls[0]);
  await geocodeCity("Caracas", { fetchImpl: spy });
  assert.ok(urls[1].includes("language=en"), urls[1]);
  await reverseGeocode(10, -68, { fetchImpl: spy, lang: "es" });
  assert.ok(urls[2].includes("localityLanguage=es"), urls[2]);
  await reverseGeocode(10, -68, { fetchImpl: spy });
  assert.ok(urls[3].includes("localityLanguage=en"), urls[3]);
  const loc = await reverseGeocode(10, -68, { fetchImpl: fakeFetch });
  assert.equal(loc.name, "Valencia");
  assert.equal(loc.source, "gps");
  const fallback = await reverseGeocode(10, -68, { fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(fallback.name, "10.00, -68.00");
});
test("weather cache", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const st = fallbackState(DEFAULT_LOCATION, -14400, "America/Caracas");
  st.fetchedOk = true; st.error = null;
  saveWeatherCache(st, DEFAULT_LOCATION, storage);
  const got = loadWeatherCache(DEFAULT_LOCATION, storage, Date.now());
  assert.ok(got && got.fetchedOk === true);
  const other = { ...DEFAULT_LOCATION, latitude: 10.48, longitude: -66.9 };
  assert.equal(loadWeatherCache(other, storage, Date.now()), null);
  const old = loadWeatherCache(DEFAULT_LOCATION, storage, Date.now() + 7 * 3600 * 1000);
  assert.equal(old, null);
  // Legacy cached states (no rawCode/hourlyCloud) are normalized on load.
  const legacy = fallbackState(DEFAULT_LOCATION, -14400, "America/Caracas");
  delete legacy.rawCode;
  delete legacy.hourlyCloud;
  delete legacy.nextDayTemp;
  delete legacy.hourlyPrecip;
  delete legacy.precipRate;
  legacy.fetchedOk = true; legacy.error = null;
  legacy.code = 51; legacy.precipitation = 0.03; legacy.cloudCover = 14;
  legacy.hourlyCodes = new Array(24).fill(51);
  saveWeatherCache(legacy, DEFAULT_LOCATION, storage);
  const gotLegacy = loadWeatherCache(DEFAULT_LOCATION, storage, Date.now());
  assert.equal(gotLegacy.rawCode, 51);
  assert.equal(gotLegacy.code, 1);
  assert.equal(gotLegacy.hourlyCodes[0], 3);
  assert.equal(gotLegacy.hourlyCloud, null);
  assert.equal(gotLegacy.nextDayTemp, null);
  assert.equal(gotLegacy.hourlyPrecip, null);
  assert.ok(Math.abs(gotLegacy.precipRate - 0.12) < 1e-9);
});
Date.now = RealDateNow;

console.log(`\n${passed} tests OK`);
