async function fetch_json(path) {
  if (!tvh_configured()) return null;
  try {
    const response = await fetch(api_url(path), fetch_opts());
    if (!response.ok) return null;
    return await response.json();
  }
  catch {
    return null;
  }
}

async function get_timer_by_id(id) {
  let url = "/api/dvr/entry/grid_upcoming?limit=1";
  const filter = `[{"field":"broadcast","type":"numeric","value":"${id}","comparison":"eq"}]`;
  url += `&filter=${filter}`;
  const timers = await fetch_json(url);
  if (!timers || !timers.entries || !timers.entries.length) return null;
  return timers.entries[0];
}

async function get_epg(channel, start, to) {
  var url = "/api/epg/events/grid?limit=4000";
  if (to > 0) {
    const filter = `[{"field":"stop","type":"numeric","value":"${start}","comparison":"gt"},{"field":"start","type":"numeric","value":"${to}","comparison":"lt"}]`;
    url += `&filter=${filter}`;
  }
  if (channel) {
    const prog = encodeURIComponent(channel);
    url += `&channel=${prog}`;
  }
  const epg = await fetch_json(url);
  if (!epg || !epg.entries) return [];
  return epg.entries;
}

function epg_text(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object') {
    if (typeof value.eng === 'string' && value.eng) return value.eng.trim();
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i++) {
      if (typeof value[keys[i]] === 'string' && value[keys[i]]) return value[keys[i]].trim();
    }
  }
  return '';
}

function epg_title_text(event) {
  if (!event) return '';
  return epg_text(event.title) || epg_text(event.disp_title) || '';
}

function epg_clean_blurb(text, title) {
  if (!text) return '';
  text = text.replace(/\s+/g, ' ').trim();
  var t = (title || '').replace(/\s+/g, ' ').trim();
  if (t && text.toLowerCase().indexOf(t.toLowerCase()) === 0) {
    var rest = text.slice(t.length).replace(/^[\s:.\-–—]+/, '').trim();
    if (rest) text = rest;
    else return '';
  }
  if (t && text.toLowerCase() === t.toLowerCase()) return '';
  var cut = text.indexOf(': ');
  if (cut > 0 && cut < 40) {
    var after = text.slice(cut + 2).trim();
    if (after.indexOf(' ') !== -1 && after.length > 12) text = after;
  }
  return text;
}

function epg_blurb(event) {
  if (!event) return '';
  var title = epg_title_text(event);
  // Compare the fields after the repeated show name is removed.
  // Freeview's synopsis is usually summary; description is the long
  // version when the channel sends one. A longer field that is only
  // "Abadas" or "Remi Burgz" must not replace the real sentence.
  var fields = [event.summary, event.description, event.subtitle];
  var sentence = '';
  var any = '';
  for (var i = 0; i < fields.length; i++) {
    var text = epg_clean_blurb(epg_text(fields[i]), title);
    if (!text) continue;
    if (text.length > any.length) any = text;
    if (text.indexOf(' ') !== -1 && text.length > 12 && text.length > sentence.length) sentence = text;
  }
  return sentence || any;
}

function epg_event_is_now(event, now) {
  if (!event) return false;
  var start = Number(event.start);
  var stop = Number(event.stop);
  if (!isFinite(start) || !isFinite(stop) || stop <= start) return false;
  return start <= now && stop > now;
}

function epg_norm_name(value) {
  return String(value || '').toLowerCase()
    .replace(/\b(hd|sd|uk|england|wales|scotland)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

async function get_epg_now(channel) {
  var channelParam = '';
  if (channel) channelParam = '&channel=' + encodeURIComponent(channel);
  var epg = await fetch_json('/api/epg/events/grid?mode=now&limit=2000' + channelParam);
  var entries = epg && epg.entries ? epg.entries : [];
  if (entries.length) return entries;

  var now = Math.floor(Date.now() / 1000);
  var filter = '[{"field":"stop","type":"numeric","value":"' + now + '","comparison":"gt"},{"field":"start","type":"numeric","value":"' + now + '","comparison":"lte"}]';
  epg = await fetch_json('/api/epg/events/grid?limit=2000&filter=' + filter + channelParam);
  return epg && epg.entries ? epg.entries : [];
}

function find_epg_now_event(events, channel, displayName) {
  if (!events || !events.length || !channel) return null;
  var now = Date.now() / 1000;
  var clean = channel_name_only(displayName || channel.name || '');
  var uuid = channel.uuid ? String(channel.uuid).toLowerCase() : '';
  var number = channel.number != null && channel.number !== '' ? String(channel.number) : '';
  var want = {};
  [channel.name, clean, displayName].forEach(function(n) {
    var k = epg_norm_name(n);
    if (k) want[k] = 1;
  });
  var best = null;
  events.forEach(function(e) {
    var id = String(e.channelUuid || e.channelUUID || e.channel_uuid || '').toLowerCase();
    var ename = epg_text(e.channelName) || epg_text(e.channelname) || (typeof e.channel === 'string' ? e.channel : '');
    var key = epg_norm_name(ename);
    var enumber = e.channelNumber != null && e.channelNumber !== '' ? String(e.channelNumber) : '';
    var matches = (uuid && id && id === uuid) ||
      (key && want[key]) ||
      (number && enumber && number === enumber);
    if (!matches) return;
    if (e.start != null && e.stop != null && !epg_event_is_now(e, now)) return;
    if (!best || e.start > best.start) best = e;
  });
  return best;
}

async function search_epg(channel, needle) {
  const reg = encodeURIComponent(escapeRegExp(needle));
  let url = `/api/epg/events/grid?limit=9999&title=${reg}`;
  if (channel != "") {
    url += `&channel=${encodeURIComponent(channel)}`;
  }
  const epg = await fetch_json(url);
  if (!epg || !epg.entries) return [];
  return epg.entries;
}

async function get_timers() {
  const timers = await fetch_json("/api/dvr/entry/grid_upcoming?sort=start");
  if (!timers || !timers.entries) return [];
  return timers.entries;
}

async function get_profiles() {
  const profiles = await fetch_json("/api/dvr/config/grid");
  if (!profiles || !profiles.entries) return [];
  return profiles.entries;
}

async function get_channeltags() {
  const tags = await fetch_json("/api/channeltag/list");
  let ret = {};
  if (!tags || !tags.entries) return ret;
  tags.entries.forEach(function(tag) {
    ret[tag.val] = tag.key;
  });
  return ret;
}

async function get_links() {
  const json = await fetch_json("/api/dvr/autorec/grid");
  if (!json || !json.entries) return [];
  const links = json.entries;
  links.sort(function(a, b) {
    return sort_title(a.title, b.title);
  });
  return links;
}

async function get_recordings(sort) {
  const json = await fetch_json("/api/dvr/entry/grid?limit=9999");
  let recordings = [];
  if (json && json.entries) recordings = json.entries;
  switch(sort) {
    case "0":
      recordings.sort(function(a, b) {
	return (a.start - b.start);
      });
      break;
    case "1":
      recordings.sort(function(a, b) {
	return (b.start - a.start);
      });
      break;
    case "2":
      recordings.sort(function(a, b) {
	var ret = sort_title(a.disp_title, b.disp_title);
	if (ret == 0) return (a.start - b.start);
	return ret;
      });
  }
  return recordings;
}

var _channels_mem = null;
var _channels_at = 0;
var _channel_refreshing = false;
var _channel_extras_started = false;

function read_channel_cache() {
  if (_channels_mem && _channels_mem.length) return _channels_mem;
  try {
    var raw = sessionStorage.getItem('tvh_channels_v1');
    if (!raw) return null;
    var list = JSON.parse(raw);
    var at = parseInt(sessionStorage.getItem('tvh_channels_at') || '0', 10);
    if (list && list.length) {
      _channels_mem = list;
      _channels_at = at || Date.now();
      return list;
    }
  } catch (e) {}
  return null;
}

function write_channel_cache(list) {
  _channels_mem = list;
  _channels_at = Date.now();
  try {
    sessionStorage.setItem('tvh_channels_v1', JSON.stringify(list));
    sessionStorage.setItem('tvh_channels_at', String(_channels_at));
  } catch (e) {}
}

function sort_channel_list(channels, sort) {
  var out = channels.slice();
  if (sort == 0) out.sort(strcasecmp);
  else out.sort(function(a, b) {
    var ret = a.number - b.number;
    if (ret == 0) return strcasecmp(a, b);
    return ret;
  });
  return out;
}

function schedule_channel_extras() {
  if (_channel_extras_started) return;
  try { if (sessionStorage.getItem('tvh_extras_done') === '1') return; } catch (e) {}
  _channel_extras_started = true;
  setTimeout(function() {
    Promise.resolve()
      .then(sync_channel_tag_settings)
      .then(load_radio_tag_ids)
      .then(ensure_radio_channels)
      .then(function(created) {
        if (created) return fetch_json('/api/channel/grid?limit=9999').then(function(json) {
          if (json && json.entries && json.entries.length) {
            write_channel_cache(json.entries);
            cache_channels(json.entries);
          }
        });
      })
      .then(ensure_stream_profile)
      .then(ensure_recording_profile)
      .then(function() {
        try { sessionStorage.setItem('tvh_extras_done', '1'); } catch (e) {}
      })
      .catch(function() {});
  }, 2000);
}

function refresh_channels_background() {
  if (_channel_refreshing) return;
  if (_channels_at && Date.now() - _channels_at < 30000) return;
  _channel_refreshing = true;
  fetch_json('/api/channel/grid?limit=9999').then(function(json) {
    _channel_refreshing = false;
    if (json && json.entries && json.entries.length) {
      write_channel_cache(json.entries);
      cache_channels(json.entries);
    }
  }).catch(function() { _channel_refreshing = false; });
}

async function get_channels(sort) {
  var cached = read_channel_cache();
  if (cached) {
    cache_channels(cached);
    schedule_channel_extras();
    refresh_channels_background();
    return sort_channel_list(cached, sort);
  }
  var json = await fetch_json('/api/channel/grid?limit=9999');
  if (json) clear_tvh_error();
  var channels = (json && json.entries) ? json.entries : [];
  cache_channels(channels);
  if (channels.length) write_channel_cache(channels);
  schedule_channel_extras();
  return sort_channel_list(channels, sort);
}

function sort_title(x, y) {
  if (!x || !y) return 0;
  if (x.startsWith('New:')) {
    if (x[4] == ' ') x = x.substring(5);
    else x = x.substring(4);
  }
  if (y.startsWith('New:')) {
    if (y[4] == ' ') y = y.substring(5); 
    else y = y.substring(4); 
  }
  if (x.endsWith('...')) {
    x = x.substring(0, x.length - 3);
  }
  if (y.endsWith('...')) {
    y = y.substring(0, y.length - 3);
  }
  let n = Math.min(x.length, y.length);
  return strncmp(x, y, n);
}

function strcasecmp(a, b) {
  let s1 = (a.name + '').toLowerCase();
  let s2 = (b.name + '').toLowerCase();
  if (s1 > s2) return 1;
  else if (s1 === s2) return 0;
  return -1;
}

function strncmp(str1, str2, n) {
  str1 = str1.substring(0, n);
  str2 = str2.substring(0, n);
  return ( ( str1 == str2 ) ? 0 : (( str1 > str2 ) ? 1 : -1 ));
}

function click_tag(prefix, tagID) {
  var chk = document.getElementById(tagID).checked ? 1 : -1;
  sessionStorage.setItem(prefix + tagID, chk);
  location.reload();
}

function build_media_filter(pagePrefix, tags) {
  return { All: 1 };
}

function build_tag_checkboxes(pagePrefix) {
  return '';
}

function intersect(tags, media) {
  if (!tags || !tags.length) return 1;
  if (media.All) return 1;
  for (var t in tags) {
    if (media[tags[t]]) return 1;
  }
  return 0;
}

function channel_visible(c, media) {
  if (!media || media.All) return true;
  if (!Object.keys(media).length) return true;
  return intersect(c.tags, media) > 0;
}

// From https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions
function escapeRegExp(string) {
  return string.replace(/[.*+\-?^${}()|[\]\\]/g, '\\$&'); // $& means the whole matched string
}

// https://stackoverflow.com/questions/1787322/what-is-the-htmlspecialchars-equivalent-in-javascript
function htmlspecialchars(string) {
  if (string === undefined) return "";
  return string.replace(/([&<>"']|\n)/g, function(m) { return specialchars[m]; });
};

// A collection of special characters and their entities.
var specialchars = {
  '&': '&amp;' ,
  '<': '&lt;' ,
  '>': '&gt;' ,
  '"': '&quot;' ,
  "'": '&apos;' ,
 '\n': ' '
};
