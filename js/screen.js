function escape_html_attr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

function absolute_stream_url(streamUrl) {
  if (!streamUrl) return streamUrl;
  if (/^https?:\/\//i.test(streamUrl)) return streamUrl;
  try {
    return new URL(streamUrl, location.href).href;
  } catch (e) {
    return streamUrl;
  }
}

function ensure_vlc_preview_host() {
  let host = document.getElementById('vlc-preview-host');
  if (host) return host;
  const panel = document.getElementById('video-panel');
  if (!panel) return null;
  host = document.createElement('div');
  host.id = 'vlc-preview-host';
  const video = document.getElementById('live-preview');
  if (video && video.parentNode === panel) panel.insertBefore(host, video);
  else panel.appendChild(host);
  return host;
}

function vlc_get_embed() {
  return document.getElementById('vlc-preview-embed') || document.getElementById('vlc-preview-obj');
}

function stop_vlc_preview() {
  const host = document.getElementById('vlc-preview-host');
  if (!host) return;
  const vlc = vlc_get_embed();
  if (vlc) {
    try {
      if (vlc.playlist) {
        vlc.playlist.stop();
        vlc.playlist.clear();
      }
    } catch (e) {}
  }
  host.innerHTML = '';
  host.style.display = 'none';
}

function vlc_play_stream(vlc, streamUrl) {
  if (!vlc || !streamUrl) return false;
  const url = absolute_stream_url(streamUrl);
  try {
    if (vlc.playlist && vlc.playlist.add) {
      vlc.playlist.stop();
      if (vlc.playlist.clear) vlc.playlist.clear();
      vlc.playlist.add(url);
      vlc.playlist.play();
      return true;
    }
  } catch (e) {
    log_preview_issue('vlc', 'playlist API: ' + (e.message || e), url);
  }
  return false;
}

function vlc_input_state(vlc) {
  try {
    if (vlc && vlc.input && typeof vlc.input.state !== 'undefined') return vlc.input.state;
  } catch (e) {}
  return -1;
}

function play_preview_with_vlc(streamUrl, playId, placeholder, profileName, name, channelUuid, type) {
  const host = ensure_vlc_preview_host();
  const video = document.getElementById('live-preview');
  if (!host || !streamUrl) {
    show_preview_error_message('VLC preview container missing.', 'config');
    return;
  }
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.style.display = 'none';
  }
  stop_vlc_preview();
  host.style.display = 'block';
  if (placeholder) {
    placeholder.style.display = 'block';
    placeholder.textContent = 'Loading in VLC plugin… (' + (profileName || 'stream') + ')';
  }

  const fullUrl = absolute_stream_url(streamUrl);
  host.innerHTML =
    '<object type="' + VLC_PLUGIN_MIME + '" id="vlc-preview-obj" width="100%" height="100%">' +
    '<embed type="' + VLC_PLUGIN_MIME + '" id="vlc-preview-embed" name="vlc" width="100%" height="100%" ' +
    'pluginspage="https://www.videolan.org/" version="VideoLAN.VLCPlugin.2" ' +
    'target="' + escape_html_attr(fullUrl) + '" autoplay="yes" controls="yes" toolbar="yes" loop="no" /></object>';

  var loggedError = false;
  var stallTimer = setTimeout(function() {
    if (playId !== preview_generation) return;
    const vlc = vlc_get_embed();
    const st = vlc_input_state(vlc);
    if (st === 3 || st === 2) {
      if (placeholder) placeholder.style.display = 'none';
      return;
    }
    if (!loggedError) {
      loggedError = true;
      var msg = 'VLC plugin did not start playback.';
      if (!vlc_plugin_detected()) {
        msg += ' Pale Moon needs the old VLC NPAPI plugin (VLC 3.x — removed in VLC 4). Install vlc-plugin-base or use Preview player → HTML5 / Open stream in VLC.';
      } else {
        msg += ' Check stream profile (pass or matroska often work). Try buttons below or open in standalone VLC.';
      }
      log_preview_issue('vlc', msg, fullUrl);
      show_preview_error_message(msg, 'vlc', preview_alternate_stream_profiles(profileName));
      host.style.display = 'none';
    }
  }, 20000);

  function finishIfPlaying() {
    if (playId !== preview_generation) return;
    const vlc = vlc_get_embed();
    const st = vlc_input_state(vlc);
    if (st === 3) {
      clearTimeout(stallTimer);
      if (placeholder) placeholder.style.display = 'none';
    }
  }

  setTimeout(function() {
    if (playId !== preview_generation) return;
    const vlc = vlc_get_embed();
    if (!vlc_play_stream(vlc, streamUrl)) finishIfPlaying();
    else {
      setTimeout(finishIfPlaying, 1500);
      setTimeout(finishIfPlaying, 5000);
    }
  }, 300);

  if (is_radio_channel(name, channelUuid)) {
    show_radio_now_playing(name, null);
  } else {
    hide_radio_now_playing();
  }
}

function stop_preview_stream(video) {
  stop_vlc_preview();
  if (!video) return;
  video.pause();
  try {
    video.removeAttribute('src');
    video.load();
  } catch (e) {}
  video._amConnected = false;
}
function log_preview_issue(kind, detail, streamUrl) {
  try {
    console.warn('[TVHadmin preview]', kind + ':', detail, streamUrl || '');
  } catch (e) {}
}

function describe_play_rejection(err) {
  if (!err) return 'Playback blocked (browser refused to play). Click the video controls or try again.';
  if (err.name === 'NotAllowedError') return 'Autoplay blocked — click Play on the video controls.';
  return 'Playback failed: ' + (err.message || err.name || 'unknown');
}

function describe_video_element_error(video, profileName) {
  if (!video || !video.error) {
    return 'Stream failed. TVHeadend libav/AVCodec errors mean the server transcoder failed — not JavaScript. Set Config → Stream Profile to ' + best_browser_stream_profile_hint() + ' and ensure ffmpeg with H.264 works on the Pi.';
  }
  const code = video.error.code;
  const prof = profileName ? (' Profile: ' + profileName + '.') : '';
  switch (code) {
    case 1:
      return 'Playback aborted.' + prof;
    case 2:
      return 'Network error — could not load stream.' + prof + ' Check TVHeadend is running and you are logged in at :9981.';
    case 3:
      return 'Decode error — codec problem.' + prof + ' Server transcode (libav) or browser decode failed.';
    case 4:
      if (!browser_supports_h264_mp4()) {
        return 'Browser codec — Pale Moon on this Pi cannot play H.264 MP4 (install ffmpeg/libavcodec).' + prof;
      }
      return 'Format not supported in browser.' + prof + ' Use webtv-h264-vorbis-mp4 only; avoid matroska/pass.';
    default:
      return (video.error.message || 'Playback error') + prof;
  }
}

function show_preview_error_message(message, kind, retryProfiles) {
  const placeholder = document.querySelector('#video-panel .video-placeholder');
  const video = document.getElementById('live-preview');
  if (placeholder) {
    placeholder.style.display = 'block';
    const label = kind ? String(kind).toUpperCase() : 'PLAYBACK';
    var html = '<div class="preview-error-kind">' + label + '</div><div class="preview-error-text">' + (message || '') + '</div>';
    if (kind === 'vlc' || preview_player_mode() === 'vlc') {
      html += '<div class="preview-error-actions"><button type="button" class="preview-retry-btn" id="preview-use-html5-btn">Try HTML5 player</button></div>';
    }
    if (retryProfiles && retryProfiles.length) {
      html += '<div class="preview-error-actions">';
      for (var ri = 0; ri < retryProfiles.length; ri++) {
        var rp = retryProfiles[ri];
        html += '<button type="button" class="preview-retry-btn" data-profile="' + String(rp).replace(/"/g, '&quot;') + '">Try ' + rp + '</button>';
      }
      html += '</div>';
    }
    placeholder.innerHTML = html;
    const html5Btn = placeholder.querySelector('#preview-use-html5-btn');
    if (html5Btn) html5Btn.addEventListener('click', preview_switch_to_html5);
    placeholder.querySelectorAll('.preview-retry-btn[data-profile]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        preview_retry_with_profile(btn.getAttribute('data-profile'));
      });
    });
  }
  if (video) video.style.display = 'none';
  const vlcHost = document.getElementById('vlc-preview-host');
  if (vlcHost) vlcHost.style.display = 'none';
}

function preview_switch_to_html5() {
  save_settings({ PREVIEW_PLAYER: 'html5' });
  cookies.PREVIEW_PLAYER = 'html5';
  const video = document.getElementById('live-preview');
  const uuid = sessionStorage.getItem('preview_uuid');
  const name = sessionStorage.getItem('preview_name') || '';
  if (video && uuid) play_preview(video, name, null, 0, uuid);
}

function preview_alternate_stream_profiles(currentProfile) {
  const available = cached_stream_profile_vals || [];
  const out = [];
  function add(p) {
    if (!p || p === currentProfile || out.indexOf(p) !== -1) return;
    if (available.length && available.indexOf(p) === -1) return;
    if (is_heavy_or_unsafe_browser_profile(p)) return;
    if (!browser_can_use_stream_profile(p)) return;
    out.push(p);
  }
  if (is_radio_channel(sessionStorage.getItem('preview_name') || '', sessionStorage.getItem('preview_uuid'))) add('audio');
  for (let i = 0; i < BROWSER_STREAM_PROFILES.length; i++) add(BROWSER_STREAM_PROFILES[i]);
  return out.slice(0, 3);
}

function preview_retry_with_profile(profile) {
  const uuid = sessionStorage.getItem('preview_uuid');
  const name = sessionStorage.getItem('preview_name') || '';
  const type = sessionStorage.getItem('preview_type') || 'channel';
  if (!uuid || !profile) return;
  cookies.SUUID = profile;
  save_settings({ SUUID: profile });
  if (preview_player_mode() === 'external') {
    void play_in_external_vlc(uuid, name, type, profile);
    return;
  }
  const video = document.getElementById('live-preview');
  if (!video) return;
  play_preview(video, name, null, 0, uuid, profile);
}

function build_preview_url(uuid, type, profile) {
  if (!uuid) return null;
  if (type === 'recording') {
    return api_url('/stream/file/' + uuid);
  }
  let streamUrl = api_url('/stream/channel/' + uuid);
  const useProfile = profile || cookies.SUUID;
  if (useProfile) streamUrl += '?profile=' + encodeURIComponent(useProfile);
  return streamUrl;
}

/** Same link the TVHeadend site uses for Play. The browser must open it; VLC cannot. */
function build_ticket_play_url(uuid, type, profile, title) {
  if (!uuid) return null;
  type = type || 'channel';
  let path;
  if (type === 'recording') {
    path = '/play/ticket/dvrfile/' + uuid;
  } else {
    path = '/play/ticket/stream/channel/' + uuid;
  }
  const qs = [];
  if (title) qs.push('title=' + encodeURIComponent(title));
  if (profile) qs.push('profile=' + encodeURIComponent(profile));
  return api_url(path) + (qs.length ? '?' + qs.join('&') : '');
}

function stream_url_for_vlc(inner) {
  var abs = absolute_stream_url(inner);
  try {
    var u = new URL(abs, location.href);
    var here = new URL(location.href);
    if (here.hostname) u.hostname = here.hostname;
    if (here.port) u.port = here.port;
    u.protocol = 'http:';
    return u.href;
  } catch (e) {
    return String(abs || '').replace(/^https:/i, 'http:');
  }
}

function playlist_response(header) {
  var c = String(header || '').toLowerCase();
  return c.indexOf('mpegurl') !== -1 || c.indexOf('m3u') !== -1 ||
    c.indexOf('text/plain') !== -1 || c.indexOf('x-scpls') !== -1;
}

function parse_m3u_stream_url(body) {
  if (!body || body.indexOf('#EXTM3U') === -1) return null;
  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line && line.charAt(0) !== '#') return line;
  }
  return null;
}

async function resolve_play_ticket_url(uuid, type, profile, title) {
  // The TVHeadend site downloads a short playlist while logged in. Inside it
  // is a one-time stream address. VLC can open that. It cannot open the
  // playlist address itself, because it is not logged in.
  var playlist = build_ticket_play_url(uuid, type, profile, title);
  if (!playlist) return null;
  var ctrl = window.AbortController ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function() { ctrl.abort(); }, 5000) : null;
  try {
    var opts = Object.assign({ method: 'GET', cache: 'no-store' }, fetch_opts());
    if (ctrl) opts.signal = ctrl.signal;
    var response = await fetch(playlist, opts);
    var ctype = response.headers.get('content-type') || '';
    if (!response.ok || !playlist_response(ctype)) {
      var finalUrl = response.url || '';
      var redirected = false;
      try {
        redirected = new URL(finalUrl, location.href).pathname !== new URL(playlist, location.href).pathname;
      } catch (e) {}
      if (ctrl) ctrl.abort();
      if (response.ok && redirected && /\/stream\/|\/dvrfile\//.test(finalUrl)) {
        return stream_url_for_vlc(finalUrl);
      }
      return null;
    }
    var body = await response.text();
    if (!body || body.length > 16000 || body.indexOf('#EXTM3U') === -1) return null;
    var inner = parse_m3u_stream_url(body);
    if (!inner) return null;
    return stream_url_for_vlc(inner);
  } catch (e) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function play_preview(video, name, url, seekTime, uuid, forceProfile) {
  const placeholder = document.querySelector('#video-panel .video-placeholder');
  stop_spectrum();
  if (!video) return;
  preview_generation++;
  var playId = preview_generation;
  stop_preview_stream(video);

  const type = sessionStorage.getItem('preview_type') || 'channel';
  const channelUuid = uuid || sessionStorage.getItem('preview_uuid');
  if (!url && !channelUuid) return;

  const live = sessionStorage.getItem('preview_live') === '1' || is_live_preview(url, type);
  const time = live ? 0 : (Number(seekTime) || 0);
  const seekable = !live && url && is_seekable_preview(url);
  const playerMode = preview_player_mode();
  var profileName = (type !== 'recording' && channelUuid)
    ? (playerMode === 'vlc' ? pick_vlc_stream_profile(name, channelUuid) : pick_stream_profile(name, channelUuid))
    : (cookies.SUUID || '');
  if (forceProfile) profileName = forceProfile;
  let streamUrl = null;
  if (type !== 'recording' && channelUuid) {
    streamUrl = build_preview_url(channelUuid, type, profileName);
  } else if (url) {
    streamUrl = url;
  } else if (channelUuid) {
    streamUrl = build_preview_url(channelUuid, type, profileName);
  }
  if (!streamUrl) {
    show_preview_error_message('No stream URL or profile.', 'config');
    return;
  }

  if (playerMode === 'vlc') {
    play_preview_with_vlc(streamUrl, playId, placeholder, profileName, name, channelUuid, type);
    return;
  }

  if (is_heavy_or_unsafe_browser_profile(profileName) && type !== 'recording') {
    show_preview_error_message('Stream profile "' + profileName + '" often breaks the Pi transcoder. In Config choose webtv-h264-vorbis-mp4 or audio (radio).', 'transcode');
    return;
  }

  var started = false;
  var ready = false;
  var stallTimer = null;
  var loggedError = false;

  function clear_stall_timer() {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  }

  function show_error(message, kind) {
    if (playId !== preview_generation) return;
    if (!loggedError) {
      loggedError = true;
      log_preview_issue(kind || 'playback', message, streamUrl);
    }
    var retries = (type !== 'recording' && channelUuid) ? preview_alternate_stream_profiles(profileName) : [];
    show_preview_error_message(message, kind, retries);
  }

  function playNow() {
    if (playId !== preview_generation || started) return;
    started = true;
    clear_stall_timer();
    video.play().then(function() {
      if (playId !== preview_generation) return;
      if (placeholder) placeholder.style.display = 'none';
      connect_spectrum(video, is_radio_channel(name, channelUuid));
    }).catch(function(err) {
      if (playId !== preview_generation) return;
      show_error(describe_play_rejection(err), 'browser');
      connect_spectrum(video, is_radio_channel(name, channelUuid));
    });
  }

  function seekAndPlay() {
    if (!seekable || time <= 0) {
      playNow();
      return;
    }
    function onSeeked() {
      video.removeEventListener('seeked', onSeeked);
      playNow();
    }
    video.addEventListener('seeked', onSeeked);
    try {
      if (Math.abs(video.currentTime - time) > 0.05) video.currentTime = time;
      else playNow();
    } catch (e) {
      playNow();
    }
    setTimeout(playNow, 400);
  }

  function onReady() {
    if (playId !== preview_generation || ready) return;
    ready = true;
    video.removeEventListener('loadedmetadata', onReady);
    seekAndPlay();
  }

  if (placeholder) {
    placeholder.style.display = 'block';
    placeholder.textContent = 'Loading… (' + (profileName || 'stream') + ')';
  }
  video.style.display = 'block';
  set_video_stream_attrs(video, streamUrl);
  video._amConnected = false;
  video.src = build_preview_src(streamUrl, seekable ? time : 0);

  stallTimer = setTimeout(function() {
    if (playId !== preview_generation || (started && video.readyState >= 2)) return;
    show_error(
      'No video/audio after 20s. If TVHeadend shows libav errors, the Pi transcoder failed — try a Matroska profile below (often remux only), or Open stream in VLC.',
      'transcode'
    );
  }, 20000);

  function onError() {
    if (playId !== preview_generation) return;
    video.removeEventListener('error', onError);
    clear_stall_timer();
    var msg = describe_video_element_error(video, profileName);
    show_error(msg, video.error && video.error.code === 4 ? 'codec' : 'transcode');
  }

  function onPlaying() {
    if (playId !== preview_generation) return;
    video.removeEventListener('playing', onPlaying);
    clear_stall_timer();
    if (placeholder) placeholder.style.display = 'none';
  }

  video.addEventListener('error', onError);
  video.addEventListener('playing', onPlaying);
  video.addEventListener('loadedmetadata', onReady);
  if (video.readyState >= 1) onReady();
}

var audio_motion = null;

var SPECTRUM_PRESET = {
  alphaBars: false,
  barSpace: 0.2,
  bgAlpha: 1,
  channelLayout: 'single',
  colorMode: 'bar-index',
  gradient: 'rainbow',
  ledBars: false,
  lumiBars: false,
  linearBoost: 1.6,
  mode: 6,
  outlineBars: false,
  radial: false,
  reflexRatio: 0.25,
  reflexAlpha: 0.2,
  roundBars: false,
  showPeaks: true,
  fadePeaks: false,
  showScaleX: true,
  showScaleY: false,
  noteLabels: true,
  splitGradient: false,
  start: false
};

function apply_spectrum_preset() {
  if (!audio_motion) return;
  audio_motion.setOptions(SPECTRUM_PRESET);
  audio_motion.setSensitivity(-85, -25);
}

function load_audiomotion() {
  if (document.getElementById('audiomotion-loader')) return;
  const s = document.createElement('script');
  s.type = 'module';
  s.id = 'audiomotion-loader';
  s.src = 'lib/audiomotion-loader.js';
  document.head.appendChild(s);
}

function ensure_audio_motion(cb) {
  function ready() {
    if (!window.AudioMotionAnalyzer) return;
    if (!audio_motion) {
      const el = document.getElementById('spectrum-analyzer');
      if (!el) return;
      el.innerHTML = '';
      audio_motion = new window.AudioMotionAnalyzer(el, SPECTRUM_PRESET);
      apply_spectrum_preset();
    }
    cb();
  }
  if (window.AudioMotionAnalyzer) ready();
  else window.addEventListener('audiomotion-ready', ready, { once: true });
}

function when_audiomotion(cb) {
  ensure_audio_motion(cb);
}

function init_spectrum() {
  load_audiomotion();
  ensure_audio_motion(function() {});
}

function stop_spectrum() {
  const el = document.getElementById('spectrum-analyzer');
  if (el) el.classList.remove('active', 'radio-mode', 'overlay-mode');
  const video = document.getElementById('live-preview');
  const panel = document.getElementById('video-panel');
  if (video) video.style.visibility = '';
  if (panel) panel.classList.remove('radio-playing');
  hide_radio_now_playing();
  if (audio_motion) audio_motion.stop();
}

function apply_spectrum_layout(radio) {
  const el = document.getElementById('spectrum-analyzer');
  const video = document.getElementById('live-preview');
  const panel = document.getElementById('video-panel');
  if (!el || !audio_motion) return;
  el.classList.toggle('radio-mode', radio);
  el.classList.toggle('overlay-mode', !radio);
  if (panel) panel.classList.toggle('radio-playing', radio);
  if (video) video.style.visibility = radio ? 'hidden' : '';
  if (radio) {
    show_radio_now_playing(sessionStorage.getItem('preview_name') || '', video);
  } else {
    hide_radio_now_playing();
  }
  audio_motion.setOptions({
    overlay: !radio,
    bgAlpha: radio ? 1 : 0,
    showBgColor: radio,
    showScaleX: true,
    noteLabels: true
  });
  requestAnimationFrame(function() {
    const h = el.clientHeight || 270;
    const w = el.clientWidth || 640;
    if (h > 0) audio_motion.height = h;
    if (w > 0) audio_motion.width = w;
  });
}

function attach_spectrum_audio(video) {
  if (!audio_motion || !video || !video.src) return false;
  const url = preview_base_url(video.src);
  if (is_cross_origin_url(url)) {
    video.crossOrigin = 'use-credentials';
  } else {
    video.removeAttribute('crossorigin');
  }
  if (!video._amConnected) {
    try {
      audio_motion.connectInput(video);
      audio_motion.connectOutput();
      video._amConnected = true;
    } catch (e) {
      video._amConnected = false;
      log_preview_issue('spectrum', 'Could not connect audio analyser: ' + (e.message || e), url);
      return false;
    }
  }
  if (audio_motion.audioCtx && audio_motion.audioCtx.state === 'suspended') {
    audio_motion.audioCtx.resume();
  }
  return video._amConnected;
}

function connect_spectrum(video, forceRadio) {
  when_audiomotion(function() {
    if (!audio_motion) return;
    const el = document.getElementById('spectrum-analyzer');
    if (!el) return;
    audio_motion.stop();
    el.classList.add('active');

    function refreshLayout() {
      apply_spectrum_layout(should_use_radio_layout(forceRadio));
    }

    if (video && video.src) {
      attach_spectrum_audio(video);
      video.addEventListener('loadedmetadata', refreshLayout);
      video.addEventListener('loadeddata', refreshLayout);
      refreshLayout();
    } else if (should_use_radio_layout(forceRadio)) {
      apply_spectrum_layout(true);
    } else {
      apply_spectrum_layout(false);
    }

    audio_motion.start();
  });
}

var radio_info_timer = null;

function format_play_time(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function prettify_track_name(url) {
  const path = preview_base_url(url).split('/').pop() || '';
  const base = path.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  if (!base) return 'Unknown Track';
  return base.replace(/\b\w/g, function(c) { return c.toUpperCase(); });
}

function id3_syncsafe_size(bytes, off) {
  return ((bytes[off] & 0x7f) << 21) | ((bytes[off + 1] & 0x7f) << 14) | ((bytes[off + 2] & 0x7f) << 7) | (bytes[off + 3] & 0x7f);
}

function decode_id3_text(bytes, offset, size) {
  if (size < 2) return '';
  const enc = bytes[offset];
  const data = bytes.subarray(offset + 1, offset + size);
  let text = '';
  if (enc === 0) text = new TextDecoder('iso-8859-1').decode(data);
  else if (enc === 1) text = new TextDecoder('utf-16').decode(data);
  else if (enc === 2) text = new TextDecoder('utf-16be').decode(data);
  else text = new TextDecoder('utf-8').decode(data);
  return text.replace(/\0/g, '').trim();
}

async function read_mp3_tags(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 262144));
    if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
    const ver = bytes[3];
    let offset = 10 + id3_syncsafe_size(bytes, 6);
    const tags = {};
    while (offset + 10 < bytes.length) {
      const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      let size = ver === 4 ? id3_syncsafe_size(bytes, offset + 4)
        : (bytes[offset + 4] << 24) | (bytes[offset + 5] << 16) | (bytes[offset + 6] << 8) | bytes[offset + 7];
      offset += 10;
      if (offset + size > bytes.length) break;
      if (id === 'TIT2' || id === 'TPE1' || id === 'TALB') tags[id] = decode_id3_text(bytes, offset, size);
      offset += size;
    }
    return { title: tags.TIT2 || '', artist: tags.TPE1 || '', album: tags.TALB || '' };
  } catch (e) {
    return null;
  }
}

function channel_name_only(name) {
  return (name || '').replace(/^\d+\s+/, '');
}

async function load_radio_metadata(channelName, url) {
  const live = sessionStorage.getItem('preview_live') === '1' || is_live_preview(url, sessionStorage.getItem('preview_type'));
  const meta = {
    channel: channelName || 'Radio',
    title: prettify_track_name(url),
    subtitle: live ? 'Live broadcast' : 'Live radio'
  };
  const uuid = sessionStorage.getItem('preview_uuid');
  const clean = channel_name_only(channelName);
  try {
    const events = await get_epg_now('');
    const ev = find_epg_now_event(events, { uuid: uuid, name: clean }, channelName);
    if (ev) {
      if (ev.title) meta.title = ev.title;
      if (ev.summary || ev.subtitle || ev.description) {
        meta.subtitle = ev.summary || ev.subtitle || ev.description;
      }
    }
  } catch (e) {}
  if (url && is_seekable_preview(url)) {
    const tags = await read_mp3_tags(url);
    if (tags) {
      if (tags.title) meta.title = tags.title;
      const parts = [];
      if (tags.artist) parts.push(tags.artist);
      if (tags.album) parts.push(tags.album);
      if (parts.length) meta.subtitle = parts.join(' · ');
    }
  }
  return meta;
}

function update_radio_now_playing_time() {
  const panel = document.getElementById('radio-now-playing');
  const video = document.getElementById('live-preview');
  const timeEl = panel && panel.querySelector('.radio-time');
  if (!timeEl || !video || !video.src) return;
  if (sessionStorage.getItem('preview_live') === '1') {
    timeEl.textContent = 'Live';
    return;
  }
  const cur = format_play_time(video.currentTime);
  const dur = video.duration && isFinite(video.duration) ? format_play_time(video.duration) : '';
  timeEl.textContent = dur ? cur + ' / ' + dur : cur;
}

async function refresh_radio_now_playing() {
  const panel = document.getElementById('radio-now-playing');
  if (!panel || !panel.classList.contains('visible')) return;
  const channelName = panel._channel || sessionStorage.getItem('preview_name') || '';
  const video = panel._video || document.getElementById('live-preview');
  const url = video && video.src ? preview_base_url(video.src) : sessionStorage.getItem('preview_url') || '';
  const meta = await load_radio_metadata(channelName, url);
  const ch = panel.querySelector('.radio-channel');
  const title = panel.querySelector('.radio-title');
  const sub = panel.querySelector('.radio-subtitle');
  if (ch) ch.textContent = meta.channel;
  if (title) title.textContent = meta.title;
  if (sub) sub.textContent = meta.subtitle;
  update_radio_now_playing_time();
}

function show_radio_now_playing(channelName, video) {
  const panel = document.getElementById('radio-now-playing');
  if (!panel) return;
  panel.classList.add('visible');
  panel._channel = channelName;
  panel._video = video;
  if (video && !video._radioTimeWatch) {
    video._radioTimeWatch = true;
    video.addEventListener('timeupdate', update_radio_now_playing_time);
    video.addEventListener('loadedmetadata', update_radio_now_playing_time);
  }
  refresh_radio_now_playing();
  if (radio_info_timer) clearInterval(radio_info_timer);
  radio_info_timer = setInterval(refresh_radio_now_playing, 30000);
}

function hide_radio_now_playing() {
  const panel = document.getElementById('radio-now-playing');
  if (panel) panel.classList.remove('visible');
  if (radio_info_timer) {
    clearInterval(radio_info_timer);
    radio_info_timer = null;
  }
}

function start_preview(video, name, url, uuid, type) {
  const placeholder = document.querySelector('#video-panel .video-placeholder');
  stop_spectrum();
  if (!video) return;
  if (placeholder) placeholder.style.display = 'none';

  if (url) {
    store_preview_channel(uuid, name, url, 0, type || 'channel');
    play_preview(video, name, url, 0, uuid);
    return;
  }

  video.style.display = 'none';
  video.removeAttribute('src');
  video._amConnected = false;
  if (is_radio_channel(name, uuid)) {
    sessionStorage.setItem('preview_active', '1');
    sessionStorage.setItem('preview_uuid', uuid || '');
    sessionStorage.setItem('preview_name', name || '');
    sessionStorage.setItem('preview_type', type || 'channel');
    sessionStorage.setItem('preview_live', '1');
    connect_spectrum(null, true);
  } else {
    clear_preview_state();
    if (placeholder) {
      placeholder.style.display = 'block';
      placeholder.textContent = 'Unable to play stream';
    }
  }
}
