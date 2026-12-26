# AGENTS.md — Clima Pomodoro PWA

Contexto para retomar el proyecto en una sesión nueva. Leer también `README.md`, `docs/PLAN.md` y `docs/PORT_NOTES.md`.

## Objetivo

PWA instalable (navegador + Android) del widget `../clima-pomodoro` (clima + pomodoro + paisaje hi-bit de Los Morros de San Juan), **sin backend**, hospedada en **GitHub Pages**, optimizada para **pantallas verticales**. La configuración se edita desde la web y se guarda en `localStorage`; la ubicación se detecta/pregunta la primera vez y puede actualizarse sola al viajar (GPS + umbral de distancia).

## Reglas / invariantes

- **Sin build step ni dependencias**: ES modules nativos + Canvas 2D. Nada de frameworks. Se sirve tal cual desde GitHub Pages.
- **Rutas relativas siempre** (`./...`): el sitio vive en `https://usuario.github.io/<repo>/`. No usar rutas absolutas `/...`. El service worker resuelve el shell con `new URL("./", self.location.href)`.
- **Al cambiar cualquier archivo del shell, subir `VERSION` en `sw.js`** (p. ej. `clima-pomodoro-pwa-v2` → `v3`) para invalidar la caché del SW.
- **Nunca mutar las paletas base** (`js/palettes.js`, `buildPalettes()`): `blendPal()` y `_adjustPalette()` devuelven copias. (En el escritorio este bug oscureció la noche hasta negro.)
- **Transiciones siempre transitorias**: nunca reiniciar el suavizado ante saltos de hora/preview; `smoothNow` persigue `nowPseudo`, `smoothCond` interpola clima con τ≈1–2 s. Las nubes entran desde el borde izquierdo + disolución Bayer; nada aparece de golpe.
- **Tiempo de ciudad = “pseudo-UTC” ms**: `Date.now() + utcOffsetSeconds*1000`; se lee con `getUTC*` (`pseudoParts`). No usar la zona horaria del navegador para la lógica de la ciudad.
- **WMO → condiciones** (`js/weather.js`) debe mantenerse idéntico a `../clima-pomodoro/weather.py` (descripciones en español y parámetros de escena). `cloudForCode()` devuelve cobertura típica por código (no heredar la nube actual).
- **Arcoíris/chubasco** solo si `cond.precipProb >= 0.60` + sol + nube 0.18–0.82 + sin lluvia/nieve/niebla.
- **Pomodoro basado en deadlines** (`Date.now()`), nunca contando ticks. Sobrevive pestañas en segundo plano.
- **Fechas**: hoy es 2026-12-26; no hardcodear fechas fuera de eventos (eclipses/fuegos).
- **Idioma**: UI, docs y comentarios en español.
- **Git**: commits atómicos en `main`; no hacer push salvo que el usuario lo pida (el repo remoto aún no existe; ver README para crearlo).

## Mapa del código

- `index.html` + `css/app.css`: shell vertical (canvas a pantalla completa + HUD superpuesto; panel inferior translúcido con color de banda `--band-rgb`). Fuente Fredoka local.
- `js/app.js`: init, onboarding GPS/ciudad, `refreshWeather()` (secuencia `fetchSeq` descarta respuestas obsoletas si cambia la ubicación), `maybeTravelCheck()` (solo automático si permiso GPS `granted`, gap 15 min; `force` solo salta el gap, nunca pide permiso), `applyLocationChoice()`, diálogo de configuración, slider de vista previa (puntero y teclado; el teclado vuelve solo a los 2.6 s o con Escape), `fitRenderer()` (altura lógica 420–600 según el aspecto real), loop rAF ~10 fps (pausa con `document.hidden`), `tickPomodoro()` en rAF + intervalo de 1 s (alarma también en segundo plano), alertas (Web Audio + Notifications), registro del SW.
- `js/config.js`: `defaultConfig()`, `sanitizeConfig()`, `loadConfig/saveConfig/clearStoredConfig`, claves `CONFIG_KEY = clima-pomodoro-pwa:config:v1`, `WEATHER_CACHE_KEY = clima-pomodoro-pwa:weather:v1`, `DEFAULT_LOCATION`.
- `js/weather.js`: WMO (`describeWeather`, `weatherConditions`, `cloudForCode`), `fetchForecast()` (incluye `wind_speed_10m` horario, mejora sobre escritorio), `geocodeCity()` (Open-Meteo), `reverseGeocode()` (BigDataCloud, fallback coords), `fallbackState()`, caché (`saveWeatherCache/loadWeatherCache`, 6 h + mismo día local), `buildRenderContext(state, previewPseudoMs)`, `haversineKm/shouldRelocate`.
- `js/pomodoro.js`: `PomodoroTimer` (modos work/break/longBreak, `tick(nowMs)` devuelve `{kind}` al terminar fase, `setConfig`, `reset`, `accentKey`, `progressAt`, `timeTextAt`).
- `js/palettes.js`: generado desde escritorio; `BASE_PALETTES_HEX`, `MORROS_EXTRA_PALETTES_HEX`, `PALETTE_NAMES`, `PALETTE_KEYS`, `UNADJUSTED_KEYS = ["house_window_lit"]`, `buildPalettes()`, `blendPal()`, `mix()`.
- `js/scene.js`: `SceneRenderer(canvas, logicalHeight=520)` — `render(env, tSeconds)` dibuja en buffer float `buf` (240×H, H entre 420 y 600; por defecto 520 = proporción ~9:19.5 de móvil) y vuelca a `ImageData`. `bandColor` expone el color de banda actual. Constantes `VIEW_W=240, VIEW_H=520, HORIZON_RATIO=238/520 (~46 %), BAND_RATIO=420/520 (~81 %), S=W/210`. Secciones: `_smooth`, `_lighting`, `_adjustPalette`, `_initStars/Clouds/Terrain/Trees/Particles`, `_drawSky/Stars/Sun/Moon/Clouds/Ambient/Mountains/ShoreCabinTrees/Water/LakeProps/Fog/WeatherParticles/Foreground`, `_treeTemplate/_stampTree`, `_drawPalm`, `_boatPlan/_drawBoatActor/_drawRowboat`, `_rippleRing`. Orden de render: cielo→estrellas→sol/luna→nubes→ambientales→montañas→orilla/cabaña/árboles→agua→muelle/bote→niebla→humo+ondas+lluvia/nieve/granizo/relámpago→primer plano.
- `sw.js`: precache shell (lista `SHELL`), navegación→index cacheado, estáticos same-origin cache-first; APIs externas no se interceptan.
- `tests/smoke.mjs`: `npm test` (17 pruebas; Node 24, ESM `"type":"module"`). No cubre `app.js` ni `scene.js` (probar esos flujos con Chrome headless/CDP).
- `tools/gen_icons.py` (genera 192/512/maskable/apple desde `assets/icon-source.png`, copia del icono original de escritorio; requiere Pillow), `tools/export_palettes.py`.

## Cómo probar

```bash
npm test
python3 -m http.server 8765 --bind 127.0.0.1 &
google-chrome-stable --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --remote-debugging-port=9223 --user-data-dir=/tmp/chrome-pwa --window-size=390,844 about:blank &
# CDP por WebSocket (Node 24 trae WebSocket global) para evaluar, poner localStorage y capturar pantalla.
```

Se probó con Chrome headless 390×844 @2x (y 360×640, 412×915, 1200×800): onboarding (ciudad, por defecto, GPS), cambio de ubicación en ajustes, restablecer, carrera de fetch con cambio de ubicación, permiso GPS `prompt` (no llama al GPS) vs `granted` (reubica), slider con puntero y teclado, pomodoro activo, vista previa 17:40 y 22:30, climas (despejado, parcial, nublado, lluvia, tormenta, niebla, nieve), service worker registrado y **modo offline** (recarga sin red sirve shell + clima cacheado con cartel “Sin conexión · datos guardados”).

## Estado actual y pendientes

Ver checklist detallada en `docs/PLAN.md`. Resumen: la base funciona; faltan eventos ambientales finos del escritorio (satélite, avión, Venus, halo/velo/eclipse lunar, rayos crepusculares, relámpago de calor, granizo, acumulación de nieve, bote/pescador/patos/garza/capibara, etc.), pulido de la escena (formas de árboles por especie, reflejos, HUD de tamaños) y extras PWA (botón/aviso de instalación, aviso de actualización del SW, exportar/importar configuración).

## Trampas conocidas

- `hidden` en SVG no se oculta solo: hay regla global `[hidden]{display:none!important}` en CSS.
- Chrome headless antiguo en caché del SW: al cambiar shell, subir `VERSION` o usar perfil limpio en pruebas.
- La geocodificación de Open-Meteo puede no responder en algunas redes: `geocodeCity` muestra error y el flujo permite GPS o ciudad por defecto; el pronóstico sí funciona con coordenadas.
- La vista previa del slider usa el día local de la ciudad (medianoche pseudo-UTC), no la fecha del navegador.
- `fitRenderer()` ajusta la altura lógica del canvas (240×420..600) al aspecto del contenedor; el CSS sigue usando `object-fit: cover`, así que solo en aspectos muy extremos (p. ej. horizontal) se recorta algo.
- En `js/app.js` el nombre es `barSignature` (singular), no `barsSignature`.
- Las pruebas de `node --check` no detectan identificadores no definidos en tiempo de ejecución: cualquier cambio en `app.js` debe probarse en navegador.
