# AGENTS.md — Weather Pomodoro PWA

Context for resuming the project in a new session. Also read `README.md`, `docs/PLAN.md` and `docs/PORT_NOTES.md`.

## Goal

Installable PWA (browser + Android) of the `../clima-pomodoro` widget (weather + pomodoro + hi-bit landscape of Los Morros de San Juan), **with no backend**, hosted on **GitHub Pages**, optimized for **portrait screens**. Settings are edited in the web app and saved in `localStorage`; location is detected/requested on first run and can update automatically while traveling (GPS + distance threshold).

## Rules / invariants

- **No build step or dependencies**: native ES modules + Canvas 2D. No frameworks. Served as-is from GitHub Pages.
- **Always relative paths** (`./...`): the site lives at `https://<user>.github.io/<repo>/`. Do not use absolute paths `/...`. The service worker resolves the shell with `new URL("./", self.location.href)`.
- **When changing any shell file, bump `VERSION` in `sw.js`** (e.g. `clima-pomodoro-pwa-v3` → `v4`) to invalidate the SW cache.
- **Never mutate the base palettes** (`js/palettes.js`, `buildPalettes()`): `blendPal()` and `_adjustPalette()` return copies. (On the desktop app this bug darkened the night to black.)
- **Transitions are always transient**: never restart smoothing on time/preview jumps; `smoothNow` chases `nowPseudo`, `smoothCond` interpolates weather with τ≈1–2 s. Clouds enter from the left edge; forming/vanishing clouds use flat quantized alpha steps (no dot dithering); nothing pops in.
- **City time = “pseudo-UTC” ms**: `Date.now() + utcOffsetSeconds*1000`; read with `getUTC*` (`pseudoParts`). Do not use the browser time zone for city logic.
- **Effective WMO code + real cloud cover** (`js/weather.js`): models sometimes emit light precipitation codes (51–57, 61, 80) with trace rain under a clear sky. `effectiveCode(code, precipitationMm, cloudCoverPct, periodMinutes)` replaces those codes with a sky code derived from the real cloud cover (0 <12.5 %, 1 <37.5 %, 2 <75 %, 3 ≥75 %) when the precipitation rate is below `MIN_RAIN_RATE_MM_H` (0.4 mm/h); real drizzle/rain keeps its code. It is applied to current conditions (`current.precipitation` over 15 min) and every hourly slot (`hourly.precipitation` over 60 min), and the effective code drives both the label (`describeWeather`) and the scene. `weatherConditions()` uses the real `cloud_cover` percentage for `cloud` (no forced minimums per code); `cloudForCode()` is only a fallback when cloud cover is missing (e.g. legacy cache). Rain/snow/fog/thunder parameters stay identical to `../clima-pomodoro/weather.py`. `describeWeather()` labels are localized English/Spanish (`lang` param, default `en`), `formatCityDate()` too (e.g. “Fri 25 Dec” / “vie 25 dic”). The HUD date line appends the real cloud cover when live/cached data is available (`{pct}% clouds` / `{pct}% nubes`).
- **Rainbow/sun shower** only if `cond.precipProb >= 0.60` + sun + cloud 0.18–0.82 + no rain/snow/fog.
- **Pomodoro based on deadlines** (`Date.now()`), never by counting ticks. Survives background tabs.
- **Dates**: today is 2026-12-26; do not hardcode dates outside events (eclipses/fireworks).
- **Language**: docs, comments and identifiers in English. The **UI is bilingual English/Spanish** via `js/i18n.js`: config `language` is `"auto"` (default: browser language, English fallback) | `"en"` | `"es"`. Static HTML labels use `data-i18n` / `data-i18n-aria-label` / `data-i18n-title` / `data-i18n-placeholder`; dynamic strings use `t(key, vars)`; add new strings to both `en` and `es` (tests assert key parity).
- **Git**: atomic commits on `main`; do not push unless the user asks. Remote: `origin` = `git@github.com:arodu/pomodoro-weather.git`; Pages site: `https://arodu.github.io/pomodoro-weather/` (requires Pages source = GitHub Actions, set once in repo Settings).

## Code map

- `index.html` + `css/app.css`: responsive shell (full-screen canvas + overlaid HUD; translucent bottom panel with band color `--band-rgb`; translatable static labels marked with `data-i18n*`; Language `<select id="language">` in Settings; app context menu `#ctxMenu` for the desktop host and installed PWA; early inline script sets `html.layout-*` / `desktop-host` before first paint). Layout classes set by JS (`fitRenderer`/`layoutModeFor`): `layout-portrait` (phones), `layout-wide` (landscape strip HUD), `layout-widget` (desktop square widget, classic proportions), `layout-mini` (≤200 px); `desktop-host` enables desktop-only CSS/grips/menu. Portrait stacks timer/timeline/bars; landscape (`@media (min-width:560px) and (orientation:landscape)`) removes the 460px cap and lays the HUD out as one bottom strip (timer+controls | timeline | bars). Local Fredoka font. Manifest `orientation: any`.
- `js/app.js`: init, GPS/city onboarding, `refreshWeather()` (`fetchSeq` sequence discards stale responses if the location changes), `maybeTravelCheck()` (automatic only if GPS permission is `granted`, 15 min gap; `force` only skips the gap, never requests permission), `applyLocationChoice()`, settings dialog, preview slider (pointer and keyboard; keyboard returns on its own after 2.6 s or with Escape), `fitRenderer()` (asks `sceneCanvasSize(aspect, height)`: portrait 240×(420–600), landscape H=viewHeight/2 clamped 240–420 and W=H×aspect), `applyLanguage()` / `applyStaticTranslations()` (resolves config.language + browser languages and refreshes `t()` + DOM labels), ~10 fps rAF loop (paused with `document.hidden`), `tickPomodoro()` in rAF + 1 s interval (alarm also in the background), alerts (Web Audio + Notifications), SW registration.
- `js/config.js`: `defaultConfig()`, `sanitizeConfig()`, `loadConfig/saveConfig/clearStoredConfig`, keys `CONFIG_KEY = clima-pomodoro-pwa:config:v1`, `WEATHER_CACHE_KEY = clima-pomodoro-pwa:weather:v1`, `DEFAULT_LOCATION`; settings include `language: "auto" | "en" | "es"` (default `"auto"`).
- `js/i18n.js`: `SUPPORTED_LANGS=["en","es"]`, `STRINGS` (both tables, same keys), `normalizeLang`, `detectBrowserLanguage` (first supported `navigator.languages` entry, English fallback), `resolveLanguage(setting, browserLanguages)`, `translate(lang, key, vars)` (with `{name}` interpolation), `makeTranslator(lang)`.
- `js/weather.js`: WMO (`describeWeather`, `weatherConditions`, `cloudForCode`), `fetchForecast()` (includes hourly `wind_speed_10m`, an improvement over the desktop app), `geocodeCity()` (Open-Meteo), `reverseGeocode()` (BigDataCloud, coordinates fallback), `fallbackState()`, cache (`saveWeatherCache/loadWeatherCache`, 6 h + same local day), `buildRenderContext(state, previewPseudoMs)`, `haversineKm/shouldRelocate`.
- `js/pomodoro.js`: `PomodoroTimer` (work/break/longBreak modes, `tick(nowMs)` returns `{kind}` when a phase ends, `setConfig`, `reset`, `accentKey`, `progressAt`, `timeTextAt`).
- `js/palettes.js`: generated from the desktop app; `BASE_PALETTES_HEX`, `MORROS_EXTRA_PALETTES_HEX`, `PALETTE_NAMES`, `PALETTE_KEYS`, `UNADJUSTED_KEYS = ["house_window_lit"]`, `buildPalettes()`, `blendPal()`, `mix()`.
- `js/scene.js`: `layoutModeFor(w, h, desktop)` + `sceneCanvasSize(aspect, viewHeight, mode)` returning `{width, height, mode}` + `SceneRenderer(canvas, {width, height, mode})` — `render(env, tSeconds)` draws into float buffer `buf` (W×H) and writes it to `ImageData`. Modes: **portrait** S=W/210, horizon≈46 % H, lake/bank≈81 % H; **wide** S=H/210, horizon=96·S, lake/bank=190·S (bank on the compact HUD strip), world width LW=W/S, classic layout offset `X0=(LW−210)/2`; **widget** (desktop square/compact + mini): classic desktop proportions (96 / 153 / 210), canvas 1:1 CSS pixels (mini ≤200 px renders 240 px tall ×2); `px(v)` converts logical sizes to px and `tx(v)` maps classic logical x (0..210) to canvas px. Expanded far/hill control points and trees/bushes/cattails/fireflies fill the landscape extensions (the left far grove + distant palms continue across the left extension with a taper; the landscape band reaches 190/210 so the foreground bank sits right above the compact HUD strip); `bandColor` exposes the current band color. Constants `VIEW_W=240, VIEW_H=520, HORIZON_RATIO, BAND_RATIO, LAND_HORIZON=96, LAND_BAND=190, LAND_HEIGHT=360, LANDSCAPE_ASPECT=0.8, REF_W=210`. Sections: `_smooth`, `_lighting`, `_adjustPalette`, `_initStars/Clouds/Terrain/Trees/Particles`, `_drawSky/Stars/Sun/Moon/Clouds/Ambient/Mountains/ShoreCabinTrees/Water/LakeProps/Fog/WeatherParticles/Foreground`, `_treeTemplate/_stampTree`, `_drawPalm`, `_boatPlan/_drawBoatActor/_drawRowboat`, `_rippleRing`. Render order: sky→stars→sun/moon→clouds→ambient→mountains→shore/cabin/trees→water→pier/boat→fog→smoke+ripples+rain/snow/hail/lightning→foreground.
- `sw.js`: shell precache (`SHELL` list), navigation→cached index, same-origin static cache-first; external APIs are not intercepted.
- `tests/smoke.mjs`: `npm test` (24 tests; Node 24, ESM `"type":"module"`). Does not cover `app.js` or `scene.js` (test those flows with headless Chrome/CDP). `tests/test_desktop.py`: `npm run test:desktop` or `python3 -m unittest discover -s tests -p "test_*.py"` (15 tests for `desktop/app.py` pure helpers + bridge).
- `desktop/app.py`: pywebview desktop host (same web app, served on 127.0.0.1 preferred ports 47821–47830 with `?desktop=1`, frameless always-on-top window, JS API: `get_bounds`/`move_to`/`set_bounds`/`set_size`/`set_on_top`/`settings_mode`/`save_state`/`notify`/`play_sound`/`quit`; window state in `~/.config/weather-pomodoro/window.json`; single-instance lock; `--self-test`). `desktop/install.sh` (venv with `--system-site-packages` + pywebview, menu entry, `--autostart`, `--uninstall`), `desktop/requirements.txt`. The web app detects the host via `?desktop=1` + `pywebviewready`; SW is not registered in desktop mode; drag/grips/context menu in `app.js` call the bridge guards (browser keeps working).
- `tools/gen_icons.py` (generates 192/512/maskable/apple from `assets/icon-source.png`, a copy of the original desktop icon; requires Pillow), `tools/export_palettes.py`.

## How to test

```bash
npm test
python3 -m http.server 8765 --bind 127.0.0.1 &
google-chrome-stable --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --remote-debugging-port=9223 --user-data-dir=/tmp/chrome-pwa --window-size=390,844 about:blank &
# CDP over WebSocket (Node 24 ships global WebSocket) to evaluate, set localStorage and capture screenshots.
```

Tested with headless Chrome 390×844 @2x (and 360×640, 412×915, 1200×800, 1280×720, 1024×600, 800×480, 1920×720, 844×390): onboarding (city, default, GPS), changing location in settings, reset, fetch race with location change, GPS permission `prompt` (does not call GPS) vs `granted` (relocates), slider with pointer and keyboard, active pomodoro, previews, weathers (clear, partly cloudy, overcast, rain, storm, fog, snow), language resolution (`es-MX` browser → Spanish, `fr-FR` → English, forced `en`/`es`, switching in Settings, Spanish preview/offline), service worker registered and **offline mode** (a network-free reload serves the shell + cached weather with the localized offline banner).

## Current status and pending work

See the detailed checklist in `docs/PLAN.md`. Summary: the base works; still missing the desktop app's fine ambient events (satellite, airplane, Venus, lunar halo/veil/eclipse, crepuscular rays, heat lightning, snow accumulation, fisherman on the pier, ducks, heron, capybara, etc.), scene polish (more reflections, cloud layout, HUD sizing) and PWA extras (install button/prompt, SW update prompt, export/import settings).

## Known pitfalls

- `hidden` on SVG does not hide it by itself: there is a global `[hidden]{display:none!important}` rule in CSS.
- Open Graph/Twitter meta tags in `index.html` use absolute URLs (`https://arodu.github.io/pomodoro-weather/...`); update them if the repo/domain changes. `assets/og-image.png` (1200×630) is a real-app landscape capture.
- Old headless Chrome in the SW cache: after changing the shell, bump `VERSION` or use a clean profile in tests.
- Open-Meteo geocoding may not respond on some networks: `geocodeCity` shows an error and the flow allows GPS or the default city; the forecast does work with coordinates.
- The slider preview uses the city's local day (pseudo-UTC midnight), not the browser date.
- `fitRenderer()` adapts the canvas to the container aspect ratio (portrait 240×420..600; landscape W×H with H 240..420). The CSS still uses `object-fit: cover`, so only extreme aspect ratios (e.g. ultrawide beyond 1280 px canvas width) crop a little.
- Portrait coordinates are classic x 0..210; in landscape the classic scene is centered and `xs[x]`/`u` are offsets relative to `X0`. When adding props, decide whether the x is classic (`tx`) or world (`u`) and verify portrait stays unchanged (`X0 = 0`).
- In `js/app.js` the name is `barSignature` (singular), not `barsSignature`.
- `node --check` tests do not detect undefined identifiers at runtime: any change to `app.js` must be tested in a browser.
