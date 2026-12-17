#!/bin/sh
# Stop any TVHadmin helper already on the port, then start one.
#
#   sh start-vlc-helper.sh            player, or the small VLC app if the player is not installed
#   sh start-vlc-helper.sh --player   menus and VLC in one window
#   sh start-vlc-helper.sh --app      small window that opens a separate VLC
#   sh start-vlc-helper.sh --console  helper only, log in this terminal
#   sh start-vlc-helper.sh 8765       same, on another port
#
# --restart is accepted and does the same thing: this script always replaces
# the copy that is already running, so an old one cannot keep the keyboard.

DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd) || exit 1
cd "$DIR" || exit 1

PORT=8765
MODE=auto

for arg in "$@"; do
  case "$arg" in
    --restart) ;;
    --console) MODE=console ;;
    --player) MODE=player ;;
    --app) MODE=app ;;
    *[!0-9]*)
      echo "Unknown option: $arg" >&2
      echo "Use --player, --app, --console, or a port number." >&2
      exit 2
      ;;
    *) PORT=$arg ;;
  esac
done

if [ -z "${DISPLAY:-}" ]; then
  export DISPLAY=:0
fi
if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then
  export XDG_RUNTIME_DIR="/run/user/$(id -u)"
fi
if [ -z "${XAUTHORITY:-}" ] && [ -f "$HOME/.Xauthority" ]; then
  export XAUTHORITY="$HOME/.Xauthority"
fi
export TVHADMIN_LOG_STDERR=1

health_up() {
  python3 -c '
import sys, urllib.request
try:
    urllib.request.urlopen("http://127.0.0.1:'"$PORT"'/health", timeout=1)
except Exception:
    sys.exit(1)
sys.exit(0)
' >/dev/null 2>&1
}

# Kill only our programs. A broad pkill also matches this script and then
# exits before the new one is started.
kill_matching() {
  sig=$1
  pattern=$2
  for dir in /proc/[0-9]*; do
    pid=${dir#/proc/}
    [ -r "$dir/cmdline" ] || continue
    cmd=$(tr "\0" " " < "$dir/cmdline" 2>/dev/null) || continue
    case "$cmd" in
      *"$pattern"*)
        kill "-$sig" "$pid" 2>/dev/null || true
        ;;
    esac
  done
}

stop_old() {
  sig=$1
  kill_matching "$sig" "tvhadmin_player.py"
  kill_matching "$sig" "tvhadmin_vlc_app.py"
  kill_matching "$sig" "tvhadmin_vlc_helper.py"
  # VLC we launched (keeps Esc and the arrows if it is left fullscreen).
  kill_matching "$sig" "--no-playlist-enqueue"
}

echo "Stopping any TVHadmin already running…"
stop_old TERM

i=0
while health_up; do
  i=$((i + 1))
  if [ "$i" -eq 8 ]; then
    echo "Still running — forcing it to quit."
    stop_old KILL
  fi
  if [ "$i" -gt 25 ]; then
    echo "Port $PORT is still in use. Close the other TVHadmin window and run this again." >&2
    exit 1
  fi
  sleep 0.2
done

# The port can stay busy for a moment after /health stops answering.
# Force-quit a VLC window that ignored the first request — it keeps Esc and the arrows.
sleep 0.3
stop_old KILL
sleep 0.2

have_player() {
  python3 -c '
import gi
gi.require_version("Gtk", "3.0")
ok = False
for ver in ("4.1", "4.0"):
    try:
        gi.require_version("WebKit2", ver)
        ok = True
        break
    except ValueError:
        pass
if not ok:
    raise SystemExit(1)
from gi.repository import Gtk, WebKit2
' >/dev/null 2>&1
}

have_tk() {
  python3 -c "import tkinter" >/dev/null 2>&1
}

case " $(id -nG 2>/dev/null) " in
  *" input "*) ;;
  *)
    echo "Warning: $USER is not in group input, so Esc and the arrow keys cannot control VLC."
    echo "  sudo usermod -aG input $USER"
    echo "  then reboot."
    ;;
esac

case "$MODE" in
  player)
    if ! have_player; then
      echo "The player needs GTK and WebKit. On the Pi:" >&2
      echo "  sudo apt install python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 python3-vlc vlc" >&2
      exit 1
    fi
    echo "Starting TVHadmin player on port $PORT"
    exec python3 "$DIR/tvhadmin_player.py" "$PORT"
    ;;
  app)
    if ! have_tk; then
      echo "No window toolkit (sudo apt install python3-tk). Starting the console helper."
      MODE=console
    else
      echo "Starting TVHadmin VLC app on port $PORT"
      exec python3 "$DIR/tvhadmin_vlc_app.py" "$PORT"
    fi
    ;;
  auto)
    if have_player; then
      echo "Starting TVHadmin player on port $PORT"
      exec python3 "$DIR/tvhadmin_player.py" "$PORT"
    fi
    if have_tk; then
      echo "Starting TVHadmin VLC app on port $PORT"
      exec python3 "$DIR/tvhadmin_vlc_app.py" "$PORT"
    fi
    MODE=console
    ;;
esac

echo "Starting console helper on port $PORT"
exec python3 "$DIR/tvhadmin_vlc_helper.py" "$PORT"
