var channel_info_cache = {};
var radio_tag_ids = [];
var radio_service_ids = {};
// DVB service types for radio: 0x02 digital radio, 0x07 FM radio, 0x0A advanced codec radio
var RADIO_SERVICE_TYPES = [0x02, 0x07, 0x0A];

function cache_channels(list) {
  if (!list) return;
  list.forEach(function(ch) {
    channel_info_cache[ch.uuid] = ch;
  });
}

async function load_radio_tag_ids() {
  const [tags, services] = await Promise.all([
    fetch_json('/api/channeltag/list'),
    fetch_json('/api/mpegts/service/grid?limit=9999')
  ]);
  if (services && services.entries) {
    radio_service_ids = {};
    services.entries.forEach(function(s) {
      if (RADIO_SERVICE_TYPES.indexOf(Number(s.dvb_servicetype)) >= 0) radio_service_ids[s.uuid] = true;
    });
  }
  if (!tags || !tags.entries) return;
  radio_tag_ids = tags.entries.filter(function(tag) {
    return /\bradio\b/i.test(tag.val || '');
  }).map(function(tag) {
    return tag.key;
  });
}

function channel_is_radio(ch) {
  if (!ch) return false;
  if (ch.services && ch.services.some(function(s) { return radio_service_ids[s]; })) return true;
  if (/\bradio\b|\bfm\b|\bdab\b/i.test(ch.name || '')) return true;
  if (ch.tags && radio_tag_ids.length) {
    for (let i = 0; i < ch.tags.length; i++) {
      if (radio_tag_ids.indexOf(ch.tags[i]) >= 0) return true;
    }
  }
  return false;
}

function is_radio_channel(name, uuid) {
  if (uuid && channel_info_cache[uuid]) return channel_is_radio(channel_info_cache[uuid]);
  return /\bradio\b|\bfm\b|\bdab\b|bbc sounds/i.test(name || '');
}

function service_is_mapped(s) {
  if (!s) return false;
  if (s.mapped) return true;
  var ch = s.channel;
  if (!ch) return false;
  if (Array.isArray(ch)) return ch.length > 0;
  if (typeof ch === 'string') return ch.length > 0;
  return true;
}

async function create_radio_channel(conf) {
  var saved = '';
  try { saved = sessionStorage.getItem('radio_create_api') || ''; } catch (e) {}
  if (saved === 'none') return false;
  var confBody = 'conf=' + encodeURIComponent(JSON.stringify(conf));
  var paths = saved ? [saved] : ['/api/channel/create', '/api/idnode/create'];
  for (var i = 0; i < paths.length; i++) {
    var path = paths[i];
    var body = path.indexOf('idnode') === -1 ? confBody : ('class=channel&' + confBody);
    try {
      var response = await fetch(api_url(path), Object.assign({
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body
      }, fetch_opts()));
      if (response.ok) {
        try { sessionStorage.setItem('radio_create_api', path); } catch (e) {}
        return true;
      }
    } catch (e) {}
  }
  try { sessionStorage.setItem('radio_create_api', 'none'); } catch (e) {}
  return false;
}

async function ensure_radio_channels() {
  var saved = '';
  try { saved = sessionStorage.getItem('radio_create_api') || ''; } catch (e) {}
  if (saved === 'none') return 0;
  const json = await fetch_json('/api/mpegts/service/grid?limit=9999');
  if (!json || !json.entries) return 0;
  const unmapped = json.entries.filter(function(s) {
    if (s.enabled === false) return false;
    if (RADIO_SERVICE_TYPES.indexOf(Number(s.dvb_servicetype)) < 0) return false;
    if (s.encrypted) return false;
    return !service_is_mapped(s);
  });
  var created = 0;
  for (var i = 0; i < unmapped.length; i++) {
    var s = unmapped[i];
    var conf = { enabled: true, name: s.svcname || s.name || 'Radio', services: [s.uuid] };
    if (radio_tag_ids.length) conf.tags = [radio_tag_ids[0]];
    if (await create_radio_channel(conf)) created++;
    else break;
  }
  return created;
}

function should_use_radio_layout(forceRadio) {
  if (forceRadio === true) return true;
  if (forceRadio === false) return false;
  const uuid = sessionStorage.getItem('preview_uuid');
  const name = sessionStorage.getItem('preview_name') || '';
  return is_radio_channel(name, uuid);
}

var DEFAULT_STREAM_PROFILES = [
  { val: 'webtv-h264-aac-mp4', key: '' },
  { val: 'webtv-h264-aac-matroska', key: '' },
  { val: 'webtv-h264-vorbis-mp4', key: '' },
  { val: 'matroska', key: '' },
  { val: 'audio', key: '' },
  { val: 'pass', key: '' }
];

var cached_stream_profile_vals = null;

var BROWSER_STREAM_PROFILES = [
  'webtv-h264-aac-matroska',
  'webtv-h264-vorbis-matroska',
  'matroska',
  'webtv-h264-aac-mp4',
  'webtv-h264-vorbis-mp4',
  'audio'
];

var preview_generation = 0;

function is_heavy_or_unsafe_browser_profile(p) {
  if (!p) return false;
  var lower = String(p).toLowerCase();
  if (/vp8|webm/.test(lower)) return true;
  if (lower === 'pass' || /mpegts|^ts$/.test(lower)) return true;
  return false;
}

function browser_can_use_stream_profile(p) {
  if (!p || p === 'audio') return true;
  var lower = String(p).toLowerCase();
  if (lower.indexOf('matroska') !== -1 || lower === 'matroska') {
    return browser_supports_h264_matroska() || browser_supports_h264_mp4();
  }
  if (lower.indexOf('mp4') !== -1) return browser_supports_h264_mp4();
  return !is_heavy_or_unsafe_browser_profile(p);
}

function best_browser_stream_profile_hint() {
  const available = cached_stream_profile_vals || [];
  for (let i = 0; i < BROWSER_STREAM_PROFILES.length; i++) {
    var hint = BROWSER_STREAM_PROFILES[i];
    if (available.indexOf(hint) !== -1 && browser_can_use_stream_profile(hint)) return hint;
  }
  for (let j = 0; j < available.length; j++) {
    if (!is_heavy_or_unsafe_browser_profile(available[j])) return available[j];
  }
  return 'webtv-h264-vorbis-mp4';
}

function pick_stream_profile(name, uuid) {
  const available = cached_stream_profile_vals || [];
  function has(p) {
    return p && available.indexOf(p) !== -1;
  }
  if (cookies.SUUID && has(cookies.SUUID)) return cookies.SUUID;
  if (is_radio_channel(name, uuid) && has('audio')) return 'audio';
  for (let i = 0; i < BROWSER_STREAM_PROFILES.length; i++) {
    var cand = BROWSER_STREAM_PROFILES[i];
    if (has(cand) && browser_can_use_stream_profile(cand)) return cand;
  }
  for (let j = 0; j < available.length; j++) {
    if (!is_heavy_or_unsafe_browser_profile(available[j])) return available[j];
  }
  return '';
}

function pick_vlc_stream_profile(name, uuid) {
  const available = cached_stream_profile_vals || [];
  function has(p) {
    return p && available.indexOf(p) !== -1;
  }
  if (has('pass')) return 'pass';
  if (is_radio_channel(name, uuid) && has('audio')) return 'audio';
  if (has('matroska')) return 'matroska';
  if (cookies.SUUID && has(cookies.SUUID)) {
    var s = cookies.SUUID;
    if (s === 'audio' || s === 'pass' || s === 'matroska') return s;
  }
  if (has('webtv-h264-aac-matroska')) return 'webtv-h264-aac-matroska';
  if (has('webtv-h264-vorbis-matroska')) return 'webtv-h264-vorbis-matroska';
  for (let j = 0; j < available.length; j++) {
    if (!/^webtv-vp8|vp8|webm/i.test(available[j])) return available[j];
  }
  return '';
}

function vlc_plugin_detected() {
  try {
    if (navigator.mimeTypes && navigator.mimeTypes[VLC_PLUGIN_MIME] && navigator.mimeTypes[VLC_PLUGIN_MIME].enabledPlugin) {
      return true;
    }
    if (navigator.plugins) {
      for (let i = 0; i < navigator.plugins.length; i++) {
        const plug = navigator.plugins[i];
        if (!plug) continue;
        for (let j = 0; j < plug.length; j++) {
          if (plug[j].type === VLC_PLUGIN_MIME) return true;
        }
      }
    }
  } catch (e) {}
  return false;
}

function preview_player_mode() {
  const pref = cookies.PREVIEW_PLAYER || 'external';
  if (pref === 'html5') return 'html5';
  if (pref === 'vlc') return 'vlc';
  if (pref === 'auto') return vlc_plugin_detected() ? 'vlc' : 'html5';
  return 'external';
}
async function get_stream_profiles() {
  const profiles = await fetch_json('/api/profile/list');
  if (profiles && profiles.entries && profiles.entries.length) {
    cached_stream_profile_vals = profiles.entries.map(function(p) { return p.val; });
    return profiles.entries;
  }
  cached_stream_profile_vals = DEFAULT_STREAM_PROFILES.map(function(p) { return p.val; });
  return DEFAULT_STREAM_PROFILES.slice();
}

async function ensure_recording_profile() {
  if (cookies.UUID && cookies.UUID !== 'None') return;
  const profiles = await fetch_json('/api/dvr/config/grid');
  if (!profiles || !profiles.entries || !profiles.entries.length) return;
  const enabled = profiles.entries.find(function(p) { return p.enabled !== false; });
  cookies.UUID = enabled ? enabled.uuid : profiles.entries[0].uuid;
}

async function sync_channel_tag_settings() {
  const tags = await fetch_json('/api/channeltag/list');
  if (!tags || !tags.entries) return;
  const updates = {};
  tags.entries.forEach(function(tag) {
    const key = 'Tag_' + tag.val;
    if (!(key in cookies)) updates[key] = tag.val;
  });
  if (Object.keys(updates).length) save_settings(updates);
}

async function ensure_stream_profile() {
  const profiles = await get_stream_profiles();
  if (!profiles.length) return;
  if (cookies.SUUID && cached_stream_profile_vals && cached_stream_profile_vals.indexOf(cookies.SUUID) === -1) {
    cookies.SUUID = '';
  }
  if (cookies.SUUID && is_heavy_or_unsafe_browser_profile(cookies.SUUID)) {
    cookies.SUUID = '';
    save_settings({ SUUID: '' });
  }
  if (cookies.SUUID) return;
  const picked = best_browser_stream_profile_hint();
  if (cached_stream_profile_vals.indexOf(picked) !== -1) {
    cookies.SUUID = picked;
    return;
  }
  const safe = cached_stream_profile_vals.find(function(p) {
    return !is_heavy_or_unsafe_browser_profile(p);
  });
  cookies.SUUID = safe || cached_stream_profile_vals[0] || '';
}
