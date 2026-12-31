/* Kinowatch (kino.watch) for Hisense VIDAA — site mode (login + password, no API keys).
 * ES5 only: the TV browser engine is old (no arrow functions, let/const,
 * template strings). Data comes from kino.watch pages through the Worker
 * (see worker/worker.js) and is parsed by parser.js (window.KP_PARSE).
 */
(function () {
  'use strict';

  var CFG = window.KP_CONFIG || {};
  var PROXY = (CFG.proxy || '').replace(/\/+$/, '');
  var P = window.KP_PARSE;

  /* ---------- small utils ---------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) setText(e, text);
    return e;
  }
  /* The TV's font has no ▶ ✓ ★ ☑ ☐ ❚❚ ✕ ⌫ ␣, so they are drawn as small SVG icons.
     The original symbol is kept in the icon's <title>, so textContent stays the same. */
  var ICONS = {
    '▶': '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>',
    '❚❚': '<path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/>',
    '✓': '<path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
    '✕': '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
    '★': '<path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" fill="currentColor"/>',
    '☐': '<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/>',
    '☑': '<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M7.5 12.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
    '⌫': '<path d="M21 5H8.5L2.5 12l6 7H21z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M11.5 9l6 6M17.5 9l-6 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    '␣': '<path d="M4 9v6h16V9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'
  };
  var ICON_RE = /❚❚|[▶✓✕★☐☑⌫␣]/g;
  function iconSvg(g) { return '<svg class="ico" viewBox="0 0 24 24" width="24" height="24"><title>' + g + '</title>' + ICONS[g] + '</svg>'; }
  function escHtml(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function setText(e, text) {
    text = String(text);
    ICON_RE.lastIndex = 0;
    if (!ICON_RE.test(text)) { e.textContent = text; return; }
    var html = '', last = 0, m;
    ICON_RE.lastIndex = 0;
    while ((m = ICON_RE.exec(text))) { html += escHtml(text.slice(last, m.index)) + iconSvg(m[0]); last = m.index + m[0].length; }
    e.innerHTML = html + escHtml(text.slice(last));
  }
  function each(arr, fn) { for (var i = 0; i < (arr ? arr.length : 0); i++) fn(arr[i], i); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function qs(obj) {
    var out = [];
    for (var k in obj) if (obj.hasOwnProperty(k) && obj[k] != null && obj[k] !== '') out.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]));
    return out.join('&');
  }
  function addParam(path, k, v) { return path + (path.indexOf('?') >= 0 ? '&' : '?') + encodeURIComponent(k) + '=' + encodeURIComponent(v); }
  function setParam(path, k, v) {
    var re = new RegExp('([?&])' + k + '=[^&]*');
    return re.test(path) ? path.replace(re, '$1' + k + '=' + encodeURIComponent(v)) : addParam(path, k, v);
  }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var mm = (h ? (m < 10 ? '0' : '') : '') + m, ss = (sec < 10 ? '0' : '') + sec;
    return (h ? h + ':' : '') + mm + ':' + ss;
  }
  function fmtDur(s) { s = s || 0; var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return (h ? h + ' ч ' : '') + m + ' мин'; }
  var toastTimer;
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.className = 'toast show';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, ms || 2500);
  }
  var loading = 0;
  /* "Загрузка…" in the top-right corner; never over the video (progress saves every 30 s would make it blink) */
  function loader(on) { loading += on ? 1 : -1; if (loading < 0) loading = 0; $('loader').className = 'loader' + (loading && current !== 'player' ? ' show' : ''); }

  /* ---------- storage ---------- */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('kp_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('kp_' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('kp_' + k); } catch (e) {} }
  };
  var DEFAULTS = { engine: 'auto', autonext: true, audio: '', audioLang: '', subs: 'off', speed: 1 };
  var settings = store.get('settings2', {});
  for (var dk in DEFAULTS) if (!(dk in settings)) settings[dk] = DEFAULTS[dk];
  function saveSettings() { store.set('settings2', settings); }

  /* ---------- HTTP to the Worker ---------- */
  var auth = { session: store.get('session', null), user: store.get('user', '') };

  function http(method, url, body, headers, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    for (var h in headers) if (headers.hasOwnProperty(h)) x.setRequestHeader(h, headers[h]);
    x.timeout = 30000;
    var done = false;
    function finish(st) { if (done) return; done = true; cb(st, x.responseText || '', x); }
    x.onreadystatechange = function () { if (x.readyState === 4) finish(x.status); };
    x.onerror = function () { finish(0); };
    x.ontimeout = function () { finish(0); };
    x.send(body || null);
  }

  /* site.get(path, cb(err, text, contentType)) — page or JSON from kino.watch */
  var site = {
    request: function (method, path, params, cb) {
      if (!auth.session) { cb('auth'); return sessionLost(); }
      var url = PROXY + '/site/' + (method === 'POST' ? 'post' : 'get') + '?' + qs({ path: path });
      var headers = { 'X-KP-Session': auth.session };
      if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
      loader(true);
      http(method, url, method === 'POST' ? qs(params || {}) : null, headers, function (st, text, x) {
        loader(false);
        var fresh = null; try { fresh = x.getResponseHeader('X-KP-Session'); } catch (e) {}
        if (fresh) { auth.session = fresh; store.set('session', fresh); }
        if (st === 401) { cb('auth'); return sessionLost(); }
        if (st === 0) { toast('Нет связи с прокси ' + PROXY); return cb('network'); }
        if (st >= 400) { toast('Ошибка сайта: HTTP ' + st); return cb('http ' + st); }
        var type = ''; try { type = x.getResponseHeader('Content-Type') || ''; } catch (e) {}
        cb(null, text, type);
      });
    },
    page: function (path, cb) {
      site.request('GET', path, null, function (err, text) {
        if (err) return cb(err);
        var d; try { d = P.doc(text); } catch (e) { return cb('parse'); }
        cb(null, d);
      });
    },
    json: function (path, cb) {
      site.request('GET', path, null, function (err, text) {
        if (err) return cb(err);
        try { cb(null, JSON.parse(text)); } catch (e) { cb('json'); }
      });
    },
    post: function (path, params, cb) { site.request('POST', path, params, cb || function () {}); }
  };

  function sessionLost() {
    if (current === 'login') return;
    auth.session = null; store.del('session');
    if (current === 'player') player.stop(true);
    toast('Нужно войти заново', 3500);
    openLogin();
  }

  /* ---------- screens & focus ---------- */
  var screens = {}, stack = [], current = null, lastFocus = {};
  each(document.querySelectorAll('.screen'), function (s) { screens[s.id.replace('screen-', '')] = s; });

  function showScreen(name, push) {
    if (current) {
      lastFocus[current] = focused;
      screens[current].className = 'screen';
      if (push !== false && name !== current) stack.push(current);
    }
    current = name;
    screens[name].className = 'screen active';
    if (name === 'home' && homeDirty && watchRow && auth.user) { homeDirty = false; loadWatchlist(true); }
    $('loader').className = 'loader' + (loading && name !== 'player' ? ' show' : '');
    var f = lastFocus[name];
    if (f && document.body.contains(f) && (f.offsetWidth || f.offsetHeight)) focus(f); else focusFirst();
  }
  function goBack() {
    if (overlay.open) return overlay.close();
    if (current === 'player') player.stop();
    if (current === 'login') return exitApp();
    var prev = stack.pop();
    if (!prev) { if (current === 'home') return exitApp(); prev = 'home'; }
    var left = 0; each(stack, function (s) { if (s === 'item') left++; });
    if (prev === 'item' && item.hist.length > left) {
      // back to an earlier film page: put its data back and focus the name that was opened
      var h = item.hist.pop();
      item.data = h.data; item.season = h.season; item.episodes = h.episodes; item.cache = h.cache; item.person = h.person;
      renderItem();
      showScreen('item', false);
      var back = null;
      each($('item-cast').querySelectorAll('.person'), function (e) { if (e.getAttribute('data-q') === h.person) back = e; });
      focus(back || $('item-actions').querySelector('.btn'));
      return;
    }
    showScreen(prev, false);
  }
  function exitApp() {
    try { if (typeof window.Hisense_Exit === 'function') return window.Hisense_Exit(); } catch (e) {}
    try { window.close(); } catch (e) {}
    try { history.back(); } catch (e) {}
  }

  var focused = null;
  function focus(e) {
    if (!e) return;
    if (focused && focused.classList) focused.classList.remove('focus');
    focused = e; e.classList.add('focus');
    // grids (search, sections): the next page is loaded when the focus gets near the end,
    // so the list goes on as far as it is scrolled
    var grid = e.parentNode, last = grid && grid.lastChild;
    if (last && last !== e && last.kpLoad && !last.kpBusy && (grid.id === 'search-grid' || grid.id === 'section-grid') &&
        e.getBoundingClientRect().top >= last.getBoundingClientRect().top - 2 * (e.offsetHeight + 20)) setTimeout(function () { last.kpLoad(true); }, 0);
    if (current === 'item' && $('item-actions').contains(e)) $('item-info').scrollTop = 0;   // back at the top: show the title again
    scrollIntoView(e);
  }
  function scopeRoot() { return overlay.open ? overlay.node : (current === 'player' && player.menuOpen ? $('player-menu') : screens[current]); }
  function focusFirst() {
    var list = visibleFocusables();
    focus(list.length ? list[0] : null);
  }
  function visibleFocusables() {
    var out = [], list = scopeRoot().querySelectorAll('.focusable');
    each(list, function (e) { if (e.offsetWidth || e.offsetHeight) out.push(e); });
    return out;
  }
  /* Rows and grids scroll inside boxes with overflow:hidden, so a scrolled-away
     tile still has a position on screen (e.g. under the top bar). When focus
     comes from outside such a box, only the visible part of a tile counts;
     inside the same box the real position is used (that's how a row scrolls). */
  function navRect(e, root) {
    var r = rect(e);
    for (var p = e.parentNode; p && p !== root; p = p.parentNode) {
      var ov = window.getComputedStyle(p).overflow;
      if (ov !== 'hidden' && ov !== 'auto' && ov !== 'scroll') continue;
      if (focused && p.contains(focused)) break;
      var b = p.getBoundingClientRect();
      r.l = Math.max(r.l, b.left); r.r = Math.min(r.r, b.right); r.t = Math.max(r.t, b.top); r.b = Math.min(r.b, b.bottom);
      if (r.r - r.l < 4 || r.b - r.t < 4) return null;
    }
    r.cx = (r.l + r.r) / 2; r.cy = (r.t + r.b) / 2;
    return r;
  }
  function rect(e) { var r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2 }; }
  /* geometric spatial navigation: nearest focusable in the pressed direction */
  function move(dir) {
    if (!focused || !scopeRoot().contains(focused)) return focusFirst();
    // search: ↑ from the keyboard's top row goes to the FIRST (best) title of the list above it
    if (dir === 'up' && current === 'search' && $('search-osk').contains(focused)) {
      var sg = $('search-suggest').firstChild, top = $('search-osk').querySelector('.key');
      if (sg && top && Math.abs(rect(focused).t - rect(top).t) < 10) return focus(sg);
    }
    var cur = rect(focused), best = null, bestScore = Infinity;
    var root = scopeRoot();
    each(visibleFocusables(), function (e) {
      if (e === focused) return;
      var r = navRect(e, root), primary, secondary, overlap;
      if (!r) return;
      if (dir === 'left') { primary = cur.l - r.r; secondary = Math.abs(r.cy - cur.cy); overlap = r.b > cur.t && r.t < cur.b; }
      else if (dir === 'right') { primary = r.l - cur.r; secondary = Math.abs(r.cy - cur.cy); overlap = r.b > cur.t && r.t < cur.b; }
      else if (dir === 'up') { primary = cur.t - r.b; secondary = Math.abs(r.cx - cur.cx); overlap = r.r > cur.l && r.l < cur.r; }
      else { primary = r.t - cur.b; secondary = Math.abs(r.cx - cur.cx); overlap = r.r > cur.l && r.l < cur.r; }
      if (primary < -10) return;
      if ((dir === 'left' || dir === 'right') && !overlap) return; // stay on the same line
      var score = primary + (overlap ? 0 : 1000) + secondary * (overlap ? 0.3 : 2);
      if (score < bestScore) { bestScore = score; best = e; }
    });
    if (best) focus(best);
  }
  function scrollIntoView(e) {
    var p = e.parentNode;
    while (p && p !== document.body) {
      var ov = window.getComputedStyle(p).overflow;
      if (ov === 'hidden' || ov === 'auto' || ov === 'scroll') {
        // the page is scaled to the screen (fitScreen), so on-screen pixels
        // are converted back to page pixels before scrolling
        var pr = p.getBoundingClientRect(), er = e.getBoundingClientRect();
        var k = p.offsetWidth ? pr.width / p.offsetWidth : 1; if (!k) k = 1;
        if (er.left < pr.left) p.scrollLeft -= (pr.left - er.left) / k + 24;
        else if (er.right > pr.right) p.scrollLeft += (er.right - pr.right) / k + 24;
        if (er.top < pr.top) p.scrollTop -= (pr.top - er.top) / k + 20;
        else if (er.bottom > pr.bottom) p.scrollTop += (er.bottom - pr.bottom) / k + 20;
      }
      p = p.parentNode;
    }
  }

  /* ---------- overlay (pop-up list over the item screen) ---------- */
  var overlay = {
    open: false, node: $('item-overlay'), back: null,
    /* show(title, buttons[, node, buttonToFocus]) — node defaults to the item screen's overlay */
    show: function (title, buttons, node, first) {
      var o = overlay.node = node || $('item-overlay'); clear(o);
      var box = el('div', 'overlay-box'); box.appendChild(el('h2', null, title));
      each(buttons, function (b) { box.appendChild(b); });
      o.appendChild(box); o.className = 'overlay show';
      overlay.back = focused; overlay.open = true;
      if (first) focus(first); else focusFirst();
    },
    close: function () { overlay.node.className = 'overlay'; overlay.open = false; if (overlay.back) focus(overlay.back); }
  };

  /* ---------- keys ---------- */
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: [8, 27, 461, 10009, 166], PLAY: [415, 179, 10252, 10253], PAUSE: [19], STOP: [413], REW: [412, 227], FF: [417, 228], RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, INFO: [457], MENU: [18, 93, 10135] };
  function isKey(code, list) { for (var i = 0; i < list.length; i++) if (list[i] === code) return true; return false; }
  var lastKeys = [];

  document.addEventListener('keydown', function (ev) {
    var c = ev.keyCode;
    lastKeys.unshift(c + (ev.key ? '/' + ev.key : '')); if (lastKeys.length > 8) lastKeys.pop();
    if (current === 'player' && !player.menuOpen) { if (player.key(c)) ev.preventDefault(); return; }
    var handled = true;
    if (c === KEY.LEFT) move('left');
    else if (c === KEY.RIGHT) move('right');
    else if (c === KEY.UP) move('up');
    else if (c === KEY.DOWN) move('down');
    else if (c === KEY.ENTER) { if (focused && focused.onclick) focused.onclick(); }
    else if (isKey(c, KEY.BACK)) { if (current === 'player') player.closeMenu(); else goBack(); }
    else if (current === 'player' && (isKey(c, KEY.INFO) || isKey(c, KEY.MENU) || c === KEY.RED || c === KEY.GREEN || c === KEY.YELLOW || c === KEY.BLUE)) player.closeMenu();
    else handled = false;
    if (handled) ev.preventDefault();
  });
  /* typing from a USB/Bluetooth keyboard on the login and search screens */
  document.addEventListener('keypress', function (ev) {
    var ch = ev.charCode ? String.fromCharCode(ev.charCode) : '';
    if (!ch || ch < ' ') return;
    if (current === 'login') { loginForm.type(ch); ev.preventDefault(); }
    else if (current === 'search') { search.type(ch); ev.preventDefault(); }
  });
  /* Cmd+V / Ctrl+V: paste into the current login field (or the search line) */
  document.addEventListener('paste', function (ev) {
    if (current !== 'login' && current !== 'search') return;
    var cd = ev.clipboardData || window.clipboardData, t = '';
    try { t = cd ? cd.getData('text') : ''; } catch (e) { t = ''; }
    t = (t || '').replace(/[\r\n\t]+/g, '');
    if (!t) return;
    ev.preventDefault();
    if (current === 'login') {
      var f = loginForm.field;
      loginForm[f] += f === 'code' ? t.replace(/\s+/g, '') : t;
      loginForm.render();
    } else {
      for (var i = 0; i < t.length; i++) search.type(t.charAt(i));
    }
  });

  /* ---------- on-screen keyboard ---------- */
  var LAYOUTS = {
    ru: ['йцукенгшщзх', 'фывапролджэ', 'ячсмитьбюъё', '1234567890-'],
    en: ['qwertyuiop@', 'asdfghjkl._', 'zxcvbnm-!#$', '1234567890+'],
    EN: ['QWERTYUIOP@', 'ASDFGHJKL._', 'ZXCVBNM-!#$', '1234567890+'],
    sym: ['!@#$%^&*()_', '-+=[]{};:\'"', ',.<>/?\\|~`', '1234567890 ']
  };
  /* Keyboard(container, layouts, onKey(ch | 'BS' | 'CLR' | 'OK')) */
  function Keyboard(box, names, onKey, okLabel) {
    var state = { layout: names[0] };
    function draw(keep) {
      var keepIdx = -1;
      if (keep && focused && box.contains(focused)) keepIdx = Array.prototype.indexOf.call(box.querySelectorAll('.key'), focused);
      clear(box);
      each(LAYOUTS[state.layout], function (row) {
        each(row.split(''), function (ch) {
          var k = el('div', 'key focusable', ch === ' ' ? '␣' : ch);
          k.onclick = function () { onKey(ch); };
          box.appendChild(k);
        });
        box.appendChild(el('br'));
      });
      each(names, function (n) {
        var label = n === 'ru' ? 'РУС' : n === 'en' ? 'abc' : n === 'EN' ? 'ABC' : '#+=';
        var k = el('div', 'key mid focusable' + (n === state.layout ? ' on' : ''), label);
        k.onclick = function () { state.layout = n; draw(true); };
        box.appendChild(k);
      });
      box.appendChild(el('br'));
      var sp = el('div', 'key wide focusable', 'пробел'); sp.onclick = function () { onKey(' '); }; box.appendChild(sp);
      var bs = el('div', 'key mid focusable', '⌫'); bs.onclick = function () { onKey('BS'); }; box.appendChild(bs);
      var cl = el('div', 'key mid focusable', '✕'); cl.onclick = function () { onKey('CLR'); }; box.appendChild(cl);
      if (okLabel) { var ok = el('div', 'key mid focusable ok', okLabel); ok.onclick = function () { onKey('OK'); }; box.appendChild(ok); }
      if (keepIdx >= 0) { var keys = box.querySelectorAll('.key'); focus(keys[Math.min(keepIdx, keys.length - 1)]); }
    }
    draw(false);
    return { redraw: draw, setLayout: function (n) { if (LAYOUTS[n] && state.layout !== n) { state.layout = n; draw(false); } } };
  }

  /* ---------- login ---------- */
  /* Two steps. 1: login + password. The site then usually e-mails a code,
     because to the site the Worker is a new device; the Worker answers
     need:'code' with a "pending" string (the half-finished site session).
     2: the code from the e-mail + pending. */
  var loginForm = {
    user: store.get('login', ''), pass: '', code: '', pending: null, field: 'user', show: false, osk: null, busy: false,
    render: function () {
      var codeStep = !!loginForm.pending;
      $('login-user').querySelector('.field-value').textContent = loginForm.user + (loginForm.field === 'user' ? '|' : '');
      var p = loginForm.show ? loginForm.pass : new Array(loginForm.pass.length + 1).join('•');
      $('login-pass').querySelector('.field-value').textContent = p + (loginForm.field === 'pass' ? '|' : '');
      $('login-code').querySelector('.field-value').textContent = loginForm.code + (loginForm.field === 'code' ? '|' : '');
      each(['user', 'pass', 'code'], function (f) {
        var e = $('login-' + f);
        var hide = codeStep ? f !== 'code' : f === 'code';
        e.className = 'field focusable' + (hide ? ' hidden' : '') + (loginForm.field === f ? ' active' : '') + (focused === e ? ' focus' : '');
      });
      $('login-show').className = 'btn focusable' + (codeStep ? ' hidden' : '');
      $('login-resend').className = 'btn focusable' + (codeStep ? '' : ' hidden');
      $('login-show').textContent = loginForm.show ? 'Скрыть пароль' : 'Показать пароль';
      $('login-go').textContent = codeStep ? 'Подтвердить' : 'Войти';
    },
    type: function (ch) {
      var f = loginForm.field;
      if (ch === 'BS') loginForm[f] = loginForm[f].slice(0, -1);
      else if (ch === 'CLR') loginForm[f] = '';
      else if (ch === 'OK') { if (f === 'user') { loginForm.field = 'pass'; } else return loginForm.submit(); }
      else if (f === 'code' && !/[0-9A-Za-z]/.test(ch)) return;
      else loginForm[f] += ch;
      loginForm.render();
    },
    reset: function () { loginForm.pending = null; loginForm.code = ''; loginForm.field = loginForm.user ? 'pass' : 'user'; },
    submit: function (resend) {
      if (loginForm.busy) return;
      var params;
      if (loginForm.pending) {
        if (!resend && !loginForm.code) { $('login-status').textContent = 'Введите код из письма'; return; }
        params = resend ? { pending: loginForm.pending, resend: '1' } : { pending: loginForm.pending, code: loginForm.code };
      } else {
        if (!loginForm.user || !loginForm.pass) { $('login-status').textContent = 'Введите логин и пароль'; return; }
        params = { login: loginForm.user, password: loginForm.pass };
      }
      loginForm.busy = true;
      $('login-status').textContent = resend ? 'Прошу новый код…' : 'Вхожу…';
      http('POST', PROXY + '/site/login', qs(params), { 'Content-Type': 'application/x-www-form-urlencoded' }, function (st, text) {
        loginForm.busy = false;
        var d = null; try { d = JSON.parse(text); } catch (e) {}
        window.KP_LAST_LOGIN = d && { ok: d.ok, need: d.need, error: d.error, detail: d.detail }; // diagnostics, no secrets
        if (d && d.ok && d.session) {
          auth.session = d.session; auth.user = d.user || '';
          store.set('session', d.session); store.set('user', auth.user); store.set('login', loginForm.user);
          loginForm.pass = ''; loginForm.reset(); loginForm.render();
          $('login-status').textContent = '';
          homeLoaded = false; openHome();
          return;
        }
        if (d && d.need === 'code' && d.pending) {
          var first = !loginForm.pending;
          loginForm.pending = d.pending; loginForm.pass = '';
          if (!resend) loginForm.code = '';
          loginForm.field = 'code';
          loginForm.render();
          $('login-status').textContent = d.error || (first ? 'Сайт отправил код на вашу почту — введите его' : 'Введите код из письма');
          if (first) { loginForm.osk.setLayout('en'); focus($('login-osk').querySelector('.key')); }
          return;
        }
        if (d && /устарела/.test(d.error || '')) { loginForm.reset(); loginForm.render(); }
        $('login-status').textContent = st === 0 ? ('Прокси недоступен: ' + PROXY) : ((d && d.error) || ('Ошибка входа, HTTP ' + st));
      });
    }
  };
  $('login-user').onclick = function () { loginForm.field = 'user'; loginForm.render(); focus($('login-osk').querySelector('.key')); };
  $('login-pass').onclick = function () { loginForm.field = 'pass'; loginForm.render(); focus($('login-osk').querySelector('.key')); };
  $('login-code').onclick = function () { loginForm.field = 'code'; loginForm.render(); focus($('login-osk').querySelector('.key')); };
  $('login-show').onclick = function () { loginForm.show = !loginForm.show; loginForm.render(); };
  $('login-resend').onclick = function () { loginForm.submit(true); };
  $('login-go').onclick = function () { loginForm.submit(false); };
  function openLogin() {
    stack = [];
    if (!loginForm.osk) loginForm.osk = Keyboard($('login-osk'), ['en', 'EN', 'sym', 'ru'], loginForm.type, 'Далее');
    loginForm.reset();
    showScreen('login', false);
    loginForm.render();
    focus($('login-osk').querySelector('.key'));
  }

  /* ---------- tiles ---------- */
  function tile(it) {
    var t = el('div', 'tile focusable');
    t.setAttribute('data-id', it.id);
    var img = el('img'); img.src = it.poster; img.alt = ''; t.appendChild(img);
    if (it.badge) t.appendChild(el('span', 'badge', it.badge));   // new episodes, top right like on the site
    if (it.watched) { t.className += ' seen'; t.appendChild(el('span', 'tile-seen', '✓')); }   // watched: green check, like on the site
    if (it.kp || it.imdb) {   // Кинопоиск and IMDb ratings at the bottom of the poster, like on the site
      var r = el('span', 'tile-rating');
      if (it.kp) { var k = el('span', 'tr-pill'); k.appendChild(el('b', 'tr-kp', 'КП')); k.appendChild(document.createTextNode(' ' + it.kp)); r.appendChild(k); }
      if (it.imdb) { var m = el('span', 'tr-pill'); m.appendChild(el('b', 'tr-imdb', 'IMDb')); m.appendChild(document.createTextNode(' ' + it.imdb)); r.appendChild(m); }
      t.appendChild(r);
    }
    t.appendChild(el('div', 'tile-title', it.title));
    if (it.meta) t.appendChild(el('div', 'tile-meta', it.meta));
    t.onclick = function () { openItem(it.id); };
    return t;
  }
  function moreTile(onclick) { var t = el('div', 'tile more focusable', 'Ещё…'); t.onclick = onclick; return t; }

  /* fill(container, items, nextPage) — nextPage(cb(items, hasMore)) or null */
  function fill(container, items, nextPage) {
    var seen = container.kpSeen || (container.kpSeen = {});
    each(items, function (it) { if (seen[it.id]) return; seen[it.id] = 1; container.appendChild(tile(it)); });
    if (nextPage) {
      var m = moreTile(function () { load(false); });
      // auto = loaded ahead while the focus nears the end of a grid (see focus); the focus then stays put
      var load = m.kpLoad = function (auto) {
        if (m.kpBusy) return; m.kpBusy = true;
        var idx = Array.prototype.indexOf.call(container.children, m);
        nextPage(function (more, again) {
          if (!m.parentNode) return;   // the list was replaced meanwhile (e.g. a new search)
          var wasOn = focused === m;
          container.removeChild(m);
          fill(container, more, again ? nextPage : null);
          if (!auto || wasOn) { var target = container.children[idx] || container.lastChild; if (target) focus(target); }
        });
      };
      container.appendChild(m);
    }
  }
  /* pager(path): loads ?page=2,3,… of a catalog page */
  function pager(path, startPage) {
    var page = startPage == null ? 1 : startPage;
    return function (cb) {
      page++;
      site.page(setParam(path, 'page', page), function (err, d) {
        if (err) return cb([], false);
        var l = P.list(d); cb(l.items, l.hasNext);
      });
    };
  }

  /* ---------- home ---------- */
  var homeLoaded = false;
  function openHome() {
    stack = []; item.hist = [];
    showScreen('home', false);
    if (!homeLoaded) { homeLoaded = true; loadHome(); }
  }
  function row(title) {
    var r = el('div', 'row'); r.appendChild(el('div', 'row-title', title));
    var items = el('div', 'row-items'); r.appendChild(items);
    $('home-rows').appendChild(r);
    return items;
  }
  var watchRow = null, homeDirty = false;
  /* Home rows (chosen by Vitaliy, 27.12.2026). Every row is a page of the site with the
     site's own order, so it looks the same as there; "Ещё…" loads the page's next page. */
  var HOME_ROWS = [
    { title: 'Новинки: популярные', path: '/popular' },
    { title: 'Новинки: горячие', path: '/hot' },
    { title: 'Популярные сериалы', path: '/serial?order=watchers&period=all' },
    { title: 'Новые сериалы', path: '/serial?order=added&period=all' }
  ];
  function loadHome() {
    clear($('home-rows'));
    var wl = watchRow = row('Я смотрю');
    if (auth.user) loadWatchlist(false);
    else {
      wl.parentNode.style.display = 'none';
      site.page('/', function (err, d) {   // the user name (needed for /watchlist/<user>) is on any page
        if (err) return;
        auth.user = P.user(d); if (!auth.user) return;
        store.set('user', auth.user); loadWatchlist(false);
      });
    }
    var rest = el('div'); $('home-rows').appendChild(rest);
    each(HOME_ROWS, function (r) {
      var items = row(r.title); rest.appendChild(items.parentNode);   // rows stay in this order whatever loads first
      site.page(r.path, function (err, d) {
        var l = err ? { items: [] } : P.list(d);
        if (!l.items.length) { items.parentNode.style.display = 'none'; return; }
        fill(items, l.items, l.hasNext ? pager(r.path) : null);
        if (current === 'home' && (!focused || !screens.home.contains(focused))) focusFirst();
      });
    });
  }
  /* «Я смотрю» row: the counters of unwatched episodes come from the site's page.
     After watched marks (by hand or by the player) it is loaded again when home is shown. */
  function loadWatchlist(again) {
    var wl = watchRow;
    site.page('/watchlist/' + encodeURIComponent(auth.user), function (err, d) {
      if (err) { if (!again) wl.parentNode.style.display = 'none'; return; }
      var items = P.list(d).items;
      var keep = again && focused && wl.contains(focused) ? focused.getAttribute('data-id') : null;
      clear(wl); wl.kpSeen = {};
      wl.parentNode.style.display = items.length ? '' : 'none';
      if (!items.length) return;
      fill(wl, items);   // in the site's own order (as on kino.watch/watchlist), no re-sorting
      if (keep) {
        var back = wl.querySelector('.tile[data-id="' + keep + '"]');
        if (back && current === 'home') focus(back);
      }
      if (current === 'home' && (!focused || !document.body.contains(focused) || !screens.home.contains(focused))) focusFirst();
    });
  }
  function marksChanged(it, filmSeen) {
    homeDirty = true;
    // a film's green check on all tiles already shown
    if (filmSeen == null) return;
    each(document.querySelectorAll('.tile[data-id="' + it.id + '"]'), function (t) {
      var c = t.querySelector('.tile-seen');
      if (filmSeen && !c) { t.className += ' seen'; t.appendChild(el('span', 'tile-seen', '✓')); }
      if (!filmSeen && c) { t.className = t.className.replace(/\s*\bseen\b/, ''); t.removeChild(c); }
    });
  }
  each($('screen-home').querySelectorAll('.topnav .btn'), function (b) {
    b.onclick = function () {
      var a = b.getAttribute('data-action');
      if (a === 'search') openSearch();
      else if (a === 'section') openSection(b.getAttribute('data-path'), b.textContent, true);
      else if (a === 'bookmarks') openBookmarks();
      else if (a === 'history') openSection('/history', 'История', false);
      else if (a === 'settings') openSettings();
    };
  });

  /* ---------- section grid (catalog, bookmark folder, history) ---------- */
  /* section.f[path] = chosen filter values, { name: value } (ranges as name + ':from' / ':to') */
  var section = { path: '/movie', order: 'updated', sortable: true, f: {}, def: null };
  function openSection(path, title, sortable) {
    if (section.path !== path) section.def = null;
    // «Новинки» (like the site's /popular, /new, /hot tabs): own tabs instead of the sorts and filter
    var fresh = /^\/(popular|new|hot)$/.test(path);
    if (fresh) sortable = false;
    section.path = path; section.sortable = !!sortable;
    $('section-title').textContent = title;
    $('section-sorts').style.display = sortable ? '' : 'none';
    $('section-tabs').style.display = fresh ? '' : 'none';
    each($('section-tabs').querySelectorAll('.btn'), function (b) { b.className = 'btn focusable' + (b.getAttribute('data-path') === path ? ' on' : ''); });
    showScreen('section');
    loadSection();
  }
  function loadSection() {
    var grid = $('section-grid'); clear(grid); grid.kpSeen = {}; grid.scrollTop = 0;
    each($('section-sorts').querySelectorAll('.btn[data-order]'), function (b) { b.className = 'btn focusable' + (b.getAttribute('data-order') === section.order ? ' on' : ''); });
    var path = section.sortable ? filterPath(setParam(setParam(section.path, 'order', section.order), 'period', 'all')) : section.path;
    updateFilterBtn();
    site.page(path, function (err, d) {
      if (err) return;
      if (section.sortable) section.def = P.filters(d) || section.def;
      var l = P.list(d);
      if (!l.items.length) grid.appendChild(el('div', 'empty', 'Здесь пусто'));
      fill(grid, l.items, l.hasNext ? pager(path) : null);
      if (grid.firstChild && grid.firstChild.className.indexOf('focusable') >= 0) focus(grid.firstChild);
    });
  }
  each($('section-sorts').querySelectorAll('.btn[data-order]'), function (b) {
    b.onclick = function () { section.order = b.getAttribute('data-order'); delete curFilter().order; loadSection(); };
  });
  $('section-filter').onclick = function () { openFilter(); };
  each($('section-tabs').querySelectorAll('.btn'), function (b) {
    b.onclick = function () { openSection(b.getAttribute('data-path'), 'Новинки', false); focus(b); };
  });

  /* ---------- catalog filter (like the "Фильтр" panel of kino.watch/movie) ---------- */
  function curFilter() { return section.f[section.path] || (section.f[section.path] = {}); }
  function filterCount() { var n = 0, f = curFilter(), seen = {}; for (var k in f) if (f.hasOwnProperty(k)) { var b = k.split(':')[0]; if (!seen[b]) { seen[b] = 1; n++; } } return n; }
  function updateFilterBtn() { var n = filterCount(); $('section-filter').textContent = n ? 'Фильтр (' + n + ')' : 'Фильтр'; $('section-filter').className = 'btn focusable' + (n ? ' on' : ''); }
  function fieldDef(name) { var d = section.def; if (!d) return null; for (var i = 0; i < d.fields.length; i++) if (d.fields[i].name === name) return d.fields[i]; return null; }
  /* the site wants ranges as "from;to": years=1990;1995 */
  function filterPath(path) {
    var f = curFilter(), done = {};
    for (var k in f) {
      if (!f.hasOwnProperty(k)) continue;
      var p = k.split(':'), name = p[0];
      if (p.length > 1) {
        if (done[name]) continue; done[name] = 1;
        var def = fieldDef(name) || { min: name === 'years' ? 1912 : 0, max: name === 'years' ? new Date().getFullYear() : 10 };
        var a = f[name + ':from'], b = f[name + ':to'];
        path = setParam(path, name, (a != null ? a : def.min) + ';' + (b != null ? b : def.max));
      } else path = setParam(path, name, f[k]);
    }
    return path;
  }
  function optText(def, v) { for (var i = 0; i < def.options.length; i++) if (String(def.options[i].v) === String(v)) return def.options[i].t; return def.options[0] ? def.options[0].t : ''; }
  function openFilter() {
    if (!section.def) { toast('Фильтр ещё загружается'); return; }
    showScreen('filter');
    $('filter-title').textContent = 'Фильтр: ' + $('section-title').textContent;
    renderFilter();
  }
  function renderFilter(focusName) {
    var box = $('filter-box'); clear(box);
    var f = curFilter(), first = null, want = null;
    function btn(key, text, onclick) {
      var b = el('button', 'btn focusable fbtn' + (f[key] != null ? ' on' : ''), text);
      b.setAttribute('data-key', key); b.onclick = onclick; box.appendChild(b);
      if (!first) first = b; if (key === focusName) want = b;
      return b;
    }
    each(section.def.fields, function (def) {
      if (def.type === 'select') {
        var cur = f[def.name] != null ? f[def.name] : (def.name === 'order' ? section.order : def.value);
        btn(def.name, def.label + ': ' + optText(def, cur), function () {
          pick(def.label, def.options, cur, function (v) {
            if (def.name === 'order') { section.order = v; delete f.order; }
            else if (String(v) === String(def.options[0].v) || String(v) === String(def.value)) delete f[def.name]; else f[def.name] = v;
            renderFilter(def.name);
          });
        });
      } else if (def.type === 'range') {
        each(['from', 'to'], function (side) {
          var key = def.name + ':' + side, cur = f[key];
          var vals = [], step = def.step || 1;
          for (var x = def.min; x <= def.max + 1e-9; x += step) vals.push(Math.round(x * 10) / 10);
          if (side === 'to') vals.reverse();
          var opts = [{ v: '', t: 'Любой' }].concat(vals.map(function (v) { return { v: String(v), t: String(v) }; }));
          btn(key, def.label + (side === 'from' ? ', от: ' : ', до: ') + (cur != null ? cur : 'любой'), function () {
            pick(def.label + (side === 'from' ? ', от' : ', до'), opts, cur != null ? String(cur) : '', function (v) {
              if (v === '') delete f[key]; else f[key] = v;
              renderFilter(key);
            });
          });
        });
      }
      // the site's checkboxes (Хочу HD / 4K / AC3, Без рекламы) are left out on purpose
    });
    var row = el('div', 'filter-actions'); box.appendChild(row);
    var show = el('button', 'btn focusable primary', 'Показать'); row.appendChild(show);
    show.onclick = function () { goBack(); loadSection(); };
    var reset = el('button', 'btn focusable', 'Сбросить'); row.appendChild(reset);
    reset.onclick = function () { section.f[section.path] = {}; section.order = 'updated'; renderFilter(); };
    focus(want || first || show);
  }
  /* pick(title, [{v,t}], current, cb(v)) — list of choices in an overlay */
  function pick(title, options, cur, cb) {
    var buttons = [], sel = null;
    each(options, function (o) {
      var b = el('button', 'btn focusable' + (String(o.v) === String(cur) ? ' on' : ''), o.t);
      b.onclick = function () { overlay.close(); cb(o.v); };
      buttons.push(b); if (String(o.v) === String(cur)) sel = b;
    });
    overlay.show(title, buttons, $('filter-overlay'), sel);
  }

  /* ---------- bookmarks ---------- */
  function openBookmarks() {
    var box = $('bookmarks-list'); clear(box);
    showScreen('bookmarks');
    function add(title, fn) { var b = el('button', 'btn focusable folder', title); b.onclick = fn; box.appendChild(b); return b; }
    if (auth.user) add('Я смотрю', function () { openSection('/watchlist/' + encodeURIComponent(auth.user), 'Я смотрю', false); });
    focusFirst();
    site.page('/favorites', function (err, d) {
      if (err) return;
      each(P.folders(d), function (f) { add('★ ' + f.title, function () { openSection('/favorites/view?id=' + f.id, f.title, false); }); });
    });
  }

  /* ---------- search ---------- */
  /* Like the site: while typing, a list of matching titles (the site's own autocomplete
     service) appears under the keyboard — OK on one opens it. «Найти» shows all results. */
  var SUGGEST_URL = 'https://api.kinopub.link/v1.1/autocomplete?query=';
  var SUGGEST_TYPES = { movie: 'фильм', serial: 'сериал', documovie: 'докфильм', docuserial: 'докусериал', concert: 'концерт', tvshow: 'ТВ-шоу', '3D': '3D', anime: 'аниме', sport: 'спорт' };
  var search = {
    q: '', timer: null, osk: null,
    type: function (ch) {
      if (ch === 'BS') search.q = search.q.slice(0, -1);
      else if (ch === 'CLR') search.q = '';
      else if (ch === 'OK') { clearTimeout(search.timer); return search.run(); }
      else search.q += ch;
      var inp = $('search-input'); clear(inp); inp.appendChild(document.createTextNode(search.q)); inp.appendChild(el('span', 'caret', '|'));
      clearTimeout(search.timer);
      search.timer = setTimeout(search.suggest, 300);
    },
    suggest: function () {
      var q = search.q, box = $('search-suggest');
      if (q.length < 2) { clear(box); return; }
      var x = new XMLHttpRequest();
      x.open('GET', SUGGEST_URL + encodeURIComponent(q));
      x.onload = function () {
        if (q !== search.q) return;   // typed further meanwhile
        var list; try { list = JSON.parse(x.responseText); } catch (e) { list = []; }
        var had = focused && box.contains(focused);
        clear(box);
        each((list || []).slice(0, 7), function (s) {
          var row = el('div', 'sugg focusable'), v = String(s.value || ''), at = v.toLowerCase().indexOf(q.toLowerCase());
          if (at >= 0) {   // the typed part in green, like on the site
            row.appendChild(document.createTextNode(v.slice(0, at)));
            row.appendChild(el('span', 'sugg-hit', v.slice(at, at + q.length)));
            row.appendChild(document.createTextNode(v.slice(at + q.length)));
          } else row.appendChild(document.createTextNode(v));
          if (SUGGEST_TYPES[s.type]) row.appendChild(el('span', 'sugg-type', SUGGEST_TYPES[s.type]));
          row.onclick = function () { openItem(s.id); };
          box.appendChild(row);
        });
        if (had) { if (box.firstChild) focus(box.firstChild); else focusFirst(); }
      };
      x.send();
    },
    run: function () {
      if (search.q.length < 2) return;
      var grid = $('search-grid'); clear(grid); grid.kpSeen = {};
      var path = '/item/search?query=' + encodeURIComponent(search.q), q = search.q;
      site.page(path, function (err, d) {
        if (err || q !== search.q) return;
        var l = P.list(d);
        if (!l.items.length) grid.appendChild(el('div', 'empty', 'Ничего не найдено'));
        fill(grid, l.items, l.hasNext ? pager(path) : null);   // all pages of results, not only the first
      });
    }
  };
  function openSearch() {
    if (!search.osk) search.osk = Keyboard($('search-osk'), ['ru', 'en', 'sym'], search.type, 'Найти');
    showScreen('search');
  }

  /* ---------- item ---------- */
  /* item.hist: film pages left for another screen (e.g. an actor's films) and then
     replaced by a new film; going back restores them (see goBack) */
  var item = { data: null, season: 0, episodes: [], cache: {}, hist: [] };
  function openItem(id) {
    site.page('/item/view/' + id, function (err, d) {
      if (err) return;
      var it = P.item(d);
      if (!it.id) { toast('Не удалось разобрать страницу'); return; }
      if (item.data && current !== 'item' && stack.indexOf('item') >= 0)
        item.hist.push({ data: item.data, season: item.season, episodes: item.episodes, cache: item.cache, person: item.person });
      item.person = '';
      item.data = it; item.cache = {};
      item.season = it.currentSeason; item.episodes = it.episodes;
      item.cache[it.currentSeason] = it.episodes;
      renderItem();
      showScreen('item');
      var pb = $('item-actions').querySelector('.btn'); if (pb) focus(pb);   // not the first name above it
    });
  }
  function infoValue(it, key) { for (var i = 0; i < it.info.length; i++) if (it.info[i].k.indexOf(key) === 0) return it.info[i].v; return ''; }
  function renderItem(keepFocus) {
    var it = item.data;
    $('item-bg').style.backgroundImage = 'url(' + it.poster + ')';
    $('item-poster').src = it.poster;
    $('item-title').textContent = it.title;
    $('item-orig').textContent = it.orig;
    var meta = [], year = infoValue(it, 'Год');
    if (year) meta.push(year);
    each(['Страна', 'Жанр'], function (k) { var v = infoValue(it, k); if (v) meta.push(v.split(', ').slice(0, 3).join(', ')); });
    var dur = /\((\d+) мин\)/.exec(infoValue(it, 'Длительность'));
    if (dur) meta.push(fmtDur(dur[1] * 60) + (it.serial ? ' серия' : ''));
    $('item-meta').textContent = meta.join('  ·  ');
    var badges = $('item-badges'); clear(badges);
    var rating = infoValue(it, 'Рейтинг').replace(/ \/ [\d,]+/g, '');
    each(rating.match(/(КП|IMDb) [\d.]+/g) || [], function (r) { badges.appendChild(el('span', 'chip rating', r)); });
    each(it.chips, function (c) { if (c !== year && !/^\d+\+$/.test(c)) badges.appendChild(el('span', 'chip', c)); });
    var age = infoValue(it, 'Возраст'); if (age) badges.appendChild(el('span', 'chip', age));
    var status = it.serial ? [infoValue(it, 'Статус'), infoValue(it, 'Добавлен') ? 'добавлен ' + infoValue(it, 'Добавлен') : ''].filter(function (x) { return x; }).join(', ') : '';
    if (status) badges.appendChild(el('span', 'chip muted', status));
    $('item-plot').textContent = it.plot;
    // director first: a long cast list is cut after 3 lines, the director must stay visible
    // (serials often have only "Создатель")
    var cast = infoValue(it, 'В ролях'), dir = infoValue(it, 'Режисс'), dirK = 'Режиссёр: ', castBox = $('item-cast'); clear(castBox);
    if (!dir) { dir = infoValue(it, 'Создатель'); dirK = 'Создатель: '; }
    // every name is a link (like on the site): OK opens the films with this person
    function people(list, mode, head) {
      each(list.split(', '), function (name, i) {
        name = name.replace(/^\s+|\s+$/g, ''); if (!name) return;
        if (i) castBox.appendChild(document.createTextNode(', '));
        var b = el('span', 'person focusable', name);
        b.setAttribute('data-q', name);
        b.onclick = function () {
          item.person = name;
          openSection('/item/search?query=' + encodeURIComponent(name) + '&mode=' + mode, head + name, false);
        };
        castBox.appendChild(b);
      });
    }
    if (dir) { castBox.appendChild(el('span', 'item-cast-k', dirK)); people(dir, 'director', dirK); }
    if (cast) { if (dir) castBox.appendChild(el('br')); castBox.appendChild(el('span', 'item-cast-k', 'В ролях: ')); people(cast, 'actor', 'С участием: '); }
    var simBox = $('item-similar'), simRow = $('item-similar-row'); clear(simRow); simRow.kpSeen = {}; simRow.scrollLeft = 0;
    simBox.style.display = it.similar && it.similar.length ? '' : 'none';
    fill(simRow, it.similar || [], null);
    $('item-info').scrollTop = 0;

    var actions = $('item-actions'); clear(actions);
    var seasons = $('item-seasons'); clear(seasons);
    var eps = $('item-episodes'); clear(eps);

    if (it.serial) {
      var next = nextToWatch();
      var play = el('button', 'btn focusable primary', next ? ('▶ Смотреть S' + next.season + 'E' + next.number + (next.time > 30 && !next.watched ? ' с ' + fmtTime(next.time) : '')) : '▶ Смотреть');
      play.onclick = function () { if (next) playEpisode(item.episodes, item.episodes.indexOf(next)); };
      actions.appendChild(play);
    } else {
      each(it.episodes, function (v, i) {
        var multi = it.episodes.length > 1;
        var label = multi ? ('▶ Часть ' + v.number + (v.title ? ': ' + v.title : '')) : (v.time > 30 && !v.watched ? '▶ Продолжить с ' + fmtTime(v.time) : '▶ Смотреть');
        var play = el('button', 'btn focusable primary', label);
        play.onclick = function () { playEpisode(it.episodes, i); };
        actions.appendChild(play);
        if (!multi && v.time > 30 && !v.watched) {
          var fromStart = el('button', 'btn focusable', 'С начала');
          fromStart.onclick = function () { playEpisode(it.episodes, i, 0); };
          actions.appendChild(fromStart);
        }
      });
    }
    if (it.trailer) {
      var tr = el('button', 'btn focusable', 'Трейлер');
      tr.onclick = function () {
        player.start({ trailer: true, episodes: [], index: 0, title: it.title + ' — трейлер',
          ep: { mediaId: 0, season: 0, number: 1, title: 'Трейлер', duration: 0, time: 0, watched: true, manifest: it.trailer } }, 0);
      };
      actions.appendChild(tr);
    }
    if (it.subscribed !== null) {
      var wl = el('button', 'btn focusable', it.subscribed ? '✓ Я смотрю' : '+ Я смотрю');
      wl.onclick = function () {
        var on = !it.subscribed;
        site.post((on ? '/watchlist/subscribe/' : '/watchlist/unsubscribe/') + it.id, {}, function (err) {
          if (err) return;
          it.subscribed = on; setText(wl, on ? '✓ Я смотрю' : '+ Я смотрю');
          toast(on ? 'Добавлено в «Я смотрю»' : 'Убрано из «Я смотрю»');
        });
      };
      actions.appendChild(wl);
    }
    if (!it.serial && it.episodes.length) {
      // a film: mark it watched / not watched by hand (all parts at once)
      var seenAll = true; each(it.episodes, function (v) { if (!v.watched) seenAll = false; });
      var sb = el('button', 'btn focusable seen-btn', seenAll ? '✓ Просмотрен' : 'Отметить просмотренным');
      sb.onclick = function () { markMedia(it.episodes, !seenAll, function () { return $('item-actions').querySelector('.seen-btn'); }); };
      actions.appendChild(sb);
    }
    if (it.favorites.length) {
      // like «Я смотрю»: "+ В закладки" / "✓ В закладках"
      var bm = el('button', 'btn focusable fav-btn', favLabel(it));
      bm.onclick = function () { showFavorites(); };
      actions.appendChild(bm);
    }

    if (it.serial) {
      each(it.seasons, function (s) {
        var b = el('button', 'btn focusable' + (s.number === item.season ? ' on' : ''), 'Сезон ' + s.number + (s.watched ? ' ✓' : ''));
        b.onclick = function () { selectSeason(s.number); };
        seasons.appendChild(b);
      });
      var cur = null; each(it.seasons, function (s) { if (s.number === item.season) cur = s; });
      if (cur && cur.id && item.episodes.length) {
        // like the site's "Я видел сезон / Не видел сезон": the first line of the episode list, OK switches
        var allSeen = true; each(item.episodes, function (v) { if (!v.watched) allSeen = false; });
        var sl = el('div', 'ep-line season-line');
        var st = el('div', 'ep focusable season-all', allSeen ? 'Снять отметки с сезона ' + cur.number : 'Отметить весь сезон ' + cur.number + ' просмотренным');
        st.onclick = function () { markSeason(cur, !allSeen); };
        sl.appendChild(st); eps.appendChild(sl);
      }
      each(item.episodes, function (ep, i) {
        var line = el('div', 'ep-line');
        var e = el('div', 'ep focusable' + (ep.watched ? ' watched' : ''));
        e.appendChild(document.createTextNode((ep.watched ? '✓ ' : '') + ep.number + '. ' + (ep.title || 'Эпизод ' + ep.number)));
        e.appendChild(el('span', 'ep-dur', fmtDur(ep.duration)));
        if (ep.time > 0 && ep.duration && !ep.watched) { var p = el('div', 'progress'); var i2 = el('i'); i2.style.width = Math.min(100, ep.time / ep.duration * 100) + '%'; p.appendChild(i2); e.appendChild(p); }
        e.onclick = function () { playEpisode(item.episodes, i); };
        line.appendChild(e);
        // → from an episode: its check box, OK = watched / not watched
        var mk = el('span', 'ep-mark focusable' + (ep.watched ? ' on' : ''), ep.watched ? '✓' : '');
        mk.title = ep.watched ? 'Просмотрено' : 'Не просмотрено';
        mk.onclick = function () { markMedia([ep], !ep.watched, function () { var m = $('item-episodes').querySelectorAll('.ep-mark'); return m[i]; }); };
        line.appendChild(mk);
        eps.appendChild(line);
      });
    }
    if (keepFocus) { var f = keepFocus(); if (f) focus(f); }
  }
  function selectSeason(n) {
    function show(list) {
      item.season = n; item.episodes = list;
      // focus stays on the chosen season's button, so ←/→ keep moving between seasons
      renderItem(function () { var on = $('item-seasons').querySelector('.btn.on'); return on || $('item-episodes').querySelector('.focusable'); });
    }
    if (item.cache[n]) return show(item.cache[n]);
    loadSeason(n, function (list) { if (list) show(list); });
  }
  function loadSeason(n, cb) {
    if (item.cache[n]) return cb(item.cache[n]);
    site.json('/item/playlist?id=' + item.data.id + '&season=' + n, function (err, j) {
      if (err) return cb(null);
      var s = P.seasonJson(j);
      if (!s.ok) { toast('Не удалось загрузить сезон ' + n); return cb(null); }
      item.cache[n] = s.episodes; cb(s.episodes);
    });
  }
  /* The episode to continue with: a started one in this season, else the first
     unwatched; on the season the site opened, trust the site's own choice. */
  function nextToWatch() {
    var eps = item.episodes, it = item.data;
    if (!eps.length) return null;
    if (item.season === it.currentSeason && it.startIndex >= 0 && eps[it.startIndex]) return eps[it.startIndex];
    for (var i = 0; i < eps.length; i++) if (eps[i].time > 0 && !eps[i].watched) return eps[i];
    for (i = 0; i < eps.length; i++) if (!eps[i].watched) return eps[i];
    return eps[0];
  }
  /* Watched marks by hand: the same request the site sends (POST /item/update-watching,
     media_id or season_id + c=1/0). After a change our own choice of the next episode
     is used instead of the one the site picked when the page was opened. */
  function markMedia(list, on, refocus) {
    var left = list.length, failed = false;
    each(list, function (v) {
      site.post('/item/update-watching', { media_id: v.mediaId, c: on ? 1 : 0 }, function (err) {
        if (err) failed = true; else v.watched = on;
        if (--left) return;
        if (failed) toast('Не удалось сохранить отметку');
        afterMark(refocus);
        if (!failed && (list.length > 1 || !item.data.serial)) toast(on ? 'Отмечено как просмотренное' : 'Отметка снята');
      });
    });
  }
  function markSeason(s, on) {
    site.post('/item/update-watching', { season_id: s.id, c: on ? 1 : 0 }, function (err) {
      if (err) { toast('Не удалось сохранить отметку'); return; }
      each(item.cache[s.number] || item.episodes, function (v) { v.watched = on; });
      toast(on ? 'Сезон ' + s.number + ' отмечен как просмотренный' : 'Отметки сезона ' + s.number + ' сняты');
      afterMark(function () { return $('item-episodes').querySelector('.season-all'); });   // stay on this season
    });
  }
  function afterMark(refocus) {
    var it = item.data;
    it.startIndex = -1;
    var all = !it.serial; each(it.serial ? [] : it.episodes, function (v) { if (!v.watched) all = false; });
    marksChanged(it, it.serial ? null : all);
    each(it.seasons || [], function (s) {
      var l = item.cache[s.number]; if (!l || !l.length) return;
      var all = true; each(l, function (v) { if (!v.watched) all = false; }); s.watched = all;
    });
    renderItem(refocus);
  }
  function favLabel(it) { var on = false; each(it.favorites, function (f) { if (f.on) on = true; }); return on ? '✓ В закладках' : '+ В закладки'; }
  function updateFavBtn() { var b = $('item-actions').querySelector('.fav-btn'); if (b) setText(b, favLabel(item.data)); }
  function showFavorites() {
    var it = item.data, buttons = [];
    if (it.favorites.length === 1) {
      // one bookmark folder: the button switches at once, like «Я смотрю»
      var f1 = it.favorites[0];
      site.post('/favorites/change', { id: f1.id, item_id: it.id }, function (err) {
        if (err) return;
        f1.on = !f1.on; updateFavBtn();
        toast(f1.on ? 'Добавлено в закладки' : 'Убрано из закладок');
      });
      return;
    }
    each(it.favorites, function (f) {
      var b = el('button', 'btn focusable', (f.on ? '☑ ' : '☐ ') + f.title);
      b.onclick = function () {
        site.post('/favorites/change', { id: f.id, item_id: it.id }, function (err) {
          if (err) return;
          f.on = !f.on; setText(b, (f.on ? '☑ ' : '☐ ') + f.title); updateFavBtn();
        });
      };
      buttons.push(b);
    });
    var close = el('button', 'btn focusable', 'Готово'); close.onclick = overlay.close; buttons.push(close);
    overlay.show('Папки закладок', buttons);
  }

  /* ---------- player ---------- */
  var video = $('video');
  var hlsLib = { state: 'none', waiters: [] };
  function loadHlsJs(cb) {
    if (window.Hls) return cb(true);
    if (hlsLib.state === 'failed' || !CFG.hlsjs) return cb(false);
    hlsLib.waiters.push(cb);
    if (hlsLib.state === 'loading') return;
    hlsLib.state = 'loading';
    var s = document.createElement('script');
    s.src = CFG.hlsjs;
    s.onload = function () { hlsLib.state = window.Hls ? 'ok' : 'failed'; var w = hlsLib.waiters; hlsLib.waiters = []; each(w, function (f) { f(!!window.Hls); }); };
    s.onerror = function () { hlsLib.state = 'failed'; var w = hlsLib.waiters; hlsLib.waiters = []; each(w, function (f) { f(false); }); };
    document.getElementsByTagName('head')[0].appendChild(s);
  }
  function nativeHls() { try { return !!video.canPlayType('application/vnd.apple.mpegurl'); } catch (e) { return false; } }
  function hlsJsOk() { return !!(window.Hls && window.Hls.isSupported && window.Hls.isSupported()); }

  var player = {
    ctx: null, hls: null, engine: '', osdTimer: null, markTimer: null, menuOpen: false, seekAcc: 0, seekTimer: null, lastSent: 0, completedSent: false,

    /* Remote: the first key press only shows the panel (OK also pauses), focus on ▶/❚❚.
       While the panel is shown the arrows move between its buttons (like the rest of
       the app), OK presses the focused one; on the progress bar ←/→ = 10 s; holding the key speeds the step up (see step).
       Media keys (play/pause, rewind, fast-forward) work at any time. */
    key: function (c) {
      if (isKey(c, KEY.BACK) || isKey(c, KEY.STOP)) { goBack(); return true; }
      if (isKey(c, KEY.PLAY) || isKey(c, KEY.PAUSE)) { player.togglePause(); return true; }
      if (isKey(c, KEY.REW)) { player.step(-1); return true; }
      if (isKey(c, KEY.FF)) { player.step(1); return true; }
      if (c === KEY.RED || c === KEY.GREEN || isKey(c, KEY.INFO)) { player.openMenu('subs'); return true; }
      if (c === KEY.YELLOW || c === KEY.BLUE || isKey(c, KEY.MENU)) { player.openMenu('settings'); return true; }
      if (c !== KEY.ENTER && c !== KEY.LEFT && c !== KEY.RIGHT && c !== KEY.UP && c !== KEY.DOWN) return false;
      var osd = $('player-osd');
      if (!player.osdShown() || !focused || !osd.contains(focused)) {
        player.showOsd(6000);
        focus($('ctl-play'));
        if (c === KEY.ENTER) player.togglePause();
        return true;
      }
      var onBar = focused === $('osd-bar');
      if (c === KEY.LEFT) { if (onBar) player.step(-1); else move('left'); }
      else if (c === KEY.RIGHT) { if (onBar) player.step(1); else move('right'); }
      else if (c === KEY.UP) move('up');
      else if (c === KEY.DOWN) move('down');
      else if (c === KEY.ENTER) { if (onBar) player.togglePause(); else player.ctl(focused.getAttribute('data-ctl')); }
      player.showOsd(6000);
      return true;
    },
    osdShown: function () { return /\bshow\b/.test($('player-osd').className); },
    /* what a panel button does (remote OK or a pointer click) */
    ctl: function (c) {
      if (c === 'back') return goBack();
      if (c === 'rew') player.step(-1);
      else if (c === 'ff') player.step(1);
      else if (c === 'prev') player.jump(-1);
      else if (c === 'next') player.jump(1);
      else if (c === 'episodes') return player.openEpisodes();
      else if (c === 'subs') return player.openMenu('subs');
      else if (c === 'menu') return player.openMenu('settings');
      else player.togglePause();
    },
    /* previous / next episode (next may go to the next season) */
    jump: function (d) {
      var c = player.ctx; if (!c) return;
      if (d < 0) { if (c.index > 0) playEpisode(c.episodes, c.index - 1, null); return; }
      nextEpisode(c, function (list, idx) { if (list) playEpisode(list, idx, null); else toast('Это последняя серия'); });
    },
    /* list of episodes of the current season / parts of the film */
    openEpisodes: function () {
      var c = player.ctx; if (!c) return;
      var m = $('player-menu'); clear(m);
      m.appendChild(el('h2', null, item.data && item.data.serial ? 'Сезон ' + c.ep.season : 'Части'));
      var cur = null;
      each(c.episodes, function (ep, i) {
        var b = el('button', 'btn focusable' + (i === c.index ? ' on' : ''), (ep.watched ? '✓ ' : '') + ep.number + '. ' + (ep.title || 'Эпизод ' + ep.number));
        b.onclick = function () { player.closeMenu(); if (i !== c.index) playEpisode(c.episodes, i, null); };
        m.appendChild(b); if (i === c.index) cur = b;
      });
      player.showMenu(cur);
    },
    showMenu: function (first) {
      var m = $('player-menu');
      player.menuBack = focused;
      m.className = 'player-menu show'; player.menuOpen = true;
      var f = first || m.querySelector('.btn.on') || m.querySelector('.focusable');
      focus(f);
      if (f) { var top = f.offsetTop - 200; m.scrollTop = top > 0 ? top : 0; }
    },
    showOsd: function (ms) {
      $('player-osd').className = 'player-osd show';
      clearTimeout(player.osdTimer);
      player.osdTimer = setTimeout(function () { if (!video.paused && !player.menuOpen) $('player-osd').className = 'player-osd'; }, ms || 3000);
    },
    msg: function (text) { var m = $('player-msg'); m.textContent = text || ''; m.className = 'player-msg' + (text ? ' show' : ''); },
    togglePause: function () { if (video.paused) video.play(); else { video.pause(); player.mark(true); } player.showOsd(); },
    /* One press of ←/→ (or ⏪/⏩) = 10 s. Holding the key (the TV repeats it) or pressing
       again and again without a pause makes the step grow with the time held:
       10 s → 30 s → 1 min → 2 min → 5 min. A pause of 0.6 s (then the jump is made) or the
       other direction starts again from 10 s. The step is scaled by the time since the previous press
       (one full step per 0.2 s), so the speed is the same whatever the TV's repeat rate. */
    STEPS: [[0, 10], [2000, 30], [4000, 60], [6000, 120], [9000, 300]],
    run: null,
    step: function (dir) {
      var now = +new Date(), r = player.run;
      if (!r || r.dir !== dir || now - r.last > 600) r = player.run = { dir: dir, start: now, last: 0 };
      var held = now - r.start, size = 10;
      for (var i = 0; i < player.STEPS.length; i++) if (held >= player.STEPS[i][0]) size = player.STEPS[i][1];
      var k = r.last ? Math.min(1, (now - r.last) / 200) : 1;
      r.last = now; r.size = size;
      player.seek(dir * size * k);
    },
    seek: function (d) {
      player.seekAcc += d; clearTimeout(player.seekTimer);
      var target = Math.max(0, Math.min((video.duration || 1e9) - 2, video.currentTime + player.seekAcc));
      $('osd-cur').textContent = fmtTime(target); $('osd-fill').style.width = (video.duration ? target / video.duration * 100 : 0) + '%';
      var diff = target - video.currentTime, r = player.run;
      $('osd-seek').textContent = Math.abs(diff) >= 1 ? (diff < 0 ? '−' : '+') + fmtTime(Math.abs(diff)) +
        (r && r.size > 10 ? '  ·  шаг ' + (r.size < 60 ? r.size + ' сек' : r.size / 60 + ' мин') : '') : '';
      player.showOsd();
      player.seekTimer = setTimeout(function () { video.currentTime = target; player.seekAcc = 0; player.run = null; $('osd-seek').textContent = ''; }, 600);
    },
    updateOsd: function () {
      if (player.seekAcc) return;
      $('osd-cur').textContent = fmtTime(video.currentTime); $('osd-dur').textContent = fmtTime(video.duration);
      $('osd-fill').style.width = (video.duration ? video.currentTime / video.duration * 100 : 0) + '%';
      var c = player.ctx;
      if (c && video.duration && !player.completedSent && video.currentTime / video.duration > 0.95) player.markWatched(true);
    },
    /* progress to the site, like its own player: only after the first minute */
    mark: function (force) {
      var c = player.ctx; if (!c || c.trailer) return;   // a trailer is not the film: nothing to save
      var t = Math.floor(video.currentTime || 0);
      if (t < 60) return;
      if (!force && Math.abs(t - player.lastSent) < 10) return;
      player.lastSent = t;
      site.post('/item/media-marktime', { media_id: c.ep.mediaId, time: t });
      c.ep.time = t;
    },
    markWatched: function (on) {
      var c = player.ctx; if (!c || c.trailer) return;
      player.completedSent = on;
      site.post('/item/update-watching', { media_id: c.ep.mediaId, c: on ? 1 : 0 });
      c.ep.watched = on;
      homeDirty = true;
    },

    /* ctx = { episodes, index, ep, title } */
    start: function (ctx, startTime, engine) {
      player.destroy();
      player.ctx = ctx; player.lastSent = 0; player.completedSent = ctx.ep.watched;
      ctx.startTime = startTime || 0;
      player.fillMeta(ctx);
      player.msg('Загрузка…');
      if (current !== 'player') showScreen('player');
      var want = engine || settings.engine;
      if (want === 'native' || (want === 'auto' && ctx.triedHlsJs)) return player.startNative();
      loadHlsJs(function (ok) {
        if (player.ctx !== ctx) return;
        if (ok && hlsJsOk()) player.startHlsJs();
        else player.startNative();
      });
    },
    fillMeta: function (ctx) {
      var it = item.data || {}, ep = ctx.ep, pad = function (n) { return (n < 10 ? '0' : '') + n; };
      $('osd-title').textContent = it.title || ctx.title;
      $('osd-orig').textContent = it.orig || '';
      $('osd-year').textContent = it.info ? (infoValue(it, 'Год') || '').replace(/\D.*$/, '') : '';
      $('osd-ep').textContent = ctx.trailer ? 'Трейлер' : it.serial ? 'S' + pad(ep.season) + 'E' + pad(ep.number) + (ep.title ? ' · ' + ep.title : '') : (ctx.episodes.length > 1 ? 'Часть ' + ep.number : '');
      var img = $('osd-poster'); if (it.poster) { img.src = it.poster; img.style.display = ''; } else img.style.display = 'none';
      var many = !ctx.trailer && (it.serial || ctx.episodes.length > 1);
      each(['ctl-prev', 'ctl-next', 'ctl-episodes'], function (id) { $(id).className = 'ctl focusable' + (many ? '' : ' hidden-ctl'); });
      if (many && ctx.index === 0) $('ctl-prev').className += ' hidden-ctl';
    },
    startNative: function () {
      var c = player.ctx; player.engine = 'native'; c.triedNative = true;
      $('osd-info').textContent = '';
      video.src = c.ep.manifest;
      video.load();
      player.afterLoad();
      var again = function () { if (player.ctx === c && player.engine === 'native') player.applySubs(); };
      try { if (video.textTracks && video.textTracks.addEventListener) video.textTracks.addEventListener('addtrack', again); } catch (e) {}
      each([1000, 3000, 8000], function (ms) { setTimeout(again, ms); });
    },
    startHlsJs: function () {
      var c = player.ctx; player.engine = 'hls.js'; c.triedHlsJs = true;
      $('osd-info').textContent = '';
      var hls = new window.Hls({ startPosition: c.startTime > 0 ? c.startTime : -1, maxBufferLength: 60, capLevelToPlayerSize: false });
      player.hls = hls;
      hls.on(window.Hls.Events.ERROR, function (ev, data) {
        if (!data.fatal || player.hls !== hls) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) { try { hls.recoverMediaError(); return; } catch (e) {} }
        player.fail('hls.js: ' + data.details);
      });
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () { player.applyPrefs(); });
      hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, function () { player.applySubs(); });
      hls.loadSource(c.ep.manifest);
      hls.attachMedia(video);
      player.afterLoad(true);
    },
    onMeta: null,
    /* playback speed: the chosen one (1× by default) is kept for every video and
       restored if something else (e.g. the TV's own fast-forward key) changes it */
    SPEEDS: [0.5, 0.75, 1, 1.25, 1.5, 2],
    speed: function () { var v = parseFloat(settings.speed); return v > 0 ? v : 1; },
    applySpeed: function () {
      var v = player.speed();
      player.settingRate = true;
      try { video.defaultPlaybackRate = v; video.playbackRate = v; } catch (e) {}
      player.settingRate = false;
      player.showSpeed();
    },
    showSpeed: function () {
      var v = player.speed();   // only a non-normal speed is shown; the player name is not
      $('osd-info').textContent = v !== 1 ? 'скорость ' + String(v).replace('.', ',') + '×' : '';
    },
    afterLoad: function (startHandled) {
      var c = player.ctx;
      player.onMeta = function () {
        if (player.ctx !== c) return;
        if (!startHandled && c.startTime > 0) { try { video.currentTime = c.startTime; } catch (e) {} }
        if (player.engine === 'native') player.applyPrefs();
        player.applySpeed();
        player.msg('');
      };
      video.addEventListener('loadedmetadata', player.onMeta);
      player.applySpeed();
      var p = video.play(); if (p && p['catch']) p['catch'](function () {});
      player.showOsd(5000);
      clearInterval(player.markTimer);
      player.markTimer = setInterval(function () { if (!video.paused && !video.ended) player.mark(); }, 30000);
    },
    /* playback failed: try the other engine once, then give up */
    fail: function (why) {
      var c = player.ctx; if (!c) return;
      var t = video.currentTime || c.startTime;
      if (player.engine === 'hls.js' && !c.triedNative) { toast('hls.js не смог (' + why + '), пробую встроенный плеер', 4000); return player.start(c, t, 'native'); }
      if (player.engine === 'native' && !c.triedHlsJs && settings.engine !== 'native') { toast('Встроенный плеер не смог, пробую hls.js', 4000); return player.start(c, t, 'hlsjs'); }
      player.msg('Не удалось воспроизвести (' + why + ')');
    },
    destroy: function () {
      clearInterval(player.markTimer);
      if (player.onMeta) { video.removeEventListener('loadedmetadata', player.onMeta); player.onMeta = null; }
      if (player.hls) { try { player.hls.destroy(); } catch (e) {} player.hls = null; }
      try { video.pause(); } catch (e) {}
      video.removeAttribute('src'); try { video.load(); } catch (e) {}
    },
    stop: function (silent) {
      if (player.ctx && !silent) player.mark(true);
      player.destroy();
      player.closeMenu(); player.msg('');
      var c = player.ctx; player.ctx = null;
      if (c && current === 'player' && item.data) renderItem(function () { return $('item-actions').querySelector('.btn'); });
    },

    /* ----- audio / subtitles / quality ----- */
    audioList: function () {
      var out = [];
      if (player.hls) each(player.hls.audioTracks, function (t, i) { out.push({ name: t.name || ('Дорожка ' + (i + 1)), lang: t.lang || '', on: player.hls.audioTrack === i, pick: function () { player.hls.audioTrack = i; } }); });
      else if (video.audioTracks) for (var i = 0; i < video.audioTracks.length; i++) (function (i) {
        var t = video.audioTracks[i];
        out.push({ name: t.label || t.language || ('Дорожка ' + (i + 1)), lang: t.language || '', on: t.enabled, pick: function () { for (var k = 0; k < video.audioTracks.length; k++) video.audioTracks[k].enabled = (k === i); } });
      })(i);
      return out;
    },
    subsList: function () {
      var out = [];
      if (player.hls) each(player.hls.subtitleTracks, function (t, i) { out.push({ name: t.name || t.lang, lang: t.lang || '', on: player.hls.subtitleTrack === i, pick: function () { player.hls.subtitleDisplay = true; player.hls.subtitleTrack = i; } }); });
      else if (video.textTracks) for (var i = 0; i < video.textTracks.length; i++) (function (i) {
        var t = video.textTracks[i];
        if (t.kind !== 'subtitles' && t.kind !== 'captions') return;
        out.push({ name: t.label || t.language, lang: t.language || '', on: t.mode === 'showing', pick: function () { for (var k = 0; k < video.textTracks.length; k++) video.textTracks[k].mode = k === i ? 'showing' : 'disabled'; } });
      })(i);
      return out;
    },
    subsOff: function () {
      if (player.hls) { player.hls.subtitleTrack = -1; player.hls.subtitleDisplay = false; }
      if (video.textTracks) for (var k = 0; k < video.textTracks.length; k++) video.textTracks[k].mode = 'disabled';
    },
    /* re-apply the audio/subtitle choice remembered from earlier films */
    applyPrefs: function () {
      var list = player.audioList(), pick = null;
      if (settings.audio) each(list, function (a) { if (!pick && a.name === settings.audio) pick = a; });
      if (!pick && settings.audioLang) each(list, function (a) { if (!pick && a.lang === settings.audioLang) pick = a; });
      if (pick && !pick.on) { try { pick.pick(); } catch (e) {} }
      player.applySubs();
    },
    applySubs: function () {
      if (settings.subs === 'off') { try { player.subsOff(); } catch (e) {} return; }
      var pick = null;
      each(player.subsList(), function (s) { if (!pick && (s.name === settings.subs || s.lang === settings.subs)) pick = s; });
      if (pick && !pick.on) { try { pick.pick(); } catch (e) {} }
    },
    qualityList: function () {
      var out = [];
      if (!player.hls) return out;
      out.push({ name: 'Авто', on: player.hls.autoLevelEnabled, pick: function () { player.hls.currentLevel = -1; } });
      each(player.hls.levels, function (l, i) { out.push({ name: qualityName(l, i) + (l.bitrate ? ' (' + Math.round(l.bitrate / 100000) / 10 + ' Мбит/с)' : ''), on: !player.hls.autoLevelEnabled && player.hls.currentLevel === i, pick: function () { player.hls.currentLevel = i; } }); });
      return out;
    },

    openMenu: function (mode) {
      var m = $('player-menu'); clear(m);
      var c = player.ctx; if (!c) return;
      var subsMode = mode !== 'settings';
      function section(title, list, onPick) {
        if (!list.length) return;
        m.appendChild(el('h2', null, title));
        each(list, function (x) {
          var b = el('button', 'btn focusable' + (x.on ? ' on' : ''), x.name);
          b.onclick = function () { try { x.pick(); } catch (e) {} if (onPick) onPick(x); player.closeMenu(); };
          m.appendChild(b);
        });
      }
      var audio = subsMode ? player.audioList() : [];
      if (audio.length > 1) section('Звук', audio, function (x) { settings.audio = x.name; settings.audioLang = x.lang; saveSettings(); });
      else if (subsMode && player.engine === 'native') m.appendChild(el('h2', null, 'Звук: дорожки недоступны во встроенном плеере (Настройки → Плеер: hls.js)'));
      var subs = subsMode ? player.subsList() : [];
      subs = subs.map(function (x, i) { x.i = i; return x; }).sort(function (a, b) { return subsRank(a) - subsRank(b) || a.i - b.i; });
      if (subs.length) {
        subs.unshift({ name: 'Выключены', on: settings.subs === 'off', pick: function () { player.subsOff(); }, off: true });
        section('Субтитры', subs, function (x) { settings.subs = x.off ? 'off' : x.name; saveSettings(); });
      }
      if (subsMode) { if (!m.firstChild) m.appendChild(el('h2', null, 'Нет дорожек и субтитров')); return player.showMenu(); }
      section('Скорость', player.SPEEDS.map(function (v) {
        return { name: v === 1 ? 'Обычная (1×)' : String(v).replace('.', ',') + '×', on: player.speed() === v,
          pick: function () { settings.speed = v; saveSettings(); player.applySpeed(); toast('Скорость: ' + (v === 1 ? 'обычная' : String(v).replace('.', ',') + '×')); } };
      }));
      section('Качество', player.qualityList());
      m.appendChild(el('h2', null, 'Плеер: ' + player.engine));
      var other = player.engine === 'native' ? 'hlsjs' : 'native';
      var sw = el('button', 'btn focusable', other === 'native' ? 'Переключить на встроенный' : 'Переключить на hls.js');
      sw.onclick = function () { var t = video.currentTime; player.closeMenu(); c.triedNative = c.triedHlsJs = false; c.preferHlsJs = other === 'hlsjs'; player.start(c, t, other); };
      m.appendChild(sw);
      var mk = el('button', 'btn focusable', c.ep.watched ? 'Снять отметку «просмотрено»' : 'Отметить как просмотренное');
      mk.onclick = function () { player.markWatched(!c.ep.watched); toast(c.ep.watched ? 'Отмечено как просмотренное' : 'Отметка снята'); player.closeMenu(); };
      m.appendChild(mk);
      player.showMenu();
    },
    closeMenu: function () {
      if (!player.menuOpen) return;
      $('player-menu').className = 'player-menu'; player.menuOpen = false;
      if (player.menuBack && current === 'player') { focus(player.menuBack); player.showOsd(6000); }
    }
  };
  /* Mouse / pointer mode (the TV browser turns the remote into a cursor and OK into
     a click): click on the picture = pause, on-screen buttons, click on the bar = seek. */
  $('screen-player').addEventListener('click', function (ev) {
    var t = ev.target;
    if ($('player-menu').contains(t)) return;           // menu buttons handle themselves
    if (player.menuOpen) { player.closeMenu(); return; }
    while (t && t !== this && !(t.getAttribute && t.getAttribute('data-ctl')) && t.id !== 'osd-bar') t = t.parentNode;
    if (t && t.id === 'osd-bar') {
      var r = t.getBoundingClientRect();
      if (video.duration) { video.currentTime = Math.max(0, Math.min(video.duration - 2, (ev.clientX - r.left) / r.width * video.duration)); }
      player.showOsd(); return;
    }
    var c = t && t.getAttribute ? t.getAttribute('data-ctl') : null;
    player.ctl(c);
    if (current === 'player' && !player.menuOpen) player.showOsd(4000);
  });
  $('screen-player').addEventListener('mousemove', function () { if (current === 'player' && !player.menuOpen) player.showOsd(3000); });
  function updatePlayBtn() { each([$('ctl-play'), $('ctl-play2')], function (b) { setText(b, video.paused ? '▶' : '❚❚'); }); }
  video.addEventListener('play', updatePlayBtn);
  video.addEventListener('pause', updatePlayBtn);
  video.addEventListener('timeupdate', player.updateOsd);
  video.addEventListener('waiting', function () { player.msg('Буферизация…'); });
  video.addEventListener('playing', function () { player.msg(''); });
  video.addEventListener('error', function () {
    if (!player.ctx || player.engine !== 'native') return;
    player.fail('код ' + (video.error && video.error.code));
  });
  video.addEventListener('ratechange', function () {
    // keep the chosen speed: the TV may change it on its own (its fast-forward key)
    if (player.settingRate || !player.ctx || current !== 'player') return;
    if (video.playbackRate > 0 && Math.abs(video.playbackRate - player.speed()) > 0.01) setTimeout(player.applySpeed, 0);
  });
  video.addEventListener('ended', function () {
    var c = player.ctx; if (!c) return;
    if (c.trailer) return goBack();
    if (!player.completedSent) player.markWatched(true);
    if (settings.autonext && item.data && item.data.serial) {
      nextEpisode(c, function (list, idx) {
        if (list) { toast('Следующая серия: S' + list[idx].season + 'E' + list[idx].number); playEpisode(list, idx, 0); }
        else goBack();
      });
      return;
    }
    goBack();
  });
  function nextEpisode(c, cb) {
    if (c.index + 1 < c.episodes.length) return cb(c.episodes, c.index + 1);
    var seasons = item.data.seasons, cur = c.ep.season, nextS = null;
    each(seasons, function (s) { if (nextS === null && s.number > cur) nextS = s.number; });
    if (nextS === null) return cb(null);
    loadSeason(nextS, function (list) {
      if (!list || !list.length) return cb(null);
      item.season = nextS; item.episodes = list;
      cb(list, 0);
    });
  }
  function playEpisode(list, idx, from) {
    var ep = list[idx], it = item.data;
    if (!ep) return;
    if (!ep.manifest) { toast('Нет ссылки на видео'); return; }
    var title = it.title + (it.serial ? ' — S' + ep.season + 'E' + ep.number + (ep.title ? ' «' + ep.title + '»' : '') : (list.length > 1 ? ' — часть ' + ep.number : ''));
    var t = from != null ? from : ((!ep.watched && ep.time > 30 && (!ep.duration || ep.time < ep.duration - 60)) ? ep.time : 0);
    if (t > 0) toast('Продолжаю с ' + fmtTime(t), 4000);
    player.start({ episodes: list, index: idx, ep: ep, title: title }, t);
  }

  function qualityName(l, i) {
    var w = l.width || 0;
    if (w >= 3800) return '4K';
    if (w >= 1900) return '1080p';
    if (w >= 1260) return '720p';
    if (w >= 700) return '480p';
    return l.height ? l.height + 'p' : 'Уровень ' + (i + 1);
  }
  /* subtitles: Russian, English, Ukrainian first, the rest as the site lists them */
  function subsRank(s) { var l = (s.lang || s.name || '').toLowerCase().slice(0, 3); return l === 'rus' ? 0 : l === 'eng' ? 1 : l === 'ukr' ? 2 : 3; }

  /* ---------- settings ---------- */
  function openSettings() {
    var box = $('settings-box'); clear(box);
    box.appendChild(el('h1', null, 'Настройки'));
    box.appendChild(el('h2', null, 'Плеер'));
    each([['auto', 'Авто (hls.js, при сбое встроенный)'], ['native', 'Встроенный в ТВ'], ['hlsjs', 'Только hls.js']], function (s) {
      var b = el('button', 'btn focusable' + (settings.engine === s[0] ? ' on' : ''), s[1]);
      b.onclick = function () { settings.engine = s[0]; saveSettings(); openSettings(); };
      box.appendChild(b);
    });
    box.appendChild(el('h2', null, 'Автопереход к следующей серии'));
    var an = el('button', 'btn focusable', settings.autonext ? 'Включён' : 'Выключен');
    an.onclick = function () { settings.autonext = !settings.autonext; saveSettings(); openSettings(); };
    box.appendChild(an);
    box.appendChild(el('h2', null, 'Запомненные звук и субтитры'));
    var pr = el('button', 'btn focusable', 'Звук: ' + (settings.audio || 'по умолчанию') + ' · Субтитры: ' + (settings.subs === 'off' ? 'выкл.' : settings.subs) + ' — сбросить');
    pr.onclick = function () { settings.audio = ''; settings.audioLang = ''; settings.subs = 'off'; saveSettings(); openSettings(); toast('Сброшено'); };
    box.appendChild(pr);
    box.appendChild(el('h2', null, 'Аккаунт' + (auth.user ? ': ' + auth.user : '')));
    var lo = el('button', 'btn focusable', 'Выйти из аккаунта на этом ТВ');
    lo.onclick = function () { auth.session = null; store.del('session'); homeLoaded = false; openLogin(); };
    box.appendChild(lo);
    var rl = el('button', 'btn focusable', 'Обновить главную');
    rl.onclick = function () { homeLoaded = false; openHome(); };
    box.appendChild(rl);
    var ex = el('button', 'btn focusable', 'Выход из приложения');
    ex.onclick = exitApp;
    box.appendChild(ex);
    box.appendChild(el('h2', null, 'Плитка Kinowatch на главном экране ТВ'));
    var ti = el('button', 'btn focusable', 'Установить плитку');
    var tiOut = el('div', 'info', tvApiReport());
    ti.onclick = function () { installTile(tiOut); };
    box.appendChild(ti);
    box.appendChild(tiOut);
    var mse = !!(window.MediaSource || window.WebKitMediaSource);
    box.appendChild(el('div', 'info',
      'Прокси: ' + PROXY + '\n' +
      'Браузер: ' + navigator.userAgent + '\n' +
      'HLS встроенный: ' + (nativeHls() ? video.canPlayType('application/vnd.apple.mpegurl') : 'нет') +
      ' · MediaSource: ' + (mse ? 'да' : 'нет') + ' · hls.js: ' + (window.Hls ? (hlsJsOk() ? 'загружен, работает' : 'загружен, НЕ поддерживается') : 'не загружен') +
      ' · audioTracks: ' + (video.audioTracks ? 'да' : 'нет') + '\n' +
      'Последние кнопки пульта (keyCode): ' + lastKeys.join(', ')));
    showScreen('settings');
  }

  /* ---------- tile on the TV home screen (VIDAA browser API) ---------- */
  var TILE_ID = 'Kinowatchdebug';
  function tvCall(name) { try { var f = window[name]; return typeof f === 'function' ? String(f()) : '—'; } catch (e) { return 'ошибка: ' + e; } }
  function tvApiReport() {
    var names = [];
    try { for (var k in window) if (/^(Hisense|omi_|opera_omi|vowOS|hisense)/.test(k)) names.push(k); } catch (e) {}
    return 'Модель: ' + tvCall('Hisense_GetModelName') + ' · прошивка: ' + tvCall('Hisense_GetFirmWareVersion') +
      ' · страна: ' + tvCall('Hisense_GetCountryCode') + '\n' +
      'Hisense_installApp: ' + (typeof window.Hisense_installApp) + ' · omi_platform: ' + (typeof window.omi_platform) +
      ' · opera_omi: ' + (typeof window.opera_omi) + '\n' +
      'Функции ТВ: ' + (names.length ? names.sort().join(', ') : 'не найдены');
  }
  function refreshTvApps(id) {
    var m = { type: 'APPMessage', MsgType: 'appControl', action: 'updateAppState', source: 'browser', startAppType: 2,
      param: { event: 'AllAppsUpdate', SubModuleName: 'AllApps', startFrom: '', appInfo: id } };
    try { if (window.omi_platform) window.omi_platform.sendPlatformMessage(JSON.stringify(m));
      else if (window.opera_omi) window.opera_omi.sendPlatformMessage(JSON.stringify(m)); } catch (e) {}
  }
  function installTile(out) {
    var base = location.href.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
    var icon = base + 'icon.png';
    var say = function (t) { out.textContent = t + '\n\n' + tvApiReport(); toast(t, 6000); };
    if (typeof window.Hisense_installApp !== 'function') {
      return say('Телевизор не даёт этой странице устанавливать плитки (Hisense_installApp недоступна).');
    }
    say('Устанавливаю…');
    var answered = false;
    setTimeout(function () { if (!answered) say('Телевизор не ответил за 15 секунд. Проверьте конец списка приложений.'); }, 15000);
    try {
      window.Hisense_installApp(TILE_ID, 'Kinowatch', icon, icon, icon, base, 'store', function (status) {
        answered = true;
        if (status) say('Телевизор отказал в установке (код ' + status + ').');
        else { refreshTvApps(TILE_ID); say('Готово: плитка Kinowatch добавлена. Она в конце списка приложений.'); }
      });
    } catch (e) { answered = true; say('Ошибка при вызове установки: ' + e); }
  }

  /* ---------- scale 1920x1080 to the real screen ---------- */
  function fitScreen() {
    var w = window.innerWidth || 1920, h = window.innerHeight || 1080;
    var k = Math.min(w / 1920, h / 1080);
    var b = document.body.style;
    b.transformOrigin = b.webkitTransformOrigin = '0 0';
    b.transform = b.webkitTransform = 'translate(' + Math.round((w - 1920 * k) / 2) + 'px,' + Math.round((h - 1080 * k) / 2) + 'px) scale(' + k + ')';
  }
  fitScreen();
  window.addEventListener('resize', fitScreen);

  updatePlayBtn();

  /* ---------- boot ---------- */
  function boot() {
    if (!PROXY) { openLogin(); $('login-status').textContent = 'В config.js не указан адрес прокси (proxy).'; return; }
    if (auth.session) openHome(); else openLogin();
  }
  window.addEventListener('beforeunload', function () { if (current === 'player') player.mark(true); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && current === 'player') { video.pause(); player.mark(true); } });
  boot();
})();
