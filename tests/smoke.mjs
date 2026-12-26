// Pruebas de humo de los módulos puros (Node >= 20): npm test
import assert from "node:assert/strict";
import {
  defaultConfig, sanitizeConfig, loadConfig, saveConfig, CONFIG_KEY, DEFAULT_LOCATION,
} from "../js/config.js";
import {
  describeWeather, weatherConditions, cloudForCode, fallbackState, fetchForecast,
  geocodeCity, reverseGeocode, buildRenderContext, haversineKm, shouldRelocate,
  parseCityIso, pseudoParts, cityNowPseudo, formatCityTime, formatCityDate,
  saveWeatherCache, loadWeatherCache,
} from "../js/weather.js";
import { PomodoroTimer } from "../js/pomodoro.js";
import { buildPalettes, blendPal, PALETTE_NAMES, PALETTE_KEYS, BASE_PALETTES_HEX } from "../js/palettes.js";
import { moonPhaseFraction } from "../js/scene.js";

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
test("defaults y sanitizado", () => {
  const d = defaultConfig();
  assert.equal(d.location, null);
  assert.equal(d.times.work, 25);
  const s = sanitizeConfig({
    times: { work: -5, break: 999, longBreak: "abc" },
    longBreakInterval: 0,
    colors: { Work: "#ABCDEF", Break: "rojo" },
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
});
test("campos numéricos vacíos usan el valor por defecto (no el mínimo)", () => {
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

console.log("clima / WMO");
test("descripciones día/noche", () => {
  assert.equal(describeWeather(0, true, 12), "Despejado");
  assert.equal(describeWeather(0, false, 23), "Noche despejada");
  assert.equal(describeWeather(1, false, 23), "Noche clara");
  assert.equal(describeWeather(2, true, 12), "Parcialmente nublado");
  assert.equal(describeWeather(3, true, 12), "Nublado");
  assert.equal(describeWeather(45, true, 6), "Bruma matinal");
  assert.equal(describeWeather(45, true, 18), "Niebla");
  assert.equal(describeWeather(63, true, 12), "Lluvia");
  assert.equal(describeWeather(95, true, 12), "Tormenta");
  assert.equal(describeWeather(null, true, 12), "Sin datos");
});
test("mapeo de condiciones", () => {
  const c = weatherConditions(63, 92, 55);
  assert.equal(c.rain, 0.78);
  assert.equal(c.cloud, 0.92);
  assert.equal(c.wind, 1);
  assert.equal(c.thunder, false);
  assert.equal(weatherConditions(95, 100, 0).thunder, true);
  assert.equal(weatherConditions(73, 90, 0).snow, 0.72);
  assert.equal(weatherConditions(45, 60, 0).fog, 1);
  assert.equal(cloudForCode(0), 5);
  assert.equal(cloudForCode(2), 55);
  assert.equal(cloudForCode(3), 95);
});
test("fechas y horas de ciudad", () => {
  const ms = parseCityIso("2026-12-25T18:16");
  const p = pseudoParts(ms);
  assert.equal(p.hour, 18);
  assert.equal(p.minute, 16);
  assert.equal(formatCityTime(ms, { hour12: false }), "18:16");
  assert.equal(formatCityTime(ms, { hour12: true }), "6:16 pm");
  assert.equal(formatCityDate(ms), "vie 25 dic");
});
test("respaldo offline usa desfase de ciudad", () => {
  const st = fallbackState(DEFAULT_LOCATION, -14400, "America/Caracas");
  assert.equal(st.utcOffsetSeconds, -14400);
  assert.equal(st.fetchedOk, false);
  const nowP = cityNowPseudo(st, Date.now());
  const live = Date.now();
  assert.ok(Math.abs((nowP - live) / 3600000 + 4) < 0.01);
  const ctx = buildRenderContext(st, null, Date.now());
  assert.equal(ctx.text, "Sin conexión");
});

console.log("contexto de render");
test("vista previa interpola temperatura y usa nubosidad del código", () => {
  const sunrise = Date.UTC(2026, 11, 25, 6, 43);
  const sunset = Date.UTC(2026, 11, 25, 18, 16);
  const st = {
    city: "San Juan de los Morros", utcOffsetSeconds: -14400, temp: 34, code: 0, cloudCover: 10,
    windSpeed: 8, fetchedOk: true, error: null, sunrise, sunset,
    nextSunrise: sunrise + 86400000, nextSunset: sunset + 86400000,
    hourlyTemps: new Array(24).fill(20).map((_, h) => 20 + h * 0.5),
    hourlyCodes: new Array(24).fill(0).map((_, h) => (h === 17 ? 3 : 2)),
    hourlyPrecipProb: new Array(24).fill(10).map((_, h) => (h === 17 ? 80 : 10)),
    hourlyWind: new Array(24).fill(8).map((_, h) => h * 2),
  };
  const preview = Date.UTC(2026, 11, 25, 17, 30);
  const ctx = buildRenderContext(st, preview, 0);
  assert.equal(ctx.code, 3);
  assert.equal(ctx.cond.cloud, 1);
  assert.equal(ctx.cond.precipProb, 0.8);
  assert.equal(ctx.windKmh, 34);
  assert.ok(Math.abs(ctx.temp - 28.75) < 1e-6);
  assert.equal(ctx.text, "Nublado");
  assert.equal(ctx.isPreview, true);
});

console.log("distancia / viaje");
test("haversine y relocalización", () => {
  assert.ok(haversineKm(9.9115, -67.3583, 9.9115, -67.3583) < 0.001);
  const caracas = { latitude: 10.4806, longitude: -66.9036 };
  const d = haversineKm(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, caracas.latitude, caracas.longitude);
  assert.ok(d > 60 && d < 90);
  assert.equal(shouldRelocate(DEFAULT_LOCATION, caracas, 25), true);
  assert.equal(shouldRelocate(DEFAULT_LOCATION, { latitude: 9.92, longitude: -67.36 }, 25), false);
});

console.log("pomodoro");
test("ciclo trabajo → descanso → trabajo y descanso largo", () => {
  const p = new PomodoroTimer({ times: { work: 25, break: 5, longBreak: 15 }, longBreakInterval: 2, autoStartBreak: true, autoStartWork: false });
  const t0 = 1_000_000_000;
  p.toggle(t0);
  assert.equal(p.running, true);
  assert.equal(p.accentKey, "Work");
  assert.equal(p.timeTextAt(t0), "25:00");
  // termina trabajo 1 → descanso automático
  let ev = p.tick(t0 + 25 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "break");
  assert.equal(p.running, true);
  // termina descanso → idle en trabajo
  ev = p.tick(t0 + 30 * 60 * 1000);
  assert.equal(ev.kind, "break_finished");
  assert.equal(p.active, false);
  assert.equal(p.mode, "work");
  // segundo trabajo → descanso largo
  p.toggle(t0 + 31 * 60 * 1000);
  ev = p.tick(t0 + 56 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "longBreak");
  assert.equal(p.duration, 15 * 60);
});
test("un tick tardío conserva el calendario de la fase siguiente", () => {
  const p = new PomodoroTimer({ times: { work: 25, break: 5, longBreak: 15 }, longBreakInterval: 2, autoStartBreak: true, autoStartWork: true });
  const t0 = 3_000_000_000;
  p.start(t0);
  // El tick llega 3 min tarde (pestaña en segundo plano): el descanso ya empezó hace 3 min.
  const ev = p.tick(t0 + 28 * 60 * 1000);
  assert.equal(ev.kind, "work_finished");
  assert.equal(p.mode, "break");
  assert.ok(Math.abs(p.remainingAt(t0 + 28 * 60 * 1000) - 120) < 1e-6);
  assert.ok(Math.abs(p.deadline - (t0 / 1000 + 30 * 60)) < 1e-6);
  // A los 30 min exactos termina el descanso y empieza el trabajo con deadline encadenado.
  const ev2 = p.tick(t0 + 30 * 60 * 1000);
  assert.equal(ev2.kind, "break_finished");
  assert.equal(p.mode, "work");
  assert.ok(Math.abs(p.deadline - (t0 / 1000 + 55 * 60)) < 1e-6);
});
test("pausa/reanudar conserva duración y progreso", () => {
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

console.log("paletas");
test("paletas completas y sin mutación de las base", () => {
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
test("fase lunar en rango", () => {
  const f = moonPhaseFraction(Date.UTC(2026, 11, 25, 21, 0));
  assert.ok(f >= 0 && f < 1);
});

console.log("HTTP simulado");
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

// Fijamos el reloj a 2026-12-25 15:00 UTC-4 para que el fixture coincida con "hoy"
const RealDateNow = Date.now;
Date.now = () => Date.UTC(2026, 11, 25, 19, 0, 0);
await testAsync("fetchForecast parsea current, hourly, wind y hourly wind", async () => {
  const st = await fetchForecast({ ...DEFAULT_LOCATION }, { fetchImpl: fakeFetch });
  assert.equal(st.fetchedOk, true);
  assert.equal(st.utcOffsetSeconds, -14400);
  assert.equal(st.temp, 33.5);
  assert.equal(st.code, 1);
  assert.equal(st.windSpeed, 12.4);
  assert.equal(st.hourlyTemps.length, 24);
  assert.equal(st.hourlyTemps[17], 30.5);
  assert.equal(st.hourlyCodes[17], 3);
  assert.equal(st.hourlyPrecipProb[17], 17);
  assert.equal(st.hourlyWind[17], 22);
  assert.equal(pseudoParts(st.sunset).hour, 18);
  const ctx = buildRenderContext(st, Date.UTC(2026, 11, 25, 17, 0));
  assert.equal(ctx.code, 3);
  assert.equal(ctx.cond.precipProb, 0.17);
  assert.equal(ctx.windKmh, 22);
});
await testAsync("geocodeCity / reverseGeocode", async () => {
  const list = await geocodeCity("Caracas", { fetchImpl: fakeFetch });
  assert.equal(list.length, 1);
  assert.equal(list[0].latitude, 10.48);
  const loc = await reverseGeocode(10, -68, { fetchImpl: fakeFetch });
  assert.equal(loc.name, "Valencia");
  assert.equal(loc.source, "gps");
  const fallback = await reverseGeocode(10, -68, { fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(fallback.name, "10.00, -68.00");
});
test("caché de clima", () => {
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
});
Date.now = RealDateNow;

console.log(`\n${passed} pruebas OK`);
