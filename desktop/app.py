#!/usr/bin/env python3
"""Weather Pomodoro desktop widget (pywebview host).

Thin native shell around the SAME web app as the PWA (index.html + js/ + css/
+ assets/ in the repository root). It only adds what a browser cannot do:

- serves the project root on a stable localhost port (so browser localStorage,
  settings and weather cache persist between runs) and opens it with ?desktop=1
- frameless always-on-top widget window with custom drag/resize (8 grips) and
  size presets (mini 100/120, 300, 340, 380, 420) via a JS <-> Python API
- remembers window bounds / always-on-top in ~/.config/weather-pomodoro/window.json
- single-instance lock
- native notifications (notify-send) and sound fallback (canberra/paplay) when
  the web APIs are unavailable in WebKitGTK
- temporarily enlarges the window while Settings / onboarding is open

Run:  python3 desktop/app.py  (needs pywebview + PyGObject WebKit2 4.1/GTK3)
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_ID = "weather-pomodoro"
APP_TITLE = "Weather Pomodoro"
ROOT = Path(__file__).resolve().parent.parent
MIN_SIZE = 100
MAX_SIZE = 1600
DEFAULT_WIDTH = 340
DEFAULT_HEIGHT = 340
DEFAULT_SCREEN = {"x": 0, "y": 0, "width": 1920, "height": 1080}
PREFERRED_PORTS = tuple(range(47821, 47831))
SETTINGS_SIZE = (460, 600)


# ----------------------------------------------------------------- pure helpers
def config_dir() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME")
    root = Path(base) if base else Path.home() / ".config"
    return root / APP_ID


def clamp(value, lo, hi):
    return max(lo, min(hi, value))


def default_bounds() -> dict:
    return {"x": None, "y": None, "width": DEFAULT_WIDTH, "height": DEFAULT_HEIGHT, "on_top": True}


def load_state(path) -> dict:
    """Load saved window state (never raises; falls back to defaults)."""
    out = default_bounds()
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return out
    if not isinstance(data, dict):
        return out
    for key in ("width", "height"):
        value = data.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
            out[key] = int(value)
    for key in ("x", "y"):
        value = data.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            out[key] = int(value)
    if isinstance(data.get("on_top"), bool):
        out["on_top"] = data["on_top"]
    return out


def save_state(path, state: dict) -> bool:
    """Atomically write the window state JSON; returns False on any I/O error."""
    try:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
        tmp.replace(target)
        return True
    except Exception:
        return False


def _normalize_screens(screens) -> list[dict]:
    out = []
    for s in screens or []:
        try:
            out.append({"x": int(s["x"]), "y": int(s["y"]), "width": int(s["width"]), "height": int(s["height"])})
        except Exception:
            continue
    return out or [dict(DEFAULT_SCREEN)]


def screen_for_bounds(bounds: dict, screens) -> dict:
    """Screen containing the window center (or the first screen)."""
    screens = _normalize_screens(screens)
    cx = bounds["x"] + bounds["width"] / 2.0
    cy = bounds["y"] + bounds["height"] / 2.0
    for s in screens:
        if s["x"] <= cx < s["x"] + s["width"] and s["y"] <= cy < s["y"] + s["height"]:
            return s
    return screens[0]


def normalize_bounds(bounds: dict, screens, min_size: int = MIN_SIZE, max_size: int = MAX_SIZE) -> dict:
    """Clamp saved bounds to the screens; center the window when its position is
    missing or the window would be (almost) entirely off-screen."""
    screens = _normalize_screens(screens)
    primary = screens[0]
    w = clamp(int(bounds.get("width") or DEFAULT_WIDTH), min_size, max_size)
    h = clamp(int(bounds.get("height") or DEFAULT_HEIGHT), min_size, max_size)
    w = min(w, primary["width"])
    h = min(h, primary["height"])
    x, y = bounds.get("x"), bounds.get("y")
    if x is None or y is None:
        x = primary["x"] + (primary["width"] - w) // 2
        y = primary["y"] + (primary["height"] - h) // 2
    else:
        x, y = int(x), int(y)
        visible = any(
            x + w > s["x"] + 40
            and x < s["x"] + s["width"] - 40
            and y + h > s["y"] + 20
            and y < s["y"] + s["height"] - 20
            for s in screens
        )
        if not visible:
            x = primary["x"] + (primary["width"] - w) // 2
            y = primary["y"] + (primary["height"] - h) // 2
    return {"x": int(x), "y": int(y), "width": int(w), "height": int(h), "on_top": bool(bounds.get("on_top", True))}


def centered_bounds(current: dict, width: int, height: int, screens,
                    min_size: int = MIN_SIZE, max_size: int = MAX_SIZE) -> dict:
    """Bounds for a preset size, keeping the current window center on its screen."""
    s = screen_for_bounds(current, screens)
    w = clamp(int(width), min_size, min(max_size, s["width"]))
    h = clamp(int(height), min_size, min(max_size, s["height"]))
    cx = current["x"] + current["width"] / 2.0
    cy = current["y"] + current["height"] / 2.0
    x = clamp(int(round(cx - w / 2.0)), s["x"], s["x"] + s["width"] - w)
    y = clamp(int(round(cy - h / 2.0)), s["y"], s["y"] + s["height"] - h)
    return {"x": int(x), "y": int(y), "width": int(w), "height": int(h)}


def needs_expand(bounds: dict, size=SETTINGS_SIZE) -> bool:
    return bounds["width"] < size[0] or bounds["height"] < size[1]


def expanded_bounds(current: dict, screens, size=SETTINGS_SIZE) -> dict:
    """Usable bounds for the settings dialog / onboarding sheet (at least `size`),
    centered on the current screen."""
    s = screen_for_bounds(current, screens)
    w = min(max(current["width"], size[0]), s["width"])
    h = min(max(current["height"], size[1]), s["height"])
    cx = current["x"] + current["width"] / 2.0
    cy = current["y"] + current["height"] / 2.0
    x = clamp(int(round(cx - w / 2.0)), s["x"], s["x"] + s["width"] - w)
    y = clamp(int(round(cy - h / 2.0)), s["y"], s["y"] + s["height"] - h)
    return {"x": int(x), "y": int(y), "width": int(w), "height": int(h)}


# ------------------------------------------------------------ local file server
class QuietRequestHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: D401 - silence request logs
        pass


def start_static_server(directory, ports=PREFERRED_PORTS):
    """Serve `directory` on 127.0.0.1 using the first free preferred port (stable
    origin for localStorage), falling back to an ephemeral port."""
    handler = partial(QuietRequestHandler, directory=str(directory))
    last_error = None
    for port in list(ports) + [0]:
        try:
            httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
        except OSError as exc:
            last_error = exc
            continue
        httpd.daemon_threads = True
        thread = threading.Thread(target=httpd.serve_forever, name="static-http", daemon=True)
        thread.start()
        return httpd, int(httpd.server_address[1])
    raise RuntimeError(f"could not start the local server: {last_error}")


def acquire_lock(lock_path) -> object | None:
    """Single-instance lock (fcntl.flock). Returns the open file or None."""
    try:
        path = Path(lock_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(path, "w")
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            handle.close()
            return None
        handle.write(str(os.getpid()))
        handle.flush()
        return handle
    except Exception:
        return None


def notify_desktop(title: str, body: str = "", icon: str = "") -> bool:
    exe = shutil.which("notify-send")
    if not exe:
        return False
    cmd = [exe, "-a", APP_TITLE, "-t", "5000"]
    if icon:
        cmd += ["-i", str(icon)]
    cmd += [str(title), str(body)]
    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except Exception:
        return False


def play_sound_native() -> bool:
    candidates = [
        ["canberra-gtk-play", "-i", "alarm-clock-elapsed"],
        ["paplay", "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"],
    ]
    for cmd in candidates:
        if not shutil.which(cmd[0]):
            continue
        if len(cmd) > 2 and cmd[0] == "paplay" and not os.path.exists(cmd[1]):
            continue
        try:
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
        except Exception:
            continue
    return False


# ------------------------------------------------------------------ JS bridge
class DesktopApi:
    """Functions exposed to JS as `window.pywebview.api.<name>(...)`."""

    def __init__(self, state_path, screens_provider):
        self.state_path = Path(state_path)
        self._screens_provider = screens_provider
        self.window = None
        self.bounds = default_bounds()
        self.bounds["x"], self.bounds["y"] = 0, 0
        self.on_top = True
        self._pre_expand = None

    # -- wiring
    def attach(self, window, bounds: dict):
        self.window = window
        self.bounds = {k: bounds[k] for k in ("x", "y", "width", "height")}
        self.on_top = bool(bounds.get("on_top", True))

    def _screens(self):
        try:
            return _normalize_screens(self._screens_provider())
        except Exception:
            return [dict(DEFAULT_SCREEN)]

    def _apply(self):
        if not self.window:
            return
        b = self.bounds
        try:
            self.window.resize(int(b["width"]), int(b["height"]))
        except Exception:
            pass
        try:
            self.window.move(int(b["x"]), int(b["y"]))
        except Exception:
            pass

    def _state(self) -> dict:
        return {
            "x": int(self.bounds["x"]),
            "y": int(self.bounds["y"]),
            "width": int(self.bounds["width"]),
            "height": int(self.bounds["height"]),
            "on_top": bool(self.on_top),
        }

    # -- queries
    def get_bounds(self):
        return self._state()

    def get_state(self):
        return self._state()

    # -- window movement / sizing
    def move_to(self, x, y):
        if not self.window:
            return self._state()
        self.bounds["x"] = int(x)
        self.bounds["y"] = int(y)
        try:
            self.window.move(int(x), int(y))
        except Exception:
            pass
        return self._state()

    def set_bounds(self, x, y, width, height):
        if not self.window:
            return self._state()
        nb = normalize_bounds({"x": x, "y": y, "width": width, "height": height}, self._screens())
        self.bounds.update({"x": nb["x"], "y": nb["y"], "width": nb["width"], "height": nb["height"]})
        self._apply()
        return self._state()

    def set_size(self, width, height):
        nb = centered_bounds(self.bounds, width, height, self._screens())
        self.bounds.update(nb)
        self._pre_expand = None
        self._apply()
        self.save_state()
        return self._state()

    def set_on_top(self, flag):
        self.on_top = bool(flag)
        try:
            if self.window:
                self.window.on_top = self.on_top
        except Exception:
            pass
        self.save_state()
        return self._state()

    def settings_mode(self, expand):
        """Expand the window so the settings dialog / onboarding fits; restore later."""
        if not self.window:
            return False
        if expand:
            if self._pre_expand is None and needs_expand(self.bounds):
                self._pre_expand = dict(self.bounds)
                nb = expanded_bounds(self.bounds, self._screens())
                self.bounds.update({"x": nb["x"], "y": nb["y"], "width": nb["width"], "height": nb["height"]})
                self._apply()
        elif self._pre_expand is not None:
            restored = normalize_bounds(self._pre_expand, self._screens())
            self.bounds.update({"x": restored["x"], "y": restored["y"], "width": restored["width"], "height": restored["height"]})
            self._pre_expand = None
            self._apply()
        return True

    def save_state(self):
        return save_state(self.state_path, self._state())

    # -- native extras
    def notify(self, title="Pomodoro", body="", icon=""):
        return notify_desktop(title, body, icon)

    def play_sound(self):
        return play_sound_native()

    def quit(self):
        try:
            if self.window:
                self.window.destroy()
        except Exception:
            pass
        return True


# ----------------------------------------------------------------------- main
def _screen_dicts(webview_module) -> list[dict]:
    out = []
    try:
        for s in webview_module.screens:
            out.append({"x": int(s.x), "y": int(s.y), "width": int(s.width), "height": int(s.height)})
    except Exception:
        pass
    return out


def run_self_test(window, api, result: dict):
    """Used by `--self-test`: wait for the JS desktop bridge, report and close."""
    deadline = time.time() + 20
    ready = False
    while time.time() < deadline:
        try:
            if window.evaluate_js("!!window.__desktopReady"):
                ready = True
                break
        except Exception:
            pass
        time.sleep(0.25)
    info = None
    if ready:
        try:
            # Dismiss the first-run onboarding sheet through the real JS bridge
            # (it expands the window via settings_mode(true) and restores it via
            # settings_mode(false), exercising resize + the API round-trip).
            window.evaluate_js("document.getElementById('onboarding').hidden || document.getElementById('obUseDefault').click()")
            time.sleep(1.2)
            expr = (
                "JSON.stringify({ready: !!window.__desktopReady,"
                " layout: document.getElementById('app').dataset.layout || '',"
                " canvas: [document.getElementById('scene').width, document.getElementById('scene').height],"
                " desktopHost: document.documentElement.classList.contains('desktop-host'),"
                " onboardingHidden: document.getElementById('onboarding').hidden,"
                " title: document.title})"
            )
            info = window.evaluate_js(expr)
            info = f"{info} bounds={api.get_state()}"
        except Exception as exc:  # pragma: no cover - diagnostic path
            info = f"eval error: {exc}"
    result["ok"] = ready
    print(f"SELF-TEST {'OK' if ready else 'FAIL'} {info}", flush=True)
    try:
        api.save_state()
    except Exception:
        pass
    try:
        window.destroy()
    except Exception:
        pass


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Weather Pomodoro desktop widget (pywebview host)")
    parser.add_argument("--self-test", action="store_true", help="open briefly, verify the JS bridge and exit")
    parser.add_argument("--no-lock", action="store_true", help="skip the single-instance lock (tests)")
    parser.add_argument("--debug", action="store_true", help="pywebview debug mode")
    args = parser.parse_args(argv)

    try:
        import webview
    except ImportError:
        print(
            "pywebview is not installed. Run desktop/install.sh or: pip install -r desktop/requirements.txt",
            file=sys.stderr,
        )
        return 1

    cfg = config_dir()
    state_path = cfg / "window.json"
    lock = None
    if not args.no_lock:
        lock = acquire_lock(cfg / "instance.lock")
        if lock is None:
            notify_desktop(APP_TITLE, "Already running")
            print(f"{APP_TITLE} is already running.", file=sys.stderr)
            return 0

    httpd = None
    try:
        httpd, port = start_static_server(ROOT)
    except Exception as exc:
        print(f"Could not start the local server: {exc}", file=sys.stderr)
        return 1
    url = f"http://127.0.0.1:{port}/index.html?desktop=1"

    saved = load_state(state_path)
    width = int(clamp(saved["width"], MIN_SIZE, MAX_SIZE))
    height = int(clamp(saved["height"], MIN_SIZE, MAX_SIZE))
    pre_x, pre_y = saved.get("x"), saved.get("y")

    holder: dict = {"screens": [], "result": {"ok": False}}
    api = DesktopApi(state_path, lambda: holder["screens"])

    window = webview.create_window(
        APP_TITLE,
        url,
        js_api=api,
        width=width,
        height=height,
        x=pre_x,
        y=pre_y,
        min_size=(MIN_SIZE, MIN_SIZE),
        frameless=True,
        easy_drag=False,
        resizable=True,
        on_top=bool(saved.get("on_top", True)),
        background_color="#040b12",
        text_select=False,
        zoomable=False,
        confirm_close=False,
        shadow=True,
    )

    def on_started():
        holder["screens"] = _screen_dicts(webview)
        initial = normalize_bounds(saved, holder["screens"])
        api.attach(window, initial)
        api._apply()
        if args.self_test:
            threading.Thread(target=run_self_test, args=(window, api, holder["result"]), daemon=True).start()

    try:
        webview.start(
            func=on_started,
            private_mode=False,
            storage_path=str(cfg / "webview"),
            debug=args.debug,
        )
    finally:
        try:
            api.save_state()
        except Exception:
            pass
        if httpd is not None:
            try:
                httpd.shutdown()
                httpd.server_close()
            except Exception:
                pass
        if lock is not None:
            try:
                lock.close()
            except Exception:
                pass
    return 0 if (not args.self_test or holder["result"]["ok"]) else 1


if __name__ == "__main__":
    sys.exit(main())
