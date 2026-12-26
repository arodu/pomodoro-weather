# Notas técnicas del port escritorio → PWA

Referencia: `../clima-pomodoro`. Este documento resume qué se portó, dónde vive cada cosa y qué simplificaciones hay.

## Tiempo y clima

- **Reloj de ciudad**: la app de escritorio usa `datetime` local de la ciudad. En la PWA se representa como *pseudo-UTC ms*: `Date.now() + utcOffsetSeconds*1000`, leído con `getUTC*` (`pseudoParts`). Así el navegador puede estar en otra zona horaria y la ciudad sigue mostrando su hora/sunrise/sunset correctos.
- **Open-Meteo** (`weather.js`):
  - Pronóstico: `GET https://api.open-meteo.com/v1/forecast` con `current=temperature_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m`, `hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m`, `daily=sunrise,sunset`, `timezone=auto`, `forecast_days=3`, `wind_speed_unit=kmh`. Soporta CORS; no requiere clave.
  - Geocodificación: `https://geocoding-api.open-meteo.com/v1/search?name=...&count=6&language=es&format=json`.
  - Geocodificación inversa: `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=..&longitude=..&localityLanguage=es` (sin clave, CORS); si falla se usa `"lat, lon"`.
  - **Mejora respecto al escritorio**: también se pide viento por hora (`wind_speed_10m` en `hourly`) para que la vista previa del slider cambie el viento hora a hora.
- **WMO → condiciones**: `weatherConditions()` es copia 1:1 de `weather.py` (`cloud/rain/snow/fog/thunder/wind`). `describeWeather()` copia las etiquetas en español (incluida “Bruma matinal” 5–10 h). `cloudForCode()` devuelve coberturas típicas (5/25/55/95/65/90) para horas futuras.
- **Caché**: `localStorage["clima-pomodoro-pwa:weather:v1"] = { savedAt, locationKey, state }`; válida 6 h y mismo día local de la ciudad. Si no hay red se usa el caché o `fallbackState()` (ciclo soleado con offset de la ciudad/caché/sistema, nunca UTC).
- **Vista previa**: `buildRenderContext(state, previewPseudoMs)` imita `renderer.build_context` (temp interpolada entre hora y siguiente, código de la hora, nubosidad `cloudForCode`, viento de la hora, `precipProb` = `hourlyPrecipProb[h]/100`). El slider usa la medianoche pseudo-UTC de hoy en la ciudad.

## Ubicación y viaje

- `config.location` = `{ name, country, countryCode, latitude, longitude, source: "gps"|"search"|"default" } | null`.
- Sin ubicación guardada → onboarding visible (`#onboarding`), mientras se muestra clima por defecto detrás.
- “Usar mi ubicación” → `navigator.geolocation.getCurrentPosition` → `reverseGeocode` → guarda `source:"gps"`.
- Viaje: `maybeTravelCheck()` solo actúa automáticamente si `navigator.permissions.query({name:"geolocation"}).state === "granted"` (no vuelve a pedir permiso); si `haversineKm ≥ travelThresholdKm` actualiza ubicación y clima. Se llama al inicio (si `followLocation`) y al volver a la pestaña; `lastTravelCheck` limita a 1 vez / 15 min en memoria. En la práctica: comprobación al abrir/volver a la app, no en segundo plano (los navegadores no permiten GPS continuo).
- Si el usuario elige una ciudad manualmente, `followLocation` no cambia automáticamente: el toggle del diálogo decide (documentado en la UI).

## Pomodoro

- `PomodoroTimer` en `js/pomodoro.js`. Fases: `work`, `break`, `longBreak`; `completedWork`; descanso largo cuando `completedWork % longBreakInterval === 0`.
- Al terminar trabajo: pasa a descanso y, si `autoStartBreak`, arranca solo (si no, queda “En pausa” listo para ▶). Al terminar descanso: si `autoStartWork` pasa a trabajo y arranca; si no, vuelve a idle.
- `tick(nowMs)` se llama en cada frame; `handleAlert()` reproduce un chime Web Audio (3 tonos) y muestra `Notification` si hay permiso.
- Estados visuales: `accentKey` = `Idle | Work | Break | LongBreak | Paused`; color en `--accent`; temp grande muestra el cronómetro mientras está activo.

## Escena hi-bit vertical (`js/scene.js`)

- **Lienzo lógico**: `VIEW_W=240`, `VIEW_H=420`; `S = W/210` (mismas unidades lógicas horizontales que el escritorio). `HORIZON=226`, `WATER_BOTTOM=420`. Se dibuja en `buf` (Float32 RGB) y se vuelca a `ImageData`. El canvas CSS usa `object-fit: cover` + `image-rendering: pixelated`.
- **Paletas** (`palettes.js`): `BASE_PALETTES_HEX` (day/golden/dawn/dusk/night/storm) + `MORROS_EXTRA_PALETTES_HEX` copiadas del escritorio; `buildPalettes()` las fusiona en RGB. `blendPal` y `_adjustPalette` **siempre copian** (nunca mutar las base).
- **Lighting**: `_lighting()` es port de `scene.py`: paleta por elevación solar (`dawn→golden→day` / `dusk→night`), `sun`, `moon` (fase sinódica desde 2000-01-06 18:14 UTC; salida ligada a la fase), `nightW`, `daylight`.
- **Ajuste de paleta**: fórmula continua única del escritorio (sin saltos): mezcla con `storm` según `stormW`, toque gris que se desvanece en crepúsculo/noche, desaturación/oscurecido interpolados twilight↔noche, blanqueo de nieve solo de día, `house_window_lit` sin ajustar.
- **Transiciones**: `smoothCond` (cloud τ 2.2 s, rain 1.2, snow 1.8, fog 1.4, wind 1.2, precipProb 1.0; thunder con histéresis sobre rain) y `smoothNow` (persigue `nowPseudo` con τ 0.40 s; snap si diferencia <0.75 s). Sin reinicios.
- **Nubes**: 6 sprites procedurales cel-shaded de 3 tonos; `cloudState` con `vis` objetivo escalonado por `cover` (umbrales 0.03..0.48, span 0.22); al activarse `pos = ww*0.10` y entran desde el borde izquierdo con `enterSpeed` (~25–35·S px/s) hasta `pos ≥ ww*1.02`; al bajar cobertura se disuelven con Bayer (`vis > bayerAt`). Techo estratificado con revelado Bayer continuo desde `cover > 0.68`; tinte de tormenta continuo.
- **Terreno**: `_initTerrain()` replica los puntos de control de `landscapes/morros.py` (`farCtrl`, `morrosCtrl`, lomas `hb/hf`, facetas `ridgeX`, `rightFace`, contrafuertes, cumbres, vegetación, bruma, nieve por columna) y precalcula mapas de tonos `tonesL/tonesR` (16/17 lejana, 1–7 Morros, 8–13 colinas) para dibujar con LUT.
- **Agua**: reflexión geométrica fila a fila sobre el buffer ya dibujado (incluye cielo, montañas, cabaña, árboles), tinte `reflected*0.78 + water_mid*0.22`, corte con líneas horizontales y damero Bayer hacia `water_near`, línea de horizonte clara, rizos y columna de sol/luna en franjas elípticas.
- **Cabaña**: centro en x lógica 163; cuerpo + techo a dos aguas con alero + ventanas con cruceta (encendidas con `nightW>0.22 || rain>0.25 || cloud>0.78 || sol bajo) + puerta + chimenea con humo si frío/tarde/noche/lluvia/nube; muelle y bote (bob) antes del agua para reflejarse.
- **Árboles/palmas**: copas por racimos elípticos con 3 tonos + borde iluminado; balanceo `amp*(0.45+1.55·wind)*sin(t·1.15+fase)` limitado a ±2·S px; araguaney dorado en marzo–abril, parcial en feb/may, verde el resto. Palmeras con tronco curvo y 6 pencas arqueadas.
- **Frente**: banco inferior con montículos en esquinas, promontorio izquierdo, juncos/totoras con viento, luciérnagas de noche.
- **Clima**: lluvia (densidad continua `rain*1.15`), salpicaduras en lago, nieve (`snow*1.25`), niebla por bandas Bayer, relámpago determinista con flash de cielo.
- **Ambientales implementados**: estrellas fugaces (probabilidad genérica cada 7 s), arcoíris Bayer con `precipProb ≥ 0.60` y ventana de sol/nubes, fuegos artificiales en fechas 24/25/31 dic y 1 ene (19:00–01:00). **No portados aún**: ver `docs/PLAN.md`.

## PWA / GitHub Pages

- `manifest.webmanifest`: `start_url:"./"`, `scope:"./"`, `display:"standalone"`, `orientation:"portrait-primary"`, iconos 192/512/maskable.
- `sw.js`: `VERSION` (subir al cambiar shell), `SHELL` con rutas relativas resueltas contra `SCOPE_URL`; navegación → `index.html` cacheado; estáticos same-origin cache-first + actualización en segundo plano; peticiones cross-origin (APIs) no se interceptan.
- Workflow `.github/workflows/pages.yml`: en push a `main` configura Pages, sube la raíz como artefacto y despliega con `actions/deploy-pages`.
- Iconos: `python3 tools/gen_icons.py` (Pillow, pixel-art 64×64 escalado NEAREST).
- Paletas: `python3 tools/export_palettes.py` lee `../clima-pomodoro/scene_core.py` y `landscapes/morros.py` y regenera `js/palettes.js`.

## Simplificaciones conocidas / deuda

- El HUD es DOM (no canvas): más accesible y táctil; los iconos son SVG, no sprites de píxel.
- No hay tamaños 120/300/340/380/420: layout vertical único adaptable (decisión de diseño para móvil).
- Sonido de alarma sintetizado (Web Audio), sin archivos de audio del escritorio.
- Escena dibuja ~10 fps con `buf` Float32 (≈100 k px); si se requiere más rendimiento en móviles lentos, considerar `Uint8`/medias resolución o pausar capas.
- Las nubes usan sprites pregenerados con formas fijas (6) y sin bias solar fino.
- La fase lunar/posición es aproximada (misma fórmula del escritorio).
