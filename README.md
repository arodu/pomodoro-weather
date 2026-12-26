# Weather Pomodoro PWA

Widget for **weather + pomodoro + hi-bit pixel-art landscape of Los Morros de San Juan**, ported to an **installable PWA** (browser and Android) from the desktop app `../clima-pomodoro`. Responsive layout: optimized for **portrait phones** and also adapts to **landscape / car screens** (wide desktop-like scene + compact HUD strip). No backend, ready for **GitHub Pages**.

> Status: complete functional base (portrait scene faithful to the desktop app, real weather, location/GPS, settings in `localStorage`, pomodoro, offline PWA). Details on what remains for full parity with the desktop app are in [`docs/PLAN.md`](docs/PLAN.md).

## Run locally

```bash
cd ~/Projects/clima-pomodoro-pwa
python3 -m http.server 8080        # or: npm run serve
# open http://localhost:8080
```

The service worker and geolocation require `localhost` or HTTPS (they do not work when opening `file://`).

Tests for the pure modules:

```bash
npm test        # 22 tests (config, weather/WMO, i18n, portrait/landscape canvas size, pomodoro, cache, palettes, mocked fetch)
```

## Deploy to GitHub Pages

The repository is linked as `origin` (`git@github.com:arodu/pomodoro-weather.git`, public).

1. Push `main`:

   ```bash
   git push -u origin main
   ```

2. Enable Pages once: on GitHub go to **Settings → Pages → Build and deployment →
   Source: GitHub Actions** (a user with admin rights must do this; the workflow's
   `GITHUB_TOKEN` cannot enable Pages by itself).
3. The workflow `.github/workflows/pages.yml` runs on every push to `main` and publishes the
   repository root as a static site. If it already ran before Pages was enabled, re-run it
   from **Actions → Deploy PWA to GitHub Pages → Re-run all jobs** (or push any commit).
4. The app is available at `https://arodu.github.io/pomodoro-weather/`.

Everything uses relative paths (`./`), so it works the same at a domain root or under a project subpath. `.nojekyll` prevents Jekyll from processing the files.

## What it does today

- **Responsive hi-bit scene** (canvas scaled with `image-rendering: pixelated`):
  - **Portrait phones**: `240×H` logical pixels, H between 420 and 600 depending on the aspect ratio (520 on 390×844).
  - **Landscape / car screens**: desktop-widget proportions in a world 210 logical units tall (horizon at 46 %, lake/bank at 73 %) widened horizontally (W = H × aspect); the classic Los Morros scene stays centered and rolling hills, grove, reeds and lake extend to both sides. HUD becomes a compact single strip at the bottom (timer + controls | timeline | hourly bars). `orientation: any` in the manifest.
  - flat-band sky with *ordered Bayer* seams, sun/moon with phases, stars.
  - **The full Los Morros** (mogote, twin tower/El Faro, saddle, dome-plateau, fin and small hill), hills, Bayer haze and snow on the peaks.
  - lake with geometric reflection (sky, mountains, clouds and cabin), horizon line, sun/moon column with tabs and waves; ripples and elliptical rain rings.
  - **Venezuelan trees by species** (samán, ceiba, cují and the **araguaney, blooming golden from Feb–May, peaking Mar–Apr**) with cel-shaded clustered canopies, distant treeline on the left, palms/chaguaramos, shoreline shrubs; **3D cabin** with gabled façade, tiles, mullioned windows, door, chimney and conditional smoke; pier with pilings and **actor boat** (moored, occasional crossing, or heading out to fish with rower, rod, buoy and return).
  - **foreground** shoreline: two-tone left promontory, dark bank, silhouette palms, swaying reeds and cattails, daytime birds and nocturnal fireflies.
  - weather: cel-shaded clouds with flat bases and tabs and a lifecycle (they form/enter from the edge, then dissipate), Bayer overcast ceiling, rain, snow, hail in strong storms, banded fog, lightning, occasional rainbow only when rain is likely (≥60 %), shooting stars and fireworks (24/25/31 Dec and 1 Jan).
  - **smooth transitions**: scene weather and time chase each other without jumps (when dragging the timeline, releasing, or changing time/weather).
- **Real weather** from [Open-Meteo](https://open-meteo.com/) directly in the browser: current weather, hourly (temperature, WMO code, rain probability and wind), sunrise/sunset. Offline cache in `localStorage` (6 h) + no-connection fallback with the city's time zone.
- **Location**:
  - First time (no saved location): prompts with a dialog (“Use my location” with GPS + reverse geocoding, search for a city, or use San Juan de los Morros).
  - **When traveling**: with “Update location automatically when I travel” enabled and geolocation permission granted, it checks the position when opening/returning to the tab; if it is more than `travelThresholdKm` away (25 km by default), it updates the location and weather on its own (at most one check every 15 min).
- **Settings editable in the web app** (⚙ top right), saved in `localStorage` (`clima-pomodoro-pwa:config:v1`): language, location, auto-update while traveling and threshold, pomodoro timings and long-break interval, auto-start, sound/volume, notifications, accent colors, weather refresh minutes, clear cache and reset.
- **Language**: English and Spanish. **Settings → Language** defaults to *Automatic (browser)*: Spanish if the browser prefers an `es-*` language, otherwise English (fallback). It can be forced to English or Español. Weather labels and dates are localized too.
- **Pomodoro**: work/break/long break based on timestamps (survives background tabs; the alarm also sounds in the background and the phase schedule loses no time), pause/resume, reset, Web Audio alarm, browser notifications, progress bar and per-state colors.
- **Timeline**: dragging the slider (or moving it with the keyboard; the preview returns on its own after ~2.6 s) shows a preview of that hour (interpolated temp/code/wind/weather), and on release the scene eases back to the real time.
- **PWA**: `manifest.webmanifest`, service worker with shell precache (true offline), 192/512/maskable/apple icons derived from the desktop app's original icon (`assets/icon-source.png`), Fredoka font included (OFL).
- **Link previews**: Open Graph + Twitter Card meta tags in `index.html` with a 1200×630 `assets/og-image.png` (captured from the real landscape app) so WhatsApp/Telegram/X show a rich preview of `https://arodu.github.io/pomodoro-weather/`.

## Structure

```
index.html                 app shell (HUD, onboarding, settings dialog)
manifest.webmanifest       PWA manifest (relative start_url and scope)
sw.js                      service worker (shell precache, cache-first, offline)
css/app.css                mobile-first styles, portrait layout, safe areas
js/app.js                  orchestration: weather, GPS/travel, UI, pomodoro, render loop
js/config.js               defaults, sanitization and localStorage persistence
js/weather.js              Open-Meteo, WMO→scene, pseudo-UTC time, cache, distance
js/pomodoro.js             pomodoro state machine
js/i18n.js                 English/Spanish strings, browser language detection, translator
js/scene.js                portrait hi-bit scene engine (Canvas + pixel buffer)
js/palettes.js             base + Morros palettes (generated from the desktop app)
assets/fonts/              Fredoka.ttf + OFL.txt
assets/icon-source.png     original desktop icon (source for PWA icons)
assets/og-image.png        Open Graph / Twitter preview image (1200×630)
assets/icon-*.png          icons generated with tools/gen_icons.py
tools/                     gen_icons.py, export_palettes.py
tests/smoke.mjs            Node tests for pure modules (22)
docs/PLAN.md               roadmap and desktop parity checklist
docs/PORT_NOTES.md         technical port notes (algorithms, WMO, events, pitfalls)
.github/workflows/pages.yml automatic deployment to GitHub Pages
```

## Desktop reference

The original app (Python + Tkinter + PIL/numpy) still lives in `../clima-pomodoro` and is the visual/functional reference (palettes, Los Morros geometry, ambient events, WMO mapping). The palettes in `js/palettes.js` are regenerated with `python3 tools/export_palettes.py` (reads the sibling project).
