function get_api_base() {
  if (location.protocol === 'file:') {
    if (cookies.TVH_URL) return cookies.TVH_URL.replace(/\/$/, '');
    return '';
  }
  if (location.pathname.includes('/static/')) return '';
  if (cookies.TVH_URL) return cookies.TVH_URL.replace(/\/$/, '');
  return '';
}

function is_tvh_embedded() {
  return location.pathname.includes('/static/');
}

function tvh_configured() {
  return is_tvh_embedded() || !!get_api_base();
}

function is_cross_origin_url(url) {
  try {
    const u = new URL(url, location.href);
    return u.origin !== location.origin;
  } catch (e) {
    return false;
  }
}

function set_video_stream_attrs(video, url) {
  if (!video) return;
  /* Same-origin /static/ + /stream/ must not use crossOrigin or Pale Moon/Firefox treat it as CORS and fail. */
  if (is_cross_origin_url(url)) {
    video.crossOrigin = 'use-credentials';
  } else {
    video.removeAttribute('crossorigin');
  }
  video.preload = 'auto';
  video.playsInline = true;
  video.muted = false;
}

function is_tvh_stream_url(url) {
  const p = preview_base_url(url);
  return /\/stream\/(channel|service|channelid|channelnumber|channelname|file)\b/i.test(p) ||
    /\/play\/ticket\/(stream\/|dvrfile\/)/i.test(p);
}

function is_live_preview(url, type) {
  if (type === 'recording') return false;
  return is_tvh_stream_url(url);
}

function api_url(path) {
  return get_api_base() + path;
}

function tvh_url(path) {
  if (!path) return '';
  if (path[0] !== '/') path = '/' + path;
  return api_url(path);
}

function fetch_opts() {
  if (tvh_configured()) return {credentials: 'include'};
  return {};
}

function dvr_config_query() {
  if (cookies.UUID && cookies.UUID !== 'None') {
    return '&config_uuid=' + encodeURIComponent(cookies.UUID);
  }
  return '';
}

function browser_supports_h264_mp4() {
  var v = document.createElement('video');
  if (!v.canPlayType) return false;
  var mp4 = v.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"');
  return mp4 === 'probably' || mp4 === 'maybe';
}

function browser_supports_h264_matroska() {
  var v = document.createElement('video');
  if (!v.canPlayType) return false;
  var mkv = v.canPlayType('video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"');
  return mkv === 'probably' || mkv === 'maybe';
}

function show_codec_hint() {
  if (preview_player_mode() === 'external' || preview_player_mode() === 'vlc') return;
  if (browser_supports_h264_mp4()) return;
  if (document.getElementById('tvh-codec-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'tvh-codec-banner';
  banner.textContent = 'This browser cannot play H.264 MP4. On the Pi install ffmpeg/libavcodec for Pale Moon, or open streams in VLC. TVHeadend profile: webtv-h264-vorbis-mp4 or webtv-h264-aac-matroska.';
  document.body.appendChild(banner);
}

function current_preview_stream_url() {
  const video = document.getElementById('live-preview');
  if (video && video.src) return preview_base_url(video.src);
  const uuid = sessionStorage.getItem('preview_uuid');
  const type = sessionStorage.getItem('preview_type') || 'channel';
  if (!uuid) return null;
  return build_preview_url(uuid, type);
}

function dismiss_vlc_launch_hint() {
  const el = document.getElementById('tvh-vlc-hint');
  if (el) el.remove();
}

function vlc_helper_enabled() {
  return cookies.VLC_HELPER !== '0' && cookies.VLC_HELPER !== '';
}

function vlc_helper_base() {
  if (!vlc_helper_enabled()) return null;
  var port = parseInt(cookies.VLC_HELPER_PORT || '8765', 10);
  if (!port || port < 1 || port > 65535) port = 8765;
  return 'http://127.0.0.1:' + port;
}

function show_vlc_launch_hint(absUrl, mode) {
  dismiss_vlc_launch_hint();
  const safe = String(absUrl).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const hint = document.createElement('div');
  hint.id = 'tvh-vlc-hint';
  var body = '';
  if (mode === 'helper') {
    body =
      '<div class="tvh-vlc-hint-title">VLC started</div>' +
      '<div class="tvh-vlc-hint-text"><b>Esc</b> closes VLC and returns to the menu (arrow keys work there). <b>Backspace</b> switches to the menu and keeps the picture. While the picture is up, arrows change channel.</div>';
  } else if (mode === 'helper-missing') {
    body =
      '<div class="tvh-vlc-hint-title">VLC helper not running</div>' +
      '<div class="tvh-vlc-hint-text">On the Pi, start: <code>sh scripts/start-vlc-helper.sh</code> then press Play again.</div>' +
      '<div class="tvh-vlc-hint-text">Downloaded <b>tvhadmin-play.m3u</b> as fallback — open in VLC.</div>';
  } else {
    body =
      '<div class="tvh-vlc-hint-title">Play in VLC</div>' +
      '<div class="tvh-vlc-hint-text">Open <b>tvhadmin-play.m3u</b> with VLC, or Media → Open Network Stream:</div>';
  }
  hint.innerHTML = body +
    '<code class="tvh-vlc-hint-cmd">' + safe + '</code>' +
    '<div class="tvh-vlc-hint-text">Terminal: vlc --fullscreen --one-instance \'' + String(absUrl).replace(/'/g, "'\\''") + '\'</div>' +
    '<button type="button" class="tvh-vlc-hint-close">Dismiss</button>';
  document.body.appendChild(hint);
  hint.querySelector('.tvh-vlc-hint-close').addEventListener('click', dismiss_vlc_launch_hint);
  setTimeout(dismiss_vlc_launch_hint, mode === 'helper' ? 5000 : 14000);
}

function download_vlc_m3u_playlist(absUrl, label) {
  var title = String(label || 'TVHadmin').replace(/[\r\n#]/g, ' ').trim();
  var m3u = '#EXTM3U\n#EXTINF:-1,' + title + '\n' + absUrl + '\n';
  var blob = new Blob([m3u], { type: 'audio/x-mpegurl' });
  var blobUrl = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = blobUrl;
  a.download = 'tvhadmin-play.m3u';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function() { URL.revokeObjectURL(blobUrl); }, 2000);
}

async function launch_external_vlc(streamUrl, label, radio) {
  if (!streamUrl) return;
  var abs = absolute_stream_url(streamUrl);
  if (/^https:/i.test(abs)) abs = abs.replace(/^https:/i, 'http:');
  log_preview_issue('external-vlc', label || 'Play in VLC', abs);

  var helper = vlc_helper_base();
  if (helper) {
    try {
      var q = helper + '/play?url=' + encodeURIComponent(abs);
      if (label) q += '&title=' + encodeURIComponent(String(label).slice(0, 200));
      if (cookies.VLC_FULLSCREEN === '0') q += '&fullscreen=0';
      if (is_onboard_screen()) q += '&small=1';
      if (radio) q += '&radio=1';
      const response = await fetch(q, { method: 'GET', mode: 'cors', cache: 'no-store' });
      if (!response.ok) log_preview_issue('external-vlc', 'helper HTTP ' + response.status, abs);
      return;
    } catch (e) {
      log_preview_issue('external-vlc', 'helper: ' + (e.message || e), helper);
    }
  }

  try {
    download_vlc_m3u_playlist(abs, label);
  } catch (e) {
    log_preview_issue('external-vlc', 'm3u download: ' + (e.message || e), abs);
  }
  show_vlc_launch_hint(abs, helper ? 'helper-missing' : 'm3u');
}

function open_external_player() {
  const url = current_preview_stream_url();
  if (!url) return;
  launch_external_vlc(url, 'Open stream');
}

function sync_layout_for_preview_player() {
  var external = preview_player_mode() === 'external';
  if (external) document.body.classList.add('layout-no-preview');
  else document.body.classList.remove('layout-no-preview');
}

var _tvh_error_timer = null;

function clear_tvh_error() {
  if (_tvh_error_timer) {
    clearTimeout(_tvh_error_timer);
    _tvh_error_timer = null;
  }
  var el = document.getElementById('tvh-error-banner');
  if (el) el.remove();
}

function show_tvh_error(message, delay) {
  if (_tvh_error_timer) clearTimeout(_tvh_error_timer);
  function paint() {
    _tvh_error_timer = null;
    var el = document.getElementById('tvh-error-banner');
    if (el) {
      el.textContent = message;
      return;
    }
    el = document.createElement('div');
    el.id = 'tvh-error-banner';
    el.textContent = message;
    document.body.appendChild(el);
  }
  if (delay) _tvh_error_timer = setTimeout(paint, delay);
  else paint();
}

async function check_tvh_connection() {
  if (!tvh_configured()) {
    show_tvh_error('TVHeadend not configured. Install this folder under TVHeadend static as TVHadmin-JS, or set the Server URL on Config.');
    return false;
  }
  try {
    const response = await fetch(api_url('/api/serverinfo'), fetch_opts());
    if (response.ok) {
      clear_tvh_error();
      return true;
    }
    // The guide often still loads. Only show this if nothing else arrives.
    if (response.status === 401 || response.status === 403) {
      const base = get_api_base() || location.origin;
      show_tvh_error('Not logged in to TVHeadend. Open ' + base + ' in this browser, sign in, then reload TVHadmin.', 4000);
      return false;
    }
    show_tvh_error('TVHeadend returned HTTP ' + response.status + '. Check you are using http://SERVER:9981/static/TVHadmin-JS/TVHadmin.html', 4000);
    return false;
  } catch (e) {
    show_tvh_error('Cannot reach TVHeadend. Check the server is running and the URL in Config is correct.', 4000);
    return false;
  }
}

window.addEventListener('load',function() {
  init_layout();
  init_navigation();
  check_tvh_connection();
},false);

function init_layout() {
  const layout = document.getElementById('layout');
  if (!layout) return;
  let main = layout.querySelector('#main-panel');
  if (!main) {
    main = document.createElement('div');
    main.id = 'main-panel';
    while (layout.firstChild) {
      main.appendChild(layout.firstChild);
    }
    layout.appendChild(main);
  }
  if (!layout.querySelector('#video-panel')) {
    const panel = document.createElement('div');
    panel.id = 'video-panel';
    panel.innerHTML = '<div class="video-placeholder">Select a channel to preview</div><div id="vlc-preview-host"></div><video id="live-preview" controls playsinline></video><div id="spectrum-analyzer"></div><div id="radio-now-playing"><div class="radio-info"><div class="radio-channel"></div><div class="radio-title"></div><div class="radio-subtitle"></div></div><div class="radio-time"></div></div><a href="#" id="open-external-player" class="open-external-player">Open stream in VLC / player</a>';
    layout.appendChild(panel);
    const video = document.getElementById('live-preview');
    if (video) video.style.display = 'none';
  }
  if (layout.dataset.layoutReady === '1') return;
  layout.dataset.layoutReady = '1';
  init_preview_persist();
  init_spectrum();
  init_menu_overlay();
  sync_layout_for_preview_player();
  init_vlc_hotkey_poll();
  show_codec_hint();
  const ext = document.getElementById('open-external-player');
  if (ext) {
    ext.addEventListener('click', function(e) {
      e.preventDefault();
      open_external_player();
    });
  }
  restore_stored_preview();
}

async function restore_stored_preview() {
  if (preview_player_mode() === 'external') return;
  if (sessionStorage.getItem('preview_active') !== '1') return;
  const uuid = sessionStorage.getItem('preview_uuid');
  const name = sessionStorage.getItem('preview_name') || '';
  const type = sessionStorage.getItem('preview_type') || 'channel';
  const live = sessionStorage.getItem('preview_live') === '1';
  const time = live ? 0 : parseFloat(sessionStorage.getItem('preview_time') || '0');
  let url = null;
  if (uuid) {
    await ensure_stream_profile();
    url = build_preview_url(uuid, type);
  }
  if (!url) url = sessionStorage.getItem('preview_url');
  const video = document.getElementById('live-preview');
  if (!video || !url) return;
  play_preview(video, name, url, time, uuid);
}

var PREVIEW_KEYS = ['preview_active', 'preview_url', 'preview_name', 'preview_uuid', 'preview_type', 'preview_time', 'preview_live'];

function preview_base_url(url) {
  return (url || '').split('#')[0];
}

function is_seekable_preview(url) {
  return /\.(mp3|m4a|ogg|wav|flac|mp4|mkv|webm)(\?|$)/i.test(preview_base_url(url));
}

function build_preview_src(url, time) {
  const base = preview_base_url(url);
  if (time > 0 && is_seekable_preview(base)) {
    return base + '#t=' + time.toFixed(3);
  }
  return base;
}

function store_preview_channel(uuid, name, url, time, type) {
  sessionStorage.setItem('preview_active', '1');
  sessionStorage.setItem('preview_uuid', uuid || '');
  sessionStorage.setItem('preview_name', name || '');
  sessionStorage.setItem('preview_url', url ? preview_base_url(url) : '');
  sessionStorage.setItem('preview_time', String(time || 0));
  sessionStorage.setItem('preview_type', type || 'channel');
  sessionStorage.setItem('preview_live', is_live_preview(url, type) ? '1' : '0');
}

function save_preview_position() {
  if (sessionStorage.getItem('preview_active') !== '1') return;
  const video = document.getElementById('live-preview');
  if (!video || !video.src) return;
  const url = preview_base_url(video.src);
  const live = sessionStorage.getItem('preview_live') === '1' || is_live_preview(url, sessionStorage.getItem('preview_type'));
  sessionStorage.setItem('preview_url', url);
  if (!live) sessionStorage.setItem('preview_time', String(video.currentTime || 0));
}

function clear_preview_state() {
  PREVIEW_KEYS.forEach(function(key) {
    sessionStorage.removeItem(key);
  });
}

function store_pending_record(info) {
  if (!info || !info.eventId) return;
  sessionStorage.setItem('pending_record', JSON.stringify({
    eventId: String(info.eventId),
    uuid: info.uuid || '',
    channel: info.channel || '',
    title: info.title || '',
    subtitle: info.subtitle || ''
  }));
}

function get_pending_record() {
  try {
    const raw = sessionStorage.getItem('pending_record');
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function clear_pending_record() {
  sessionStorage.removeItem('pending_record');
}

async function pending_from_current_channel() {
  var uuid = sessionStorage.getItem('preview_uuid');
  var name = sessionStorage.getItem('preview_name') || '';
  var type = sessionStorage.getItem('preview_type');
  if (!uuid || type === 'recording') return null;
  var events = await get_epg_now(uuid);
  if (!events.length && name) events = await get_epg_now(name);
  var ev = find_epg_now_event(events, { uuid: uuid, name: name }, name);
  if (!ev || !ev.eventId) return { uuid: uuid, channel: name, title: name, eventId: '' };
  return {
    eventId: String(ev.eventId),
    uuid: uuid,
    channel: name,
    title: ev.title || name,
    subtitle: ev.summary || ev.subtitle || ''
  };
}

async function start_channel_recording(uuid, name) {
  await ensure_recording_profile();
  var now = Math.floor(Date.now() / 1000);
  var conf = {
    enabled: true,
    channel: uuid,
    start: now,
    stop: now + 7200,
    title: { eng: name || 'Recording' }
  };
  try {
    var response = await fetch(
      api_url('/api/dvr/entry/create?conf=' + encodeURIComponent(JSON.stringify(conf))),
      fetch_opts()
    );
    return !!(response && response.ok);
  } catch (e) {
    return false;
  }
}

async function start_pending_recording() {
  var pending = get_pending_record();
  if (!pending || !pending.eventId) pending = await pending_from_current_channel();
  if (!pending) {
    alert('Play a show first, then start recording.');
    return false;
  }
  await ensure_recording_profile();
  if (pending.eventId) {
    try {
      const response = await fetch(
        api_url(`/api/dvr/entry/create_by_event?event_id=${pending.eventId}${dvr_config_query()}`),
        fetch_opts()
      );
      if (response.ok) {
        clear_pending_record();
        return true;
      }
    } catch (e) {}
  }
  if (pending.uuid && await start_channel_recording(pending.uuid, pending.title || pending.channel)) {
    clear_pending_record();
    return true;
  }
  alert('Could not start recording.');
  return false;
}

function play_channel_with_pending(uuid, name, recordInfo) {
  if (recordInfo && recordInfo.eventId) store_pending_record(recordInfo);
  preview_channel(uuid, name);
}

function init_preview_persist() {
  if (window._preview_persist) return;
  window._preview_persist = true;
  window.addEventListener('pagehide', save_preview_position);
  window.addEventListener('beforeunload', save_preview_position);
}
