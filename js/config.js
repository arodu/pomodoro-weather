// Configuración persistente en localStorage.
// Módulo puro (sin DOM) para poder probarlo con Node.

export const STORAGE_PREFIX = "clima-pomodoro-pwa";
export const CONFIG_KEY = `${STORAGE_PREFIX}:config:v1`;
export const WEATHER_CACHE_KEY = `${STORAGE_PREFIX}:weather:v1`;

export const DEFAULT_LOCATION = Object.freeze({
  name: "San Juan de los Morros",
  country: "Venezuela",
  countryCode: "VE",
  latitude: 9.9115,
  longitude: -67.3583,
  source: "default",
});

export const ACCENT_KEYS = ["Idle", "Work", "Break", "LongBreak", "Paused"];

export const DEFAULT_ACCENTS = Object.freeze({
  Idle: "#f6ecd2",
  Work: "#ff6b6b",
  Break: "#77dd77",
  LongBreak: "#87ceeb",
  Paused: "#d3d3d3",
});

export function defaultConfig() {
  return {
    version: 1,
    scene: "morros",
    // null = aún no hay ubicación guardada (se pregunta al usuario la 1ª vez)
    location: null,
    // Si viaja: al abrir / volver a la pestaña se comprueba la posición y se
    // actualiza la ubicación si está a más de travelThresholdKm.
    followLocation: true,
    travelThresholdKm: 25,
    weather: { refreshMinutes: 10 },
    times: { work: 25, break: 5, longBreak: 15 },
    longBreakInterval: 4,
    autoStartBreak: true,
    autoStartWork: false,
    colors: { ...DEFAULT_ACCENTS },
    sounds: { enabled: true, volume: 0.7 },
    notifications: { enabled: true },
    display: { hour12: false },
  };
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function isHexColor(v) {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

export function mergeDeep(base, extra) {
  if (!isObj(base) || !isObj(extra)) return base;
  const out = { ...base };
  for (const k of Object.keys(extra)) {
    if (isObj(base[k]) && isObj(extra[k])) out[k] = mergeDeep(base[k], extra[k]);
    else if (extra[k] !== undefined) out[k] = extra[k];
  }
  return out;
}

const clampNum = (v, lo, hi, fallback) => {
  // Un campo vacío/null no es un 0 válido: usa el valor por defecto.
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
};

export function sanitizeLocation(loc) {
  if (!isObj(loc)) return null;
  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return {
    name: String(loc.name || `${lat.toFixed(2)}, ${lon.toFixed(2)}`).slice(0, 80),
    country: String(loc.country || "").slice(0, 60),
    countryCode: String(loc.countryCode || "").slice(0, 4).toUpperCase(),
    latitude: Math.round(lat * 10000) / 10000,
    longitude: Math.round(lon * 10000) / 10000,
    source: ["gps", "search", "default"].includes(loc.source) ? loc.source : "default",
  };
}

export function sanitizeConfig(input) {
  const d = defaultConfig();
  const src = isObj(input) ? input : {};
  const out = mergeDeep(d, {});

  out.scene = "morros";
  out.location = sanitizeLocation(src.location);
  out.followLocation = src.followLocation !== false;
  out.travelThresholdKm = clampNum(src.travelThresholdKm, 5, 500, d.travelThresholdKm);

  const w = isObj(src.weather) ? src.weather : {};
  out.weather = { refreshMinutes: clampNum(w.refreshMinutes, 5, 120, d.weather.refreshMinutes) };

  const t = isObj(src.times) ? src.times : {};
  out.times = {
    work: clampNum(t.work, 1, 180, d.times.work),
    break: clampNum(t.break, 1, 90, d.times.break),
    longBreak: clampNum(t.longBreak, 1, 120, d.times.longBreak),
  };
  out.longBreakInterval = Math.round(clampNum(src.longBreakInterval, 1, 12, d.longBreakInterval));
  out.autoStartBreak = src.autoStartBreak !== false;
  out.autoStartWork = src.autoStartWork === true;

  out.colors = { ...defaultConfig().colors };
  if (isObj(src.colors)) {
    for (const k of ACCENT_KEYS) {
      if (isHexColor(src.colors[k])) out.colors[k] = src.colors[k].toLowerCase();
    }
  }

  const s = isObj(src.sounds) ? src.sounds : {};
  out.sounds = {
    enabled: s.enabled !== false,
    volume: clampNum(s.volume, 0, 1, d.sounds.volume),
  };
  const n = isObj(src.notifications) ? src.notifications : {};
  out.notifications = { enabled: n.enabled !== false };
  const disp = isObj(src.display) ? src.display : {};
  out.display = { hour12: disp.hour12 === true };
  return out;
}

function getStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadConfig(storage) {
  const st = getStorage(storage);
  if (!st) return defaultConfig();
  try {
    const raw = st.getItem(CONFIG_KEY);
    if (!raw) return defaultConfig();
    return sanitizeConfig(JSON.parse(raw));
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(config, storage) {
  const clean = sanitizeConfig(config);
  const st = getStorage(storage);
  if (st) {
    try {
      st.setItem(CONFIG_KEY, JSON.stringify(clean));
    } catch {
      /* cuota llena o modo privado: la app sigue funcionando en memoria */
    }
  }
  return clean;
}

export function clearStoredConfig(storage) {
  const st = getStorage(storage);
  if (st) {
    try {
      st.removeItem(CONFIG_KEY);
    } catch {
      /* ignorar */
    }
  }
}
