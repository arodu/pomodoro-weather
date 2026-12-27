// UI translations (English / Spanish) and language resolution.
// Pure module (no DOM) so it can be tested with Node.
//
// Language setting values: "auto" (default: browser language, English
// fallback), "en", "es". Comments and docs stay in English; only the UI and
// weather labels are localized.

export const SUPPORTED_LANGS = ["en", "es"];
export const LANGUAGE_SETTINGS = ["auto", ...SUPPORTED_LANGS];
export const FALLBACK_LANG = "en";

export const STRINGS = {
  en: {
    "app.title": "Weather Pomodoro · Los Morros de San Juan",
    "app.description": "Weather, pomodoro and hi-bit pixel-art landscape of Los Morros de San Juan. Installable as a PWA.",
    "app.aria": "Weather Pomodoro",
    "scene.aria": "Scene of Los Morros de San Juan",
    "condition.loading": "Loading weather…",
    "weather.cloudPct": "{pct}% clouds",
    "settings.aria": "Settings",
    "offline.badge": "Offline · cached data",
    "offline.short": "Offline",
    "hud.controls": "Controls",
    "mode.work": "Work",
    "mode.break": "Break",
    "mode.longBreak": "Long break",
    "play.aria": "Start or pause pomodoro",
    "play.title": "Start / pause",
    "reset.aria": "Reset pomodoro",
    "reset.title": "Reset",
    "timeline.aria": "Day timeline",
    "onboarding.title": "Where are you?",
    "onboarding.text": "We'll use your location for the weather and the scene. If you travel, we can update it automatically. You can change it anytime in Settings.",
    "onboarding.useGps": "Use my location",
    "onboarding.useDefault": "Use San Juan de los Morros",
    "onboarding.orCity": "or pick a city",
    "onboarding.searchPlaceholder": "e.g. Caracas, Madrid, Bogotá…",
    "common.search": "Search",
    "settings.title": "Settings",
    "settings.close": "Close",
    "settings.language": "Language",
    "settings.languageField": "Interface language",
    "settings.languageAuto": "Automatic (browser)",
    "settings.clock": "Clock",
    "settings.hour12": "12-hour clock (AM/PM)",
    "settings.windowSize": "Window size",
    "settings.location": "Location",
    "settings.useGps": "Use my location",
    "settings.searchPlaceholder": "Search city…",
    "settings.followLocation": "Automatically update location when I travel (GPS)",
    "settings.travelKm": "Minimum distance to update (km)",
    "settings.pomodoro": "Pomodoro",
    "settings.workMin": "Work (min)",
    "settings.breakMin": "Break (min)",
    "settings.longBreakMin": "Long break (min)",
    "settings.interval": "Long break every N work sessions",
    "settings.autoStartBreak": "Start breaks automatically",
    "settings.autoStartWork": "Start next work session automatically",
    "settings.soundTitle": "Sound & notifications",
    "settings.soundEnabled": "Sound when a phase ends",
    "settings.volume": "Volume",
    "settings.testSound": "Test sound",
    "settings.notifications": "Browser notifications",
    "settings.allowNotifications": "Allow notifications",
    "settings.colors": "Accent colors",
    "settings.colorIdle": "Idle",
    "settings.colorWork": "Work",
    "settings.colorBreak": "Break",
    "settings.colorLongBreak": "Long break",
    "settings.colorPaused": "Paused",
    "settings.data": "Data",
    "settings.refreshMin": "Refresh weather every (min)",
    "settings.clearCache": "Clear weather cache",
    "settings.reset": "Reset settings",
    "settings.privacy": "Your settings are stored only in this browser (localStorage). No server, no accounts.",
    "settings.cancel": "Cancel",
    "settings.save": "Save",
    "location.none": "No location",
    "gps.unsupported": "Geolocation is not available in this browser",
    "gps.denied": "Location permission denied. You can choose a city manually.",
    "gps.timeout": "Timed out while getting your location.",
    "gps.failed": "Could not get your location.",
    "gps.getting": "Getting location…",
    "location.updated": "Location updated: {name}",
    "location.set": "Location: {name}",
    "location.citySelected": "City selected (press Save)",
    "location.detected": "Location detected (press Save)",
    "search.searching": "Searching…",
    "search.noResults": "No results. Try another name.",
    "search.failed": "Search failed. Check your connection.",
    "notif.unsupported": "Not supported in this browser",
    "notif.granted": "Permission granted",
    "notif.denied": "Permission denied (change it in your browser)",
    "notif.default": "No permission yet",
    "cache.cleared": "Weather cache cleared",
    "reset.confirm": "Reset all settings? Your saved location will also be deleted.",
    "settings.resetDone": "Settings reset",
    "settings.saved": "Settings saved",
    "timer.paused": "Paused",
    "timer.workChip": "Work {done}/{total}",
    "timeline.preview": "Preview · {time}",
    "alert.workBody": "Work session finished! Take a break.",
    "alert.breakBody": "Break finished! Back to work.",
    "alert.workToast": "Work finished · break",
    "alert.breakToast": "Break finished",
    "notif.native": "Native desktop notifications",
    "ctx.start": "Start pomodoro",
    "ctx.pause": "Pause pomodoro",
    "ctx.resume": "Resume pomodoro",
    "ctx.reset": "Reset pomodoro",
    "ctx.refresh": "Update weather",
    "ctx.size": "Size",
    "ctx.miniTag": "(mini)",
    "ctx.onTop": "Always on top",
    "ctx.settings": "Settings…",
    "ctx.quit": "Quit",
    "ctx.close": "Close window",
  },
  es: {
    "app.title": "Clima Pomodoro · Los Morros de San Juan",
    "app.description": "Widget de clima, pomodoro y paisaje pixel-art hi-bit de Los Morros de San Juan. Instalable como PWA.",
    "app.aria": "Clima Pomodoro",
    "scene.aria": "Escena de Los Morros de San Juan",
    "condition.loading": "Cargando clima…",
    "weather.cloudPct": "{pct}% nubes",
    "settings.aria": "Configuración",
    "offline.badge": "Sin conexión · datos guardados",
    "offline.short": "Sin conexión",
    "hud.controls": "Controles",
    "mode.work": "Trabajo",
    "mode.break": "Descanso",
    "mode.longBreak": "Descanso largo",
    "play.aria": "Iniciar o pausar pomodoro",
    "play.title": "Iniciar / pausar",
    "reset.aria": "Reiniciar pomodoro",
    "reset.title": "Reiniciar",
    "timeline.aria": "Línea de tiempo del día",
    "onboarding.title": "¿Dónde estás?",
    "onboarding.text": "Usaremos tu ubicación para el clima y la escena. Si viajas, podremos actualizarla automáticamente. Puedes cambiarla cuando quieras en Configuración.",
    "onboarding.useGps": "Usar mi ubicación",
    "onboarding.useDefault": "Usar San Juan de los Morros",
    "onboarding.orCity": "o elige una ciudad",
    "onboarding.searchPlaceholder": "Ej: Caracas, Madrid, Bogotá…",
    "common.search": "Buscar",
    "settings.title": "Configuración",
    "settings.close": "Cerrar",
    "settings.language": "Idioma",
    "settings.languageField": "Idioma de la interfaz",
    "settings.languageAuto": "Automático (navegador)",
    "settings.clock": "Reloj",
    "settings.hour12": "Reloj de 12 horas (AM/PM)",
    "settings.windowSize": "Tamaño de ventana",
    "settings.location": "Ubicación",
    "settings.useGps": "Usar mi ubicación",
    "settings.searchPlaceholder": "Buscar ciudad…",
    "settings.followLocation": "Actualizar ubicación automáticamente si viajo (GPS)",
    "settings.travelKm": "Distancia mínima para cambiar (km)",
    "settings.pomodoro": "Pomodoro",
    "settings.workMin": "Trabajo (min)",
    "settings.breakMin": "Descanso (min)",
    "settings.longBreakMin": "Descanso largo (min)",
    "settings.interval": "Descanso largo cada N trabajos",
    "settings.autoStartBreak": "Iniciar descanso automáticamente",
    "settings.autoStartWork": "Iniciar siguiente trabajo automáticamente",
    "settings.soundTitle": "Sonido y notificaciones",
    "settings.soundEnabled": "Sonido al terminar una fase",
    "settings.volume": "Volumen",
    "settings.testSound": "Probar sonido",
    "settings.notifications": "Notificaciones del navegador",
    "settings.allowNotifications": "Permitir notificaciones",
    "settings.colors": "Colores de acento",
    "settings.colorIdle": "Inactivo",
    "settings.colorWork": "Trabajo",
    "settings.colorBreak": "Descanso",
    "settings.colorLongBreak": "Descanso largo",
    "settings.colorPaused": "Pausa",
    "settings.data": "Datos",
    "settings.refreshMin": "Actualizar clima cada (min)",
    "settings.clearCache": "Borrar caché de clima",
    "settings.reset": "Restablecer configuración",
    "settings.privacy": "Tu configuración se guarda solo en este navegador (localStorage). No hay servidor ni cuentas.",
    "settings.cancel": "Cancelar",
    "settings.save": "Guardar",
    "location.none": "Sin ubicación",
    "gps.unsupported": "Geolocalización no disponible en este navegador",
    "gps.denied": "Permiso de ubicación denegado. Puedes elegir una ciudad manualmente.",
    "gps.timeout": "Tiempo agotado obteniendo la ubicación.",
    "gps.failed": "No se pudo obtener la ubicación.",
    "gps.getting": "Obteniendo ubicación…",
    "location.updated": "Ubicación actualizada: {name}",
    "location.set": "Ubicación: {name}",
    "location.citySelected": "Ciudad seleccionada (pulsa Guardar)",
    "location.detected": "Ubicación detectada (pulsa Guardar)",
    "search.searching": "Buscando…",
    "search.noResults": "Sin resultados. Prueba con otro nombre.",
    "search.failed": "No se pudo buscar. Revisa tu conexión.",
    "notif.unsupported": "No soportadas en este navegador",
    "notif.granted": "Permiso concedido",
    "notif.denied": "Permiso denegado (cámbialo en el navegador)",
    "notif.default": "Sin permiso todavía",
    "cache.cleared": "Caché de clima borrada",
    "reset.confirm": "¿Restablecer toda la configuración? Se borrará también la ubicación guardada.",
    "settings.resetDone": "Configuración restablecida",
    "settings.saved": "Configuración guardada",
    "timer.paused": "En pausa",
    "timer.workChip": "Trabajo {done}/{total}",
    "timeline.preview": "Vista previa · {time}",
    "alert.workBody": "¡Tiempo de trabajo terminado! Tómate un descanso.",
    "alert.breakBody": "¡Descanso terminado! A trabajar.",
    "alert.workToast": "Trabajo terminado · descanso",
    "alert.breakToast": "Descanso terminado",
    "notif.native": "Notificaciones nativas del escritorio",
    "ctx.start": "Iniciar pomodoro",
    "ctx.pause": "Pausar pomodoro",
    "ctx.resume": "Reanudar pomodoro",
    "ctx.reset": "Reiniciar pomodoro",
    "ctx.refresh": "Actualizar clima",
    "ctx.size": "Tamaño",
    "ctx.miniTag": "(mini)",
    "ctx.onTop": "Siempre encima",
    "ctx.settings": "Configuración…",
    "ctx.quit": "Salir",
    "ctx.close": "Cerrar ventana",
  },
};

// "es-MX" -> "es", "EN" -> "en"; null if not supported.
export function normalizeLang(code) {
  const base = String(code || "").toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LANGS.includes(base) ? base : null;
}

// First supported browser language in preference order, else fallback (English).
export function detectBrowserLanguage(browserLanguages, fallback = FALLBACK_LANG) {
  const list = Array.isArray(browserLanguages) ? browserLanguages : browserLanguages ? [browserLanguages] : [];
  for (const code of list) {
    const lang = normalizeLang(code);
    if (lang) return lang;
  }
  return fallback;
}

// Resolve the config value ("auto" | "en" | "es") to the effective UI language.
export function resolveLanguage(setting, browserLanguages) {
  const fixed = normalizeLang(setting);
  if (fixed) return fixed;
  return detectBrowserLanguage(browserLanguages);
}

export function translate(lang, key, vars = null) {
  const table = STRINGS[lang] || STRINGS[FALLBACK_LANG];
  let text = table[key] ?? STRINGS[FALLBACK_LANG][key] ?? key;
  if (vars) {
    text = text.replace(/\{(\w+)\}/g, (_, name) => (name in vars ? String(vars[name]) : `{${name}}`));
  }
  return text;
}

export function makeTranslator(lang) {
  const fixed = normalizeLang(lang) || FALLBACK_LANG;
  return (key, vars) => translate(fixed, key, vars);
}
