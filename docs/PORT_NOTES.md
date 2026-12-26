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

- **Lienzo lógico**: `VIEW_W=240`, altura lógica adaptativa `H` entre 420 y 600 (`fitRenderer()` en `app.js` la calcula con el aspecto real de `#app`; 520 por defecto, 390×844 → ~520, 360×640 → ~427). `S = W/210` (mismas unidades lógicas horizontales que el escritorio). `HORIZON = round(H * 238/520)` (~46 % como el escritorio) y `WATER_BOTTOM = BAND_TOP = round(H * 420/520)` (~81 %, el banco del primer plano queda justo sobre el HUD). Se dibuja en `buf` (Float32 RGB) y se vuelca a `ImageData`. El canvas CSS usa `object-fit: cover` + `image-rendering: pixelated`; al coincidir el aspecto del canvas con el del contenedor no hay recortes.
- **Paletas** (`palettes.js`): `BASE_PALETTES_HEX` (day/golden/dawn/dusk/night/storm) + `MORROS_EXTRA_PALETTES_HEX` copiadas del escritorio; `buildPalettes()` las fusiona en RGB. `blendPal` y `_adjustPalette` **siempre copian** (nunca mutar las base).
- **Lighting**: `_lighting()` es port de `scene.py`: paleta por elevación solar (`dawn→golden→day` / `dusk→night`), `sun`, `moon` (fase sinódica desde 2000-01-06 18:14 UTC; salida ligada a la fase), `nightW`, `daylight`.
- **Ajuste de paleta**: fórmula continua única del escritorio (sin saltos): mezcla con `storm` según `stormW`, toque gris que se desvanece en crepúsculo/noche, desaturación/oscurecido interpolados twilight↔noche, blanqueo de nieve solo de día, `house_window_lit` sin ajustar.
- **Transiciones**: `smoothCond` (cloud τ 2.2 s, rain 1.2, snow 1.8, fog 1.4, wind 1.2, precipProb 1.0; thunder con histéresis sobre rain) y `smoothNow` (persigue `nowPseudo` con τ 0.40 s; snap si diferencia <0.75 s). Sin reinicios.
- **Nubes**: 8 sprites procedurales cel-shaded (base horizontal recta + lengüetas, 3 tonos por `dome_light` + estante de sombra; `bestNy/bestNx/top_rim` como el escritorio). `cloudState` con `vis` objetivo escalonado por `cover` (umbrales 0.03..0.66, span 0.22); al activarse `pos = ww*0.10` y entran desde el borde izquierdo con `enterSpeed` (~26–34·S px/s) hasta `pos ≥ ww*1.02`; deriva con `drift`; al bajar cobertura se disuelven con Bayer (`opacity > bayerAt`). `sunBias` por `nx` y borde iluminado (`rim`) cerca del sol; techo estratificado con revelado Bayer continuo desde `cover > 0.68`; tinte de tormenta continuo.
- **Terreno**: `_initTerrain()` replica los puntos de control de `landscapes/morros.py` (`farCtrl`, `morrosCtrl`, lomas `hb/hf`, facetas `ridgeX`, `rightFace`, contrafuertes, cumbres, vegetación, bruma, nieve por columna) y precalcula mapas de tonos `tonesL/tonesR` (16/17 lejana, 1–7 Morros, 8–13 colinas) para dibujar con LUT. También precalcula la arboleda lejana izquierda (`farTreelineH`, 2 palmas), el promontorio (`promTop`), el banco (`fgTop`), `waterLimitY`, 95 rizos y 52 ondas de lluvia.
- **Agua**: reflexión geométrica fila a fila sobre el buffer ya dibujado (incluye cielo, montañas, nubes, cabaña, árboles), tinte `reflected*0.78 + water_mid*0.22`, corte con estrías horizontales y damero Bayer hacia `water_near`; línea de horizonte clara solo en orilla abierta (x lógica 43..112 con pausa 62..66); columna de sol/luna con cuerpo + núcleo + lengüetas laterales y cortes por oleaje; rizos brillantes.
- **Cabaña**: misma geometría que el escritorio (fachada a dos aguas x 132..142, muro lateral 142..157, `wall_h=8`, `gable_h=6.2` lógicos, asentada en `HOR-1`): tablones, techo con tejas y alero a dos aguas, buhardilla, ventana principal con cruceta, puerta, dos ventanas laterales, chimenea; nieve en el techo con `snow > 0.35`. Ventanas encendidas con `nightW>0.22 || rain>0.25 || cloud>0.78 || sol bajo`. Humo condicionado (frío ≤24.5 °C, tarde/noche, lluvia, nieve o nublado) en `_drawSurfaceWeather`.
- **Árboles/palmas**: `_treeTemplate(kind, h, seed)` + `_stampTree()` portan las plantillas del escritorio (samán, ceiba, cují, araguaney) con racimos elípticos, tronco/ramas y sombreado cel-shaded por cima 3–4 tonos + borde; balanceo `amp*(0.45+1.55·wind)*sin(t·1.15+fase)` limitado a ±2·S px; araguaney dorado en marzo–abril, parcial en feb/may, verde el resto; nieve en copas con `snow > 0.30`. Palmas con tronco curvo y 6 pencas (`_drawPalm`), 2 en orilla + 2 en silueta en el primer plano.
- **Muelle y bote actor**: viga y pilotes del muelle (x lógica 112..131); bote único con `_boatPlan()` vía `cycleWindow("boat_voyage", t, 330, 150, 0.84, fecha)` (misma cadencia que el escritorio): amarrado en casa (104.5, 99) con cabo, cruce ocasional o salida remando, ancla, pesca en el centro con caña/boya/picada/farol nocturno y regreso; reflejo partido del casco y estela. Sin pescador en el muelle todavía.
- **Frente**: promontorio izquierdo en 2 tonos con motas, banco oscuro desde `fgTop` que se funde con la banda, palmas en silueta, 89 briznas y 12 eneas con viento, 4 aves diurnas (solo con sol), 16 luciérnagas nocturnas (núcleo + cruz tenue).
- **Clima**: lluvia (~200 gotas de 4–8 px, 2 tonos, densidad continua `rain*1.15`), ondas elípticas de lluvia sobre el lago (52 salpicaduras), nieve (~165 copos, `snow*1.25`), granizo en tormentas fuertes (`thunder && rain>0.55`) con rebotes, niebla por bandas Bayer alrededor del horizonte, relámpago determinista con flash de cielo y reflejo en el agua. La lluvia/nieve se dibujan antes del primer plano (cae detrás de la vegetación) y todo se limita a `WATER_BOTTOM`.
- **Ambientales implementados**: estrellas fugaces (probabilidad genérica cada 7 s), arcoíris Bayer con `precipProb ≥ 0.60` y ventana de sol/nubes, fuegos artificiales en fechas 24/25/31 dic y 1 ene (19:00–01:00). Se dibujan tras las nubes y antes de las montañas (como el escritorio). **No portados aún**: ver `docs/PLAN.md`.

## PWA / GitHub Pages

- `manifest.webmanifest`: `start_url:"./"`, `scope:"./"`, `display:"standalone"`, `orientation:"portrait-primary"`, iconos 192/512/maskable.
- `sw.js`: `VERSION` (subir al cambiar shell), `SHELL` con rutas relativas resueltas contra `SCOPE_URL`; navegación → `index.html` cacheado; estáticos same-origin cache-first + actualización en segundo plano; peticiones cross-origin (APIs) no se interceptan.
- Workflow `.github/workflows/pages.yml`: en push a `main` configura Pages, sube la raíz como artefacto y despliega con `actions/deploy-pages`.
- Iconos: `python3 tools/gen_icons.py` (Pillow) parte de `assets/icon-source.png` (copia de `../clima-pomodoro/resources/icon.png`, el icono pixel-art original): 512 = 2× NEAREST, 192 y 180 = LANCZOS, y maskable 512 con el arte al ~80 % sobre fondo desenfocado del propio icono (sin costuras).
- Paletas: `python3 tools/export_palettes.py` lee `../clima-pomodoro/scene_core.py` y `landscapes/morros.py` y regenera `js/palettes.js`.
- Render loop: ~10 fps (`requestAnimationFrame` con throttle a 95 ms; pausa con `document.hidden`). Coste medido en Chrome headless: ~3.6 ms/fotograma despejado y ~5.9 ms con tormenta.

## Simplificaciones conocidas / deuda

- El HUD es DOM (no canvas): más accesible y táctil; los iconos son SVG, no sprites de píxel.
- No hay tamaños 120/300/340/380/420: layout vertical único adaptable (decisión de diseño para móvil).
- Sonido de alarma sintetizado (Web Audio), sin archivos de audio del escritorio.
- Escena dibuja ~10 fps con `buf` Float32 (240×420..600 px); si se requiere más rendimiento en móviles lentos, considerar `Uint8`, medias resolución o pausar capas.
- La fase lunar/posición es aproximada (misma fórmula del escritorio).
- El bote actor no dibuja reflejo de fuegos artificiales ni comparte pescador con el muelle (pendiente en `docs/PLAN.md`).
