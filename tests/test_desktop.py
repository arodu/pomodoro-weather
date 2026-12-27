"""Unit tests for the pure helpers of the desktop host (desktop/app.py).

Run: python3 -m unittest discover -s tests -p "test_*.py"
"""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("desktop_app", ROOT / "desktop" / "app.py")
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)

SCREENS = [
    {"x": 0, "y": 0, "width": 1920, "height": 1080},
    {"x": 1920, "y": 0, "width": 1280, "height": 1024},
]


class StateTests(unittest.TestCase):
    def test_load_state_defaults_on_missing_or_bad_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "window.json"
            self.assertEqual(desktop.load_state(path), desktop.default_bounds())
            path.write_text("not json", encoding="utf-8")
            self.assertEqual(desktop.load_state(path), desktop.default_bounds())
            path.write_text(json.dumps({"width": "wide", "height": -5, "x": 10, "on_top": "yes"}), encoding="utf-8")
            st = desktop.load_state(path)
            self.assertEqual(st["width"], desktop.DEFAULT_WIDTH)
            self.assertEqual(st["height"], desktop.DEFAULT_HEIGHT)
            self.assertEqual(st["x"], 10)
            self.assertIsNone(st["y"])
            self.assertTrue(st["on_top"])

    def test_save_state_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sub" / "window.json"
            state = {"x": 10, "y": 20, "width": 380, "height": 380, "on_top": False}
            self.assertTrue(desktop.save_state(path, state))
            self.assertEqual(desktop.load_state(path), state)


class BoundsTests(unittest.TestCase):
    def test_normalize_centers_when_position_missing(self):
        b = desktop.normalize_bounds({"x": None, "y": None, "width": 340, "height": 340}, SCREENS)
        self.assertEqual(b["width"], 340)
        self.assertEqual(b["height"], 340)
        self.assertEqual(b["x"], (1920 - 340) // 2)
        self.assertEqual(b["y"], (1080 - 340) // 2)

    def test_normalize_keeps_valid_bounds_and_clamps_size(self):
        b = desktop.normalize_bounds({"x": 50, "y": 60, "width": 4000, "height": 10}, SCREENS)
        self.assertEqual((b["x"], b["y"]), (50, 60))
        self.assertEqual(b["width"], desktop.MAX_SIZE)
        self.assertEqual(b["height"], desktop.MIN_SIZE)

    def test_normalize_recenters_offscreen_windows(self):
        b = desktop.normalize_bounds({"x": 9000, "y": 9000, "width": 340, "height": 340}, SCREENS)
        self.assertNotEqual(b["x"], 9000)
        self.assertTrue(0 <= b["x"] <= 1920 - 340)
        self.assertTrue(0 <= b["y"] <= 1080 - 340)

    def test_normalize_keeps_window_on_secondary_screen(self):
        b = desktop.normalize_bounds({"x": 2200, "y": 100, "width": 340, "height": 340}, SCREENS)
        self.assertEqual((b["x"], b["y"]), (2200, 100))

    def test_centered_bounds_keeps_center_and_fits_screen(self):
        current = {"x": 800, "y": 400, "width": 340, "height": 340, "on_top": True}
        b = desktop.centered_bounds(current, 420, 420, SCREENS)
        self.assertEqual((b["width"], b["height"]), (420, 420))
        self.assertAlmostEqual(b["x"] + 210, current["x"] + 170, delta=1)
        self.assertAlmostEqual(b["y"] + 210, current["y"] + 170, delta=1)
        # near the bottom-right corner it is clamped inside the screen
        corner = {"x": 1600, "y": 760, "width": 340, "height": 340}
        b2 = desktop.centered_bounds(corner, 420, 420, SCREENS)
        self.assertLessEqual(b2["x"] + b2["width"], 1920)
        self.assertLessEqual(b2["y"] + b2["height"], 1080)
        # mini preset
        b3 = desktop.centered_bounds(current, 120, 120, SCREENS)
        self.assertEqual((b3["width"], b3["height"]), (120, 120))

    def test_centered_bounds_respects_min_size(self):
        current = {"x": 100, "y": 100, "width": 340, "height": 340}
        b = desktop.centered_bounds(current, 20, 20, SCREENS)
        self.assertEqual((b["width"], b["height"]), (desktop.MIN_SIZE, desktop.MIN_SIZE))

    def test_settings_expand_and_needs_expand(self):
        small = {"x": 100, "y": 100, "width": 120, "height": 120, "on_top": True}
        self.assertTrue(desktop.needs_expand(small))
        exp = desktop.expanded_bounds(small, SCREENS)
        self.assertEqual((exp["width"], exp["height"]), desktop.SETTINGS_SIZE)
        big = {"x": 100, "y": 100, "width": 800, "height": 600, "on_top": True}
        self.assertFalse(desktop.needs_expand(big))
        self.assertEqual(desktop.expanded_bounds(big, SCREENS)["width"], 800)

    def test_screen_for_bounds(self):
        self.assertEqual(desktop.screen_for_bounds({"x": 2200, "y": 100, "width": 300, "height": 300}, SCREENS)["x"], 1920)
        self.assertEqual(desktop.screen_for_bounds({"x": 100, "y": 100, "width": 300, "height": 300}, SCREENS)["x"], 0)


class BridgeTests(unittest.TestCase):
    class FakeWindow:
        def __init__(self):
            self.calls = []
            self.on_top = False

        def resize(self, w, h):
            self.calls.append(("resize", w, h))

        def move(self, x, y):
            self.calls.append(("move", x, y))

        def destroy(self):
            self.calls.append(("destroy",))

    def make_api(self, tmp, bounds):
        api = desktop.DesktopApi(Path(tmp) / "window.json", lambda: SCREENS)
        win = self.FakeWindow()
        api.attach(win, bounds)
        return api, win

    def test_move_and_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            api, win = self.make_api(tmp, {"x": 100, "y": 100, "width": 340, "height": 340, "on_top": True})
            st = api.move_to(150, 160)
            self.assertEqual((st["x"], st["y"]), (150, 160))
            self.assertIn(("move", 150, 160), win.calls)
            st = api.set_bounds(200, 220, 420, 380)
            self.assertEqual((st["x"], st["y"], st["width"], st["height"]), (200, 220, 420, 380))
            self.assertIn(("resize", 420, 380), win.calls)
            self.assertIn(("move", 200, 220), win.calls)

    def test_set_size_centers_and_saves(self):
        with tempfile.TemporaryDirectory() as tmp:
            api, win = self.make_api(tmp, {"x": 700, "y": 300, "width": 340, "height": 340, "on_top": True})
            st = api.set_size(120, 120)
            self.assertEqual((st["width"], st["height"]), (120, 120))
            saved = desktop.load_state(Path(tmp) / "window.json")
            self.assertEqual((saved["width"], saved["height"]), (120, 120))
            self.assertIn(("resize", 120, 120), win.calls)

    def test_on_top_toggle(self):
        with tempfile.TemporaryDirectory() as tmp:
            api, win = self.make_api(tmp, {"x": 10, "y": 10, "width": 340, "height": 340, "on_top": True})
            st = api.set_on_top(False)
            self.assertFalse(st["on_top"])
            self.assertFalse(win.on_top)
            self.assertFalse(desktop.load_state(Path(tmp) / "window.json")["on_top"])

    def test_settings_mode_expands_and_restores(self):
        with tempfile.TemporaryDirectory() as tmp:
            start = {"x": 600, "y": 300, "width": 340, "height": 340, "on_top": True}
            api, win = self.make_api(tmp, start)
            api.settings_mode(True)
            self.assertEqual((api.bounds["width"], api.bounds["height"]), desktop.SETTINGS_SIZE)
            api.settings_mode(True)  # idempotent: keeps the original pre-expansion bounds
            api.settings_mode(False)
            self.assertEqual((api.bounds["width"], api.bounds["height"]), (340, 340))
            self.assertEqual((api.bounds["x"], api.bounds["y"]), (start["x"], start["y"]))
            # restoring once more is a no-op
            api.settings_mode(False)
            self.assertEqual(api.bounds["width"], 340)
            # big windows are not resized at all
            big_api, big_win = self.make_api(tmp, {"x": 100, "y": 100, "width": 800, "height": 640, "on_top": True})
            before = list(big_win.calls)
            big_api.settings_mode(True)
            big_api.settings_mode(False)
            self.assertEqual(big_win.calls, before)

    def test_quit_destroys_window(self):
        with tempfile.TemporaryDirectory() as tmp:
            api, win = self.make_api(tmp, {"x": 10, "y": 10, "width": 340, "height": 340, "on_top": True})
            api.quit()
            self.assertIn(("destroy",), win.calls)


if __name__ == "__main__":
    unittest.main()
