const COOKIE_DEFAULTS = {
  "selected_channels": [],
  "SORT": "1", "CSORT": "0", "TIMESPAN": "2", "EPGSTART": "0", "THEME": "0", "UUID": "None",
  "SUUID": "", "CLASHDET": "0", "TVH_URL": "", "REFR": "", "HOME": "now", "PREVIEW_PLAYER": "external",
  "VLC_HELPER": "1", "VLC_HELPER_PORT": "8765", "VLC_FULLSCREEN": "1", "VLC_STOP_ON_MENU": "0",
  "SCREEN": "ext"
};

var WHATSON_TITLE_MAX_CHARS = 20;

function escape_html_text(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function restore_onboard_full_text(el) {
  if (!el) return '';
  var full = el.getAttribute('data-full');
  if (full == null) {
    full = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    el.setAttribute('data-full', full);
    if (full) el.setAttribute('title', full);
  }
  el.textContent = full;
  return full;
}

function measure_onboard_text(text, refEl) {
  var m = document.getElementById('tvh-text-measure');
  if (!m) {
    m = document.createElement('span');
    m.id = 'tvh-text-measure';
    m.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;pointer-events:none;';
    document.body.appendChild(m);
  }
  if (refEl) {
    var cs = getComputedStyle(refEl);
    m.style.fontFamily = cs.fontFamily;
    m.style.fontSize = cs.fontSize;
    m.style.letterSpacing = cs.letterSpacing;
  }
  m.textContent = text || '';
  return m.offsetWidth;
}

function clip_onboard_text(el, maxChars) {
  if (!el) return;
  var full = restore_onboard_full_text(el);
  if (!full) return;
  var max = Math.max(0, maxChars || 0);
  if (full.length <= max) {
    el.textContent = full;
    return;
  }
  el.textContent = full.slice(0, max) + '..';
}

function set_rec_col_width(table, cls, px, lock) {
  table.querySelectorAll('td.' + cls).forEach(function(td) {
    td.style.setProperty('width', px + 'px', 'important');
    td.style.setProperty('min-width', px + 'px', 'important');
    if (lock) td.style.setProperty('max-width', px + 'px', 'important');
    else td.style.removeProperty('max-width');
  });
}

function clip_onboard_recording_rows() {
  if (!is_onboard_screen()) return;
  var table = document.getElementById('list');
  if (!table) return;
  var rows = table.querySelectorAll('tr.row_alt, tr.row_inprogress, tr.row_error');
  if (!rows.length) return;

  rows.forEach(function(row) {
    restore_onboard_full_text(row.querySelector('.col_channel .channel_name'));
    restore_onboard_full_text(row.querySelector('.col_name .epg_title'));
  });

  var ref = rows[0].querySelector('.col_name .epg_title') || rows[0];
  var pad = 8;
  var gap = 16;
  var dateW = measure_onboard_text('00/00/00', ref) + pad + gap;
  var chanW = 0;
  rows.forEach(function(row) {
    var d = row.querySelector('.col_date');
    var c = row.querySelector('.col_channel .channel_name');
    if (d) dateW = Math.max(dateW, d.scrollWidth + pad + gap);
    if (c) chanW = Math.max(chanW, measure_onboard_text(c.getAttribute('data-full') || c.textContent, c) + pad + gap);
  });
  var headChan = table.querySelector('tr.heading .col_channel');
  if (headChan) chanW = Math.max(chanW, measure_onboard_text(headChan.textContent, ref) + pad + gap);

  var timeCell = rows[0].querySelector('.col_time');
  var timeW = timeCell ? timeCell.offsetWidth : 72;
  var actionW = 24;
  var minNameW = measure_onboard_text('MMMMMMMMM..', ref) + pad;
  var tableW = table.clientWidth;
  var nameW = tableW - dateW - timeW - chanW - actionW;
  if (nameW < minNameW) {
    var squeeze = minNameW - nameW;
    var extra = Math.max(0, gap - 8);
    var fromGap = Math.min(squeeze, extra * 2);
    dateW -= fromGap / 2;
    chanW -= fromGap / 2;
    nameW = tableW - dateW - timeW - chanW - actionW;
  }
  if (nameW < minNameW) nameW = minNameW;

  set_rec_col_width(table, 'col_date', dateW, true);
  set_rec_col_width(table, 'col_channel', chanW, true);
  set_rec_col_width(table, 'col_name', nameW, false);
  set_rec_col_width(table, 'col_action', actionW, true);
  table.querySelectorAll('td.col_name').forEach(function(td) {
    td.style.setProperty('min-width', minNameW + 'px', 'important');
  });

  rows.forEach(function(row) {
    clip_onboard_text(row.querySelector('.col_name .epg_title'), 9);
  });
}

function whatson_epg_title_html(title) {
  if (!title) return '<div class="epg_title"></div>';
  var raw = String(title);
  var esc = escape_html_text(raw);
  if (raw.length <= WHATSON_TITLE_MAX_CHARS) {
    return '<div class="epg_title">' + esc + '</div>';
  }
  return '<div class="epg_title" title="' + esc + '">' + esc.slice(0, WHATSON_TITLE_MAX_CHARS) + '…</div>';
}

var VLC_PLUGIN_MIME = 'application/x-vlc-plugin';

function get_cookies() {
  const n = "TVHadmin";
  let ret;
  if (ret = localStorage.getItem(n)) {
    return Object.assign({}, COOKIE_DEFAULTS, JSON.parse(decodeURIComponent(ret)));
  }
  try {
    var b = document.cookie.match('(^|;)\\s*' + n + '\\s*=\\s*([^;]+)');
    var c = b ? b.pop() : '';
    localStorage.setItem(n, c);
    return Object.assign({}, COOKIE_DEFAULTS, JSON.parse(decodeURIComponent(c)));
  }
  catch {
    return Object.assign({}, COOKIE_DEFAULTS);
  }
}

function save_settings(formData) {
  const merged = Object.assign({}, COOKIE_DEFAULTS, cookies, formData);
  localStorage.setItem('TVHadmin', encodeURIComponent(JSON.stringify(merged)));
  Object.assign(cookies, merged);
}

var cookies = get_cookies();
var link = document.createElement('link');
link.rel = 'stylesheet';
link.type = 'text/css';
function show_body() {
  document.body.style.display = 'block';
}
link.onload = show_body;
link.onerror = show_body;
setTimeout(show_body, 100);
if (cookies.THEME == 1) link.href = 'style.dark.css';
else if (cookies.THEME == 2) link.href = 'style.blue.css';
else link.href = 'style.css';
document.head.appendChild(link);
function is_onboard_screen() {
  if (cookies.SCREEN === 'onboard') return true;
  return cookies.SCREEN === 'auto' && Math.max(screen.width, screen.height) <= 640;
}

if (is_onboard_screen()) {
  document.documentElement.classList.add('screen-onboard');
  var pageName = (location.pathname.split('/').pop() || 'TVHadmin.html').replace(/^_prev_/, '').replace(/\.html?$/i, '');
  document.documentElement.classList.add('page-' + pageName.toLowerCase());
  var onboardLink = document.createElement('link');
  onboardLink.rel = 'stylesheet';
  onboardLink.type = 'text/css';
  onboardLink.href = 'onboard.css';
  document.head.appendChild(onboardLink);
  WHATSON_TITLE_MAX_CHARS = 22;
  document.addEventListener('DOMContentLoaded', init_onboard_extras);
}

function init_onboard_extras() {
  var root = document.documentElement;
  var idleTimer = null;
  var wake = function() {
    root.classList.remove('cursor-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function() { root.classList.add('cursor-idle'); }, 3000);
  };
  document.addEventListener('mousemove', wake);
  document.addEventListener('mousedown', wake);
  document.addEventListener('keydown', function() { root.classList.add('cursor-idle'); });
  wake();
}


(function() {
  var page = (location.pathname.split('/').pop() || 'tvhadmin.html').toLowerCase();
  if (page === 'tvhadmin.html' || page === '') return;
  var files = ['js/api.js', 'js/channels.js', 'js/nav.js', 'js/watch.js'];
  var needsData = {
    'now.html': 1, 'timeline.html': 1, 'channels.html': 1, 'favourites.html': 1,
    'search.html': 1, 'recordings.html': 1, 'timers.html': 1, 'config.html': 1,
    'links.html': 1
  };
  var needsRecord = {
    'channels.html': 1, 'favourites.html': 1, 'search.html': 1,
    'links.html': 1, 'timers.html': 1, 'recordings.html': 1
  };
  if ((cookies.PREVIEW_PLAYER || 'external') !== 'external') files.splice(2, 0, 'js/screen.js');
  if (needsData[page]) files.push('js/data.js');
  if (needsRecord[page]) files.push('js/record.js');
  var html = '';
  for (var i = 0; i < files.length; i++) {
    html += '<script src="' + files[i] + '"></' + 'script>';
  }
  document.write(html);
})();
