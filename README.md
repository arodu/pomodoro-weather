# Clima Pomodoro PWA

Widget de **clima + pomodoro + paisaje pixel-art hi-bit de Los Morros de San Juan**, portado a **PWA instalable** (navegador y Android) a partir de la app de escritorio `../clima-pomodoro`. Optimizado para **pantallas verticales** (móvil primero), sin backend y listo para **GitHub Pages**.

> Estado: base funcional completa (escena vertical fiel al escritorio, clima real, ubicación/GPS, configuración en `localStorage`, pomodoro, PWA offline). El detalle de lo que falta para paridad total con el escritorio está en [`docs/PLAN.md`](docs/PLAN.md).

## Probar en local

```bash
cd ~/Projects/clima-pomodoro-pwa
python3 -m http.server 8080        # o: npm run serve
# abrir http://localhost:8080
```

El service worker y la geolocalización requieren `localhost` o HTTPS (no funcionan abriendo `file://`).

Pruebas de los módulos puros:

```bash
npm test        # 17 pruebas (config, clima/WMO, pomodoro, caché, paletas, fetch simulado)
```

## Desplegar en GitHub Pages

1. Crear el repositorio en GitHub (por ejemplo `clima-pomodoro-pwa`) y subir este proyecto:

   ```bash
   git init -b main
   git add .
   git commit -m "PWA inicial: clima, pomodoro y Los Morros hi-bit"
   git remote add origin git@github.com:arodu/clima-pomodoro-pwa.git
   git push -u origin main
   ```

2. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
   El workflow incluido (`.github/workflows/pages.yml`) publica la raíz del repo en cada push a `main`.
3. La app queda en `https://<usuario>.github.io/clima-pomodoro-pwa/`.

Todo usa rutas relativas (`./`), así que funciona igual en la raíz de un dominio o en una subruta de proyecto. `.nojekyll` evita que Jekyll procese los archivos.

## Qué hace hoy

- **Escena hi-bit vertical** (`240×H` lógicos, H entre 420 y 600 según el aspecto del móvil —520 en 390×844—, canvas escalado con `image-rendering: pixelated`):
  - cielo por bandas planas con costuras *ordered Bayer*, sol/luna con fases, estrellas.
  - **Los Morros completos** (mogote, torre gemela/El Faro, silla, domo-meseta, aleta y morrito), lomas, bruma Bayer y nieve en cumbres.
  - lago con reflexión geométrica (cielo, montañas, nubes y cabaña), línea de horizonte, columna de sol/luna con lengüetas y ondas; rizos y ondas elípticas de lluvia.
  - **arboleda venezolana por especie** (samán, ceiba, cují y **araguaney que florece dorado en feb–may, pico mar–abr**) con copas cel-shaded en racimos, arboleda lejana izquierda, palmas/chaguaramos, arbustos de orilla; **cabaña 3D** con fachada a dos aguas, tejas, ventanas con cruceta, puerta, chimenea y humo condicionado; muelle con pilotes y **bote actor** (amarrado, cruce ocasional o sale a pescar con remero, caña, boya y regreso).
  - **primer plano** de orilla: promontorio izquierdo en dos tonos, banco oscuro, palmas en silueta, juncos y eneas meciéndose, aves diurnas y luciérnagas nocturnas.
  - clima: nubes cel-shaded de base recta con lengüetas y ciclo de vida (se forman/entran desde el borde, se disuelven), techo nublado Bayer, lluvia, nieve, granizo en tormentas fuertes, niebla en franjas, relámpagos, arcoíris ocasional solo si la lluvia es probable (≥60 %), estrellas fugaces y fuegos artificiales (24/25/31 dic y 1 ene).
  - **transiciones suaves**: clima y hora de escena se persiguen sin saltos (al arrastrar la línea de tiempo, soltar o cambiar de hora/clima).
- **Clima real** con [Open-Meteo](https://open-meteo.com/) directo desde el navegador: clima actual, hourly (temperatura, código WMO, probabilidad de lluvia y viento), amanecer/atardecer. Caché offline en `localStorage` (6 h) + respaldo sin conexión con la zona horaria de la ciudad.
- **Ubicación**:
  - Primera vez (sin ubicación guardada): pregunta con un cartel (“Usar mi ubicación” con GPS + geocodificación inversa, buscar ciudad, o usar San Juan de los Morros).
  - **Si viaja**: con “Actualizar ubicación automáticamente si viajo” activo y permiso de geolocalización concedido, al abrir/volver a la pestaña comprueba la posición; si está a más de `travelThresholdKm` (25 km por defecto) actualiza la ubicación y el clima solos (máximo una comprobación cada 15 min).
- **Configuración editable desde la web** (⚙ arriba a la derecha), guardada en `localStorage` (`clima-pomodoro-pwa:config:v1`): ubicación, auto-actualización por viaje y umbral, tiempos del pomodoro e intervalo de descanso largo, auto-inicio, sonido/volumen, notificaciones, colores de acento, minutos de refresco del clima, borrar caché y restablecer.
- **Pomodoro**: trabajo/descanso/descanso largo basado en timestamps (sobrevive pestañas en segundo plano; la alarma también suena en segundo plano y el calendario de fases no pierde tiempo), pausa/reanudar, reinicio, alarma con Web Audio, notificaciones del navegador, barra de progreso y colores por estado.
- **Línea de tiempo**: arrastrar el slider (o moverlo con el teclado; la vista previa vuelve sola a los ~2.6 s) muestra una vista previa de esa hora (temp/código/viento/clima interpolados) y al soltar la escena vuelve suavemente a la hora real.
- **PWA**: `manifest.webmanifest`, service worker con precache del shell (offline real), iconos 192/512/maskable/apple derivados del icono original de la app de escritorio (`assets/icon-source.png`), Fuente Fredoka incluida (OFL).

## Estructura

```
index.html                 shell de la app (HUD, onboarding, diálogo de configuración)
manifest.webmanifest       manifiesto PWA (start_url y scope relativos)
sw.js                      service worker (precache shell, cache-first, offline)
css/app.css                estilos móvil-first, layout vertical, safe-areas
js/app.js                  orquestación: clima, GPS/viaje, UI, pomodoro, render loop
js/config.js               defaults, sanitizado y persistencia en localStorage
js/weather.js              Open-Meteo, WMO→escena, tiempo pseudo-UTC, caché, distancia
js/pomodoro.js             máquina de estados del pomodoro
js/scene.js                motor de escena hi-bit vertical (Canvas + buffer de píxeles)
js/palettes.js             paletas base + Morros (generadas desde la app de escritorio)
assets/fonts/              Fredoka.ttf + OFL.txt
assets/icon-source.png     icono original de escritorio (fuente de los iconos PWA)
assets/icon-*.png          iconos generados con tools/gen_icons.py
tools/                     gen_icons.py, export_palettes.py
tests/smoke.mjs            pruebas Node de módulos puros (17)
docs/PLAN.md               roadmap y checklist de paridad con el escritorio
docs/PORT_NOTES.md         notas técnicas del port (algoritmos, WMO, eventos, trampas)
.github/workflows/pages.yml despliegue automático a GitHub Pages
```

## Referencia de escritorio

La app original (Python + Tkinter + PIL/numpy) sigue en `../clima-pomodoro` y es la referencia visual/funcional (paletas, geometría de Los Morros, eventos ambientales, mapeo WMO). Las paletas de `js/palettes.js` se regeneran con `python3 tools/export_palettes.py` (lee el proyecto hermano).
