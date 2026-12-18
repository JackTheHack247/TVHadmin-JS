function init_navigation() {
  var mytop = document.getElementById('mobmenu');
  if (mytop) {
    mytop.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (external_tv_uses_sidebar_menu()) enter_external_tv_menu_mode();
      else open_menu_overlay();
    });
  }
  const items = [
    { title: "Whats On Now", link: "now.html", icon: "" },
    { title: "TimeLine", link: "timeline.html", icon: "<span class='nav-icon'><span class='tl-bar b1'></span><span class='tl-bar b2'></span><span class='tl-bar b3'></span><span class='tl-bar b4'></span></span>" },
    { title: "Record", link: "recordings.html", icon: "<span class='nav-icon' title='Recordings'>&#128249;</span>" },
    { title: "Config", link: "config.html", icon: "<span class='nav-icon' title='Configuration'>&#9881;</span>" }
  ];
  const page = location.pathname.split('/').pop() || 'TVHadmin.html';
  let menu = document.getElementsByClassName("nav_bar");
  if (!menu[0]) return;
  for (let i = 0; i < items.length; i++) {
    let div = document.createElement("div");
    div.className = "navi";
    if (page === items[i].link) div.className += " active";
    div.innerHTML = `<a href="${items[i].link}"><span>${items[i].title}</span>${items[i].icon}</a>`;
    menu[0].appendChild(div);
  }
  const nav = document.getElementById('navigation');
  if (nav && !nav.querySelector('.nav_keybinds')) {
    const short = is_onboard_screen();
    const keybinds = [
      ['↑ ↓', short ? 'Nav' : 'Navigate'],
      ['←', short ? 'Side' : 'Sidebar'],
      ['→', short ? 'List' : 'Channel list'],
      [short ? 'Ent' : 'Enter', 'Play']
    ];
    if (preview_player_mode() === 'external') {
      keybinds.push(['Esc', short ? 'Close' : 'Close VLC']);
    }
    const kbEl = document.createElement('div');
    kbEl.className = 'nav_keybinds';
    kbEl.innerHTML = '<div class="nav_keybinds-title">Keys</div>' +
      keybinds.map(function(row) {
        return '<div class="nav_keybind"><span class="nav_key">' + row[0] +
          '</span><span class="nav_keybind-label">' + row[1] + '</span></div>';
      }).join('');
    nav.appendChild(kbEl);
  }
  if (nav) {
    nav.addEventListener('click', function(e) {
      const link = e.target.closest('a');
      if (link && link.getAttribute('href') && link.getAttribute('href') !== '#') {
        if (is_menu_overlay_open()) close_menu_overlay();
        save_preview_position();
      }
    });
  }
  init_menu_keyboard();
}

var nav_items = [];
var menu_focus = false;
var menu_index = 0;
var on_content_focus = null;
var content_nav = null;

function begin_field_edit(field) {
  if (!field) return;
  field_edit_gen++;
  field.classList.add('kb-field-edit');
  if (content_nav) content_nav.fieldEdit = field;
  if (field.tagName === 'SELECT') {
    field.tabIndex = 0;
    field.dataset.kbSize = String(field.size || 0);
    const n = field.options.length;
    field.size = n < 2 ? 2 : Math.min(n, 8);
  }
  field.focus();
}

function end_field_edit(field) {
  if (!field) field = content_nav && content_nav.fieldEdit;
  if (!field) return;
  const doneGen = field_edit_gen;
  field.classList.remove('kb-field-edit');
  if (content_nav && content_nav.fieldEdit === field) content_nav.fieldEdit = null;
  if (field.tagName === 'SELECT') {
    field.size = parseInt(field.dataset.kbSize, 10) || 0;
    delete field.dataset.kbSize;
    field.tabIndex = -1;
    if (field.blur) field.blur();
  }
  release_field_focus(field);
  apply_content_row_style();
  setTimeout(function() {
    if (doneGen !== field_edit_gen) return;
    if (field && document.activeElement === field) release_field_focus(field);
    apply_content_row_style();
  }, 0);
}

function is_field_editing(field) {
  return !!(field && field.classList && field.classList.contains('kb-field-edit'));
}

function field_blocks_navigation(target) {
  if (!target || !target.matches) return false;
  if (target.id === 'kb-focus-sink') return false;
  if (target.matches('input, textarea, button')) return true;
  if (target.matches('select') && is_field_editing(target)) return true;
  return false;
}

function focus_content_row(row) {
  if (!row) return;
  if (!row.hasAttribute('tabindex')) row.setAttribute('tabindex', '-1');
  row.focus({ preventScroll: true });
}

var kb_focus_sink = null;
var field_edit_gen = 0;

function get_kb_focus_sink() {
  if (!kb_focus_sink) {
    kb_focus_sink = document.createElement('div');
    kb_focus_sink.id = 'kb-focus-sink';
    kb_focus_sink.setAttribute('tabindex', '-1');
    kb_focus_sink.setAttribute('aria-hidden', 'true');
    kb_focus_sink.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;overflow:hidden;';
    document.body.appendChild(kb_focus_sink);
  }
  return kb_focus_sink;
}

function release_field_focus(field) {
  if (field && field.blur) field.blur();
  get_kb_focus_sink().focus({ preventScroll: true });
}

function content_has_top_focus() {
  if (!content_nav || !content_nav.hasTopBar()) return false;
  return !!(content_nav.topBarFocus || content_nav.topBar);
}

function init_content_keyboard(cfg) {
  content_nav = {
    getItems: cfg.getItems,
    topBar: cfg.topBar || null,
    topBarFocus: cfg.topBarFocus || null,
    hasTopBar: cfg.hasTopBar || function() { return !!cfg.topBar; },
    onActivate: cfg.onActivate || null,
    onDelete: cfg.onDelete || null,
    onTopBarLeft: cfg.onTopBarLeft || null,
    onTopBarRight: cfg.onTopBarRight || null,
    onFocusChange: cfg.onFocusChange || null,
    autoSubFocus: cfg.autoSubFocus || null,
    subFocus: false,
    index: cfg.start || 0
  };

  on_content_focus = function() {
    set_content_focus(content_nav.index);
  };

  if (sessionStorage.getItem('menu_focus') !== '1') {
    set_content_focus(content_nav.index);
  }
}

function clear_top_bar_focus() {
  if (!content_nav) return;
  if (content_nav.topBar) content_nav.topBar.classList.remove('content-selected');
  if (content_nav.topBarFocus) content_nav.topBarFocus.classList.remove('content-selected');
}

function set_top_bar_focus(active) {
  clear_top_bar_focus();
  if (!active || !content_nav) return;
  const el = content_nav.topBarFocus || content_nav.topBar;
  if (el) el.classList.add('content-selected');
}

function content_rows() {
  if (!content_nav) return [];
  var rows = content_nav._rows;
  if (rows && rows.length && rows[0] && rows[0].isConnected !== false) return rows;
  content_nav._rows = content_nav.getItems();
  return content_nav._rows;
}

function refresh_content_rows() {
  if (!content_nav) return [];
  content_nav._rows = content_nav.getItems();
  return content_nav._rows;
}

function paint_content_row(row) {
  var prev = content_nav && content_nav._painted;
  if (prev && prev !== row) prev.classList.remove('content-selected', 'content-delete-focus');
  if (content_nav) content_nav._painted = row || null;
  if (!row) return;
  if (content_nav.subFocus) {
    row.classList.add('content-delete-focus');
    row.classList.remove('content-selected');
  } else {
    row.classList.add('content-selected');
    row.classList.remove('content-delete-focus');
  }
}

function apply_content_row_style() {
  if (!content_nav) return;
  const menu_active = menu_focus || sessionStorage.getItem('menu_focus') === '1';
  clear_top_bar_focus();
  if (menu_active) {
    paint_content_row(null);
    return;
  }
  if (content_nav.index < 0 && content_has_top_focus()) {
    paint_content_row(null);
    set_top_bar_focus(true);
    return;
  }
  const items = content_rows();
  if (content_nav.index < 0 || !items[content_nav.index]) return;
  const row = items[content_nav.index];
  if (content_nav.autoSubFocus && content_nav.autoSubFocus(row)) content_nav.subFocus = true;
  paint_content_row(row);
}

function set_content_focus(idx) {
  if (!content_nav) return;
  const editing = content_nav.fieldEdit;
  if (editing) end_field_edit(editing);
  else {
    const active = document.activeElement;
    if (active && active.matches && active.matches('select, input, textarea')) release_field_focus(active);
  }
  const items = content_rows();
  const menu_active = menu_focus || sessionStorage.getItem('menu_focus') === '1';
  const prev = content_nav.index;

  if (!menu_active) {
    if (content_nav._menuPainted) {
      content_nav._menuPainted.classList.remove('kb-selected');
      content_nav._menuPainted = null;
    }
    const nav = document.getElementById('navigation');
    if (nav) nav.classList.remove('menu-focus');
  }

  if (idx < 0 && content_has_top_focus()) {
    content_nav.index = -1;
    content_nav.subFocus = false;
    if (!menu_active) {
      paint_content_row(null);
      set_top_bar_focus(true);
    }
    if (content_nav.onFocusChange) content_nav.onFocusChange(-1);
    scroll_nav_item_into_view(content_nav.topBarFocus || content_nav.topBar);
    return;
  }
  if (!items.length) {
    content_nav._rows = null;
    return;
  }
  if (idx < 0) idx = 0;
  if (idx >= items.length) idx = items.length - 1;
  if (idx !== prev) content_nav.subFocus = false;
  content_nav.index = idx;
  if (items[idx] && content_nav.autoSubFocus && content_nav.autoSubFocus(items[idx])) {
    content_nav.subFocus = true;
  }
  if (menu_active) return;
  clear_top_bar_focus();
  paint_content_row(items[idx]);
  if (content_nav.onFocusChange) content_nav.onFocusChange(content_nav.index);
  scroll_nav_item_into_view(items[idx]);
}

function scroll_nav_item_into_view(el) {
  if (!el) return;
  if (el.classList && el.classList.contains('config-top-bar')) {
    var form = document.querySelector('#config form');
    if (form) form.scrollTop = 0;
    return;
  }
  var scroller = el.closest('#config form, #config, #whatson, #content, #timeline');
  if (!scroller) return;
  var y = 0;
  var node = el;
  var reached = false;
  while (node && node !== scroller) {
    y += node.offsetTop || 0;
    var next = node.offsetParent;
    if (next === scroller) reached = true;
    node = next;
  }
  if (node === scroller) reached = true;
  var h = el.offsetHeight || 0;
  var top = scroller.scrollTop;
  var view = scroller.clientHeight;
  if (!reached) {
    var er = el.getBoundingClientRect();
    var sr = scroller.getBoundingClientRect();
    if (er.top < sr.top) scroller.scrollTop -= sr.top - er.top;
    else if (er.bottom > sr.bottom) scroller.scrollTop += er.bottom - sr.bottom;
    return;
  }
  if (y < top) scroller.scrollTop = y;
  else if (y + h > top + view) scroller.scrollTop = y + h - view;
}

function handle_content_keydown(e) {
  if (!content_nav || menu_focus) return;
  if (content_nav.fieldEdit) return;
  if (field_blocks_navigation(e.target)) return;
  if (is_menu_overlay_open()) return;

  if (e.key === 'Escape') {
    return;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (content_nav.index < 0) set_content_focus(0);
    else set_content_focus(content_nav.index + 1);
  }
  else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (content_nav.index <= 0 && content_has_top_focus()) set_content_focus(-1);
    else set_content_focus(content_nav.index - 1);
  }
  else if (e.key === 'Enter') {
    const items = content_nav.getItems();
    if (content_nav.index < 0 && content_has_top_focus()) {
      e.preventDefault();
      if (content_nav.onActivate) content_nav.onActivate(null, -1);
    }
    else if (content_nav.index >= 0 && items[content_nav.index]) {
      e.preventDefault();
      if (content_nav.subFocus && content_nav.onDelete) {
        content_nav.onDelete(items[content_nav.index], content_nav.index);
      }
      else if (content_nav.onActivate) {
        content_nav.onActivate(items[content_nav.index], content_nav.index);
      }
    }
  }
  else if (e.key === 'ArrowRight') {
    if (content_nav.index < 0 && content_nav.onTopBarRight) {
      e.preventDefault();
      content_nav.onTopBarRight();
      return;
    }
    const items = content_nav.getItems();
    if (content_nav.index >= 0 && items[content_nav.index] && content_nav.onDelete && !content_nav.subFocus) {
      e.preventDefault();
      content_nav.subFocus = true;
      apply_content_row_style();
    }
  }
  else if (e.key === 'Delete' && content_nav.onDelete) {
    const items = content_nav.getItems();
    if (content_nav.index >= 0 && items[content_nav.index]) {
      e.preventDefault();
      content_nav.onDelete(items[content_nav.index], content_nav.index);
    }
  }
}

function is_menu_focus() {
  return menu_focus;
}

function clear_content_selection() {
  if (!content_nav) return;
  content_nav.subFocus = false;
  paint_content_row(null);
  clear_top_bar_focus();
}

function focus_menu() {
  const nav = document.getElementById('navigation');
  if (!nav || !nav_items.length) return;
  menu_focus = true;
  nav.classList.add('menu-focus');
  set_menu_selection(menu_index);
  clear_content_selection();
}

function focus_content() {
  const nav = document.getElementById('navigation');
  menu_focus = false;
  sessionStorage.removeItem('menu_focus');
  sessionStorage.removeItem('menu_index');
  nav_items.forEach(function(n) { n.classList.remove('kb-selected'); });
  if (nav) nav.classList.remove('menu-focus');
  if (content_nav && content_nav.fieldEdit) end_field_edit(content_nav.fieldEdit);
  else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (typeof on_content_focus === 'function') on_content_focus();
}

function set_menu_selection(idx) {
  if (!nav_items.length) return;
  if (idx < 0) idx = 0;
  if (idx >= nav_items.length) idx = nav_items.length - 1;
  menu_index = idx;
  if (content_nav && content_nav._menuPainted && content_nav._menuPainted !== nav_items[idx]) {
    content_nav._menuPainted.classList.remove('kb-selected');
  }
  var prev = document.querySelector('#navigation .navi.kb-selected');
  if (prev && prev !== nav_items[idx]) prev.classList.remove('kb-selected');
  nav_items[idx].classList.add('kb-selected');
  if (content_nav) content_nav._menuPainted = nav_items[idx];
  var item = nav_items[idx];
  var bar = item && item.closest('.nav_bar');
  if (!bar || bar.scrollHeight <= bar.clientHeight) return;
  var y = item.offsetTop;
  var h = item.offsetHeight || 0;
  if (y < bar.scrollTop) bar.scrollTop = y;
  else if (y + h > bar.scrollTop + bar.clientHeight) bar.scrollTop = y + h - bar.clientHeight;
}

function navigate_menu_item(idx) {
  if (!nav_items.length) return;
  if (idx < 0) idx = 0;
  if (idx >= nav_items.length) idx = nav_items.length - 1;
  const item = nav_items[idx];
  if (item.classList.contains('active')) {
    set_menu_selection(idx);
    return;
  }
  const link = item.querySelector('a');
  if (link) {
    save_preview_position();
    sessionStorage.setItem('menu_focus', '1');
    sessionStorage.setItem('menu_index', String(idx));
    window.location.href = link.href;
  }
}

function init_menu_keyboard() {
  if (window._tvh_menu_kb_init) return;
  window._tvh_menu_kb_init = true;
  nav_items = Array.from(document.querySelectorAll('#navigation .navi'));
  const active = nav_items.findIndex(function(n) { return n.classList.contains('active'); });
  menu_index = active >= 0 ? active : 0;
  if (sessionStorage.getItem('menu_focus') === '1') {
    const saved = sessionStorage.getItem('menu_index');
    if (saved !== null && saved !== '') menu_index = parseInt(saved, 10);
    if (isNaN(menu_index)) menu_index = active >= 0 ? active : 0;
    focus_menu();
  }

  document.addEventListener('keydown', function(e) {
    if (handle_menu_overlay_keydown(e)) return;

    if (is_watch_mode() && (e.key === 'ArrowUp' || e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      handle_watch_key(e.key);
      return;
    }

    if (external_tv_uses_sidebar_menu() && (e.key === 'Backspace' || e.keyCode === 8)) {
      if (!e.target.matches('input, textarea, select')) {
        e.preventDefault();
        return;
      }
    }

    const editing = content_nav && content_nav.fieldEdit;

    if (editing) {
      if (e.key === 'Escape') {
        e.preventDefault();
        end_field_edit(editing);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        end_field_edit(editing);
        return;
      }
      if (editing.tagName === 'SELECT' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        return;
      }
      return;
    }

    if (e.key === 'Escape' && e.target.matches('input, textarea')) {
      e.preventDefault();
      if (e.target.blur) e.target.blur();
      apply_content_row_style();
      return;
    }

    if (e.target.matches('select')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        begin_field_edit(e.target);
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        release_field_focus(e.target);
      } else {
        return;
      }
    }
    else if (field_blocks_navigation(e.target)) {
      return;
    }

    if (menu_focus) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        navigate_menu_item(menu_index - 1);
      }
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        navigate_menu_item(menu_index + 1);
      }
      else if (e.key === 'ArrowRight') {
        e.preventDefault();
        focus_content();
      }
      else if (e.key === 'Enter') {
        e.preventDefault();
        navigate_menu_item(menu_index);
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (content_nav && content_nav.subFocus) {
        const items = content_nav.getItems();
        const row = content_nav.index >= 0 ? items[content_nav.index] : null;
        if (content_nav.autoSubFocus && row && content_nav.autoSubFocus(row)) {
          e.preventDefault();
          focus_menu();
          return;
        }
        e.preventDefault();
        content_nav.subFocus = false;
        apply_content_row_style();
        return;
      }
      if (content_nav && content_nav.index < 0 && content_nav.onTopBarLeft) {
        e.preventDefault();
        content_nav.onTopBarLeft();
        return;
      }
      e.preventDefault();
      if (external_tv_uses_sidebar_menu()) {
        enter_external_tv_menu_mode();
      } else {
        focus_menu();
      }
      return;
    }

    handle_content_keydown(e);
  }, true);
}
