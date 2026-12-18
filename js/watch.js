function is_fullscreen() {
  return !!(document.fullscreenElement || document.mozFullScreenElement || document.webkitFullscreenElement);
}

function request_panel_fullscreen(panel) {
  if (!panel) return;
  const fn = panel.requestFullscreen || panel.mozRequestFullScreen || panel.webkitRequestFullscreen;
  if (fn) fn.call(panel).catch(function() {});
}

function exit_panel_fullscreen() {
  if (!is_fullscreen()) return;
  const fn = document.exitFullscreen || document.mozCancelFullScreen || document.webkitExitFullscreen;
  if (fn) fn.call(document).catch(function() {});
}

async function vlc_helper_stop() {
  const helper = vlc_helper_base();
  if (!helper) return;
  try {
    await fetch(helper + '/stop', { method: 'GET', mode: 'cors', cache: 'no-store' });
  } catch (e) {}
}

async function vlc_helper_raise_ui() {
  const helper = vlc_helper_base();
  if (!helper) return;
  try {
    await fetch(helper + '/raise', { method: 'GET', mode: 'cors', cache: 'no-store' });
  } catch (e) {}
}

function external_tv_uses_sidebar_menu() {
  return preview_player_mode() === 'external';
}

function enter_external_tv_menu_mode() {
  close_menu_overlay();
  try { if (window.focus) window.focus(); } catch (e) {}
  focus_menu();
  sessionStorage.setItem('external_tv_mode', 'menu');
}

function enter_external_tv_video_mode() {
  close_menu_overlay();
  focus_content();
  sessionStorage.setItem('external_tv_mode', 'video');
}

function init_vlc_hotkey_poll() {
  if (window._tvh_hotkey_poll_init) return;
  if (preview_player_mode() !== 'external' || !vlc_helper_base()) return;
  window._tvh_hotkey_poll_init = true;
  fetch(vlc_helper_base() + '/browser-fullscreen', { method: 'GET', mode: 'cors', cache: 'no-store' })
    .catch(function() {});
  setInterval(function() {
    fetch(vlc_helper_base() + '/hotkey-pending', { method: 'GET', mode: 'cors', cache: 'no-store' })
      .then(function(response) { return response.ok ? response.json() : null; })
      .then(function(data) {
        if (!data || !data.action) return;
        if (data.action === 'menu') enter_external_tv_menu_mode();
        else if (data.action === 'video') enter_external_tv_video_mode();
        else if (data.action === 'ArrowUp' || data.action === 'ArrowDown' ||
                 data.action === 'ArrowLeft' || data.action === 'ArrowRight') {
          handle_watch_key(data.action);
        }
      })
      .catch(function() {});
  }, 200);
  window.addEventListener('focus', sync_external_tv_mode_from_helper);
}

function sync_external_tv_mode_from_helper() {
  if (preview_player_mode() !== 'external') return;
  var helper = vlc_helper_base();
  if (!helper) return;
  if (sessionStorage.getItem('external_tv_mode') !== 'video') return;
  fetch(helper + '/health', { method: 'GET', mode: 'cors', cache: 'no-store' })
    .then(function(response) { return response.ok ? response.json() : null; })
    .then(function(data) {
      if (data && data.mode === 'menu') enter_external_tv_menu_mode();
    })
    .catch(function() {});
}

function is_menu_overlay_open() {
  return document.body.classList.contains('menu-overlay-open');
}

function is_menu_open_key(e) {
  if (!e || e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.key === 'Home' || e.keyCode === 36) return true;
  if (e.key === 'F2' || e.keyCode === 113) return true;
  return false;
}

function is_menu_close_key(e) {
  if (!e) return false;
  if (e.key === 'Escape' || e.keyCode === 27) return true;
  if (external_tv_uses_sidebar_menu()) return false;
  if (e.key === 'Backspace' || e.keyCode === 8) return true;
  return false;
}

function open_menu_overlay() {
  if (is_menu_overlay_open()) return;
  if (cookies.VLC_STOP_ON_MENU === '1') void vlc_helper_stop();
  else if (preview_player_mode() === 'external') void vlc_helper_raise_ui();
  try { if (window.focus) window.focus(); } catch (e) {}
  document.body.classList.add('menu-overlay-open');
  var head = document.getElementById('tv-menu-head');
  if (head) head.style.display = 'flex';
  focus_menu();
}

function close_menu_overlay() {
  if (!is_menu_overlay_open()) return;
  document.body.classList.remove('menu-overlay-open');
  var head = document.getElementById('tv-menu-head');
  if (head) head.style.display = 'none';
  focus_content();
}

function toggle_menu_overlay() {
  if (is_menu_overlay_open()) close_menu_overlay();
  else open_menu_overlay();
}

function handle_menu_overlay_keydown(e) {
  if (!is_menu_overlay_open()) return false;
  if (e.target.matches('input, textarea, select')) return false;

  if (is_menu_close_key(e)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    close_menu_overlay();
    return true;
  }

  if (!menu_focus) focus_menu();

  if (e.key === 'ArrowUp' || e.keyCode === 38) {
    e.preventDefault();
    e.stopImmediatePropagation();
    navigate_menu_item(menu_index - 1);
    return true;
  }
  if (e.key === 'ArrowDown' || e.keyCode === 40) {
    e.preventDefault();
    e.stopImmediatePropagation();
    navigate_menu_item(menu_index + 1);
    return true;
  }
  if (e.key === 'Enter' || e.keyCode === 13) {
    e.preventDefault();
    e.stopImmediatePropagation();
    navigate_menu_item(menu_index);
    return true;
  }
  if (e.key === 'ArrowRight' || e.keyCode === 39) {
    e.preventDefault();
    e.stopImmediatePropagation();
    close_menu_overlay();
    return true;
  }
  return true;
}

function handle_escape_closes_vlc(e) {
  if (!e || e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.key !== 'Escape' && e.keyCode !== 27) return false;
  if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return false;
  if (preview_player_mode() !== 'external' || !vlc_helper_base()) return false;
  if (sessionStorage.getItem('external_tv_mode') !== 'video' && !is_watch_mode()) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  void vlc_helper_stop();
  enter_external_tv_menu_mode();
  return true;
}

function on_menu_overlay_global_key(e) {
  if (handle_escape_closes_vlc(e)) return;
  if (e.target && e.target.matches && e.target.matches('input, textarea, select')) {
    if (!is_menu_overlay_open()) return;
  }
  if (e.repeat) return;

  if (is_menu_open_key(e)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (external_tv_uses_sidebar_menu()) enter_external_tv_menu_mode();
    else toggle_menu_overlay();
    return;
  }

  if (is_menu_overlay_open() && is_menu_close_key(e)) {
    if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close_menu_overlay();
  }
}

function init_menu_overlay() {
  if (window._tvh_menu_overlay_init) return;
  window._tvh_menu_overlay_init = true;

  var head = document.createElement('div');
  head.id = 'tv-menu-head';
  head.style.display = 'none';
  head.innerHTML =
    '<span class="tv-menu-head-title">TVHadmin menu</span>' +
    '<span class="tv-menu-head-hint">↑↓ move · Enter open page · Esc close</span>' +
    '<button type="button" id="tv-menu-head-close">Close</button>';
  document.body.appendChild(head);
  head.querySelector('#tv-menu-head-close').addEventListener('click', function(ev) {
    ev.preventDefault();
    close_menu_overlay();
  });

  document.addEventListener('keydown', on_menu_overlay_global_key, true);
}

async function play_in_external_vlc(uuid, name, type, forceProfile) {
  type = type || 'channel';
  var profileName = forceProfile || '';
  if (!profileName && type !== 'recording') {
    profileName = pick_vlc_stream_profile(name, uuid);
  }
  const title = name || '';
  const url = await resolve_play_ticket_url(uuid, type, profileName, title);
  if (!url) {
    show_tvh_error('Could not open that channel in VLC. TVHeadend did not return a play link.');
    return;
  }
  clear_tvh_error();
  store_preview_channel(uuid, name, url, 0, type);
  close_menu_overlay();
  enter_external_tv_video_mode();
  await launch_external_vlc(url, name, is_radio_channel(name, uuid));
  if (type === 'channel') {
    var ch = channel_info_cache[uuid] || { uuid: uuid, name: name };
    void live_watch_osd(ch, name);
  }
}

async function preview_channel(uuid, name) {
  if (preview_player_mode() === 'external') {
    await play_in_external_vlc(uuid, name, 'channel');
    return;
  }
  const video = document.getElementById('live-preview');
  if (!video) return;
  await ensure_stream_profile();
  const url = build_preview_url(uuid, 'channel');
  store_preview_channel(uuid, name, url, 0, 'channel');
  if (!url) {
    start_preview(video, name, null, uuid, 'channel');
    return;
  }
  play_preview(video, name, url, 0, uuid);
}

var _zap_busy = false;

function is_watch_mode() {
  if (menu_focus) return false;
  if (is_menu_overlay_open()) return false;
  return sessionStorage.getItem('external_tv_mode') === 'video';
}

function watching_recording() {
  return sessionStorage.getItem('preview_type') === 'recording';
}

function zap_channel_list() {
  var list = [];
  Object.keys(channel_info_cache).forEach(function(uuid) {
    var ch = channel_info_cache[uuid];
    if (ch && ch.uuid) list.push(ch);
  });
  list.sort(function(a, b) {
    var an = Number(a.number) || 0;
    var bn = Number(b.number) || 0;
    if (an && bn && an !== bn) return an - bn;
    return strcasecmp(a, b);
  });
  return list;
}

function post_watch_osd(kind, data) {
  var helper = vlc_helper_base();
  if (!helper) return;
  var body = Object.assign({ kind: kind }, data || {});
  fetch(helper + '/osd', {
    method: 'POST',
    mode: 'cors',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).catch(function() {});
}

async function live_watch_osd(ch, displayName) {
  var channel = displayName || (ch && ch.name) || '';
  var title = '';
  var pct = 0;
  try {
    var events = await get_epg_now((ch && ch.uuid) || channel);
    var ev = find_epg_now_event(events, ch || { uuid: '', name: channel }, channel);
    if (ev) {
      title = ev.title || '';
      var now = Date.now() / 1000;
      var dur = ev.stop - ev.start;
      if (dur > 0) pct = Math.max(0, Math.min(100, 100 * (now - ev.start) / dur));
    }
  } catch (e) {}
  post_watch_osd('live', { channel: channel, title: title, percent: pct });
}

async function zap_watch_channel(delta) {
  if (_zap_busy) return;
  _zap_busy = true;
  setTimeout(function() { _zap_busy = false; }, 450);
  var list = zap_channel_list();
  if (!list.length) {
    try { list = await get_channels(cookies.CSORT || 0); } catch (e) { list = []; }
  }
  if (!list.length) return;
  var cur = sessionStorage.getItem('preview_uuid');
  var idx = 0;
  for (var i = 0; i < list.length; i++) {
    if (list[i].uuid === cur) {
      idx = i;
      break;
    }
  }
  var next = list[(idx + delta + list.length * 10) % list.length];
  if (!next || next.uuid === cur) return;
  var name = next.number ? (next.number + ' ' + next.name) : next.name;
  await preview_channel(next.uuid, name);
  void live_watch_osd(next, name);
}

function shuttle_watch(direction) {
  var helper = vlc_helper_base();
  if (helper) {
    fetch(helper + '/shuttle?dir=' + encodeURIComponent(String(direction)), {
      method: 'GET', mode: 'cors', cache: 'no-store'
    }).catch(function() {});
    return;
  }
  seek_watch(direction * 5);
}

function seek_watch(seconds) {
  var video = document.getElementById('live-preview');
  if (video && video.readyState > 0 && video.seekable && video.seekable.length) {
    var t = (video.currentTime || 0) + seconds;
    if (t < 0) t = 0;
    if (isFinite(video.duration) && video.duration > 0 && t > video.duration) t = video.duration - 0.5;
    video.currentTime = t;
    return;
  }
  var helper = vlc_helper_base();
  if (!helper) return;
  fetch(helper + '/seek?secs=' + encodeURIComponent(String(seconds)), {
    method: 'GET', mode: 'cors', cache: 'no-store'
  }).catch(function() {});
}

function handle_watch_key(key) {
  if (!key) return false;
  if (watching_recording()) {
    if (key === 'ArrowLeft' || key === 'ArrowDown') { shuttle_watch(-1); return true; }
    if (key === 'ArrowRight' || key === 'ArrowUp') { shuttle_watch(1); return true; }
    return false;
  }
  if (key === 'ArrowUp' || key === 'ArrowLeft') { void zap_watch_channel(-1); return true; }
  if (key === 'ArrowDown' || key === 'ArrowRight') { void zap_watch_channel(1); return true; }
  return false;
}

window.zap_watch_channel = zap_watch_channel;
window.handle_watch_key = handle_watch_key;
window.enter_external_tv_menu_mode = enter_external_tv_menu_mode;

function play_recording(uuid, title) {
  if (preview_player_mode() === 'external') {
    void play_in_external_vlc(uuid, title, 'recording');
    return;
  }
  const video = document.getElementById('live-preview');
  if (!video) return;
  const url = build_preview_url(uuid, 'recording');
  store_preview_channel(uuid, title, url, 0, 'recording');
  if (!url) {
    start_preview(video, title, null, uuid, 'recording');
    return;
  }
  play_preview(video, title, url, 0);
}

if (typeof init_spectrum !== 'function') {
  window.init_spectrum = function() {};
  window.stop_spectrum = function() {};
  window.connect_spectrum = function() {};
  window.show_radio_now_playing = function() {};
  window.hide_radio_now_playing = function() {};
  window.play_preview = function() {};
  window.start_preview = function() {};
}
