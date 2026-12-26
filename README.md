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
npm test
```

## Deploy (GitHub Pages)

The app is live at **https://arodu.github.io/pomodoro-weather/**.

- Repo: `git@github.com:arodu/pomodoro-weather.git` (branch `main`).
- Deploy: push to `main`; `.github/workflows/pages.yml` publishes the repo root.
- Pages source must be **Settings → Pages → Build and deployment → Source: GitHub Actions** (one-time setting; the workflow's token cannot enable it).

All paths are relative (`./`), so it also works under a project subpath and at a domain root.
