# Weather Pomodoro PWA

Installable offline PWA with weather (Open-Meteo), a pomodoro timer and a hi-bit pixel-art landscape of Los Morros de San Juan. Responsive: portrait phones and landscape / car screens. No backend, no build step, UI in English and Spanish.

## Run locally

```bash
python3 -m http.server 8080        # or: npm run serve
# open http://localhost:8080
```

The service worker and geolocation need `localhost` or HTTPS (not `file://`).

## Tests

```bash
npm test              # pure web modules (Node)
npm run test:desktop  # desktop host helpers (Python unittest)
```

## Desktop widget (Linux, pywebview)

Same codebase as the web PWA, wrapped in a small native window (frameless widget, drag anywhere, 8 resize grips, right-click menu, size presets 100–420 px, native notifications).

```bash
./desktop/install.sh            # creates .venv with pywebview + app menu entry (--autostart optional)
.venv/bin/python desktop/app.py # run it directly
```

Needs PyGObject + WebKit2 4.1 (Debian/Ubuntu: `python3-gi gir1.2-webkit2-4.1`; Arch: `python-gobject webkit2gtk-4.1`). Window bounds are saved in `~/.config/weather-pomodoro/window.json`.

## Deploy (GitHub Pages)

The app is live at **https://arodu.github.io/pomodoro-weather/**.

- Repo: `git@github.com:arodu/pomodoro-weather.git` (branch `main`).
- Deploy: push to `main`; `.github/workflows/pages.yml` publishes the repo root.
- Pages source must be **Settings → Pages → Build and deployment → Source: GitHub Actions** (one-time setting; the workflow's token cannot enable it).

All paths are relative (`./`), so it also works under a project subpath and at a domain root.
