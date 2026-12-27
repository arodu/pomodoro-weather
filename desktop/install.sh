#!/usr/bin/env bash
# Install the Weather Pomodoro desktop widget (pywebview host) for the current user.
#
#   ./desktop/install.sh              create .venv (if needed) + XFCE/GNOME app menu entry
#   ./desktop/install.sh --autostart  also start it on login
#   ./desktop/install.sh --uninstall  remove menu entry, autostart entry and icon
#
# Requirements: python3 with venv, PyGObject (python-gobject) and WebKit2 4.1
# (e.g. Debian/Ubuntu: python3-gi gir1.2-webkit2-4.1; Arch: python-gobject webkit2gtk-4.1).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
APP_ID="weather-pomodoro"
APP_NAME="Weather Pomodoro"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
APPS_DIR="$DATA_HOME/applications"
ICON_DIR="$DATA_HOME/icons/hicolor/256x256/apps"
ICON_PATH="$ICON_DIR/$APP_ID.png"
AUTOSTART_DIR="$CONFIG_HOME/autostart"
DESKTOP_FILE="$APPS_DIR/$APP_ID.desktop"
AUTOSTART_FILE="$AUTOSTART_DIR/$APP_ID.desktop"
VENV="$ROOT/.venv"
PY="$VENV/bin/python"
SOURCE_ICON="$ROOT/assets/icon-512.png"

uninstall() {
  rm -f "$DESKTOP_FILE" "$AUTOSTART_FILE" "$ICON_PATH"
  echo "Removed menu entry, autostart entry and icon (the .venv folder was kept)."
}

AUTOSTART=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) uninstall; exit 0 ;;
    --autostart) AUTOSTART=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

command -v python3 >/dev/null || { echo "python3 is required." >&2; exit 1; }

if ! python3 -c "import gi; gi.require_version('WebKit2', '4.1')" >/dev/null 2>&1; then
  echo "WebKit2 4.1 (PyGObject) is required." >&2
  echo "  Debian/Ubuntu: sudo apt install python3-gi gir1.2-webkit2-4.1" >&2
  echo "  Arch/Manjaro:  sudo pacman -S python-gobject webkit2gtk-4.1" >&2
  exit 1
fi

if [ ! -x "$PY" ] || ! "$PY" -c "import webview" >/dev/null 2>&1; then
  echo "Creating $VENV (system site packages) and installing pywebview..."
  python3 -m venv --system-site-packages "$VENV"
  "$VENV/bin/python" -m pip install --quiet --upgrade pip >/dev/null 2>&1 || true
  "$VENV/bin/python" -m pip install --quiet -r "$HERE/requirements.txt"
fi

mkdir -p "$APPS_DIR" "$ICON_DIR"
[ -f "$SOURCE_ICON" ] && cp "$SOURCE_ICON" "$ICON_PATH"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=Weather, pomodoro and Los Morros de San Juan pixel-art widget
Exec="$PY" "$HERE/app.py"
Icon=$ICON_PATH
Terminal=false
Categories=Utility;Clock;
Keywords=weather;pomodoro;clima;los morros;
StartupNotify=false
EOF

if [ "$AUTOSTART" -eq 1 ]; then
  mkdir -p "$AUTOSTART_DIR"
  cp "$DESKTOP_FILE" "$AUTOSTART_FILE"
  echo "Autostart entry installed at $AUTOSTART_FILE"
fi

chmod +x "$HERE/app.py" "$0"
echo "Installed $APP_NAME:"
echo "  menu entry: $DESKTOP_FILE"
echo "  launcher:   $PY $HERE/app.py"
echo "Run it from the applications menu or with: $PY $HERE/app.py"
