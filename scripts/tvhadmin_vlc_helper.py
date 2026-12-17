#!/usr/bin/env python3
"""
TVHadmin local helper — launches VLC when the browser cannot (Pi / Pale Moon).

Listen on 127.0.0.1 only. TVHadmin calls:
  GET http://127.0.0.1:8765/play?url=<encoded-stream-url>

Usage:
  python3 tvhadmin_vlc_helper.py [port]

Requires: vlc in PATH

Keys while VLC is open (needs python3-evdev; user in group input):
  Esc        -> close VLC completely and return to the menu (arrows work there)
  Backspace  -> leave VLC fullscreen, show the menu, video keeps playing
  Arrow keys -> change channel (or shuttle a recording) while the picture is up
"""
from __future__ import print_function

try:
    import grp
except ImportError:
    grp = None
import json
import os
import re
import select
import shutil
import subprocess
import sys
import threading
import time
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import parse_qs, unquote, urlparse

DEFAULT_PORT = 8765
BIND = "127.0.0.1"
APP_WM_CLASS = "tvhremote"
VERSION = "18"

STREAM_PATH = re.compile(
    r"^/(?:play/ticket/(?:stream/|dvrfile/)|dvrfile/|stream/(?:channel|file|channelid|channelnumber|channelname)/)",
    re.I,
)


def allowed_host(hostname):
    if not hostname:
        return False
    h = hostname.lower()
    if h in ("localhost", "127.0.0.1", "::1"):
        return True
    if re.match(r"^192\.168\.\d{1,3}\.\d{1,3}$", h):
        return True
    if re.match(r"^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$", h):
        return True
    if re.match(r"^172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}$", h):
        return True
    return False


def url_is_allowed(url):
    try:
        u = urlparse(url)
    except Exception:
        return False
    if u.scheme not in ("http", "https"):
        return False
    if not allowed_host(u.hostname):
        return False
    path = u.path or ""
    return bool(STREAM_PATH.match(path))


# ---------------------------------------------------------------- logging

_ui_log = None


def set_ui_log(callback):
    """Register a thread-safe callback(line) for the desktop app log window."""
    global _ui_log
    _ui_log = callback


def _safe_stderr_write(text):
    stream = getattr(sys, "__stderr__", None) or sys.stderr
    if stream is None:
        return
    try:
        stream.write(text)
        stream.flush()
    except Exception:
        pass


def log_event(message):
    line = "[%s] %s" % (time.strftime("%H:%M:%S"), message)
    if _ui_log:
        try:
            _ui_log(line)
        except Exception as exc:
            _safe_stderr_write("UI log failed: %s\n" % exc)
    if _ui_log is None or os.environ.get("TVHADMIN_LOG_STDERR") == "1":
        _safe_stderr_write(line + "\n")


# ---------------------------------------------------------------- commands

def have(tool):
    return shutil.which(tool) is not None


def _run(cmd, timeout=2):
    try:
        return subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _ok(cmd, timeout=2):
    r = _run(cmd, timeout)
    return r is not None and r.returncode == 0


def _out(cmd, timeout=2):
    r = _run(cmd, timeout)
    if r is None or r.returncode != 0:
        return ""
    return r.stdout.decode("utf-8", errors="ignore")


def is_wayland():
    return (
        os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland"
        or bool(os.environ.get("WAYLAND_DISPLAY"))
    )


# ---------------------------------------------------------------- windows

def list_windows():
    """[(id_hex, wm_class_lower, full_line_lower)] from wmctrl -lx."""
    wins = []
    for line in _out(["wmctrl", "-lx"]).splitlines():
        parts = line.split(None, 3)
        if len(parts) < 3:
            continue
        wins.append((parts[0], parts[2].lower(), line.lower()))
    return wins


def _is_vlc_class(cls):
    return cls == "vlc.vlc" or cls.startswith("vlc.") or cls.endswith(".vlc")


def vlc_window_ids():
    return [wid for wid, cls, line in list_windows() if _is_vlc_class(cls)]


def vlc_window_exists():
    if _play_backend and _play_backend.is_playing():
        return True
    if vlc_window_ids():
        return True
    return _ok(["pgrep", "-x", "vlc"])


def find_browser_window():
    extra = os.environ.get("TVHADMIN_WM_TITLE", "").strip().lower()
    wins = [w for w in list_windows() if APP_WM_CLASS not in w[2] and not _is_vlc_class(w[1])]
    checks = []
    if extra:
        checks.append(lambda l: extra in l)
    checks += [
        lambda l: ("pale moon" in l or "palemoon" in l) and "tvhadmin" in l,
        lambda l: "pale moon" in l or "palemoon" in l,
        lambda l: "tvhadmin" in l,
        lambda l: "firefox" in l or "chromium" in l,
    ]
    for check in checks:
        for wid, cls, line in wins:
            if check(line):
                return wid
    return None


def active_window_id():
    out = _out(["xdotool", "getactivewindow"]).strip()
    if not out:
        return None
    try:
        return "0x%08x" % int(out)
    except ValueError:
        return None


def _same_window(a, b):
    try:
        return int(a, 16) == int(b, 16)
    except (TypeError, ValueError):
        return False


def window_is_fullscreen(wid):
    out = _out(["xprop", "-id", wid, "_NET_WM_STATE"])
    if not out:
        return None
    return "_NET_WM_STATE_FULLSCREEN" in out


def window_class(wid):
    for w, cls, line in list_windows():
        if _same_window(w, wid):
            return cls
    return ""


def is_app_window(wid):
    return APP_WM_CLASS in window_class(wid)


def activate_window(wid):
    if not wid or is_app_window(wid):
        return False
    if _ok(["wmctrl", "-ia", wid]):
        return True
    try:
        return _ok(["xdotool", "windowactivate", "--sync", str(int(wid, 16))], timeout=3)
    except ValueError:
        return False


def focus_is_vlc():
    active = active_window_id()
    if not active:
        return False
    if any(_same_window(active, w) for w in vlc_window_ids()):
        return True
    cls = _out(["xprop", "-id", active, "WM_CLASS"]).lower()
    return '"vlc"' in cls and APP_WM_CLASS not in cls


def focus_vlc_window(wid):
    """Activate VLC and wait until it really has keyboard focus."""
    for attempt in range(8):
        if attempt == 0:
            activate_window(wid)
        elif attempt == 3:
            try:
                n = str(int(wid, 16))
                _ok(["xdotool", "windowactivate", "--sync", n], timeout=3)
                _ok(["xdotool", "windowfocus", "--sync", n], timeout=3)
            except ValueError:
                pass
        time.sleep(0.1)
        if focus_is_vlc():
            return True
    return False


def pick_vlc_window():
    """Prefer the VLC window that is focused, then a fullscreen one, then the newest."""
    ids = vlc_window_ids()
    if not ids:
        return None
    active = active_window_id()
    for wid in ids:
        if active and _same_window(wid, active):
            return wid
    for wid in ids:
        if window_is_fullscreen(wid):
            return wid
    return ids[-1]


def any_vlc_fullscreen():
    states = [window_is_fullscreen(w) for w in vlc_window_ids()]
    known = [s for s in states if s is not None]
    if not known:
        return None
    return any(known)


def press_key_in_focused_window(key):
    if have("xdotool") and not is_wayland():
        return _ok(["xdotool", "key", "--clearmodifiers", key])
    if have("wtype"):
        return _ok(["wtype", key])
    if have("xdotool"):
        return _ok(["xdotool", "key", "--clearmodifiers", key])
    return False


def _wlr_focus(*matches):
    if not have("wlrctl"):
        return False
    for m in matches:
        if _ok(["wlrctl", "toplevel", "focus", m]):
            return True
    return False


_vlc_fullscreen = True


def vlc_press_f():
    """Focus VLC and press F (VLC's fullscreen toggle)."""
    global _vlc_fullscreen
    wid = pick_vlc_window()
    if wid:
        if not focus_vlc_window(wid):
            active = active_window_id()
            log_event(
                "Did NOT press F: VLC would not take focus (focused window: %s)"
                % (window_class(active) if active else "unknown")
            )
            return False
    elif not _wlr_focus("app_id:vlc"):
        return False
    else:
        time.sleep(0.25)
    ok = press_key_in_focused_window("f")
    if ok:
        _vlc_fullscreen = not _vlc_fullscreen
    return ok


_f11_blind_pressed = set()


def _wait_browser_fullscreen(wid, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if window_is_fullscreen(wid):
            return True
        time.sleep(0.1)
    return False


def make_browser_fullscreen(wid):
    """Make Pale Moon fullscreen: ask the window manager first, then fall back to F11.

    F11 toggles, so it is only pressed when the window is known not to be fullscreen
    (or once per window when xprop cannot tell us the state)."""
    if os.environ.get("TVHADMIN_BROWSER_F11", "1") in ("0", "false", "no"):
        return False
    fs = window_is_fullscreen(wid)
    if fs:
        return True
    if fs is None and not have("xprop"):
        log_event("Cannot check Pale Moon fullscreen: xprop missing (sudo apt install x11-utils)")

    if _ok(["wmctrl", "-i", "-r", wid, "-b", "add,fullscreen"]) and _wait_browser_fullscreen(wid, 1.0):
        log_event("Pale Moon is now fullscreen")
        return True

    if fs is None:
        if wid in _f11_blind_pressed:
            return False
        _f11_blind_pressed.add(wid)

    activate_window(wid)
    for _ in range(15):
        active = active_window_id()
        if active and _same_window(active, wid):
            break
        time.sleep(0.1)
    else:
        log_event("Did not press F11: Pale Moon did not take focus")
        return False
    if not press_key_in_focused_window("F11"):
        log_event("Could not press F11 in Pale Moon (is xdotool installed?)")
        return False
    if fs is None or _wait_browser_fullscreen(wid, 1.5):
        log_event("Pressed F11 in Pale Moon (browser fullscreen)")
        return True
    log_event("Pressed F11 but Pale Moon is still not fullscreen")
    return False


_browser_fs_lock = threading.Lock()


def browser_fullscreen():
    if not _browser_fs_lock.acquire(blocking=False):
        return False
    try:
        if focus_is_vlc():
            return False
        wid = find_browser_window()
        if not wid:
            log_event("Browser fullscreen: Pale Moon window not found")
            return False
        return make_browser_fullscreen(wid)
    finally:
        _browser_fs_lock.release()


def raise_browser_window():
    wid = find_browser_window()
    if wid and activate_window(wid):
        make_browser_fullscreen(wid)
        return True
    return _wlr_focus("app_id:palemoon", "app_id:Pale moon", "title:Pale Moon")


def hide_vlc():
    ok = False
    for wid in vlc_window_ids():
        if _ok(["wmctrl", "-ir", wid, "-b", "add,hidden"]):
            ok = True
        try:
            if _ok(["xdotool", "windowminimize", str(int(wid, 16))]):
                ok = True
        except ValueError:
            pass
    return ok


def unhide_vlc():
    for wid in vlc_window_ids():
        _ok(["wmctrl", "-ir", wid, "-b", "remove,hidden"])
        try:
            _ok(["xdotool", "windowmap", str(int(wid, 16))])
        except ValueError:
            pass


def leave_vlc_for_menu():
    """Press F in VLC so it leaves fullscreen, then bring Pale Moon to the front."""
    fs = bool(any_vlc_fullscreen()) or _vlc_fullscreen
    pressed_f = False
    if fs:
        pressed_f = vlc_press_f()
        time.sleep(0.4)
    if fs and not pressed_f:
        hide_vlc()
    raised = raise_browser_window()
    if not raised:
        hide_vlc()
        raised = raise_browser_window()
    return pressed_f, raised


def restore_vlc_video():
    """Bring VLC back in front and press F so it is fullscreen again."""
    unhide_vlc()
    fs = bool(any_vlc_fullscreen()) or _vlc_fullscreen
    if fs:
        wid = pick_vlc_window()
        return bool(wid and activate_window(wid)) or _wlr_focus("app_id:vlc")
    return vlc_press_f()


def _focus_vlc_after_play(play_id):
    """A fresh VLC starts fullscreen by itself; only make sure it ends up in front.
    Never press F here — that would take it out of fullscreen."""
    deadline = time.time() + 10
    while time.time() < deadline:
        if play_id != _play_counter or _tv_ui_mode != "video":
            return
        if vlc_window_ids():
            break
        time.sleep(0.3)
    else:
        log_event("New channel: VLC window did not appear")
        return
    time.sleep(1.0)
    for attempt in range(4):
        if play_id != _play_counter or _tv_ui_mode != "video":
            return
        wid = pick_vlc_window()
        if wid and (focus_is_vlc() or focus_vlc_window(wid)):
            log_event("New channel: VLC in front (fullscreen=%s)" % any_vlc_fullscreen())
            return
        time.sleep(1.0)
    log_event("New channel: VLC is playing but could not be brought to the front")


# ---------------------------------------------------------------- VLC process

_play_counter = 0
_vlc_proc = None
_launch_lock = threading.Lock()


def stop_vlc():
    """Close VLC completely and wait until it has gone."""
    global _vlc_proc
    if _play_backend:
        _play_backend.stop()
        return
    proc, _vlc_proc = _vlc_proc, None
    if proc and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                pass
    if _ok(["pgrep", "-x", "vlc"]):
        _ok(["pkill", "-TERM", "-x", "vlc"])
        deadline = time.time() + 3
        while time.time() < deadline and _ok(["pgrep", "-x", "vlc"]):
            time.sleep(0.1)
        if _ok(["pgrep", "-x", "vlc"]):
            _ok(["pkill", "-KILL", "-x", "vlc"])
            time.sleep(0.3)


VLC_PLUGIN_DIRS = [
    "/usr/lib/*/vlc/plugins",
    "/usr/lib/vlc/plugins",
    "/usr/local/lib/vlc/plugins",
    "/usr/local/lib/*/vlc/plugins",
]
VLC_LOG_PATH = os.path.expanduser("~/.cache/tvhadmin-vlc.log")


def vlc_has_visualization():
    """True if VLC's visualisation plugin (vlc-plugin-visualization) is installed."""
    import glob
    for base in VLC_PLUGIN_DIRS:
        if glob.glob(os.path.join(base, "visualization", "libvisual_plugin.so")):
            return True
    return False


def _open_vlc_log(cmd):
    """VLC's own messages for the last channel, for when there is no sound or picture."""
    try:
        os.makedirs(os.path.dirname(VLC_LOG_PATH), exist_ok=True)
        f = open(VLC_LOG_PATH, "w")
        f.write(" ".join(cmd) + "\n\n")
        f.flush()
        return f
    except OSError:
        return None


_play_backend = None


def set_play_backend(backend):
    """Optional in-process player: play/stop/show_menu/show_video/is_playing."""
    global _play_backend
    _play_backend = backend


def launch_vlc(url, title=None, fullscreen=True, small_screen=False, radio=False):
    """Start playback: built-in libVLC when the player app is running, else a VLC window."""
    global _play_counter, _vlc_proc, _vlc_fullscreen
    if _play_backend:
        set_tv_ui_mode("video")
        _play_backend.play(url, title, fullscreen, small_screen, radio)
        return
    with _launch_lock:
        _play_counter += 1
        play_id = _play_counter
        set_tv_ui_mode("video")
        stop_vlc()
        cmd = [
            "vlc", "--no-one-instance", "--no-playlist-enqueue", "--no-qt-privacy-ask",
            # Esc must quit. VLC's own default is "leave fullscreen", which leaves
            # the window focused so the menu never sees Esc or the arrow keys.
            "--key-quit=Esc", "--key-leave-fullscreen=Unset",
        ]
        if fullscreen:
            cmd.append("--fullscreen")
        if small_screen:
            cmd.append("--no-video-title-show")
        if radio and vlc_has_visualization():
            # Radio has no picture: show VLC's moving spectrum so there is a fullscreen window.
            cmd += ["--audio-visual=visual", "--effect-list=spectrum",
                    "--effect-width=%d" % (320 if small_screen else 1280),
                    "--effect-height=%d" % (240 if small_screen else 720)]
        elif radio:
            # Asking VLC for a visualisation it doesn't have kills the sound too.
            log_event("Radio: no spectrum (run: sudo apt install vlc-plugin-visualization)")
        if title:
            safe = re.sub(r"[\r\n\x00]", " ", title).strip()[:200]
            if safe:
                cmd.append("--meta-title=" + safe)
        cmd.append(url)
        vlc_log = _open_vlc_log(cmd)
        _vlc_proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=vlc_log or subprocess.DEVNULL,
            start_new_session=True,
        )
        if vlc_log:
            vlc_log.close()
        _vlc_fullscreen = fullscreen
        proc = _vlc_proc
    threading.Thread(target=_focus_vlc_after_play, args=(play_id,), daemon=True).start()
    if proc is not None:
        threading.Thread(
            target=_on_external_vlc_exit, args=(proc, play_id), name="tvhadmin-vlc-exit", daemon=True
        ).start()


# ---------------------------------------------------------------- Backspace toggle

_state_lock = threading.Lock()
_hotkey_action = None
_tv_ui_mode = "video"
_busy = False
_last_press_ts = 0.0
HOTKEY_DEBOUNCE_SEC = 0.6
_hotkeys_enabled = False
_server = None


def set_hotkey_action(action):
    global _hotkey_action
    with _state_lock:
        _hotkey_action = action


def consume_hotkey_action():
    global _hotkey_action
    with _state_lock:
        action = _hotkey_action
        _hotkey_action = None
        return action


_arrow_handler = None
_input_devices = []
_want_key_grab = False
_keys_grabbed = False
_grab_hold = False
_grab_failed_logged = False


def set_arrow_handler(fn):
    """In-process player receives arrows itself so VLC cannot swallow them."""
    global _arrow_handler
    _arrow_handler = fn


def _deliver_arrow(name):
    handler = _arrow_handler
    if handler:
        try:
            handler(name)
            return
        except Exception as exc:
            log_event("Arrow key error: %s" % exc)
    set_hotkey_action(name)


def set_tv_ui_mode(mode):
    global _tv_ui_mode, _want_key_grab, _grab_hold
    if mode not in ("video", "menu"):
        return
    _tv_ui_mode = mode
    if mode == "video":
        _grab_hold = False
        _want_key_grab = True
    elif not _grab_hold:
        _want_key_grab = False


def release_keyboard():
    """Drop an exclusive grab so quitting the helper cannot leave the keyboard dead."""
    global _want_key_grab, _grab_hold, _keys_grabbed
    _grab_hold = False
    _want_key_grab = False
    for dev in list(_input_devices):
        try:
            dev.ungrab()
        except Exception:
            pass
    _keys_grabbed = False


def _apply_key_grab():
    """Hold the keyboard while VLC is up so Esc and the arrows do not go to VLC.

    Called only from the hotkey thread. VLC's fullscreen window otherwise takes
    Esc ("leave fullscreen") and the arrow keys, and the menu never sees them.
    """
    global _keys_grabbed, _grab_failed_logged
    want = bool(_want_key_grab) and bool(_input_devices)
    if want == _keys_grabbed:
        return
    failed = False
    for dev in list(_input_devices):
        try:
            if want:
                dev.grab()
            else:
                dev.ungrab()
        except OSError as exc:
            failed = True
            if want and not _grab_failed_logged:
                _grab_failed_logged = True
                log_event("Could not hold the keyboard (%s). Esc still closes VLC." % exc)
    _keys_grabbed = want
    if want and not failed:
        _grab_failed_logged = False


def _wait_hotkey_consumed(timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        with _state_lock:
            pending = _hotkey_action
        if not pending:
            return True
        time.sleep(0.05)
    return False


def _finish_menu_handoff(reason):
    """Tell the page it is on the menu, then release the keyboard so arrows work there."""
    global _grab_hold, _want_key_grab
    _grab_hold = True
    set_tv_ui_mode("menu")
    set_hotkey_action("menu")
    _wait_hotkey_consumed(1.2)
    time.sleep(0.2)
    _grab_hold = False
    _want_key_grab = False
    # The hotkey thread applies the release on its next pass (up to 0.2s).
    time.sleep(0.35)
    log_event(reason)


def playback_is_running():
    if _play_backend:
        try:
            return bool(_play_backend.is_playing())
        except Exception:
            return False
    proc = _vlc_proc
    if proc is not None and proc.poll() is None:
        return True
    try:
        return bool(vlc_window_exists())
    except Exception:
        return False


def _do_escape():
    global _busy
    try:
        if _play_backend:
            _play_backend.stop()
        else:
            stop_vlc()
        _finish_menu_handoff("Escape -> VLC closed, menu in front")
        if not _play_backend:
            raised = raise_browser_window()
            if not raised:
                log_event("Could not find the Pale Moon window — see the checks at the top of this log")
    except Exception as exc:
        log_event("Escape error: %s" % exc)
    finally:
        _busy = False


def on_escape(event_ts=None):
    global _busy, _last_press_ts
    ts = event_ts if event_ts else time.time()
    if ts - _last_press_ts < HOTKEY_DEBOUNCE_SEC:
        return
    if _tv_ui_mode != "video" and not playback_is_running():
        return
    _last_press_ts = ts
    if _busy:
        log_event("Escape ignored (still switching)")
        return
    _busy = True
    log_event("Escape pressed (currently on %s)" % _tv_ui_mode)
    threading.Thread(target=_do_escape, daemon=True).start()


def _on_external_vlc_exit(proc, play_id):
    """If VLC quits on its own (Esc inside VLC), still return to the menu."""
    try:
        proc.wait()
    except Exception:
        return
    if play_id != _play_counter:
        return
    if _tv_ui_mode != "video":
        return
    log_event("VLC exited")
    on_escape()


def _do_toggle():
    global _busy
    try:
        if _play_backend:
            if _tv_ui_mode == "menu" and _play_backend.is_playing():
                set_tv_ui_mode("video")
                _play_backend.show_video()
                set_hotkey_action("video")
                log_event("Backspace -> video")
            else:
                _play_backend.show_menu()
                _finish_menu_handoff("Backspace -> menu")
            return
        if _tv_ui_mode == "menu" and vlc_window_exists():
            set_tv_ui_mode("video")
            ok = restore_vlc_video()
            set_hotkey_action("video")
            log_event("Backspace -> video (VLC in front=%s)" % ok)
            return
        if vlc_window_exists():
            pressed_f, raised = leave_vlc_for_menu()
            _finish_menu_handoff(
                "Backspace -> menu (pressed F in VLC=%s, Pale Moon in front=%s)"
                % (pressed_f, raised)
            )
        else:
            raised = raise_browser_window()
            _finish_menu_handoff(
                "Backspace -> menu (no VLC running, Pale Moon in front=%s)" % raised
            )
        if not raised:
            log_event("Could not find the Pale Moon window — see the checks at the top of this log")
    except Exception as exc:
        log_event("Backspace error: %s" % exc)
    finally:
        _busy = False


def on_backspace(event_ts=None):
    global _busy, _last_press_ts
    ts = event_ts if event_ts else time.time()
    if ts - _last_press_ts < HOTKEY_DEBOUNCE_SEC:
        return
    _last_press_ts = ts
    if _busy:
        log_event("Backspace ignored (still switching)")
        return
    _busy = True
    log_event("Backspace pressed (currently on %s)" % _tv_ui_mode)
    threading.Thread(target=_do_toggle, daemon=True).start()


def _evdev_hotkey_loop():
    global _hotkeys_enabled, _input_devices
    try:
        import evdev
        from evdev import ecodes, list_devices
    except ImportError:
        log_event("Backspace hotkey OFF: python3-evdev not installed (sudo apt install python3-evdev)")
        return

    devices = []
    for path in list_devices():
        try:
            dev = evdev.InputDevice(path)
            keys = dev.capabilities().get(ecodes.EV_KEY, [])
            if ecodes.KEY_BACKSPACE in keys or ecodes.KEY_UP in keys or ecodes.KEY_ESC in keys:
                devices.append(dev)
        except OSError:
            continue

    if not devices:
        log_event(
            "Backspace hotkey OFF: no keyboard readable. Run: sudo usermod -aG input $USER  then reboot"
        )
        return

    _input_devices = devices
    _hotkeys_enabled = True
    log_event("Backspace hotkey ON (%s)" % ", ".join(d.name for d in devices))
    esc_codes = []
    for name in ("KEY_ESC", "KEY_EXIT"):
        code = getattr(ecodes, name, None)
        if code is not None:
            esc_codes.append(code)
    arrows = {}
    for name, action in (
        ("KEY_UP", "ArrowUp"),
        ("KEY_DOWN", "ArrowDown"),
        ("KEY_LEFT", "ArrowLeft"),
        ("KEY_RIGHT", "ArrowRight"),
        ("KEY_CHANNELUP", "ArrowUp"),
        ("KEY_CHANNELDOWN", "ArrowDown"),
    ):
        code = getattr(ecodes, name, None)
        if code is not None:
            arrows[code] = action
    while True:
        _apply_key_grab()
        try:
            ready, _, _ = select.select(devices, [], [], 0.2)
        except (OSError, ValueError):
            time.sleep(0.5)
            continue
        for dev in ready:
            try:
                for event in dev.read():
                    if event.type != ecodes.EV_KEY or event.value != 1:
                        continue
                    if event.code in esc_codes:
                        on_escape(event.timestamp())
                        continue
                    if event.code == ecodes.KEY_BACKSPACE:
                        on_backspace(event.timestamp())
                        continue
                    if _tv_ui_mode != "video":
                        continue
                    action = arrows.get(event.code)
                    if action:
                        _deliver_arrow(action)
            except (OSError, BlockingIOError):
                continue


def start_global_hotkey_listener():
    if os.environ.get("TVHADMIN_HOTKEYS", "1") in ("0", "false", "no"):
        log_event("Backspace hotkey disabled (TVHADMIN_HOTKEYS=0)")
        return
    threading.Thread(target=_evdev_hotkey_loop, name="tvhadmin-hotkeys", daemon=True).start()


def environment_report():
    """Log what the Backspace toggle needs, so problems are visible in the app."""
    if is_wayland():
        log_event(
            "WARNING: Wayland desktop detected. Window switching works best on X11: "
            "sudo raspi-config -> Advanced Options -> Wayland -> X11, then reboot"
        )
        if not (have("wlrctl") and have("wtype")):
            log_event("  (on Wayland also install: sudo apt install wlrctl wtype)")
    if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        log_event("WARNING: no desktop display — start this from the Pi desktop, not over SSH")
    missing = [t for t in ("vlc", "wmctrl", "xdotool", "xprop") if not have(t)]
    if missing:
        pkgs = {"xprop": "x11-utils"}
        log_event(
            "MISSING: %s  ->  sudo apt install %s"
            % (", ".join(missing), " ".join(pkgs.get(t, t) for t in missing))
        )
    try:
        input_gid = grp.getgrnam("input").gr_gid if grp else None
        if input_gid is not None and input_gid not in os.getgroups():
            log_event("WARNING: user not in group 'input' -> sudo usermod -aG input $USER, then reboot")
    except KeyError:
        pass
    if _play_backend:
        log_event("Built-in player: menus and VLC run in this app (Pale Moon not needed)")
        return
    if have("wmctrl") and not is_wayland():
        if find_browser_window():
            log_event("Found Pale Moon window: OK")
        else:
            log_event("Pale Moon window not found yet (open TVHadmin in Pale Moon)")


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _cors(self):
        origin = self.headers.get("Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        else:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def _play(self, url, title=None, fullscreen=True, small_screen=False, radio=False):
        url = (url or "").strip()
        if not url:
            self._json(400, {"ok": False, "error": "missing url"})
            return
        if not url_is_allowed(url):
            self._json(403, {"ok": False, "error": "url not allowed"})
            return
        try:
            launch_vlc(url, title=title, fullscreen=fullscreen, small_screen=small_screen, radio=radio)
        except FileNotFoundError:
            self._json(500, {"ok": False, "error": "vlc not found in PATH"})
            return
        except Exception as exc:
            self._json(500, {"ok": False, "error": str(exc)})
            return
        set_tv_ui_mode("video")
        log_event("Playing in VLC%s: %s" % (" (radio)" if radio else "", title or url[:80]))
        self._json(200, {"ok": True})

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if path == "/play":
            url = unquote(qs["url"][0]) if qs.get("url") else ""
            title = unquote(qs["title"][0]) if qs.get("title") else None
            fullscreen = qs.get("fullscreen", ["1"])[0] not in ("0", "false", "no")
            small_screen = qs.get("small", ["0"])[0] in ("1", "true", "yes")
            radio = qs.get("radio", ["0"])[0] in ("1", "true", "yes")
            self._play(url, title=title, fullscreen=fullscreen, small_screen=small_screen, radio=radio)
            return
        if path == "/stop":
            stop_vlc()
            self._json(200, {"ok": True})
            return
        if path == "/raise":
            self._json(200, {"ok": raise_browser_window()})
            return
        if path == "/browser-fullscreen":
            threading.Thread(target=browser_fullscreen, daemon=True).start()
            self._json(200, {"ok": True})
            return
        if path == "/seek":
            secs = 30.0
            try:
                secs = float(qs.get("secs", ["30"])[0])
            except (TypeError, ValueError):
                secs = 30.0
            if _play_backend and hasattr(_play_backend, "seek"):
                _play_backend.seek(secs)
                self._json(200, {"ok": True})
                return
            self._json(200, {"ok": False, "error": "no player"})
            return
        if path == "/shuttle":
            try:
                direction = int(qs.get("dir", ["0"])[0])
            except (TypeError, ValueError):
                direction = 0
            if direction and _play_backend and hasattr(_play_backend, "shuttle"):
                _play_backend.shuttle(direction)
                self._json(200, {"ok": True})
                return
            self._json(200, {"ok": False, "error": "no player"})
            return
        if path == "/hotkey-pending":
            self._json(200, {"ok": True, "action": consume_hotkey_action()})
            return
        if path == "/health":
            self._json(
                200,
                {
                    "ok": True,
                    "service": "tvhadmin-vlc-helper",
                    "hotkeys": _hotkeys_enabled,
                    "mode": _tv_ui_mode,
                },
            )
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        path = urlparse(self.path).path
        body = {}
        length = int(self.headers.get("Content-Length") or 0)
        if 0 < length < 8192:
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                body = {}
        if path == "/play":
            self._play(body.get("url") or "", title=body.get("title"))
            return
        if path == "/osd":
            if _play_backend and hasattr(_play_backend, "show_osd"):
                _play_backend.show_osd(body)
            self._json(200, {"ok": True})
            return
        if path == "/shuttle":
            try:
                direction = int(body.get("dir") or body.get("direction") or 0)
            except (TypeError, ValueError):
                direction = 0
            if direction and _play_backend and hasattr(_play_backend, "shuttle"):
                _play_backend.shuttle(direction)
                self._json(200, {"ok": True})
                return
            self._json(200, {"ok": False, "error": "no player"})
            return
        self._json(404, {"ok": False, "error": "not found"})


class ReuseHTTPServer(HTTPServer):
    allow_reuse_address = True


def port_in_use_error(err):
    return getattr(err, "errno", None) in (98, 48) or getattr(err, "winerror", None) == 10048


def run_helper(port=DEFAULT_PORT):
    global _server
    try:
        server = ReuseHTTPServer((BIND, port), Handler)
    except OSError as exc:
        if port_in_use_error(exc):
            log_event("Port %s already in use — the helper is probably already running" % port)
            raise SystemExit(1)
        raise
    _server = server
    log_event("TVHadmin Remote helper version %s" % VERSION)
    environment_report()
    start_global_hotkey_listener()
    log_event("Listening on http://%s:%s" % (BIND, port))
    server.serve_forever()


def stop_helper():
    release_keyboard()
    if _server:
        threading.Thread(target=_server.shutdown, daemon=True).start()


def hotkeys_enabled():
    return _hotkeys_enabled


def main():
    port = DEFAULT_PORT
    args = [a for a in sys.argv[1:] if a.isdigit()]
    if args:
        port = int(args[0])
    os.environ.setdefault("TVHADMIN_LOG_STDERR", "1")
    try:
        run_helper(port)
    except KeyboardInterrupt:
        release_keyboard()
        log_event("Stopped")


if __name__ == "__main__":
    main()
