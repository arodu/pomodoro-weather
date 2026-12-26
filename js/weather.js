// Clima: Open-Meteo (pronóstico, geocodificación, geocodificación inversa),
// mapeos WMO idénticos a la app de escritorio, caché offline y utilidades de
// tiempo "pseudo-UTC" (la hora local de la ciudad se representa como ms UTC
// desplazados por utcOffsetSeconds; así no dependemos de la zona del navegador).

import { WEATHER_CACHE_KEY, DEFAULT_LOCATION } from "./config.js";

export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const REVERSE_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";

export const FALLBACK_TZ_NAME = "America/Caracas";

// ------------------------------------------------------------------ tiempo
export function parseCityIso(iso) {
  if (!iso || typeof iso !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0);
}

export function pseudoParts(ms) {
  const d = new Date(ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

export function pseudoDateISO(ms) {
  const p = pseudoParts(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function cityNowPseudo(state, nowMs = Date.now()) {
  return nowMs + (state?.utcOffsetSeconds || 0) * 1000;
}

export function systemOffsetSeconds() {
  return -new Date().getTimezoneOffset() * 60;
}

export function formatCityTime(pseudoMs, { hour12 = false } = {}) {
  const p = pseudoParts(pseudoMs);
  let h = p.hour;
  const suffix = hour12 ? (h < 12 ? "am" : "pm") : "";
  if (hour12) {
    h = h % 12;
    if (h === 0) h = 12;
  }
  const hh = hour12 ? String(h) : String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return suffix ? `${hh}:${mm} ${suffix}` : `${hh}:${mm}`;
}

const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function formatCityDate(pseudoMs) {
  const p = pseudoParts(pseudoMs);
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}

export function monthOfPseudo(pseudoMs) {
  return pseudoParts(pseudoMs).month;
}

// --------------------------------------------------------------- WMO → arte
// Idéntico a weather.py (escritorio)
export function describeWeather(code, isDay, hour) {
  if (code === null || code === undefined) return "Sin datos";
  code = Number(code);
  if (code === 0) return isDay ? "Despejado" : "Noche despejada";
  if (code === 1) return isDay ? "Mayormente despejado" : "Noche clara";
  if (code === 2) return "Parcialmente nublado";
  if (code === 3) return "Nublado";
  if (code === 45 || code === 48) return hour >= 5 && hour < 10 ? "Bruma matinal" : "Niebla";
  if ([51, 53, 55].includes(code)) return "Llovizna";
  if ([56, 57].includes(code)) return "Llovizna helada";
  if (code === 61) return "Lluvia débil";
  if (code === 63) return "Lluvia";
  if (code === 65) return "Lluvia fuerte";
  if ([66, 67].includes(code)) return "Lluvia helada";
  if (code === 71) return "Nieve débil";
  if (code === 73) return "Nieve";
  if (code === 75) return "Nieve fuerte";
  if (code === 77) return "Granos de nieve";
  if (code === 80) return "Chubascos";
  if (code === 81) return "Chubascos fuertes";
  if (code === 82) return "Chubascos intensos";
  if (code === 85) return "Chubascos de nieve";
  if (code === 86) return "Chubascos de nieve fuertes";
  if (code === 95) return "Tormenta";
  if (code === 96 || code === 99) return "Tormenta con granizo";
  return "Variable";
}

export function weatherConditions(code, cloudCoverPct, windKmh) {
  code = code === null || code === undefined ? -1 : Number(code);
  const raw = Math.max(0, Math.min(1, (Number(cloudCoverPct) || 0) / 100));
  const c = { cloud: raw, rain: 0, snow: 0, fog: 0, thunder: false, wind: 0, precipProb: 0 };

  if (code === 0) c.cloud = raw * 0.25;
  else if (code === 1) c.cloud = Math.max(raw, 0.12) * 0.85;
  else if (code === 2) c.cloud = Math.max(raw, 0.45);
  else if (code === 3) c.cloud = 1.0;
  else if (code === 45 || code === 48) { c.fog = 1.0; c.cloud = Math.max(raw, 0.55); }
  else if ([51, 53, 55, 56, 57].includes(code)) { c.rain = 0.32; c.cloud = Math.max(raw, 0.75); }
  else if (code === 61 || code === 80) { c.rain = 0.55; c.cloud = Math.max(raw, 0.82); }
  else if (code === 63 || code === 66 || code === 81) { c.rain = 0.78; c.cloud = Math.max(raw, 0.92); }
  else if (code === 65 || code === 67 || code === 82) { c.rain = 1.0; c.cloud = 1.0; }
  else if (code === 71 || code === 77) { c.snow = 0.45; c.cloud = Math.max(raw, 0.82); }
  else if (code === 73) { c.snow = 0.72; c.cloud = Math.max(raw, 0.9); }
  else if (code === 75) { c.snow = 1.0; c.cloud = 1.0; }
  else if (code === 85) { c.snow = 0.55; c.cloud = Math.max(raw, 0.85); }
  else if (code === 86) { c.snow = 0.95; c.cloud = 1.0; }
  else if (code === 95) { c.rain = 0.8; c.thunder = true; c.cloud = 1.0; }
  else if (code === 96 || code === 99) { c.rain = 1.0; c.thunder = true; c.cloud = 1.0; }

  c.wind = Math.max(0, Math.min(1, (Number(windKmh) || 0) / 55));
  return c;
}

// Cobertura nubosa típica (%) de un código para una hora del pronóstico.
// No usa la cobertura actual como mínimo (mejorado respecto al escritorio).
export function cloudForCode(code) {
  if (code === null || code === undefined) return 30;
  switch (Number(code)) {
    case 0: return 5;
    case 1: return 25;
    case 2: return 55;
    case 3: return 95;
    case 45: case 48: return 65;
    default: return 90;
  }
}

// Estado de respaldo sin red: ciclo soleado con la zona horaria de la ciudad
// (o del sistema si aún no se conoce), nunca UTC.
export function fallbackState(location, utcOffsetSeconds = null, tzName = "") {
  const loc = location || DEFAULT_LOCATION;
  let off = utcOffsetSeconds;
  if (off === null || off === undefined) off = systemOffsetSeconds();
  if (!tzName) tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const nowP = Date.now() + off * 1000;
  const p = pseudoParts(nowP);
  const sunrise = Date.UTC(p.year, p.month - 1, p.day, 6, 30, 0);
  const sunset = Date.UTC(p.year, p.month - 1, p.day, 18, 30, 0);
  const temps = [];
  for (let h = 0; h < 24; h++) temps.push(Math.round((24 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI)) * 10) / 10);
  return {
    city: loc.name,
    country: loc.country || "",
    timezone: tzName,
    utcOffsetSeconds: off,
    temp: temps[p.hour % 24],
    feelsLike: temps[p.hour % 24],
    code: 0,
    cloudCover: 10,
    windSpeed: 6,
    precipitation: 0,
    isDay: nowP >= sunrise && nowP <= sunset,
    sunrise,
    sunset,
    nextSunrise: sunrise + 86400000,
    nextSunset: sunset + 86400000,
    hourlyTemps: temps,
    hourlyCodes: new Array(24).fill(0),
    hourlyPrecipProb: new Array(24).fill(5),
    hourlyWind: new Array(24).fill(6),
    fetchedOk: false,
    error: "Sin conexión",
    updatedAt: Date.now(),
    localDateISO: pseudoDateISO(nowP),
  };
}

// ------------------------------------------------------------------- HTTP
async function fetchJson(url, params, { fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch no disponible");
  const qs = new URLSearchParams(params).toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${url}?${qs}`, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------ Open-Meteo
export async function geocodeCity(query, opts = {}) {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  const data = await fetchJson(GEOCODE_URL, { name: q, count: 6, language: "es", format: "json" }, { timeoutMs: 7000, ...opts });
  return (data.results || []).map((r) => ({
    name: r.name,
    country: r.country || "",
    countryCode: r.country_code || "",
    admin1: r.admin1 || "",
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    label: [r.name, r.admin1, r.country].filter(Boolean).join(", "),
  }));
}

export async function reverseGeocode(lat, lon, opts = {}) {
  try {
    const data = await fetchJson(REVERSE_URL, {
      latitude: Number(lat).toFixed(4),
      longitude: Number(lon).toFixed(4),
      localityLanguage: "es",
    }, { timeoutMs: 6000, ...opts });
    const name = data.city || data.locality || data.principalSubdivision || "";
    const country = data.countryName || "";
    const countryCode = data.countryCode || "";
    if (!name) throw new Error("sin nombre");
    return {
      name,
      country,
      countryCode,
      latitude: Number(lat),
      longitude: Number(lon),
      source: "gps",
    };
  } catch {
    return {
      name: `${Number(lat).toFixed(2)}, ${Number(lon).toFixed(2)}`,
      country: "",
      countryCode: "",
      latitude: Number(lat),
      longitude: Number(lon),
      source: "gps",
    };
  }
}

export async function fetchForecast(location, opts = {}) {
  const loc = location || DEFAULT_LOCATION;
  const params = {
    latitude: Number(loc.latitude).toFixed(4),
    longitude: Number(loc.longitude).toFixed(4),
    current: [
      "temperature_2m", "apparent_temperature", "is_day", "precipitation",
      "weather_code", "cloud_cover", "wind_speed_10m",
    ].join(","),
    hourly: "temperature_2m,weather_code,precipitation_probability,wind_speed_10m",
    daily: "sunrise,sunset",
    timezone: "auto",
    forecast_days: 3,
    wind_speed_unit: "kmh",
  };
  const data = await fetchJson(FORECAST_URL, params, opts);
  const offset = Number(data.utc_offset_seconds ?? 0);
  const tzName = String(data.timezone || "");
  const nowP = Date.now() + offset * 1000;
  const today = pseudoDateISO(nowP);

  const current = data.current || {};
  const daily = data.daily || {};
  const dayKeys = daily.time || [];
  let idx0 = dayKeys.indexOf(today);
  if (idx0 < 0) idx0 = 0;
  const sunrises = (daily.sunrise || []).map(parseCityIso);
  const sunsets = (daily.sunset || []).map(parseCityIso);
  const sunrise = sunrises[idx0] ?? null;
  const sunset = sunsets[idx0] ?? null;
  const nextSunrise = sunrises[idx0 + 1] ?? (sunrise !== null ? sunrise + 86400000 : null);
  const nextSunset = sunsets[idx0 + 1] ?? (sunset !== null ? sunset + 86400000 : null);

  const hourly = data.hourly || {};
  const times = hourly.time || [];
  const temps = hourly.temperature_2m || [];
  const codes = hourly.weather_code || [];
  const preps = hourly.precipitation_probability || [];
  const winds = hourly.wind_speed_10m || [];
  const byHourT = new Array(24).fill(null);
  const byHourC = new Array(24).fill(null);
  const byHourP = new Array(24).fill(0);
  const byHourW = new Array(24).fill(null);
  for (let i = 0; i < times.length; i++) {
    const ts = String(times[i]);
    if (!ts.startsWith(today)) continue;
    const h = Number(ts.slice(11, 13));
    if (!(h >= 0 && h < 24)) continue;
    if (temps[i] !== null && temps[i] !== undefined) byHourT[h] = Number(temps[i]);
    if (codes[i] !== null && codes[i] !== undefined) byHourC[h] = Number(codes[i]);
    if (preps[i] !== null && preps[i] !== undefined) byHourP[h] = Number(preps[i]);
    if (winds[i] !== null && winds[i] !== undefined) byHourW[h] = Number(winds[i]);
  }
  const currentCode = Number(current.weather_code ?? 0);
  const currentTemp = Number(current.temperature_2m ?? 26);
  const currentWind = Number(current.wind_speed_10m ?? 0);
  const fallbackTemp = Number.isFinite(currentTemp) ? currentTemp : 26;
  const hourlyTemps = byHourT.map((v) => (v === null ? fallbackTemp : v));
  const hourlyCodes = byHourC.map((v) => (v === null ? currentCode : v));
  const hourlyWind = byHourW.map((v) => (v === null ? currentWind : v));

  return {
    city: loc.name,
    country: loc.country || "",
    timezone: tzName,
    utcOffsetSeconds: offset,
    temp: currentTemp,
    feelsLike: Number(current.apparent_temperature ?? currentTemp),
    code: currentCode,
    cloudCover: Number(current.cloud_cover ?? 0) || 0,
    windSpeed: currentWind,
    precipitation: Number(current.precipitation ?? 0) || 0,
    isDay: Number(current.is_day ?? 1) === 1,
    sunrise,
    sunset,
    nextSunrise,
    nextSunset,
    hourlyTemps,
    hourlyCodes,
    hourlyPrecipProb: byHourP,
    hourlyWind,
    fetchedOk: true,
    error: null,
    updatedAt: Date.now(),
    localDateISO: today,
  };
}

// -------------------------------------------------- caché offline (localStorage)
function getStorage(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

const locKey = (loc) => `${Number(loc?.latitude).toFixed(3)},${Number(loc?.longitude).toFixed(3)}`;

export function saveWeatherCache(state, location, storage) {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.setItem(WEATHER_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      locationKey: locKey(location),
      state,
    }));
  } catch { /* cuota */ }
}

export function loadWeatherCache(location, storage, nowMs = Date.now()) {
  const st = getStorage(storage);
  if (!st) return null;
  try {
    const raw = st.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const payload = JSON.parse(raw);
    if (!payload || !payload.state) return null;
    if (locKey(location) !== payload.locationKey) return null;
    const state = payload.state;
    const age = (nowMs - Number(payload.savedAt || 0)) / 1000;
    if (age > 6 * 3600) return null; // caché viejo: se usa respaldo, no datos de ayer
    const today = pseudoDateISO(cityNowPseudo(state, nowMs));
    if (state.localDateISO && state.localDateISO !== today) return null;
    state.fetchedOk = true;
    state.error = null;
    return state;
  } catch {
    return null;
  }
}

// ---------------------------------------------------- contexto de render
// Construye el "env" (hora/clima objetivo) para la hora real o para la vista
// previa de la línea de tiempo (pseudo-ms de la ciudad).
export function buildRenderContext(state, previewPseudoMs = null, nowMs = Date.now()) {
  const liveNow = cityNowPseudo(state, nowMs);
  const nowP = previewPseudoMs ?? liveNow;
  const p = pseudoParts(nowP);
  const hour = p.hour;
  const temps = state.hourlyTemps?.length === 24 ? state.hourlyTemps : new Array(24).fill(22);
  const codes = state.hourlyCodes?.length === 24 ? state.hourlyCodes : new Array(24).fill(0);
  const preps = state.hourlyPrecipProb?.length === 24 ? state.hourlyPrecipProb : new Array(24).fill(0);
  const winds = state.hourlyWind?.length === 24 ? state.hourlyWind : new Array(24).fill(state.windSpeed ?? 6);

  let temp, code, windKmh, cloudPct;
  if (previewPseudoMs === null || previewPseudoMs === undefined) {
    temp = state.temp;
    code = state.code;
    windKmh = state.windSpeed;
    cloudPct = state.cloudCover;
  } else {
    const t0 = temps[hour];
    const t1 = temps[(hour + 1) % 24];
    temp = t0 + (t1 - t0) * (p.minute / 60);
    code = codes[hour];
    windKmh = winds[hour];
    cloudPct = cloudForCode(code);
  }
  const cond = weatherConditions(code, cloudPct, windKmh);
  cond.precipProb = Math.max(0, Math.min(1, (Number(preps[hour]) || 0) / 100));
  const sunr = state.sunrise;
  const suns = state.sunset;
  const isDay = Boolean(sunr && suns && sunr <= nowP && nowP <= suns);
  let text = describeWeather(code, isDay, hour);
  if (!state.fetchedOk && state.error) text = state.error;
  return {
    nowPseudo: nowP,
    hour,
    minute: p.minute,
    temp,
    code,
    windKmh,
    cloudPct: Number(cloudPct) || 0,
    cond,
    isDay,
    text,
    isPreview: previewPseudoMs !== null && previewPseudoMs !== undefined,
    sunrise: state.sunrise,
    sunset: state.sunset,
    nextSunrise: state.nextSunrise,
    nextSunset: state.nextSunset,
    utcOffsetSeconds: state.utcOffsetSeconds || 0,
  };
}

// --------------------------------------------------------------- distancia
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function shouldRelocate(savedLoc, coords, thresholdKm = 25) {
  if (!savedLoc || !coords) return true;
  const d = haversineKm(savedLoc.latitude, savedLoc.longitude, coords.latitude, coords.longitude);
  return d >= Math.max(1, Number(thresholdKm) || 25);
}
