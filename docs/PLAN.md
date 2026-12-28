# Parity plan and checklist

Status as of 2026-12-27. Reference: `../clima-pomodoro` (desktop).

## Phase 1 — PWA base (DONE)

- [x] Installable shell: `manifest.webmanifest`, 192/512/maskable/apple icons, `.nojekyll`, GitHub Pages workflow with relative paths.
- [x] Service worker: shell precache, offline navigation to `index.html`, same-origin cache-first, cleanup of old versions.
- [x] Mobile-first portrait layout with full-screen canvas, translucent top/bottom HUD with dynamic band color, safe areas, local Fredoka font.
- [x] Complete web settings in `localStorage` (with sanitization): location, automatic travel + threshold, pomodoro, sound/volume, notifications, accent colors, weather refresh, clear cache, reset.
- [x] First run: onboarding (“Use my location” / search city / San Juan de los Morros). Reverse geocoding with coordinates fallback.
- [x] Travel: silent GPS check if permission is already granted; updates automatically if distance ≥ threshold (25 km by default; max 1 check/15 min and on returning to the tab).
- [x] Open-Meteo weather: current + hourly (temp, WMO, rain prob., wind) + sunrise/sunset; 6 h offline cache; no-network fallback with city time zone; periodic refresh.
- [x] Pomodoro with deadlines, pause/resume, long break every N, auto-start, Web Audio alarm, browser notifications, progress bar and per-state accents.
- [x] Timeline with preview (interpolated temp/weather/wind) and smooth return to real time.
- [x] GBA/SNES-style 32-bit pixel art on a crisp uniform grid with anti-aliased 1 px rims (sun/moon limbs + terminator/maria, mountain/hill/tree/far-treeline/foreground silhouettes; no blur/dither) (portrait canvas 1:1 CSS pixels, wide integer 2–4× upscale factor, widget 1:1; `image-rendering: pixelated`): smooth 256-step sky gradient + glow, sun/moon phases, stars, clouds with crisp silhouettes + continuous shade LUT + continuous fade + descending overcast ceiling, full cel-shaded Los Morros with precomputed tones + crest/altitude/far gradients, hills with smooth crest-to-valley gradients, smooth base haze, peak snow, lake with smooth depth gradient + reflection/horizon/tabbed column/ripples/rain rings, smooth continuous-alpha fog, detailed cabin (clapboard siding, stone foundation, shuttered 4-pane windows, arched attic window, paneled door, shingled roof with ridge cap + bargeboards, brick chimney, snow/garland) + smoke + pier with pilings + **actor boat** (moored/crossing/fishing/return), Venezuelan trees by species (samán, ceiba, cují, araguaney Feb–May, palms), distant treeline, shrubs, foreground with gradient promontory/bank + AA top edges + silhouette palms + reeds/cattails + birds + fireflies.
- [x] Scene weather: rain, snow, hail in strong storms, banded fog, lightning, heat lightning, rainbow with passing sun shower (rain prob. ≥60 %), snow accumulation, wind gusts, fog opening.
- [x] Ambient events (port of ambient.py): meteor showers by date, ISS satellite, distant airplane with blinking light, Venus (lucero), lunar halo/veil/eclipses, crepuscular rays, fireworks (24/25/31 Dec, 1 Jan), Christmas garland, fish jumps, dusk bats, V flock, araguaney petals (Feb–May).
- [x] Smooth weather and time transitions (no restarts; clouds do not pop in).
- [x] PWA icons (192/512/maskable/apple) + `og-image.png` + `screenshot-narrow.png` refreshed in 32-bit style: `icon-source.png` is a 512×512 scene render, icons via `tools/gen_icons.py` (LANCZOS + feathered maskable), screenshots are real-app captures of the updated scene/HUD.
- [x] 32-bit characters & boat: shared shaded fisherman (straw hat/ribbon, face/grey beard, linen shirt, red neckerchief, denim overalls with brass buttons, rolled legs + leather boots, night dimming/warm rim) for boat rowing/fishing, pier fishing (now facing open lake), rest and shelter; curved boat hull with cockpit/gunwale rails/posts/ribs, better oars + hanging lantern + AA mooring rope, tapered rod/reel/guides; ambient fishing rod; matching standing conuco farmer.
- [x] Sharpness pass (32-bit, no scars/blur/dithering): crisp facet edges + sunlit crests (no cliff fissure lines), subtle foliage/hill mottling, multi-lobed clouds, lobed tree canopies, sun corona + rays, clearer water + 4-point star glints, clear-night Milky Way + star dust; foreground bank kept as clean dark silhouette (no meadow flowers/lily pads) to frame the bottom controls; fast analytic `_lineAA` and tight-AABB `_ellipseAA` to keep frame time low.
- [x] All scene assets converted to 32-bit: trees/palms/bushes/trunks, dock/boat/oars/people/wake/lamp glows, net + shelter actor, conuco soil + 8 crops × 5 stages + farmer/basket/watering can/seeds/drops, water mirror + glints + soft ripples + silky sun/moon column, AA clouds/overcast ceiling, snow-capped hills, smoke/rain/snow/hail/lightning, foreground rocks/snow/reeds/cattails/birds/fireflies/petals, sky ambient (stars/meteors/satellite/airplane/Venus/halo), god rays, rainbow, sun shower, fireworks, fish, bats (gradients, AA rims, `_glow`/`_lineAA`/`_ringAA`/`_ellipseAA`/`_dotAA`, no dithering).
- [x] Responsive portrait + landscape/car layout: wide desktop-like world (Los Morros centered, extended hills/grove/reeds/lake), compact bottom HUD strip in landscape, `orientation: any`.
- [x] Review fixes: `barSignature`, `refreshWeather` race with location change, `maybeTravelCheck` only with `granted` permission, keyboard slider, reset refreshes weather, empty numeric fields use defaults, pomodoro with chained schedule and interval tick.
- [x] Node tests (24) + desktop host unit tests (15) + headless visual verification (portrait, landscape and desktop widget/mini sizes, 9 weathers) + offline + real pywebview self-test.
- [x] Desktop widget (pywebview, Linux): same codebase as the PWA, frameless always-on-top window, drag anywhere, 8 resize grips with dynamic re-layout (portrait/wide/widget/mini), size presets 120–420 px from context menu, native notifications/sound fallbacks, window bounds persisted, settings/onboarding auto-expand, single-instance lock, `desktop/install.sh`.

## Phase 2 — Scene parity and events (DONE / remaining polish)

- [x] Desktop sky events: satellite, airplane with red light, Venus (morning/evening star), lunar halo/parhelia, cloud veil, lunar eclipse (dates `LUNAR_ECLIPSES`), crepuscular rays, heat lightning.
- [x] Meteor showers by date (`METEOR_SHOWERS`: Quadrantids, Lyrids, Eta Aquariids, Perseids, Orionids, Leonids, Geminids) instead of a generic probability.
- [x] Sun shower (`sun_shower`) as an event with a cycle and rainbow tied to it.
- [x] Snow accumulation on the ground, roofs/trees and snowdrifts (melts after snowfall).
- [x] Single actor boat: moored, occasional crossing, or heading out to fish with rower/rod/buoy/bite/lantern/return; fishing spots rotate across the lake (center, cove, shore, morros, pool, dock).
- [x] Pomodoro ↔ scene work faenas: boat → pier → conuco rotation by work session; a ripe crop turns the next work session into harvest (priority); bad weather keeps the worker sheltered under the cabin eave with lantern and nets; short and long breaks rest on the dock; timer reset rows the boat back to the dock instead of teleporting; pausing freezes rowing, bites, watering and harvest; resetting never destroys a ripe crop.
- [x] Dynamic wake: expanding ripple rings reused from the rain rings, spawned along the path the boat passed and fading out (no static hull strokes).
- [x] Seasonal multi-day conuco next to the cabin: 8 crops (maíz, auyama, caraota, ají dulce, yuca + plátano/topocho, ñame, girasol) in bimonthly pools rotating day by day; crop locked per cycle and persisted in localStorage (`{ crop, stage, plantedDay, lastGrowDay, lastCrop }`); conuco work sows or advances one stage per city day (sow/tend farmer, watering), harvest work picks the ripe crop into a produce-coloured basket and clears the bed; wet/dry soil tone; `sceneActivities` setting (no HUD activity chip; work-count chip only during work; wide layout stacks timer text above the play/reset controls with a taller bottom strip).
- [ ] Remaining living scene: ducks, heron, butterflies/dragonfly, capybara, flickering TV, water lilies, fireworks reflection.
- [x] Trees by species (samán/ceiba/cují/araguaney) with cel-shaded template by size and Mar–Apr blooming (partial Feb/May); palms/chaguaramos.
- [ ] Hi-bit details: polish canopy shading, cloud/tree reflections, cloud layout, quality/performance options on slow phones (lower fps or logical resolution).
- [x] Weather-linked events: `heat lightning`, gusts (`wind_boost`), opening fog (`fog_open`).
- [ ] Wind affecting rain with the same desktop formula (smoke drift and tree/palm/reeds sway already follow wind).

## Phase 3 — PWA / UX (PENDING)

- [ ] “Install app” button/prompt (`beforeinstallprompt`) and iOS guide (Share → Add to Home Screen).
- [ ] New SW version prompt (“Update”) and controlled reload.
- [ ] Export/import settings (JSON) and reset location only.
- [x] Scene activities setting (Settings → Scene) for the pomodoro-driven scene actions; no HUD activity chip (work-count chip only during work; wide layout stacks timer text above play/reset controls).
- [x] Language setting: English and Spanish UI (weather labels and dates too), default `auto` = browser language with English fallback; `<select>` in Settings; tests assert en/es key parity.
- [ ] Units: optional °F; 12/24 h clock already exists in config (add a control in the dialog if desired).
- [ ] Weather detail screen (feels-like temp, wind, rain prob.) and moon phase.
- [ ] Accessibility: review contrast, ARIA roles for the slider and dialog, touch sizes; test on real Android (Chrome) and iOS Safari.
- [ ] Optimize battery: pause rAF when not visible (already), reduce fps with `prefers-reduced-motion`, review per-frame cost on mobile.
- [ ] Automated E2E tests (Playwright) and lint (eslint/prettier optional without adding a build).

## Phase 4 — Publishing

- [ ] GitHub repo `arodu/pomodoro-weather` linked and pushed; enable Pages with GitHub Actions and verify at `https://arodu.github.io/pomodoro-weather/` (HTTPS, SW, installation on Android).
- [ ] (Optional) Publish to Play Store via Bubblewrap/TWA.
