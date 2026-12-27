// Weather Pomodoro PWA: UI orchestration, weather, location/travel, pomodoro and scene.

import {
  loadConfig, saveConfig, sanitizeConfig, clearStoredConfig, defaultConfig,
  DEFAULT_LOCATION, WEATHER_CACHE_KEY, loadGarden, saveGarden,
} from "./config.js";
import {
  fetchForecast, geocodeCity, reverseGeocode, loadWeatherCache, saveWeatherCache,
  fallbackState, buildRenderContext, cityNowPseudo, pseudoParts, formatCityTime,
  formatCityDate, shouldRelocate,
} from "./weather.js";
import { PomodoroTimer } from "./pomodoro.js";
import { gardenAfterWork, emptyGarden } from "./conuco.js";
import { SceneRenderer, sceneCanvasSize, layoutModeFor, pomodoroActivity } from "./scene.js";
import { makeTranslator, resolveLanguage } from "./i18n.js";

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $("scene"),
  city: $("city"), condition: $("condition"), date: $("date"), temp: $("temp"),
  tempWrap: $("tempWrap"), settingsBtn: $("settingsBtn"),
  statusPill: $("statusPill"), offlineBadge: $("offlineBadge"),
  onboarding: $("onboarding"),
  obUseGps: $("obUseGps"), obUseDefault: $("obUseDefault"), obSearch: $("obSearch"),
  obSearchBtn: $("obSearchBtn"), obResults: $("obResults"), obMsg: $("obMsg"),
  timerLabel: $("timerLabel"), modeChip: $("modeChip"), activityChip: $("activityChip"),
  btnPlay: $("btnPlay"), btnReset: $("btnReset"),
  iconPlay: $("iconPlay"), iconPause: $("iconPause"),
  timeline: $("timeline"), bars: $("bars"), toast: $("toast"),
  dialog: $("settingsDialog"), form: $("settingsForm"),
  closeSettings: $("closeSettings"), cancelSettings: $("cancelSettings"), saveSettings: $("saveSettings"),
  locCurrent: $("locCurrent"), setGpsBtn: $("setGpsBtn"), gpsMsg: $("gpsMsg"),
  locSearch: $("locSearch"), locSearchBtn: $("locSearchBtn"), locResults: $("locResults"),
  followLocation: $("followLocation"), travelKm: $("travelKm"),
  workMin: $("workMin"), breakMin: $("breakMin"), longBreakMin: $("longBreakMin"),
  interval: $("interval"), autoStartBreak: $("autoStartBreak"), autoStartWork: $("autoStartWork"),
  sceneActivities: $("sceneActivities"),
  soundsEnabled: $("soundsEnabled"), soundVolume: $("soundVolume"), testSoundBtn: $("testSoundBtn"),
  notificationsEnabled: $("notificationsEnabled"), notifPermBtn: $("notifPermBtn"), notifMsg: $("notifMsg"),
  colorIdle: $("colorIdle"), colorWork: $("colorWork"), colorBreak: $("colorBreak"),
  colorLongBreak: $("colorLongBreak"), colorPaused: $("colorPaused"),
  refreshMin: $("refreshMin"), clearWeatherBtn: $("clearWeatherBtn"), resetConfigBtn: $("resetConfigBtn"),
  language: $("language"), hour12: $("hour12"),
};

let config = loadConfig();
let weatherState = null;
let renderer = null;
let timer = null;
let garden = loadGarden(); // persistent conuco: crop, stage 0..4, planted/last grow day
let previewPseudo = null;
let scrubbing = false;
let pendingLocation; // undefined = no change; object = chosen in the dialog
let fetchInFlight = null;
let fetchInFlightKey = "";
let fetchSeq = 0;
let lastFetchAt = 0;
let weatherLoading = false; // true while the first weather for the current location is loading
let offlineState = null;    // null = online/ok | "cached" | "offline"
let lastTravelCheck = 0;
let toastTimer = null;
let audioCtx = null;
let barsEls = [];
let barSignature = "";
let lastLabels = {};
let rafStarted = false;
let lastFrameTs = 0;
let lang = "en";
let t = makeTranslator("en");
// Desktop host (pywebview) state
const DESKTOP_PARAM = new URLSearchParams(location.search).get("desktop") === "1";
const STANDALONE_PWA = !DESKTOP_PARAM && (((window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true));
let desktopHost = DESKTOP_PARAM;
let desktopApiObj = null;
let desktopBounds = null;   // last known native window bounds {x, y, width, height}
let desktopOnTop = true;
let desktopDragging = false;
let ctxMenu = null;
const REFRESH_CHECK_MS = 20000;
const TRAVEL_CHECK_GAP_MS = 15 * 60 * 1000;

// ---------------------------------------------------------------- UI helpers
function toast(msg, ms = 2600) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// ---------------------------------------------------------------- language
function browserLanguages() {
  try {
    if (navigator.languages && navigator.languages.length) return navigator.languages;
    return navigator.language ? [navigator.language] : [];
  } catch {
    return [];
  }
}

// Applies the current translator to every element marked with data-i18n*.
function applyStaticTranslations() {
  for (const el of document.querySelectorAll("[data-i18n]")) setText(el, t(el.getAttribute("data-i18n")));
  for (const el of document.querySelectorAll("[data-i18n-aria-label]")) el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria-label")));
  for (const el of document.querySelectorAll("[data-i18n-title]")) el.setAttribute("title", t(el.getAttribute("data-i18n-title")));
  for (const el of document.querySelectorAll("[data-i18n-placeholder]")) el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
}

// Resolves the effective UI language: "auto" -> browser language (English
// fallback), or the fixed "en"/"es" setting. Refreshes every label.
function applyLanguage() {
  lang = resolveLanguage(config.language, browserLanguages());
  t = makeTranslator(lang);
  document.documentElement.lang = lang;
  document.title = t("app.title");
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute("content", t("app.description"));
  applyStaticTranslations();
  lastLabels = {};
  refreshContextMenu();
  if (weatherState) updateLabelsNow();
}

// ---------------------------------------------------------------- desktop host
function desktopApi() {
  return (window.pywebview && window.pywebview.api) || desktopApiObj || null;
}

// Safe bridge call: resolves to undefined in the browser or when the API is missing.
function desktopCall(name, ...args) {
  const api = desktopApi();
  if (!api || typeof api[name] !== "function") return Promise.resolve(undefined);
  try {
    return Promise.resolve(api[name](...args)).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}

function dialogIsOpen() {
  return !!(els.dialog && (els.dialog.open || els.dialog.hasAttribute("open")));
}

// Installed desktop PWA: window-size presets (window.resizeTo works in app
// windows, is ignored in normal browser tabs; CSS hides the section there).
function resizeAppWindow(width, height) {
  const w = Math.max(100, Math.round(Number(width) || 340));
  const h = Math.max(100, Math.round(Number(height) || w));
  try {
    window.resizeTo(w, h);
  } catch { /* not allowed (browser tab) */ }
}

function bindWindowSizeButtons() {
  const wrap = document.getElementById("windowSizeBtns");
  if (!wrap) return;
  wrap.addEventListener("click", (ev) => {
    const btn = ev.target.closest && ev.target.closest("button[data-win-size]");
    if (!btn) return;
    const size = Number(btn.dataset.winSize) || 340;
    closeSettings();
    resizeAppWindow(size, size);
  });
}

// In the desktop host the window is expanded to a usable size while the
// settings dialog or the onboarding sheet is open (they do not fit in a mini
// window), then restored to the widget bounds.
function updateDesktopExpand() {
  if (!desktopHost) return;
  desktopCall("settings_mode", dialogIsOpen() || !els.onboarding.hidden);
}

function setOnboardingVisible(visible) {
  els.onboarding.hidden = !visible;
  updateDesktopExpand();
}

function initDesktopBridge() {
  const api = desktopApi();
  if (!api) return;
  desktopApiObj = api;
  if (!desktopHost) {
    desktopHost = true;
    document.documentElement.classList.add("desktop-host");
    fitRenderer();
    if (weatherState) updateLabelsNow();
  }
  document.documentElement.classList.add("desktop-app");
  buildResizeGrips();
  initContextMenu();
  getDesktopBounds().then(() => {
    syncDesktopState();
    updateDesktopExpand();
  });
  window.__desktopReady = true;
}

function syncDesktopState() {
  const app = document.getElementById("app");
  if (!app) return;
  app.classList.toggle("dragging", desktopDragging);
  app.classList.toggle("on-top", !!desktopOnTop);
}

async function getDesktopBounds() {
  const api = desktopApi();
  if (api && typeof api.get_bounds === "function") {
    try {
      const b = await api.get_bounds();
      if (b && typeof b.width === "number") {
        desktopBounds = b;
        if (typeof b.on_top === "boolean") desktopOnTop = b.on_top;
        return b;
      }
    } catch { /* ignore */ }
  }
  return desktopBounds;
}

function startWindowDrag(ev) {
  if (ev.button !== 0 || !desktopApi()) return;
  const target = ev.target;
  if (target && target.closest && target.closest("button, input, select, textarea, a, label, dialog, .sheet-backdrop, #ctxMenu, .resize-grip, .no-drag")) return;
  if (dialogIsOpen() || !els.onboarding.hidden) return;
  if (!desktopBounds) return;
  const start = { x: desktopBounds.x, y: desktopBounds.y };
  const startPtr = { x: ev.clientX, y: ev.clientY };
  let pending = null, raf = 0, moved = false;
  const apply = () => {
    raf = 0;
    if (!pending) return;
    desktopCall("move_to", pending.x, pending.y).then((b) => {
      if (b && typeof b.x === "number") desktopBounds = b;
    });
  };
  const move = (e) => {
    const dx = e.clientX - startPtr.x, dy = e.clientY - startPtr.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
    if (!moved) { moved = true; desktopDragging = true; syncDesktopState(); }
    pending = { x: Math.round(start.x + dx), y: Math.round(start.y + dy) };
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (moved) {
      if (pending) desktopCall("move_to", pending.x, pending.y).then((b) => { if (b && typeof b.x === "number") desktopBounds = b; });
      desktopCall("save_state");
    }
    desktopDragging = false;
    syncDesktopState();
  };
  try { if (target && target.setPointerCapture) target.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function buildResizeGrips() {
  if (document.getElementById("resizeGrips")) return;
  const wrap = document.createElement("div");
  wrap.id = "resizeGrips";
  wrap.setAttribute("aria-hidden", "true");
  for (const dir of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
    const g = document.createElement("div");
    g.className = "resize-grip grip-" + dir;
    g.dataset.dir = dir;
    g.addEventListener("pointerdown", (ev) => startGripResize(ev, g, dir));
    wrap.appendChild(g);
  }
  document.body.appendChild(wrap);
}

function startGripResize(ev, grip, dir) {
  if (ev.button !== 0 || !desktopApi() || !desktopBounds) return;
  ev.preventDefault();
  ev.stopPropagation();
  const startPtr = { x: ev.clientX, y: ev.clientY };
  const start = { x: desktopBounds.x, y: desktopBounds.y, width: desktopBounds.width, height: desktopBounds.height };
  const MIN = 120;
  let pending = null, raf = 0;
  const apply = () => {
    raf = 0;
    if (!pending) return;
    desktopCall("set_bounds", pending.x, pending.y, pending.width, pending.height).then((b) => {
      if (b && typeof b.width === "number") desktopBounds = b;
    });
  };
  const move = (e) => {
    const dx = e.clientX - startPtr.x, dy = e.clientY - startPtr.y;
    let { x, y, width, height } = start;
    if (dir.includes("e")) width = start.width + dx;
    if (dir.includes("s")) height = start.height + dy;
    if (dir.includes("w")) { width = start.width - dx; x = start.x + dx; }
    if (dir.includes("n")) { height = start.height - dy; y = start.y + dy; }
    if (width < MIN) { if (dir.includes("w")) x -= (MIN - width); width = MIN; }
    if (height < MIN) { if (dir.includes("n")) y -= (MIN - height); height = MIN; }
    pending = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const up = () => {
    grip.removeEventListener("pointermove", move);
    grip.removeEventListener("pointerup", up);
    grip.removeEventListener("pointercancel", up);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (pending) {
      desktopCall("set_bounds", pending.x, pending.y, pending.width, pending.height).then((b) => {
        if (b && typeof b.width === "number") desktopBounds = b;
        desktopCall("save_state");
      });
    }
  };
  try { grip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
  grip.addEventListener("pointermove", move);
  grip.addEventListener("pointerup", up);
  grip.addEventListener("pointercancel", up);
}

// The context menu works in the pywebview desktop host (native bridge) and in
// the installed PWA / standalone app window (window.resizeTo, window.close).
function contextMenuEnabled() {
  return desktopHost || STANDALONE_PWA;
}

function contextWindowSize() {
  if (desktopHost && desktopBounds && typeof desktopBounds.width === "number") {
    return { w: Math.round(desktopBounds.width), h: Math.round(desktopBounds.height) };
  }
  return { w: Math.round(window.innerWidth || 0), h: Math.round(window.innerHeight || 0) };
}

function initContextMenu() {
  ctxMenu = document.getElementById("ctxMenu");
  if (!ctxMenu || ctxMenu.dataset.bound) return;
  ctxMenu.dataset.bound = "1";
  ctxMenu.addEventListener("click", (ev) => {
    const btn = ev.target.closest && ev.target.closest("button[data-action]");
    if (!btn || btn.disabled) return;
    ev.preventDefault();
    ev.stopPropagation();
    const action = btn.dataset.action;
    hideContextMenu();
    if (action === "toggle") {
      previewPseudo = null;
      scrubbing = false;
      timer.toggle(Date.now());
      updateLabelsNow();
    } else if (action === "reset") {
      resetPomodoro();
    } else if (action === "refresh") {
      refreshWeather(true);
    } else if (action === "size") {
      const size = Math.max(100, Math.round(Number(btn.dataset.size) || 340));
      if (desktopHost) {
        desktopCall("set_size", size, size).then((b) => { if (b && typeof b.width === "number") desktopBounds = b; });
      } else if (STANDALONE_PWA) {
        resizeAppWindow(size, size);
      }
    } else if (action === "ontop") {
      if (!desktopHost) return;
      desktopCall("set_on_top", !desktopOnTop).then((b) => {
        if (b && typeof b.on_top === "boolean") desktopOnTop = b.on_top;
        syncDesktopState();
      });
    } else if (action === "settings") {
      openSettings();
    } else if (action === "quit") {
      if (desktopHost) desktopCall("quit");
    } else if (action === "close") {
      try { window.close(); } catch { /* not allowed */ }
    }
  });
}

function refreshContextMenu() {
  if (!ctxMenu) return;
  const toggle = document.getElementById("ctxToggleLabel");
  if (toggle) {
    const key = timer && timer.running ? "ctx.pause" : timer && timer.paused ? "ctx.resume" : "ctx.start";
    setText(toggle, t(key));
  }
  const reset = document.getElementById("ctxResetBtn");
  if (reset) reset.disabled = !(timer && timer.active);
  ctxMenu.classList.toggle("ctx-pwa", !desktopHost);
  const mark = document.getElementById("ctxOnTopMark");
  if (mark) mark.style.visibility = desktopOnTop ? "visible" : "hidden";
  const cur = contextWindowSize();
  const sizeNow = document.getElementById("ctxSizeNow");
  if (sizeNow) sizeNow.textContent = cur.w > 0 ? `(${cur.w} px)` : "";
  for (const btn of ctxMenu.querySelectorAll("button[data-action='size']")) {
    const size = Number(btn.dataset.size) || 0;
    btn.classList.toggle("active", cur.w > 0 && Math.abs(cur.w - size) <= 2 && Math.abs(cur.h - size) <= 2);
  }
}

function showContextMenu(x, y) {
  if (!ctxMenu) return;
  refreshContextMenu();
  // Measure from the top-left corner: a fixed element's shrink-to-fit width
  // depends on its `left`, and a stale position could squash the menu.
  ctxMenu.style.left = "0px";
  ctxMenu.style.top = "0px";
  ctxMenu.hidden = false;
  const r = ctxMenu.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const left = Math.min(Math.max(4, x), Math.max(4, vw - r.width - 4));
  const top = Math.min(Math.max(4, y), Math.max(4, vh - r.height - 4));
  ctxMenu.style.left = left + "px";
  ctxMenu.style.top = top + "px";
}

function hideContextMenu() {
  if (ctxMenu) ctxMenu.hidden = true;
}

function effectiveLocation() {
  return config.location || DEFAULT_LOCATION;
}

function locationLabel(loc) {
  if (!loc) return t("location.none");
  return loc.country ? `${loc.name}, ${loc.country}` : loc.name;
}

function locCoordsKey(loc) {
  return loc ? `${Number(loc.latitude).toFixed(3)},${Number(loc.longitude).toFixed(3)}` : "";
}

// -------------------------------------------------------------------- theme
function accentColor(key) {
  return config.colors[key] || "#f6ecd2";
}

function applyTheme() {
  const key = timer.accentKey;
  const accent = accentColor(key);
  document.documentElement.style.setProperty("--accent", accent);
  document.documentElement.style.setProperty("--knob", timer.active ? accent : "#f6ecd2");
}

function applyBandColor() {
  if (!renderer) return;
  const c = renderer.bandColor;
  if (!c) return;
  document.documentElement.style.setProperty("--band-rgb", `${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}`);
}

// ------------------------------------------------------------- audio / notify
function ensureAudio() {
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  } catch { /* no audio */ }
}

function playChime(volume = 0.7) {
  try {
    ensureAudio();
    if (!audioCtx) return false;
    const v = Math.max(0.0002, 0.25 * Math.max(0, Math.min(1, Number(volume) || 0)));
    const t0 = audioCtx.currentTime;
    for (const [freq, delay] of [[880, 0], [1174.7, 0.18], [1318.5, 0.34]]) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(v, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.5);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + delay);
      osc.stop(t0 + delay + 0.55);
    }
    return true;
  } catch { return false; }
}

function handleAlert(kind) {
  const isWork = kind === "work_finished";
  const body = isWork ? t("alert.workBody") : t("alert.breakBody");
  if (config.notifications.enabled) {
    if (desktopHost) {
      const icon = new URL("./assets/icon-192.png", location.href).href;
      desktopCall("notify", "Pomodoro", body, icon).then((ok) => {
        if (!ok && "Notification" in window && Notification.permission === "granted") {
          try {
            new Notification("Pomodoro", { body, icon: "./assets/icon-192.png", tag: "clima-pomodoro" });
          } catch { /* ignore */ }
        }
      });
    } else if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification("Pomodoro", { body, icon: "./assets/icon-192.png", tag: "clima-pomodoro" });
      } catch { /* some browsers require a SW; ignore */ }
    }
  }
  if (config.sounds.enabled) {
    const ok = playChime(config.sounds.volume);
    if (!ok && desktopHost) desktopCall("play_sound");
  }
  toast(isWork ? t("alert.workToast") : t("alert.breakToast"));
}

// ------------------------------------------------------------------ weather
async function refreshWeather(force = false) {
  const loc = effectiveLocation();
  const key = locCoordsKey(loc);
  // Reuse the in-flight request only if it targets the same location and force is false.
  if (fetchInFlight && !force && fetchInFlightKey === key) return fetchInFlight;
  const seq = ++fetchSeq;
  fetchInFlightKey = key;
  const run = (async () => {
    // No real data yet for this location: show an honest loading HUD (not the
    // fallback weather) until the request succeeds or fails.
    if (!(weatherState && weatherState.fetchedOk) && !weatherLoading) {
      weatherLoading = true;
      updateLabelsNow();
    }
    try {
      const st = await fetchForecast(loc);
      if (seq !== fetchSeq) return; // stale response: location changed or a newer request exists
      weatherLoading = false;
      offlineState = null;
      weatherState = st;
      saveWeatherCache(st, loc);
      lastFetchAt = Date.now();
      updateLabelsNow();
    } catch {
      if (seq !== fetchSeq) return;
      weatherLoading = false;
      lastFetchAt = Date.now();
      const cached = loadWeatherCache(loc);
      if (cached) {
        weatherState = cached;
        offlineState = "cached";
      } else {
        if (!weatherState || !weatherState.fetchedOk) {
          weatherState = fallbackState(loc);
          previewPseudo = null;
          scrubbing = false;
        }
        offlineState = "offline";
      }
      updateLabelsNow();
    } finally {
      if (fetchInFlight === run) {
        fetchInFlight = null;
        fetchInFlightKey = "";
      }
    }
  })();
  fetchInFlight = run;
  return run;
}

function scheduleRefreshCheck() {
  setInterval(() => {
    if (document.hidden) return;
    if (Date.now() - lastFetchAt >= config.weather.refreshMinutes * 60000) refreshWeather();
  }, REFRESH_CHECK_MS);
}

// -------------------------------------------------------------- geolocation
function getGpsPosition({ timeout = 10000, maximumAge = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error(t("gps.unsupported")));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => {
        const msg = err && err.code === 1
          ? t("gps.denied")
          : err && err.code === 3
            ? t("gps.timeout")
            : t("gps.failed");
        reject(new Error(msg));
      },
      { enableHighAccuracy: false, timeout, maximumAge }
    );
  });
}

async function getGpsLocation() {
  const coords = await getGpsPosition();
  return reverseGeocode(coords.latitude, coords.longitude, { lang });
}

async function geolocationPermission() {
  try {
    if (navigator.permissions && navigator.permissions.query) {
      return (await navigator.permissions.query({ name: "geolocation" })).state;
    }
  } catch { /* no Permissions API */ }
  return "prompt";
}

// Checks whether the user travelled and updates the location automatically.
// Only automatic if the geolocation permission is ALREADY granted: never
// asks for permission here (use onboarding or the dialog to pick GPS).
// `force` only skips the 15 min limit between checks.
async function maybeTravelCheck(force = false) {
  if (!config.followLocation || !config.location) return;
  const now = Date.now();
  if (!force && now - lastTravelCheck < TRAVEL_CHECK_GAP_MS) return;
  if ((await geolocationPermission()) !== "granted") return;
  lastTravelCheck = now;
  try {
    const coords = await getGpsPosition({ timeout: 7000, maximumAge: 600000 });
    if (!shouldRelocate(config.location, coords, config.travelThresholdKm)) return;
    const loc = await reverseGeocode(coords.latitude, coords.longitude, { lang });
    if (locCoordsKey(loc) === locCoordsKey(config.location)) return;
    config = saveConfig({ ...config, location: loc });
    toast(t("location.updated", { name: loc.name }), 3200);
    setWeatherForLocation(loc);
    refreshWeather(true);
  } catch { /* silent: do not bother if GPS/permission is unavailable */ }
}

// Shows cached data for a location when available, otherwise the fallback
// scene flagged as loading until refreshWeather() resolves.
function setWeatherForLocation(loc) {
  const target = loc || DEFAULT_LOCATION;
  const cached = loadWeatherCache(target);
  weatherState = cached || fallbackState(target);
  offlineState = null;
  weatherLoading = !cached;
  barSignature = "";
  previewPseudo = null;
  scrubbing = false;
  updateLabelsNow();
}

async function applyLocationChoice(loc, { showToast = true } = {}) {
  config = saveConfig({ ...config, location: loc });
  setOnboardingVisible(false);
  setWeatherForLocation(loc);
  if (showToast) toast(t("location.set", { name: loc.name }));
  await refreshWeather(true);
}

// ------------------------------------------------------------ onboarding
function bindSearch(input, btn, results, onPick) {
  let seq = 0;
  async function run() {
    const q = input.value.trim();
    if (q.length < 2) return;
    const my = ++seq;
    results.innerHTML = `<p class="msg">${t("search.searching")}</p>`;
    try {
      const list = await geocodeCity(q, { lang });
      if (my !== seq) return;
      results.innerHTML = "";
      if (!list.length) {
        results.innerHTML = `<p class="msg">${t("search.noResults")}</p>`;
        return;
      }
      for (const r of list.slice(0, 5)) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "result-btn";
        b.textContent = r.label;
        b.addEventListener("click", () => onPick(r));
        results.appendChild(b);
      }
    } catch {
      if (my === seq) results.innerHTML = `<p class="msg error">${t("search.failed")}</p>`;
    }
  }
  btn.addEventListener("click", run);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); run(); }
  });
}

function cityFromGeo(r) {
  return {
    name: r.name,
    country: r.country || "",
    countryCode: r.countryCode || "",
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    source: "search",
  };
}

function initOnboarding() {
  els.obUseGps.addEventListener("click", async () => {
    els.obUseGps.disabled = true;
    els.obMsg.className = "msg";
    els.obMsg.textContent = t("gps.getting");
    try {
      const loc = await getGpsLocation();
      els.obMsg.textContent = "";
      await applyLocationChoice(loc);
    } catch (err) {
      els.obMsg.className = "msg error";
      els.obMsg.textContent = err.message || t("gps.failed");
    } finally {
      els.obUseGps.disabled = false;
    }
  });
  els.obUseDefault.addEventListener("click", async () => {
    await applyLocationChoice({ ...DEFAULT_LOCATION, source: "default" });
  });
  bindSearch(els.obSearch, els.obSearchBtn, els.obResults, async (r) => {
    els.obMsg.textContent = "";
    await applyLocationChoice(cityFromGeo(r));
  });
}

// -------------------------------------------------------------- settings dialog
function fillSettingsForm() {
  pendingLocation = undefined;
  els.locCurrent.textContent = locationLabel(config.location);
  els.gpsMsg.textContent = "";
  els.notifMsg.textContent = "";
  els.locSearch.value = "";
  els.locResults.innerHTML = "";
  els.language.value = config.language;
  els.hour12.checked = !!config.display.hour12;
  els.followLocation.checked = !!config.followLocation;
  els.travelKm.value = config.travelThresholdKm;
  els.workMin.value = config.times.work;
  els.breakMin.value = config.times.break;
  els.longBreakMin.value = config.times.longBreak;
  els.interval.value = config.longBreakInterval;
  els.autoStartBreak.checked = !!config.autoStartBreak;
  els.autoStartWork.checked = !!config.autoStartWork;
  els.sceneActivities.checked = config.sceneActivities !== false;
  els.soundsEnabled.checked = !!config.sounds.enabled;
  els.soundVolume.value = config.sounds.volume;
  els.notificationsEnabled.checked = !!config.notifications.enabled;
  els.colorIdle.value = config.colors.Idle;
  els.colorWork.value = config.colors.Work;
  els.colorBreak.value = config.colors.Break;
  els.colorLongBreak.value = config.colors.LongBreak;
  els.colorPaused.value = config.colors.Paused;
  els.refreshMin.value = config.weather.refreshMinutes;
  updateNotifMsg();
}

function updateNotifMsg() {
  if (desktopHost) {
    els.notifMsg.textContent = t("notif.native");
    return;
  }
  if (!("Notification" in window)) {
    els.notifMsg.textContent = t("notif.unsupported");
    return;
  }
  const p = Notification.permission;
  els.notifMsg.textContent = p === "granted" ? t("notif.granted") : p === "denied" ? t("notif.denied") : t("notif.default");
}

function openSettings() {
  fillSettingsForm();
  if (typeof els.dialog.showModal === "function") els.dialog.showModal();
  else els.dialog.setAttribute("open", "");
  updateDesktopExpand();
}

function closeSettings() {
  if (typeof els.dialog.close === "function") els.dialog.close();
  else els.dialog.removeAttribute("open");
  updateDesktopExpand();
}

function bindSettings() {
  els.settingsBtn.addEventListener("click", openSettings);
  els.closeSettings.addEventListener("click", closeSettings);
  els.cancelSettings.addEventListener("click", closeSettings);

  bindSearch(els.locSearch, els.locSearchBtn, els.locResults, (r) => {
    pendingLocation = cityFromGeo(r);
    els.locCurrent.textContent = locationLabel(pendingLocation);
    els.gpsMsg.textContent = t("location.citySelected");
    els.locSearch.value = "";
    els.locResults.innerHTML = "";
  });

  els.setGpsBtn.addEventListener("click", async () => {
    els.setGpsBtn.disabled = true;
    els.gpsMsg.className = "msg";
    els.gpsMsg.textContent = t("gps.getting");
    try {
      pendingLocation = await getGpsLocation();
      els.locCurrent.textContent = locationLabel(pendingLocation);
      els.gpsMsg.textContent = t("location.detected");
    } catch (err) {
      els.gpsMsg.className = "msg error";
      els.gpsMsg.textContent = err.message || t("gps.failed");
    } finally {
      els.setGpsBtn.disabled = false;
    }
  });

  els.testSoundBtn.addEventListener("click", () => playChime(Number(els.soundVolume.value) || 0.7));
  els.soundVolume.addEventListener("input", () => { /* applied on save; the test uses the current value */ });

  els.notifPermBtn.addEventListener("click", async () => {
    if (desktopHost) { updateNotifMsg(); return; }
    if (!("Notification" in window)) { updateNotifMsg(); return; }
    try {
      const res = await Notification.requestPermission();
      updateNotifMsg();
      if (res === "granted") els.notificationsEnabled.checked = true;
    } catch { updateNotifMsg(); }
  });

  els.clearWeatherBtn.addEventListener("click", () => {
    try { localStorage.removeItem(WEATHER_CACHE_KEY); } catch { /* */ }
    toast(t("cache.cleared"));
    refreshWeather(true);
  });

  els.resetConfigBtn.addEventListener("click", () => {
    if (!window.confirm(t("reset.confirm"))) return;
    clearStoredConfig();
    config = defaultConfig();
    timer.setConfig(config);
    timer.reset();
    garden = saveGarden(emptyGarden());
    closeSettings();
    setOnboardingVisible(true);
    applyLanguage();
    setWeatherForLocation(null);
    refreshWeather(true);
    toast(t("settings.resetDone"));
  });

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const next = sanitizeConfig({
      ...config,
      location: pendingLocation !== undefined ? pendingLocation : config.location,
      followLocation: els.followLocation.checked,
      travelThresholdKm: Number(els.travelKm.value),
      times: {
        work: Number(els.workMin.value),
        break: Number(els.breakMin.value),
        longBreak: Number(els.longBreakMin.value),
      },
      longBreakInterval: Number(els.interval.value),
      autoStartBreak: els.autoStartBreak.checked,
      autoStartWork: els.autoStartWork.checked,
      sceneActivities: els.sceneActivities.checked,
      sounds: { enabled: els.soundsEnabled.checked, volume: Number(els.soundVolume.value) },
      notifications: { enabled: els.notificationsEnabled.checked },
      colors: {
        Idle: els.colorIdle.value,
        Work: els.colorWork.value,
        Break: els.colorBreak.value,
        LongBreak: els.colorLongBreak.value,
        Paused: els.colorPaused.value,
      },
      weather: { refreshMinutes: Number(els.refreshMin.value) },
      display: { hour12: els.hour12.checked },
      language: els.language.value,
    });
    const locChanged = locCoordsKey(next.location) !== locCoordsKey(config.location);
    config = saveConfig(next);
    timer.setConfig(config);
    applyLanguage();
    applyTheme();
    closeSettings();
    if (locChanged) {
      setOnboardingVisible(!!config.location ? false : true);
      setWeatherForLocation(config.location);
      refreshWeather(true);
    }
    toast(t("settings.saved"));
  });
}

// ---------------------------------------------------------------- bars HUD
function buildBars() {
  els.bars.innerHTML = "";
  barsEls = [];
  for (let i = 0; i < 24; i++) {
    const b = document.createElement("span");
    b.className = "bar";
    els.bars.appendChild(b);
    barsEls.push(b);
  }
}

function updateBars(ctx, refHour) {
  if (!weatherState) return;
  const temps = weatherState.hourlyTemps?.length === 24 ? weatherState.hourlyTemps : new Array(24).fill(22);
  const srP = weatherState.sunrise != null ? pseudoParts(weatherState.sunrise) : { hour: 6, minute: 0 };
  const ssP = weatherState.sunset != null ? pseudoParts(weatherState.sunset) : { hour: 18, minute: 0 };
  const srMin = srP.hour * 60 + srP.minute;
  const ssMin = ssP.hour * 60 + ssP.minute;
  const sig = `${temps.join(",")}|${srMin}|${ssMin}|${refHour}|${timer.active ? 1 : 0}`;
  if (sig === barSignature) return;
  barSignature = sig;
  let tmin = Math.min(...temps), tmax = Math.max(...temps);
  const span = tmax - tmin;
  for (let i = 0; i < 24; i++) {
    const b = barsEls[i];
    const bh = span < 0.8 ? 0.5 : (temps[i] - tmin) / span;
    b.style.height = `${Math.round(14 + 86 * bh)}%`;
    let cls = "bar";
    // A bar covers hour i (i:00–i:59); classify it by its midpoint so sunrise /
    // sunset minutes are respected (e.g. sunrise 06:43 -> bar 6 is night).
    const mid = i * 60 + 30;
    if (mid < srMin || mid > ssMin) cls += " night";
    if (!timer.active && i > refHour) cls += " future";
    if (timer.active) cls += " pomo";
    b.className = cls;
  }
}

// Attaches the pomodoro + conuco state consumed by the scene and the HUD.
function attachPomodoro(ctx, nowMs) {
  ctx.pomo = {
    enabled: config.sceneActivities !== false,
    active: !!(timer && timer.active),
    mode: timer ? timer.mode : "work",
    running: !!(timer && timer.running && !timer.paused),
    paused: !!(timer && timer.paused && !timer.running),
    completedWork: timer ? timer.completedWork : 0,
    progress: timer ? timer.progressAt(nowMs) : 0,
    duration: timer ? timer.duration : 0,
    stage: garden.stage,
    crop: garden.crop,
    longBreakInterval: timer ? timer.config.longBreakInterval : (config.longBreakInterval || 4),
  };
  return ctx;
}

// --------------------------------------------------------------- HUD texts
function updateLabelsNow() {
  lastLabels = {};
  if (!weatherState) return;
  const nowMs = Date.now();
  const ctx = attachPomodoro(buildRenderContext(weatherState, previewPseudo, nowMs, lang), nowMs);
  updateHUD(ctx, nowMs);
}

// Offline badge has a single source of truth (offlineState) so changing the
// language never turns "Offline" into "Offline · cached data" when there is no
// cached data.
function updateOfflineBadge() {
  if (!els.offlineBadge) return;
  if (!offlineState) {
    if (!els.offlineBadge.hidden) els.offlineBadge.hidden = true;
    return;
  }
  setText(els.offlineBadge, t(offlineState === "cached" ? "offline.badge" : "offline.short"));
  if (els.offlineBadge.hidden) els.offlineBadge.hidden = false;
}

function updateHUD(ctx, nowMs) {
  const nowP = ctx.nowPseudo;
  const active = timer.active;
  const noData = !(weatherState && weatherState.fetchedOk);
  const loading = weatherLoading && noData;
  applyTheme();

  if (lastLabels.city !== weatherState.city) {
    lastLabels.city = weatherState.city;
    setText(els.city, weatherState.city || "—");
  }
  setText(els.condition, loading ? t("condition.loading") : ctx.text);
  const dateText = formatCityDate(nowP, lang);
  const cloudPct = Number(ctx.cloudPct);
  const showCloud = !noData && Number.isFinite(cloudPct) && ctx.cloudPct !== null && ctx.cloudPct !== undefined;
  setText(els.date, showCloud ? `${dateText} · ${t("weather.cloudPct", { pct: Math.round(cloudPct) })}` : dateText);
  updateOfflineBadge();

  // Large temperature or countdown timer
  if (active) {
    els.tempWrap.classList.add("timer-active");
    setText(els.temp, timer.timeTextAt(nowMs));
  } else if (loading || noData) {
    els.tempWrap.classList.remove("timer-active");
    setText(els.temp, "--°");
  } else {
    els.tempWrap.classList.remove("timer-active");
    setText(els.temp, `${Math.round(ctx.temp)}°`);
  }

  // Scene activity (fisherman / conuco) while the pomodoro is active
  const activity = pomodoroActivity(ctx.pomo, ctx.cond);

  // Bottom label
  if (active) {
    const paused = timer.paused && !timer.running;
    els.timerLabel.classList.add("accent");
    setText(els.timerLabel, paused ? t("timer.paused") : t("mode." + timer.mode));
    // On breaks the activity chip already describes the scene; avoid the
    // redundant "Break · Break · Resting" stack while still using the chip.
    const showModeChip = !paused && (!activity || timer.mode === "work");
    els.modeChip.hidden = !showModeChip;
    if (showModeChip) {
      const total = Math.max(1, timer.config.longBreakInterval || 4);
      const done = timer.mode === "work" ? (timer.completedWork % total) + 1 : null;
      setText(els.modeChip, done ? t("timer.workChip", { done, total }) : t("mode." + timer.mode));
    }
  } else {
    els.timerLabel.classList.remove("accent");
    setText(els.timerLabel, formatCityTime(nowP, { hour12: config.display.hour12 }));
    els.modeChip.hidden = true;
  }

  if (activity) {
    if (els.activityChip.hidden) els.activityChip.hidden = false;
    els.activityChip.dataset.activity = activity;
    setText(els.activityChip, t("activity." + activity));
  } else if (!els.activityChip.hidden) {
    els.activityChip.hidden = true;
  }

  // Buttons
  const running = timer.running && !timer.paused;
  els.iconPlay.hidden = running;
  els.iconPause.hidden = !running;
  els.btnPlay.classList.toggle("running", running);
  els.btnReset.disabled = !active;

  // Slider (no forecast to preview while loading or offline without cache)
  els.timeline.disabled = active || noData;
  if (els.bars) els.bars.style.visibility = noData ? "hidden" : "";
  if (active) {
    const pct = Math.round(timer.progressAt(nowMs) * 100);
    if (!scrubbing) els.timeline.value = String(Math.round((pct / 100) * 1439));
    els.timeline.style.setProperty("--fill", `${pct}%`);
    els.statusPill.hidden = true;
  } else {
    const minutes = ctx.hour * 60 + ctx.minute;
    if (!scrubbing) els.timeline.value = String(Math.min(1439, minutes));
    const pct = Math.round((Math.min(1439, minutes) / 1439) * 100);
    els.timeline.style.setProperty("--fill", `${pct}%`);
    if (previewPseudo !== null) {
      els.statusPill.hidden = false;
      setText(els.statusPill, t("timeline.preview", { time: formatCityTime(nowP, { hour12: config.display.hour12 }) }));
    } else {
      els.statusPill.hidden = true;
    }
  }

  const refHour = active ? pseudoParts(cityNowPseudo(weatherState, nowMs)).hour : ctx.hour;
  updateBars(ctx, refHour);
}

// ------------------------------------------------------------------- events
function bindHUD() {
  els.btnPlay.addEventListener("click", () => {
    ensureAudio();
    previewPseudo = null;
    scrubbing = false;
    timer.toggle(Date.now());
    updateLabelsNow();
  });
  els.btnReset.addEventListener("click", () => {
    resetPomodoro();
  });

  let keyboardScrub = false;
  let scrubTimer = null;
  const clearScrubTimer = () => {
    clearTimeout(scrubTimer);
    scrubTimer = null;
  };
  const beginScrub = () => {
    if (timer.active) return;
    keyboardScrub = false;
    clearScrubTimer();
    scrubbing = true;
  };
  const updatePreview = () => {
    if (timer.active || !weatherState || !weatherState.fetchedOk) return;
    scrubbing = true;
    const nowP = cityNowPseudo(weatherState, Date.now());
    const p = pseudoParts(nowP);
    const base = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0);
    previewPseudo = base + Number(els.timeline.value) * 60000;
  };
  const endScrub = () => {
    keyboardScrub = false;
    clearScrubTimer();
    if (!scrubbing && previewPseudo === null) return;
    scrubbing = false;
    previewPseudo = null;
  };
  const scheduleEndScrub = () => {
    clearScrubTimer();
    scrubTimer = setTimeout(() => {
      scrubTimer = null;
      keyboardScrub = false;
      endScrub();
    }, 2600);
  };
  els.timeline.addEventListener("pointerdown", beginScrub);
  els.timeline.addEventListener("input", updatePreview);
  els.timeline.addEventListener("change", () => {
    updatePreview();
    // With a pointer, releasing ends the preview; with the keyboard it stays a few seconds.
    if (keyboardScrub) scheduleEndScrub();
    else endScrub();
  });
  els.timeline.addEventListener("pointerup", endScrub);
  els.timeline.addEventListener("pointercancel", endScrub);
  els.timeline.addEventListener("blur", endScrub);
  // Keyboard: input and change fire on every key press; the preview stays
  // for up to 2.6 s without keys (or until Escape / losing focus).
  els.timeline.addEventListener("keydown", (e) => {
    if (timer.active) return;
    if (e.key === "Escape") { endScrub(); return; }
    keyboardScrub = true;
  });
}

function onVisibility() {
  if (document.hidden) return;
  if (weatherState && Date.now() - lastFetchAt >= config.weather.refreshMinutes * 60000) refreshWeather();
  maybeTravelCheck();
}

function bindGlobal() {
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", () => { refreshWeather(); });
  window.addEventListener("offline", () => {
    offlineState = weatherState && weatherState.fetchedOk ? "cached" : "offline";
    updateOfflineBadge();
  });
  els.dialog.addEventListener("click", (e) => { if (e.target === els.dialog) closeSettings(); });
  els.dialog.addEventListener("close", () => { updateDesktopExpand(); });
  const app = document.getElementById("app");
  if (typeof ResizeObserver !== "undefined" && app) {
    const ro = new ResizeObserver(() => scheduleFitRenderer());
    ro.observe(app);
  }
  window.addEventListener("resize", scheduleFitRenderer);
  if (desktopHost) {
    if (app) app.addEventListener("pointerdown", startWindowDrag);
  }
  if (contextMenuEnabled()) {
    window.addEventListener("contextmenu", (ev) => {
      if (!contextMenuEnabled() || dialogIsOpen()) return;
      const tgt = ev.target;
      if (tgt && tgt.closest && tgt.closest("input, textarea, select, [contenteditable='true']")) return;
      ev.preventDefault();
      showContextMenu(ev.clientX, ev.clientY);
    });
    window.addEventListener("pointerdown", (ev) => {
      if (ctxMenu && !ctxMenu.hidden && !(ev.target.closest && ev.target.closest("#ctxMenu"))) hideContextMenu();
    }, true);
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && ctxMenu && !ctxMenu.hidden) hideContextMenu();
    });
    window.addEventListener("blur", hideContextMenu);
    window.addEventListener("resize", hideContextMenu);
  }
}

// Fits the layout class + scene canvas to the container's real size:
//  - browser PWA: portrait (tall) or wide (landscape strip)
//  - desktop host: also widget (square/compact, 1:1 canvas) and mini (<= 200)
function applyLayoutClass(layout) {
  const cl = document.documentElement.classList;
  for (const m of ["portrait", "wide", "widget", "mini"]) {
    if (m !== layout) cl.remove("layout-" + m);
  }
  cl.add("layout-" + layout);
  const app = document.getElementById("app");
  if (app) app.dataset.layout = layout;
}

function fitRenderer() {
  const app = document.getElementById("app");
  // Layout is decided by the viewport (in the browser #app is capped at 460px
  // in portrait, which would otherwise keep it stuck in portrait when the
  // window is widened; in the pywebview host the app fills the window).
  const vw = window.innerWidth || (app && app.clientWidth) || 0;
  const vh = window.innerHeight || (app && app.clientHeight) || 0;
  const width = vw > 0 ? vw : 240, height = vh > 0 ? vh : 520;
  const layout = layoutModeFor(width, height, desktopHost);
  applyLayoutClass(layout);
  const sceneMode = layout === "mini" ? "widget" : layout;
  const size = sceneCanvasSize(width / height, height, sceneMode);
  if (renderer && renderer.W === size.width && renderer.H === size.height && renderer.mode === size.mode) return;
  renderer = new SceneRenderer(els.canvas, size);
}

let fitTimer = null;
function scheduleFitRenderer() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    fitRenderer();
    if (weatherState) updateLabelsNow();
  }, 90);
}

// ------------------------------------------------------------- frame loop
// Resets the pomodoro. The conuco is preserved (a ripe crop stays ready to
// harvest in the next harvest work session).
function resetPomodoro() {
  if (!timer || !timer.active) return;
  timer.reset();
  previewPseudo = null;
  scrubbing = false;
  updateLabelsNow();
}

// Local date of the city clock for the conuco day gate.
function cityDateInfo(nowMs) {
  const nowP = weatherState ? cityNowPseudo(weatherState, nowMs) : nowMs;
  const p = pseudoParts(nowP);
  return {
    year: p.year, month: p.month, day: p.day,
    dateKey: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`,
  };
}

// A work session just ended: the finished session's activity decides the
// conuco (conuco sows/tends once per day; harvest clears the ripe crop).
function updateGardenAfterWork(nowMs) {
  if (!weatherState) return;
  const doneIndex = Math.max(0, timer.completedWork - 1); // session that ended
  const ctx = buildRenderContext(weatherState, null, nowMs, lang);
  const finished = {
    enabled: config.sceneActivities !== false,
    active: true, mode: "work", paused: false, running: true,
    completedWork: doneIndex,
    stage: garden.stage,
    crop: garden.crop,
    progress: 1,
    duration: timer.duration,
  };
  const activity = pomodoroActivity(finished, ctx.cond);
  if (!activity) return;
  const next = gardenAfterWork(garden, { activity, ...cityDateInfo(nowMs) });
  garden = saveGarden(next);
}

// Idempotent pomodoro tick: called from the rAF loop and from an interval
// so alarms fire even when the tab is in the background.
function tickPomodoro(nowMs) {
  const alert = timer.tick(nowMs);
  if (alert) {
    if (alert.kind === "work_finished") updateGardenAfterWork(nowMs);
    handleAlert(alert.kind);
  }
}

function frame(ts) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (ts - lastFrameTs < 95) return; // ~10 fps
  lastFrameTs = ts;
  const nowMs = Date.now();
  tickPomodoro(nowMs);
  if (!weatherState) return;
  let ctx;
  try {
    ctx = attachPomodoro(buildRenderContext(weatherState, previewPseudo, nowMs, lang), nowMs);
    renderer.render(ctx, ts / 1000);
  } catch (err) {
    console.error("render error", err);
    return;
  }
  applyBandColor();
  updateHUD(ctx, nowMs);
}

// ------------------------------------------------------------------ startup
function registerSW() {
  if (desktopHost) return; // desktop: files are local, offline is native
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => { /* no SW: the app keeps working */ });
  });
}

function init() {
  timer = new PomodoroTimer(config);
  if (desktopHost) document.documentElement.classList.add("desktop-host");
  if (STANDALONE_PWA) {
    document.documentElement.classList.add("standalone-host");
    bindWindowSizeButtons();
  }
  fitRenderer();
  buildBars();
  applyTheme();
  initOnboarding();
  bindSettings();
  bindHUD();
  bindGlobal();
  if (contextMenuEnabled()) initContextMenu();
  window.addEventListener("pywebviewready", initDesktopBridge, { once: true });
  if (window.pywebview && window.pywebview.api) initDesktopBridge();

  const loc = effectiveLocation();
  const cached = config.location ? loadWeatherCache(loc) : null;
  weatherState = cached || fallbackState(loc);
  weatherLoading = !cached;
  offlineState = null;
  if (!config.location) setOnboardingVisible(true);
  applyLanguage();
  refreshWeather(true);
  if (config.location && config.followLocation) maybeTravelCheck(true);
  scheduleRefreshCheck();
  setInterval(() => tickPomodoro(Date.now()), 1000);
  registerSW();

  if (!rafStarted) {
    rafStarted = true;
    requestAnimationFrame(frame);
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
