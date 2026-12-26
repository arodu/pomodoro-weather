# Technical port notes: desktop → PWA

Reference: `../clima-pomodoro`. This document summarizes what was ported, where each piece lives and which simplifications exist.

## Time and weather

- **City clock**: the desktop app uses the city's local `datetime`. In the PWA it is represented as *pseudo-UTC ms*: `Date.now() + utcOffsetSeconds*1000`, read with `getUTC*` (`pseudoParts`). This way the browser can be in another time zone and the city still shows its correct time/sunrise/sunset.
- **Open-Meteo** (`weather.js`):
  - Forecast: `GET https://api.open-meteo.com/v1/forecast` with `current=temperature_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m`, `hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m`, `daily=sunrise,sunset`, `timezone=auto`, `forecast_days=3`, `wind_speed_unit=kmh`. Supports CORS; no API key required.
  - Geocoding: `https://geocoding-api.open-meteo.com/v1/search?name=...&count=6&language=en&format=json`.
  - Reverse geocoding: `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=..&longitude=..&localityLanguage=en` (no key, CORS); if it fails, `"lat, lon"` is used.
  - **Improvement over the desktop app**: hourly wind is also requested (`wind_speed_10m` in `hourly`) so the slider preview changes wind hour by hour.
- **WMO → conditions**: `weatherConditions()` is a 1:1 copy of `weather.py` (`cloud/rain/snow/fog/thunder/wind`). `describeWeather(code, isDay, hour, lang)` returns localized labels (`en` default / `es`): Clear/Clear night, Mainly clear/Mainly clear night, Partly cloudy, Overcast, Morning mist/Fog, Drizzle, Freezing drizzle, Light rain, Rain, Heavy rain, Freezing rain, Light snow, Snow, Heavy snow, Snow grains, Rain showers, Heavy rain showers, Violent rain showers, Snow showers, Heavy snow showers, Thunderstorm, Thunderstorm with hail, Variable, No data (Spanish: Despejado/Noche despejada, Mayormente despejado/Noche clara, Parcialmente nublado, Nublado, Bruma matinal/Niebla, Llovizna…). `formatCityDate(pseudoMs, lang)` uses English/Spanish weekday-month abbreviations (“Fri 25 Dec” / “vie 25 dic”). `cloudForCode()` returns typical coverage (5/25/55/95/65/90) for future hours.
- **Cache**: `localStorage["clima-pomodoro-pwa:weather:v1"] = { savedAt, locationKey, state }`; valid for 6 h and the same local day in the city. If there is no network, the cache or `fallbackState()` is used (sunny cycle with city/cache/system offset, never UTC; canonical error `"Offline"`, rendered as “Offline”/“Sin conexión” depending on language).
- **Preview**: `buildRenderContext(state, previewPseudoMs)` imitates `renderer.build_context` (temp interpolated between the current and next hour, code for the hour, `cloudForCode` cloudiness, wind for the hour, `precipProb` = `hourlyPrecipProb[h]/100`). The slider uses today's pseudo-UTC midnight in the city.

## Location and travel

- `config.location` = `{ name, country, countryCode, latitude, longitude, source: "gps"|"search"|"default" } | null`.
- No saved location → visible onboarding (`#onboarding`), while the default weather is shown behind.
- “Use my location” → `navigator.geolocation.getCurrentPosition` → `reverseGeocode` → saves `source:"gps"`.
- Travel: `maybeTravelCheck()` only acts automatically if `navigator.permissions.query({name:"geolocation"}).state === "granted"` (it does not request permission again); if `haversineKm ≥ travelThresholdKm` it updates location and weather. Called at startup (if `followLocation`) and when returning to the tab; `lastTravelCheck` limits it to once / 15 min in memory. In practice: a check when opening/returning to the app, not in the background (browsers do not allow continuous GPS).
- If the user chooses a city manually, `followLocation` does not change automatically: the dialog toggle decides (documented in the UI).

## Internationalization

- `js/i18n.js` (pure): `SUPPORTED_LANGS=["en","es"]`, `STRINGS` tables (identical keys; tests assert parity), `normalizeLang` (`es-MX`→`es`), `detectBrowserLanguage(languages)` (first supported entry, English fallback), `resolveLanguage(setting, languages)` and `translate/makeTranslator` with `{name}` interpolation.
- Config `language`: `"auto"` (default) | `"en"` | `"es"`. `auto` resolves from `navigator.languages` (priority: browser, fallback English).
- `index.html` marks static labels with `data-i18n`, `data-i18n-aria-label`, `data-i18n-title`, `data-i18n-placeholder`; `app.js` `applyLanguage()` sets `<html lang>`, `document.title`, meta description, the static labels and reloads HUD labels; dynamic strings use `t(key, vars)`. Weather labels and dates receive `lang` through `buildRenderContext` / `formatCityDate`.
- Settings dialog has a Language `<select>` (`auto` / `en` / `es`); changes apply on Save. `sw.js` SHELL includes `./js/i18n.js`.

## Pomodoro

- `PomodoroTimer` in `js/pomodoro.js`. Phases: `work`, `break`, `longBreak`; `completedWork`; long break when `completedWork % longBreakInterval === 0`.
- When work ends: switches to break and, if `autoStartBreak`, starts on its own (otherwise it stays “Paused”, ready for ▶). When break ends: if `autoStartWork` it switches to work and starts; otherwise it returns to idle.
- `tick(nowMs)` is called on every frame; `handleAlert()` plays a Web Audio chime (3 tones) and shows a `Notification` if permission is granted.
- Visual states: `accentKey` = `Idle | Work | Break | LongBreak | Paused`; color in `--accent`; the big temp display shows the timer while active.

## Portrait hi-bit scene (`js/scene.js`)

- **Logical canvas**: `sceneCanvasSize(aspect, viewHeight)` in `scene.js` (called by `fitRenderer()` in `app.js`) picks the canvas:
  - **Portrait** (aspect < 0.8): `240×H`, H in 420..600 (520 on 390×844, ~427 on 360×640). `S = W/210`, `HORIZON = round(H * 238/520)` (~46 % like desktop), `WATER_BOTTOM = BAND_TOP = round(H * 420/520)` (~81 %, the foreground bank sits right above the HUD).
  - **Landscape / wide** (aspect ≥ 0.8): 210-logical-tall world: `S = H/210`, `HORIZON = 96·S` (46 %), `WATER_BOTTOM = LAND_BAND·S = 190·S` (~90 %, so the foreground bank sits right above the compact HUD strip as in portrait — no empty straight band), with `H = clamp(round(viewHeight/2), 240, 420)` so pixels upscale by a crisp ~2× on the screen and `W = round(H × aspect)` (max 1280). World width `LW = W/S`; the classic 0..210 layout is centered with `X0 = (LW − 210)/2`. `xs[x] = (x+0.5)/S − X0` is the classic coordinate used by all terrain/prop formulas; far mountains, rolling hills, right-shore grove/bushes, cattails, reeds and fireflies are extended across `(−X0..0)` and `(210..210+X0)`. The left far grove and its distant palms continue across the left extension with the same profile and a taper near the screen edge (no vertical cut); the dark shoreline and horizon follow it (bright horizon line only on the classic open shore 43..112 minus the 62..66 gap). The foreground bank silhouette has organic multi-sine undulation (portrait and landscape). Portrait equals the classic layout (`X0 = 0`).
  Drawn into `buf` (Float32 RGB) and written to `ImageData`. The CSS canvas uses `object-fit: cover` + `image-rendering: pixelated`; aspect matches the container so there is no cropping (except ultrawide beyond the 1280 px canvas cap).
- **Palettes** (`palettes.js`): `BASE_PALETTES_HEX` (day/golden/dawn/dusk/night/storm) + `MORROS_EXTRA_PALETTES_HEX` copied from the desktop app; `buildPalettes()` merges them into RGB. `blendPal` and `_adjustPalette` **always copy** (never mutate the base).
- **Lighting**: `_lighting()` is a port of `scene.py`: palette by solar elevation (`dawn→golden→day` / `dusk→night`), `sun`, `moon` (synodic phase from 2000-01-06 18:14 UTC; rise tied to the phase), `nightW`, `daylight`.
- **Palette adjustment**: the desktop app's single continuous formula (no jumps): blend with `storm` according to `stormW`, gray tint fading at twilight/night, interpolated desaturation/darkening twilight↔night, daytime-only snow whitening, `house_window_lit` left unadjusted.
- **Transitions**: `smoothCond` (cloud τ 2.2 s, rain 1.2, snow 1.8, fog 1.4, wind 1.2, precipProb 1.0; thunder with hysteresis over rain) and `smoothNow` (chases `nowPseudo` with τ 0.40 s; snaps if the difference is <0.75 s). No restarts.
- **Clouds**: 8 procedural cel-shaded sprites (flat horizontal base + tabs, 3 tones per `dome_light` + shadow shelf; `bestNy/bestNx/top_rim` like the desktop app). `cloudState` with target `vis` staggered by `cover` (thresholds 0.03..0.66, span 0.22); when activated, `pos = ww*0.10` and they enter from the left edge with `enterSpeed` (~26–34·S px/s) until `pos ≥ ww*1.02`; drift with `drift`; when coverage drops they dissolve with Bayer (`opacity > bayerAt`). `sunBias` by `nx` and lit edge (`rim`) near the sun; stratified ceiling with continuous Bayer reveal from `cover > 0.68`; continuous storm tint.
- **Terrain**: `_initTerrain()` replicates the control points of `landscapes/morros.py` (`farCtrl`, `morrosCtrl`, hills `hb/hf`, facets `ridgeX`, `rightFace`, buttresses, peaks, vegetation, haze, snow per column) and precomputes tone maps `tonesL/tonesR` (16/17 distant, 1–7 Morros, 8–13 hills) for LUT drawing. It also precomputes the left distant treeline (`farTreelineH`, 2 palms), the promontory (`promTop`), the bank (`fgTop`), `waterLimitY`, 95 ripples and 52 rain rings.
- **Water**: geometric row-by-row reflection over the already-drawn buffer (includes sky, mountains, clouds, cabin, trees), tint `reflected*0.78 + water_mid*0.22`, cut with horizontal streaks and Bayer checkerboard toward `water_near`; bright horizon line only on the open shore (logical x 43..112 with a gap 62..66); sun/moon column with body + core + side tabs and wave cuts; bright ripples.
- **Cabin**: same geometry as the desktop app (gabled façade x 132..142, side wall 142..157, logical `wall_h=8`, `gable_h=6.2`, seated at `HOR-1`): planks, tiled roof with gabled eaves, dormer, main mullioned window, door, two side windows, chimney; roof snow when `snow > 0.35`. Lit windows when `nightW>0.22 || rain>0.25 || cloud>0.78 || sol low`. Conditional smoke (cold ≤24.5 °C, afternoon/night, rain, snow or overcast) in `_drawSurfaceWeather`.
- **Trees/palms**: `_treeTemplate(kind, h, seed)` + `_stampTree()` port the desktop app's templates (samán, ceiba, cují, araguaney) with elliptical clusters, trunk/branches and cel-shaded top 3–4-tone shading + edge; sway `amp*(0.45+1.55·wind)*sin(t·1.15+fase)` limited to ±2·S px; araguaney golden in March–April, partial in Feb/May, green the rest of the year; snow on canopies when `snow > 0.30`. Palms with curved trunk and 6 fronds (`_drawPalm`), 2 on the shore + 2 in silhouette in the foreground.
- **Pier and actor boat**: pier beam and pilings (logical x 112..131); single boat with `_boatPlan()` via `cycleWindow("boat_voyage", t, 330, 150, 0.84, fecha)` (same cadence as the desktop app): moored at home (104.5, 99) with a line, occasional crossing or rowing departure, anchor, fishing in the middle with rod/buoy/bite/night lantern and return; split hull reflection and wake. No fisherman on the pier yet.
- **Foreground**: left promontory in 2 tones with speckles, dark bank from `fgTop` blending into the band, silhouette palms, 89 blades and 12 cattails swaying in the wind, 4 daytime birds (only with sun), 16 nocturnal fireflies (core + faint cross).
- **Weather**: rain (~200 drops of 4–8 px, 2 tones, continuous density `rain*1.15`), elliptical rain rings on the lake (52 splashes), snow (~165 flakes, `snow*1.25`), hail in strong storms (`thunder && rain>0.55`) with bounces, fog in Bayer bands around the horizon, deterministic lightning with sky flash and water reflection. Rain/snow are drawn before the foreground (falling behind the vegetation) and everything is limited to `WATER_BOTTOM`.
- **Implemented ambient events**: shooting stars (generic probability every 7 s), Bayer rainbow with `precipProb ≥ 0.60` and a sun/cloud window, fireworks on 24/25/31 Dec and 1 Jan (19:00–01:00). Drawn after clouds and before mountains (like the desktop app). **Not yet ported**: see `docs/PLAN.md`.

## PWA / GitHub Pages

- `manifest.webmanifest`: `start_url:"./"`, `scope:"./"`, `display:"standalone"`, `orientation:"portrait-primary"`, 192/512/maskable icons.
- `sw.js`: `VERSION` (bump when the shell changes), `SHELL` with relative paths resolved against `SCOPE_URL`; navigation → cached `index.html`; same-origin static cache-first + background update; cross-origin requests (APIs) are not intercepted.
- Workflow `.github/workflows/pages.yml`: on push to `main`, configures Pages, uploads the root as an artifact and deploys with `actions/deploy-pages`. The repository's Pages source must be set once to GitHub Actions in Settings → Pages (`configure-pages` cannot enable Pages with the default `GITHUB_TOKEN`). Site URL: `https://arodu.github.io/pomodoro-weather/`.
- Open Graph / Twitter Card: `index.html` includes `og:*` and `twitter:*` tags with **absolute** URLs to `https://arodu.github.io/pomodoro-weather/` and `assets/og-image.png` (1200×630, a screenshot of the real landscape app at golden hour). Update the absolute URLs if the site moves. `og-image.png` is not in the SW shell (crawlers only).
- Icons: `python3 tools/gen_icons.py` (Pillow) starts from `assets/icon-source.png` (a copy of `../clima-pomodoro/resources/icon.png`, the original pixel-art icon): 512 = 2× NEAREST, 192 and 180 = LANCZOS, and maskable 512 with the art at ~80 % over a blurred background of the icon itself (no seams).
- Palettes: `python3 tools/export_palettes.py` reads `../clima-pomodoro/scene_core.py` and `landscapes/morros.py` and regenerates `js/palettes.js`.
- Render loop: ~10 fps (`requestAnimationFrame` throttled to 95 ms; paused with `document.hidden`). Cost measured in headless Chrome: ~3.6 ms/frame clear and ~5.9 ms in a storm.

## Known simplifications / debt

- The HUD is DOM (not canvas): more accessible and touch-friendly; icons are SVG, not pixel sprites.
- No 120/300/340/380/420 sizes: single adaptive portrait layout (design decision for mobile).
- Synthesized alarm sound (Web Audio), no desktop audio files.
- Scene draws ~10 fps with a Float32 `buf` (240×420..600 px); if more performance is needed on slow phones, consider `Uint8`, half resolution or pausing layers.
- Moon phase/position is approximate (same formula as the desktop app).
- The actor boat does not draw a fireworks reflection nor share the fisherman with the pier (pending in `docs/PLAN.md`).
