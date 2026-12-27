// Weather: Open-Meteo (forecast, geocoding, reverse geocoding),
// WMO mappings (effective codes from real cloud cover, temperature and
// precipitation rate; real cloud cover and precipitation-driven rain/snow
// intensity), offline cache and "pseudo-UTC" time helpers (the city's local
// time is represented as ms UTC shifted by utcOffsetSeconds, so we don't
// depend on the browser timezone).

import { WEATHER_CACHE_KEY, DEFAULT_LOCATION } from "./config.js";
import { translate } from "./i18n.js";

export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const REVERSE_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";

export const FALLBACK_TZ_NAME = "America/Caracas";

// ------------------------------------------------------------------ time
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

const WEEKDAYS = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  es: ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
};
const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
};

export function formatCityDate(pseudoMs, lang = "en") {
  const l = lang === "es" ? "es" : "en";
  const p = pseudoParts(pseudoMs);
  return `${WEEKDAYS[l][p.weekday]} ${p.day} ${MONTHS[l][p.month - 1]}`;
}

export function monthOfPseudo(pseudoMs) {
  return pseudoParts(pseudoMs).month;
}

// --------------------------------------------------------------- WMO → art
// Scene parameters are identical to weather.py (desktop); labels localized (en/es).
const WEATHER_LABELS = {
  en: {
    noData: "No data", clearDay: "Clear", clearNight: "Clear night",
    mainlyDay: "Mainly clear", mainlyNight: "Mainly clear night",
    partly: "Partly cloudy", overcast: "Overcast", morningMist: "Morning mist", fog: "Fog",
    drizzle: "Drizzle", freezingDrizzle: "Freezing drizzle",
    lightRain: "Light rain", rain: "Rain", heavyRain: "Heavy rain", freezingRain: "Freezing rain",
    lightSnow: "Light snow", snow: "Snow", heavySnow: "Heavy snow", snowGrains: "Snow grains",
    rainShowers: "Rain showers", heavyRainShowers: "Heavy rain showers", violentRainShowers: "Violent rain showers",
    snowShowers: "Snow showers", heavySnowShowers: "Heavy snow showers",
    thunderstorm: "Thunderstorm", thunderstormHail: "Thunderstorm with hail", variable: "Variable",
  },
  es: {
    noData: "Sin datos", clearDay: "Despejado", clearNight: "Noche despejada",
    mainlyDay: "Mayormente despejado", mainlyNight: "Noche clara",
    partly: "Parcialmente nublado", overcast: "Nublado", morningMist: "Bruma matinal", fog: "Niebla",
    drizzle: "Llovizna", freezingDrizzle: "Llovizna helada",
    lightRain: "Lluvia débil", rain: "Lluvia", heavyRain: "Lluvia fuerte", freezingRain: "Lluvia helada",
    lightSnow: "Nieve débil", snow: "Nieve", heavySnow: "Nieve fuerte", snowGrains: "Granos de nieve",
    rainShowers: "Chubascos", heavyRainShowers: "Chubascos fuertes", violentRainShowers: "Chubascos intensos",
    snowShowers: "Chubascos de nieve", heavySnowShowers: "Chubascos de nieve fuertes",
    thunderstorm: "Tormenta", thunderstormHail: "Tormenta con granizo", variable: "Variable",
  },
};

export function describeWeather(code, isDay, hour, lang = "en") {
  const L = WEATHER_LABELS[lang === "es" ? "es" : "en"];
  if (code === null || code === undefined) return L.noData;
  code = Number(code);
  if (code === 0) return isDay ? L.clearDay : L.clearNight;
  if (code === 1) return isDay ? L.mainlyDay : L.mainlyNight;
  if (code === 2) return L.partly;
  if (code === 3) return L.overcast;
  if (code === 45 || code === 48) return hour >= 5 && hour < 10 ? L.morningMist : L.fog;
  if ([51, 53, 55].includes(code)) return L.drizzle;
  if ([56, 57].includes(code)) return L.freezingDrizzle;
  if (code === 61) return L.lightRain;
  if (code === 63) return L.rain;
  if (code === 65) return L.heavyRain;
  if ([66, 67].includes(code)) return L.freezingRain;
  if (code === 71) return L.lightSnow;
  if (code === 73) return L.snow;
  if (code === 75) return L.heavySnow;
  if (code === 77) return L.snowGrains;
  if (code === 80) return L.rainShowers;
  if (code === 81) return L.heavyRainShowers;
  if (code === 82) return L.violentRainShowers;
  if (code === 85) return L.snowShowers;
  if (code === 86) return L.heavySnowShowers;
  if (code === 95) return L.thunderstorm;
  if (code === 96 || code === 99) return L.thunderstormHail;
  return L.variable;
}

// Sky code from real cloud cover: 0 clear (<12.5 %), 1 mainly clear (<37.5 %),
// 2 partly cloudy (<75 %), 3 overcast (>=75 %).
export function skyCodeForCloud(cloudCoverPct) {
  const cloud = Math.max(0, Math.min(100, Number(cloudCoverPct) || 0));
  if (cloud < 12.5) return 0;
  if (cloud < 37.5) return 1;
  if (cloud < 75) return 2;
  return 3;
}

const SKY_CODES = new Set([0, 1, 2, 3]);
const LIGHT_PRECIP_CODES = new Set([51, 53, 55, 56, 57, 61, 80]);
const PRECIP_CODES = new Set([
  51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82,
  71, 73, 75, 77, 85, 86, 95, 96, 99,
]);
const FREEZING_TO_LIQUID = { 56: 51, 57: 55, 66: 61, 67: 65 };
const SNOW_TO_RAIN = { 71: 61, 77: 51, 73: 63, 75: 65, 85: 80, 86: 81 };

export const MIN_RAIN_RATE_MM_H = 0.4;  // below this drizzle/light rain is "trace"
export const MIN_DRY_RATE_MM_H = 0.05;  // below this there is no precipitation at all
export const FREEZING_TEMP_C = 3;       // above this, freezing/snow codes are liquid

// Turns the raw WMO code from the model into the "effective" code that drives
// both the label and the scene, so they match the measured values:
//  - Sky codes 0..3 always follow the real cloud-cover bands.
//  - Freezing / snow codes under a warm surface (> FREEZING_TEMP_C) become
//    their liquid equivalents.
//  - Precipitation codes with practically no rain (rate < MIN_DRY_RATE_MM_H)
//    become the sky code from the real cloud cover.
//  - Drizzle / light rain (51..57, 61, 80) with a trace rate
//    (< MIN_RAIN_RATE_MM_H) under a sky that is not overcast (<75 % cloud)
//    becomes the sky code; real drizzle, or drizzle under an overcast deck,
//    is kept.
// `periodMinutes` is the accumulation window of `precipitationMm`: 15 for
// Open-Meteo `current.precipitation`, 60 for `hourly.precipitation`.
export function effectiveCode(code, precipitationMm, cloudCoverPct, periodMinutes = 15, tempC = null) {
  if (code === null || code === undefined) return code;
  let c = Number(code);
  if (!Number.isFinite(c)) return code;
  const hasCloud = cloudCoverPct !== null && cloudCoverPct !== undefined && cloudCoverPct !== ""
    && Number.isFinite(Number(cloudCoverPct));
  const sky = hasCloud ? skyCodeForCloud(cloudCoverPct) : null;
  const temp = tempC === null || tempC === undefined || tempC === "" ? NaN : Number(tempC);
  if (Number.isFinite(temp) && temp > FREEZING_TEMP_C) {
    if (FREEZING_TO_LIQUID[c] !== undefined) c = FREEZING_TO_LIQUID[c];
    else if (SNOW_TO_RAIN[c] !== undefined) c = SNOW_TO_RAIN[c];
  }
  if (SKY_CODES.has(c)) return sky === null ? c : sky;
  if (!PRECIP_CODES.has(c)) return c;
  const p = Number(precipitationMm);
  const period = Number(periodMinutes);
  const rate = Number.isFinite(p) ? (p * 60) / Math.max(1, Number.isFinite(period) && period > 0 ? period : 15) : 0;
  if (rate < MIN_DRY_RATE_MM_H) return sky === null ? 3 : sky;
  const cloud = hasCloud ? Math.max(0, Math.min(100, Number(cloudCoverPct))) : null;
  if (LIGHT_PRECIP_CODES.has(c) && rate < MIN_RAIN_RATE_MM_H && (cloud === null || cloud < 75)) {
    return sky === null ? 3 : sky;
  }
  return c;
}

// Visual rain/snow intensity (0..1) from the measured precipitation rate (mm/h):
// dry <0.05, drizzle/very light <1, light <2.5, moderate <7.6, heavy >=7.6.
export function precipRateLevel(precipRateMmH) {
  if (precipRateMmH === null || precipRateMmH === undefined || precipRateMmH === "") return 0;
  const rate = Number(precipRateMmH);
  if (!Number.isFinite(rate) || rate < MIN_DRY_RATE_MM_H) return 0;
  if (rate < 1.0) return 0.32;
  if (rate < 2.5) return 0.55;
  if (rate < 7.6) return 0.78;
  return 1.0;
}

export function weatherConditions(code, cloudCoverPct, windKmh, precipRateMmH = null) {
  code = code === null || code === undefined ? -1 : Number(code);
  const hasCloud = cloudCoverPct !== null && cloudCoverPct !== undefined && cloudCoverPct !== ""
    && Number.isFinite(Number(cloudCoverPct));
  // Cloud cover is always the real cloud_cover value (current or hourly);
  // the typical coverage per code is only a fallback when it is missing.
  const cloud = hasCloud
    ? Math.max(0, Math.min(1, Number(cloudCoverPct) / 100))
    : Math.max(0, Math.min(1, cloudForCode(code) / 100));
  const c = { cloud, rain: 0, snow: 0, fog: 0, thunder: false, wind: 0, precipProb: 0 };

  if (code === 45 || code === 48) c.fog = 1.0;
  else if ([51, 53, 55, 56, 57].includes(code)) c.rain = 0.32;
  else if (code === 61 || code === 80) c.rain = 0.55;
  else if (code === 63 || code === 66 || code === 81) c.rain = 0.78;
  else if (code === 65 || code === 67 || code === 82) c.rain = 1.0;
  else if (code === 71 || code === 77) c.snow = 0.45;
  else if (code === 73) c.snow = 0.72;
  else if (code === 75) c.snow = 1.0;
  else if (code === 85) c.snow = 0.55;
  else if (code === 86) c.snow = 0.95;
  else if (code === 95) { c.rain = 0.8; c.thunder = true; }
  else if (code === 96 || code === 99) { c.rain = 1.0; c.thunder = true; }

  // When the measured precipitation rate is available, it drives the visual
  // rain/snow intensity instead of the code alone.
  const hasRate = precipRateMmH !== null && precipRateMmH !== undefined && precipRateMmH !== ""
    && Number.isFinite(Number(precipRateMmH));
  if (hasRate && (c.rain > 0 || c.snow > 0)) {
    const lvl = precipRateLevel(precipRateMmH);
    if (c.rain > 0) c.rain = lvl;
    if (c.snow > 0) c.snow = lvl;
  }

  c.wind = Math.max(0, Math.min(1, (Number(windKmh) || 0) / 55));
  return c;
}

// Typical cloud cover (%) for a forecast-hour code.
// Doesn't use the current cover as a minimum (improvement over desktop).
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

// Offline fallback state: sunny cycle with the city timezone
// (or the system one if unknown), never UTC.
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
    rawCode: 0,
    cloudCover: 10,
    windSpeed: 6,
    precipitation: 0,
    precipRate: 0,
    sunrise,
    sunset,
    nextSunrise: sunrise + 86400000,
    nextSunset: sunset + 86400000,
    hourlyTemps: temps,
    nextDayTemp: temps[0],
    hourlyCodes: new Array(24).fill(0),
    hourlyCloud: new Array(24).fill(10),
    hourlyPrecip: new Array(24).fill(0),
    hourlyPrecipProb: new Array(24).fill(5),
    hourlyWind: new Array(24).fill(6),
    fetchedOk: false,
    error: "Offline",
    updatedAt: Date.now(),
    localDateISO: pseudoDateISO(nowP),
  };
}

// ------------------------------------------------------------------- HTTP
async function fetchJson(url, params, { fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch not available");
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
  const { lang, ...fetchOpts } = opts;
  const language = lang === "es" ? "es" : "en";
  const data = await fetchJson(GEOCODE_URL, { name: q, count: 6, language, format: "json" }, { timeoutMs: 7000, ...fetchOpts });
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
    const { lang, ...fetchOpts } = opts;
    const localityLanguage = lang === "es" ? "es" : "en";
    const data = await fetchJson(REVERSE_URL, {
      latitude: Number(lat).toFixed(4),
      longitude: Number(lon).toFixed(4),
      localityLanguage,
    }, { timeoutMs: 6000, ...fetchOpts });
    const name = data.city || data.locality || data.principalSubdivision || "";
    const country = data.countryName || "";
    const countryCode = data.countryCode || "";
    if (!name) throw new Error("no name");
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
      "temperature_2m", "apparent_temperature", "precipitation",
      "weather_code", "cloud_cover", "wind_speed_10m",
    ].join(","),
    hourly: "temperature_2m,weather_code,precipitation_probability,precipitation,cloud_cover,wind_speed_10m",
    daily: "sunrise,sunset",
    timezone: "auto",
    forecast_days: 3,
    wind_speed_unit: "kmh",
  };
  const data = await fetchJson(FORECAST_URL, params, opts);
  const offset = Number(data.utc_offset_seconds ?? 0);
  const tzName = String(data.timezone || "");
  const nowP = Date.now() + offset * 1000;
  const current = data.current || {};
  // Index hourly/daily with the date reported by the API (current.time), not
  // the device clock: a wrong clock or a request crossing midnight cannot
  // shift the forecast to another day.
  const today = typeof current.time === "string" && /^\d{4}-\d{2}-\d{2}/.test(current.time)
    ? current.time.slice(0, 10)
    : pseudoDateISO(nowP);
  const tomorrow = (() => {
    const [y, m, d] = today.split("-").map(Number);
    return pseudoDateISO(Date.UTC(y, m - 1, d + 1));
  })();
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
  const precsH = hourly.precipitation || [];
  const cloudsH = hourly.cloud_cover || [];
  const winds = hourly.wind_speed_10m || [];
  const byHourT = new Array(24).fill(null);
  const byHourC = new Array(24).fill(null);
  const byHourP = new Array(24).fill(0);
  const byHourPr = new Array(24).fill(null);
  const byHourCl = new Array(24).fill(null);
  const byHourW = new Array(24).fill(null);
  let nextDayTemp = null;
  for (let i = 0; i < times.length; i++) {
    const ts = String(times[i]);
    // Tomorrow 00:00 temperature: used by the 23:xx preview interpolation.
    if (nextDayTemp === null && ts.startsWith(tomorrow) && Number(ts.slice(11, 13)) === 0
        && temps[i] !== null && temps[i] !== undefined) {
      nextDayTemp = Number(temps[i]);
    }
    if (!ts.startsWith(today)) continue;
    const h = Number(ts.slice(11, 13));
    if (!(h >= 0 && h < 24)) continue;
    if (temps[i] !== null && temps[i] !== undefined) byHourT[h] = Number(temps[i]);
    if (codes[i] !== null && codes[i] !== undefined) byHourC[h] = Number(codes[i]);
    if (preps[i] !== null && preps[i] !== undefined) byHourP[h] = Number(preps[i]);
    if (precsH[i] !== null && precsH[i] !== undefined) byHourPr[h] = Number(precsH[i]);
    if (cloudsH[i] !== null && cloudsH[i] !== undefined) byHourCl[h] = Number(cloudsH[i]);
    if (winds[i] !== null && winds[i] !== undefined) byHourW[h] = Number(winds[i]);
  }
  const rawCurrentCode = Number(current.weather_code ?? 0);
  const currentTemp = Number(current.temperature_2m ?? 26);
  const currentWind = Number(current.wind_speed_10m ?? 0);
  const currentPrecip = Number(current.precipitation ?? 0) || 0;
  const hasCurrentCloud = current.cloud_cover !== null && current.cloud_cover !== undefined
    && current.cloud_cover !== "" && Number.isFinite(Number(current.cloud_cover));
  const currentCloud = hasCurrentCloud ? Number(current.cloud_cover) : cloudForCode(rawCurrentCode);
  // current.precipitation accumulates over current.interval seconds (15 min).
  const currentPeriodMin = (Number(current.interval) || 900) / 60;
  const currentPrecipRate = currentPeriodMin > 0 ? (currentPrecip * 60) / currentPeriodMin : 0;
  const currentCode = effectiveCode(rawCurrentCode, currentPrecip, currentCloud, currentPeriodMin, currentTemp);
  const fallbackTemp = Number.isFinite(currentTemp) ? currentTemp : 26;
  const hourlyTemps = byHourT.map((v) => (v === null ? fallbackTemp : v));
  const hourlyRawCodes = byHourC.map((v) => (v === null ? rawCurrentCode : v));
  const hourlyCloud = byHourCl.map((v, h) => (
    v === null ? (byHourC[h] === null ? currentCloud : cloudForCode(hourlyRawCodes[h])) : v
  ));
  // hourly.precipitation accumulates over the preceding hour (60 min).
  const hourlyPrecip = byHourPr.map((v) => (v === null ? 0 : v));
  const hourlyCodes = hourlyRawCodes.map((v, h) => effectiveCode(v, hourlyPrecip[h], hourlyCloud[h], 60, hourlyTemps[h]));
  const hourlyWind = byHourW.map((v) => (v === null ? currentWind : v));

  return {
    city: loc.name,
    country: loc.country || "",
    timezone: tzName,
    utcOffsetSeconds: offset,
    temp: currentTemp,
    feelsLike: Number(current.apparent_temperature ?? currentTemp),
    code: currentCode,
    rawCode: rawCurrentCode,
    cloudCover: currentCloud,
    windSpeed: currentWind,
    precipitation: currentPrecip,
    precipRate: currentPrecipRate,
    sunrise,
    sunset,
    nextSunrise,
    nextSunset,
    hourlyTemps,
    nextDayTemp,
    hourlyCodes,
    hourlyCloud,
    hourlyPrecip,
    hourlyPrecipProb: byHourP,
    hourlyWind,
    fetchedOk: true,
    error: null,
    updatedAt: Date.now(),
    localDateISO: today,
  };
}

// -------------------------------------------------- offline cache (localStorage)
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
  } catch { /* quota */ }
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
    // Normalize states cached before effective codes / hourly cloud existed.
    if (state.rawCode === undefined) {
      state.rawCode = state.code;
      state.code = effectiveCode(state.rawCode, state.precipitation, state.cloudCover, 15, state.temp);
      if (Array.isArray(state.hourlyCodes)) {
        state.hourlyCodes = state.hourlyCodes.map((c) => effectiveCode(c, null, cloudForCode(c), 60));
      }
    }
    if (!Array.isArray(state.hourlyCloud) || state.hourlyCloud.length !== 24) state.hourlyCloud = null;
    if (!Array.isArray(state.hourlyPrecip) || state.hourlyPrecip.length !== 24) state.hourlyPrecip = null;
    if (state.nextDayTemp === undefined) state.nextDayTemp = null;
    if (state.precipRate === undefined || state.precipRate === null) {
      state.precipRate = Number.isFinite(Number(state.precipitation)) ? Number(state.precipitation) * 4 : null;
    }
    const age = (nowMs - Number(payload.savedAt || 0)) / 1000;
    if (age > 6 * 3600) return null; // stale cache: use fallback, not yesterday's data
    const today = pseudoDateISO(cityNowPseudo(state, nowMs));
    if (state.localDateISO && state.localDateISO !== today) return null;
    state.fetchedOk = true;
    state.error = null;
    return state;
  } catch {
    return null;
  }
}

// ---------------------------------------------------- render context
// Builds the "env" (target time/weather) for the real time or for the
// timeline preview (city pseudo-ms).
export function buildRenderContext(state, previewPseudoMs = null, nowMs = Date.now(), lang = "en") {
  const liveNow = cityNowPseudo(state, nowMs);
  const nowP = previewPseudoMs ?? liveNow;
  const p = pseudoParts(nowP);
  const hour = p.hour;
  const temps = state.hourlyTemps?.length === 24 ? state.hourlyTemps : new Array(24).fill(22);
  const codes = state.hourlyCodes?.length === 24 ? state.hourlyCodes : new Array(24).fill(0);
  const preps = state.hourlyPrecipProb?.length === 24 ? state.hourlyPrecipProb : new Array(24).fill(0);
  const winds = state.hourlyWind?.length === 24 ? state.hourlyWind : new Array(24).fill(state.windSpeed ?? 6);

  const hourlyPrecip = Array.isArray(state.hourlyPrecip) && state.hourlyPrecip.length === 24
    ? state.hourlyPrecip : null;
  let temp, code, windKmh, cloudPct, precipRate;
  if (previewPseudoMs === null || previewPseudoMs === undefined) {
    temp = state.temp;
    code = state.code;
    windKmh = state.windSpeed;
    cloudPct = state.cloudCover;
    precipRate = state.precipRate !== null && state.precipRate !== undefined && state.precipRate !== ""
      ? Number(state.precipRate)
      : (Number.isFinite(Number(state.precipitation)) ? Number(state.precipitation) * 4 : null);
  } else {
    const t0 = temps[hour];
    const nextT = state.nextDayTemp !== null && state.nextDayTemp !== undefined && state.nextDayTemp !== ""
      && Number.isFinite(Number(state.nextDayTemp)) ? Number(state.nextDayTemp) : t0;
    const t1 = hour === 23 ? nextT : temps[hour + 1];
    temp = t0 + (t1 - t0) * (p.minute / 60);
    code = codes[hour];
    windKmh = winds[hour];
    cloudPct = Array.isArray(state.hourlyCloud) && state.hourlyCloud.length === 24
      ? state.hourlyCloud[hour]
      : cloudForCode(code);
    precipRate = hourlyPrecip ? hourlyPrecip[hour] : null;
  }
  const cond = weatherConditions(code, cloudPct, windKmh, precipRate);
  cond.precipProb = Math.max(0, Math.min(1, (Number(preps[hour]) || 0) / 100));
  const sunr = state.sunrise;
  const suns = state.sunset;
  const isDay = Boolean(sunr && suns && sunr <= nowP && nowP <= suns);
  let text = describeWeather(code, isDay, hour, lang);
  if (!state.fetchedOk && state.error) {
    text = state.error === "Offline" ? translate(lang, "offline.short") : state.error;
  }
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

// --------------------------------------------------------------- distance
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
