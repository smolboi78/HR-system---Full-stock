/* Fullstock Talent Pool frontend (vanilla JS, no build step). */
(function () {
  'use strict';

  var KEY_STORE = 'fullstock-talent-key';
  var BAND_ORDER = ['Junior w/ experience (3-5)', 'Mid (6-10)', 'Senior (10+)', 'Early (<3 yrs)', 'Unknown'];
  // Dropdown filters, one per column. Every column can be filtered.
  var FILTERS = [
    { key: 'school', label: 'University' },
    { key: 'function', label: 'Function' },
    { key: 'band', label: 'Experience band', order: BAND_ORDER },
    { key: 'industry', label: 'Current industry' },
    { key: 'industries', label: 'Industry (ever worked in)', multi: true },
    { key: 'company', label: 'Company' },
    { key: 'companySize', label: 'Company size' },
    { key: 'majorGroup', label: 'Major group' },
    { key: 'major', label: 'Major' },
    { key: 'gucLink', label: 'Degree type' },
    { key: 'location', label: 'Location' },
    { key: 'title', label: 'Job title' },
    { key: 'searchBatch', label: 'Batch' }
  ];
  var MULTI = { industries: true };
  function vals(c, key) {
    if (!MULTI[key]) return [c[key] || 'Not stated'];
    var v = (c[key] || '').split(' | ').filter(Boolean);
    return v.length ? v : ['Not yet checked'];
  }
  function exp(c) { try { return JSON.parse(c.experience || '[]') || []; } catch (e) { return []; } }
  var TABS = [
    { key: 'pool', label: 'Talent pool', desc: 'Every headhunted candidate who has not been marked irrelevant. Open a candidate to shortlist them or mark them irrelevant.' },
    { key: 'interviewed', label: 'Interviewed candidates', desc: 'Candidates from the pool who have been interviewed, with their interview date.' },
    { key: 'shortlisted', label: 'Shortlisted candidates', desc: 'Candidates Hesham shortlisted. Once an interview date is set, use the Interviewed button to move them to Interviewed.' },
    { key: 'targeted', label: 'Targeted companies search', desc: 'Commercial and purchasing staff found by searching target companies directly (Q-commerce: Amazon, noon, Talabat, Breadfast, Rabbit). Not filtered by university. Open a candidate to shortlist them or mark them irrelevant.' },
    { key: 'irrelevant', label: 'Irrelevant', desc: 'Candidates Hesham marked as not relevant. They are hidden from the talent pool and can be moved back at any time.' }
  ];
  function inTab(c, t) {
    var s = c.status || '';
    if (t === 'pool') return s !== 'irrelevant' && c.pool !== 'targeted';
    if (t === 'targeted') return s !== 'irrelevant' && c.pool === 'targeted';
    return s === t;
  }
  var COLUMNS = [
    { key: 'name', label: 'Name' },
    { key: 'title', label: 'Title' },
    { key: 'company', label: 'Company' },
    { key: 'industry', label: 'Industry' },
    { key: 'function', label: 'Function' },
    { key: 'school', label: 'University' },
    { key: 'major', label: 'Major' },
    { key: 'gradYear', label: 'Graduated', num: true },
    { key: 'band', label: 'Band' },
    { key: 'location', label: 'Location' }
  ];
  // The targeted-company tab has no education data, so it shows department and notes instead.
  var TARGET_COLUMNS = [
    { key: 'name', label: 'Name' },
    { key: 'title', label: 'Title' },
    { key: 'company', label: 'Company' },
    { key: 'function', label: 'Department' },
    { key: 'location', label: 'Location' },
    { key: 'notes', label: 'Notes' }
  ];
  var TARGET_FILTERS = ['company', 'function', 'location', 'title'];
  function cols() { return state.tab === 'targeted' ? TARGET_COLUMNS : COLUMNS; }
  function cell(c, key) {
    if (key === 'major') return '<td>' + esc(c.major) + (c.gucLink && c.gucLink !== 'Bachelor' ? ' <span class="pill flag">' + esc(c.gucLink) + '</span>' : '') + '</td>';
    if (key === 'gradYear') return '<td>' + esc(c.gradYear || '') + '</td>';
    if (key === 'band') return '<td><span class="pill">' + esc(c.band) + '</span></td>';
    if (key === 'title' || key === 'company' || key === 'notes') return '<td title="' + esc(c[key]) + '">' + esc(c[key]) + '</td>';
    return '<td>' + esc(c[key]) + '</td>';
  }
  var EXPORT_COLS = [
    ['name', 'Name'], ['title', 'Current title'], ['company', 'Company'], ['industry', 'Industry'],
    ['industries', 'Industries worked in'], ['expText', 'Work history'],
    ['companySize', 'Company size'], ['function', 'Function'], ['major', 'Major'], ['majorGroup', 'Major group'],
    ['gucLink', 'Degree type'], ['school', 'University'], ['gradYear', 'Graduation year'], ['yearsExp', 'Years since graduating'],
    ['band', 'Experience band'], ['location', 'Location'], ['linkedinUrl', 'LinkedIn'], ['searchBatch', 'Batch'],
    ['addedOn', 'Added on'], ['statusLabel', 'Status'], ['interviewDate', 'Interview date'], ['notes', 'Notes']
  ];
  var EDIT_FIELDS = [
    ['name', 'Name'], ['title', 'Current title'], ['company', 'Company'], ['industry', 'Industry'],
    ['companySize', 'Company size'], ['function', 'Function'], ['major', 'Major'], ['majorGroup', 'Major group'],
    ['gucLink', 'Degree type'], ['school', 'University'], ['gradYear', 'Graduation year'], ['band', 'Experience band'],
    ['location', 'Location'], ['linkedinUrl', 'LinkedIn URL'], ['searchBatch', 'Batch']
  ];

  var state = { all: [], f: {}, open: '', tab: 'pool', role: 'admin', ivDate: {}, q: '', yFrom: '', yTo: '', sort: 'name', dir: 1 };
  var app = document.getElementById('app');
  var modal = document.getElementById('modal');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
  function getKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } }
  function setKey(k) { try { localStorage.setItem(KEY_STORE, k); } catch (e) { /* ignore */ } }
  function clearKey() { try { localStorage.removeItem(KEY_STORE); } catch (e) { /* ignore */ } }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'show';
    clearTimeout(toast.h); toast.h = setTimeout(function () { t.className = ''; }, 2600);
  }
  function api(method, url, body) {
    var opts = { method: method, headers: { 'x-access-key': getKey() } };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { clearKey(); renderLogin('That access key did not work.'); throw new Error('Access key needed.'); }
        if (!r.ok) throw new Error(j.error || 'Something went wrong.');
        return j;
      });
    });
  }

  // ---------- data ----------
  function load() {
    return api('GET', '/api/me').then(function (m) {
      state.role = m.role || 'admin';
      return api('GET', '/api/candidates');
    }).then(function (j) { state.all = j.candidates || []; render(); });
  }
  function isAdmin() { return state.role === 'admin'; }
  function filtered(skipKey) {
    var q = state.q.trim().toLowerCase();
    var yf = parseInt(state.yFrom, 10), yt = parseInt(state.yTo, 10);
    return state.all.filter(function (c) {
      if (!inTab(c, state.tab)) return false;
      for (var k in state.f) {
        var sel = state.f[k];
        if (k === skipKey || !sel || !sel.length) continue;
        if (state.tab === 'targeted' && TARGET_FILTERS.indexOf(k) < 0) continue;
        var cv = vals(c, k);
        if (!sel.some(function (v) { return cv.indexOf(v) >= 0; })) return false;
      }
      if (state.tab === 'targeted') { yf = NaN; yt = NaN; }
      if (!isNaN(yf) && !(c.gradYear >= yf)) return false;
      if (!isNaN(yt) && !(c.gradYear <= yt)) return false;
      if (q) {
        var hay = [c.name, c.title, c.company, c.industry, c.industries, exp(c).map(function (e) { return e.company; }).join(' '), c.major, c.location, c.function, c.notes].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function counts(rows, key) {
    var m = {};
    rows.forEach(function (c) { vals(c, key).forEach(function (v) { m[v] = (m[v] || 0) + 1; }); });
    return m;
  }
  function sorted(rows) {
    var col = cols().filter(function (c) { return c.key === state.sort; })[0] || cols()[0];
    return rows.slice().sort(function (a, b) {
      var x = a[col.key], y = b[col.key];
      if (col.num) { x = x == null ? -Infinity : x; y = y == null ? -Infinity : y; return (x - y) * state.dir; }
      if (col.key === 'band') { return (BAND_ORDER.indexOf(x) - BAND_ORDER.indexOf(y)) * state.dir; }
      return String(x || '').localeCompare(String(y || ''), undefined, { sensitivity: 'base' }) * state.dir;
    });
  }

  // ---------- views ----------
  function renderLogin(err) {
    document.getElementById('side').innerHTML = '';
    document.body.classList.add('nologin');
    app.innerHTML =
      '<div class="login"><div class="top"><div class="muted" style="color:var(--ink);font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">Fullstock HR</div><h1>Talent Pool</h1></div>' +
      '<form id="lf"><label for="k">Access key</label><input id="k" type="password" autocomplete="current-password" required>' +
      (err ? '<div class="err">' + esc(err) + '</div>' : '') +
      '<button class="btn dark" type="submit">Open</button></form></div>';
    document.getElementById('lf').addEventListener('submit', function (e) {
      e.preventDefault(); setKey(document.getElementById('k').value.trim()); load().catch(function () {});
    });
  }

  function barsHtml(key, title, order, limit) {
    var m = counts(filtered(key), key);
    var items = Object.keys(m).map(function (k) { return { k: k, n: m[k] }; });
    if (order) items.sort(function (a, b) { return order.indexOf(a.k) - order.indexOf(b.k); });
    else items.sort(function (a, b) { return b.n - a.n || a.k.localeCompare(b.k); });
    if (limit && items.length > limit) items = items.slice(0, limit);
    var max = Math.max.apply(null, items.map(function (i) { return i.n; }).concat([1]));
    return '<div class="card"><div class="cardhead"><h2>' + esc(title) + '</h2></div><div class="bars">' +
      (items.length ? items.map(function (i) {
        return '<button class="bar' + (isSel(key, i.k) ? ' sel' : '') + '" data-bar="' + esc(key) + '" data-val="' + esc(i.k) + '" title="Filter by ' + esc(i.k) + '">' +
          '<span class="lab">' + esc(i.k) + '</span><span class="track"><span class="fill" style="width:' + (i.n / max * 100) + '%"></span></span><span class="n">' + i.n + '</span></button>';
      }).join('') : '<div class="muted">No candidates match.</div>') + '</div></div>';
  }

  function render() {
    var rows = filtered();
    var total = state.all.filter(function (c) { return inTab(c, state.tab); }).length;
    var viewed = state.all.filter(function (c) { return c.viewedAt; }).length;
    var tab = TABS.filter(function (t) { return t.key === state.tab; })[0];
    document.body.classList.remove('nologin');
    renderSide();
    var midSenior = rows.filter(function (c) { return c.band === 'Mid (6-10)' || c.band === 'Senior (10+)'; }).length;
    var inds = Object.keys(counts(rows, 'industry')).length;
    var anyFilter = state.q || state.yFrom || state.yTo || Object.keys(state.f).some(function (k) { return state.f[k] && state.f[k].length; });

    var html =
      '<header class="hero"><div class="brandrow"><img src="img/fullstock-logo.png" alt="Fullstock"><div><div class="k">Fullstock HR</div><h1>Talent Pool</h1>' +
      '<p>Headhunted university alumni. Mid and senior level and juniors with experience.</p></div></div>' +
      '<div class="actions">' + (isAdmin() ? '<button class="btn dark" id="add">Add candidate</button>' : '') + '<button class="btn ghost" id="xls">Export to Excel</button></div></header>' +
      '<section class="tabintro"><h2>' + esc(tab.label) + '</h2><p>' + esc(tab.desc) + '</p></section>' +
      '<section class="kpis">' +
      '<div class="kpi dark"><div class="l">' + (anyFilter ? 'Matching filters' : state.tab === 'pool' ? 'Candidates in pool' : 'Candidates in this tab') + '</div><div class="v">' + rows.length + '</div></div>' +
      '<div class="kpi"><div class="l">' + (state.tab === 'pool' ? 'Total in pool' : 'Total in this tab') + '</div><div class="v">' + total + '</div></div>' +
      '<div class="kpi"><div class="l">Viewed candidates</div><div class="v">' + viewed + '</div><div class="h">Opened by Hesham</div></div>' +
      (state.tab === 'targeted'
        ? '<div class="kpi"><div class="l">Companies</div><div class="v">' + Object.keys(counts(rows, 'company')).length + '</div></div>' +
          '<div class="kpi"><div class="l">Purchasing / procurement</div><div class="v">' + rows.filter(function (c) { return c.function === 'Purchasing / Procurement'; }).length + '</div></div>'
        : '<div class="kpi"><div class="l">Mid or senior (6+ years)</div><div class="v">' + midSenior + '</div></div>' +
          '<div class="kpi"><div class="l">Industries</div><div class="v">' + inds + '</div></div>') +
      '</section>';

    html += '<section class="card"><div class="cardhead"><h2>Filters</h2>' + (anyFilter ? '<button class="btn small ghost" id="reset">Clear all filters</button>' : '') + '</div><div class="filters">' +
      '<label class="search">Search<input id="q" type="search" placeholder="Name, title, company, major, notes..." value="' + esc(state.q) + '" class="' + (state.q ? 'on' : '') + '"></label>';
    FILTERS.filter(function (fd) { return state.tab !== 'targeted' || TARGET_FILTERS.indexOf(fd.key) >= 0; }).forEach(function (fd) {
      var m = counts(filtered(fd.key), fd.key);
      var keys = Object.keys(m);
      (state.f[fd.key] || []).forEach(function (v) { if (keys.indexOf(v) < 0) keys.push(v); });
      keys.sort(fd.order ? function (a, b) { return fd.order.indexOf(a) - fd.order.indexOf(b); } : function (a, b) { return a.localeCompare(b); });
      var sel = state.f[fd.key] || [];
      var lab = !sel.length ? 'All' : sel.length === 1 ? sel[0] : sel.length + ' selected';
      var open = state.open === fd.key;
      html += '<div class="ms' + (open ? ' open' : '') + '" data-ms="' + fd.key + '"><span class="mslab">' + esc(state.tab === 'targeted' && fd.key === 'function' ? 'Department' : fd.label) + '</span>' +
        '<button type="button" class="msbtn' + (sel.length ? ' on' : '') + '" data-msbtn="' + fd.key + '"><span>' + esc(lab) + '</span><span class="caret">▾</span></button>' +
        (open ? '<div class="mspanel"><div class="mstop"><span>' + sel.length + ' selected</span>' + (sel.length ? '<button type="button" class="link" data-msclear="' + fd.key + '">Clear</button>' : '') + '</div>' +
          keys.map(function (k) { return '<label class="opt"><input type="checkbox" data-msopt="' + fd.key + '" value="' + esc(k) + '"' + (sel.indexOf(k) >= 0 ? ' checked' : '') + '><span>' + esc(k) + '</span><em>' + (m[k] || 0) + '</em></label>'; }).join('') +
          '</div>' : '') + '</div>';
    });
    if (state.tab !== 'targeted') html += '<label>Graduation year<span class="yr"><input id="yf" type="number" placeholder="From" value="' + esc(state.yFrom) + '" class="' + (state.yFrom ? 'on' : '') + '"><input id="yt" type="number" placeholder="To" value="' + esc(state.yTo) + '" class="' + (state.yTo ? 'on' : '') + '"></span></label>';
    html += '</div></section>';

    html += state.tab === 'targeted'
      ? '<section class="breaks">' + barsHtml('company', 'By company') + barsHtml('function', 'By department') + barsHtml('location', 'By location', null, 10) + '</section>'
      : '<section class="breaks">' + barsHtml('industries', 'By industry ever worked in', null, 12) + barsHtml('industry', 'By current industry', null, 10) + barsHtml('band', 'By experience band', BAND_ORDER) +
      barsHtml('majorGroup', 'By major') + barsHtml('function', 'By function') + barsHtml('school', 'By university') + '</section>';

    var srt = sorted(rows);
    var extraHead = state.tab === 'interviewed' ? '<th>Interview date</th>' : state.tab === 'shortlisted' ? '<th>Interview</th>' : '';
    html += '<section class="card"><div class="cardhead"><h2>Candidates</h2><span class="muted">Showing ' + rows.length + ' of ' + total + '. Click a row for details.</span></div><div class="tablebox"><table class="pool"><thead><tr>' +
      cols().map(function (c) { return '<th data-sort="' + c.key + '">' + esc(c.label) + (state.sort === c.key ? '<span class="ar">' + (state.dir > 0 ? '▲' : '▼') + '</span>' : '') + '</th>'; }).join('') + extraHead +
      '</tr></thead><tbody>' +
      (srt.length ? srt.map(function (c) {
        return '<tr class="row" data-id="' + esc(c.id) + '">' +
          '<td><div class="nm">' + esc(c.name) + ((state.tab === 'pool' || state.tab === 'targeted') && c.status ? ' <span class="pill st-' + esc(c.status) + '">' + esc(c.status === 'shortlisted' ? 'Shortlisted' : 'Interviewed') + '</span>' : '') + '</div><div class="sub">' + (safeUrl(c.linkedinUrl) ? '<a href="' + esc(c.linkedinUrl) + '" target="_blank" rel="noopener" data-stop>LinkedIn</a>' : '') + (c.viewedAt ? '<span class="seen">Viewed</span>' : '') + '</div></td>' +
          cols().slice(1).map(function (col) { return cell(c, col.key); }).join('') + extraCell(c) + '</tr>';
      }).join('') : '<tr><td colspan="' + (cols().length + 1) + '" class="empty">' + (state.all.some(function (c) { return inTab(c, state.tab); }) ? 'No candidates match these filters.' : 'No candidates in this tab yet.') + '</td></tr>') +
      '</tbody></table></div></section>' +
      '<p class="muted" style="font-size:12px">Industries come from the LinkedIn company page of every employer in each candidate\'s work history. Experience band is counted from the year of their first degree. <button class="btn small ghost" id="lock" style="margin-left:8px">Lock</button></p>';

    app.innerHTML = html;
    bind();
  }

  function bind() {
    app.querySelectorAll('select[data-f]').forEach(function (s) {
      s.addEventListener('change', function () { state.f[s.dataset.f] = s.value ? [s.value] : []; render(); });
    });
    var q = document.getElementById('q');
    q.addEventListener('input', function () {
      state.q = q.value; var pos = q.selectionStart; render();
      var n = document.getElementById('q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    });
    ['yf', 'yt'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return; // the targeted-companies tab has no graduation year inputs
      el.addEventListener('change', function () { state[id === 'yf' ? 'yFrom' : 'yTo'] = el.value; render(); });
    });
    app.querySelectorAll('[data-msbtn]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); state.open = state.open === b.dataset.msbtn ? '' : b.dataset.msbtn; render(); });
    });
    app.querySelectorAll('[data-msopt]').forEach(function (cb) {
      cb.addEventListener('change', function () { toggle(cb.dataset.msopt, cb.value); keepScroll(render); });
    });
    app.querySelectorAll('[data-msclear]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); state.f[b.dataset.msclear] = []; render(); });
    });
    app.querySelectorAll('.mspanel').forEach(function (p) { p.addEventListener('click', function (e) { e.stopPropagation(); }); });
    var reset = document.getElementById('reset');
    if (reset) reset.addEventListener('click', function () { state.f = {}; state.q = ''; state.yFrom = ''; state.yTo = ''; render(); });
    app.querySelectorAll('[data-bar]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.dataset.bar, v = b.dataset.val;
        toggle(k, v); render();
      });
    });
    app.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        if (state.sort === th.dataset.sort) state.dir = -state.dir; else { state.sort = th.dataset.sort; state.dir = 1; }
        render();
      });
    });
    app.querySelectorAll('tr.row').forEach(function (tr) {
      tr.addEventListener('click', function (e) { if (e.target.closest('[data-stop]')) return; openDetail(tr.dataset.id); });
    });
    document.getElementById('xls').addEventListener('click', exportXlsx);
    var addB = document.getElementById('add'); if (addB) addB.addEventListener('click', function () { openEdit(null); });
    app.querySelectorAll('[data-ivdate]').forEach(function (inp) {
      inp.addEventListener('click', function (e) { e.stopPropagation(); });
      inp.addEventListener('input', function () {
        state.ivDate[inp.dataset.ivdate] = inp.value;
        var b = app.querySelector('[data-ivgo="' + inp.dataset.ivdate + '"]'); if (b) b.disabled = !inp.value;
      });
    });
    app.querySelectorAll('[data-ivgo]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); markInterviewed(b.dataset.ivgo, state.ivDate[b.dataset.ivgo]); });
    });
    document.getElementById('lock').addEventListener('click', function () { clearKey(); renderLogin(); });
  }

  function fmtDate(d) {
    if (!d) return '';
    var p = String(d).slice(0, 10).split('-');
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return p.length === 3 ? (+p[2]) + ' ' + m[+p[1] - 1] + ' ' + p[0] : d;
  }
  function extraCell(c) {
    if (state.tab === 'interviewed') return '<td>' + esc(fmtDate(c.interviewDate)) + '</td>';
    if (state.tab !== 'shortlisted') return '';
    var v = state.ivDate[c.id] || c.interviewDate || '';
    return '<td class="ivcell" data-stop><input type="date" data-ivdate="' + esc(c.id) + '" value="' + esc(v) + '" title="Interview date">' +
      '<button class="btn small dark" data-ivgo="' + esc(c.id) + '"' + (v ? '' : ' disabled') + ' title="' + (v ? 'Move to Interviewed' : 'Set the interview date first') + '">Interviewed</button></td>';
  }
  function renderSide() {
    var side = document.getElementById('side');
    side.innerHTML = '<div class="sidebrand"><span>Fullstock</span> Talent Pool</div><nav>' + TABS.map(function (t) {
      var n = state.all.filter(function (c) { return inTab(c, t.key); }).length;
      return '<button class="tab' + (state.tab === t.key ? ' on' : '') + '" data-tab="' + t.key + '"><span>' + esc(t.label) + '</span><em>' + n + '</em></button>';
    }).join('') + '</nav><div class="sidefoot">' + (isAdmin() ? 'Signed in as HR' : 'Signed in as Hesham') + '</div>';
    side.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.dataset.tab; state.open = ''; render(); window.scrollTo(0, 0); });
    });
  }
  function setStatus(c, status, date) {
    return api('POST', '/api/candidates/' + c.id + '/status', { status: status, interviewDate: date || '' }).then(function (u) {
      for (var k in u) c[k] = u[k];
      var msg = { shortlisted: 'Moved to Shortlisted', irrelevant: 'Moved to Irrelevant', interviewed: 'Moved to Interviewed', '': 'Moved back to the talent pool' }[status];
      toast(msg); render();
    }).catch(function (e) { toast(e.message); });
  }
  function markInterviewed(id, date) {
    var c = byId(id); if (!c) return;
    if (!date) { toast('Set the interview date first.'); return; }
    closeModal(); setStatus(c, 'interviewed', date);
  }

  function isSel(k, v) { return (state.f[k] || []).indexOf(v) >= 0; }
  function toggle(k, v) {
    var a = (state.f[k] || []).slice(), i = a.indexOf(v);
    if (i >= 0) a.splice(i, 1); else a.push(v);
    state.f[k] = a;
  }
  function keepScroll(fn) {
    var p = document.querySelector('.ms.open .mspanel'), t = p ? p.scrollTop : 0;
    fn(); var n = document.querySelector('.ms.open .mspanel'); if (n) n.scrollTop = t;
  }

  function byId(id) { return state.all.filter(function (c) { return c.id === id; })[0]; }
  function closeModal() { modal.innerHTML = ''; }

  function statusBox(c) {
    var s = c.status || '';
    var b = function (id, label, cls) { return '<button class="btn small ' + (cls || '') + '" id="' + id + '">' + label + '</button>'; };
    var head = s ? '<div class="stnow">Status: <b>' + esc({ shortlisted: 'Shortlisted', irrelevant: 'Irrelevant', interviewed: 'Interviewed' }[s]) + '</b>' + (c.statusBy ? ' by ' + esc(c.statusBy) : '') + (s === 'interviewed' && c.interviewDate ? ', interviewed on ' + esc(fmtDate(c.interviewDate)) : '') + '</div>' : '';
    var btns = '';
    if (s === '') btns = b('st-short', 'Shortlist', 'dark') + b('st-irr', 'Irrelevant', 'danger');
    if (s === 'shortlisted') btns = '<label class="ivpick">Interview date<input type="date" id="st-date" value="' + esc(c.interviewDate || '') + '"></label>' + b('st-iv', 'Interviewed', 'dark') + b('st-irr', 'Irrelevant', 'danger') + b('st-pool', 'Back to pool', 'ghost');
    if (s === 'irrelevant') btns = b('st-short', 'Shortlist', 'dark') + b('st-pool', 'Back to pool', 'ghost');
    if (s === 'interviewed') btns = b('st-short', 'Back to Shortlisted', 'ghost');
    return '<div class="stbox">' + head + '<div class="actions">' + btns + '</div></div>';
  }
  function openDetail(id) {
    var c = byId(id); if (!c) return;
    if (state.role === 'hesham' && !c.viewedAt) {
      c.viewedAt = new Date().toISOString();
      api('POST', '/api/candidates/' + c.id + '/viewed').then(function () { render(); }).catch(function () {});
    }
    var fact = function (l, v) { return '<div><div class="l">' + esc(l) + '</div><div>' + (v ? esc(v) : '<span class="muted">Not stated</span>') + '</div></div>'; };
    modal.innerHTML = '<div class="overlay" id="ov"><div class="dialog" role="dialog" aria-modal="true">' +
      '<div class="dhead"><div><div class="k">' + esc(c.function || 'Candidate') + '</div><h2>' + esc(c.name) + '</h2><div>' + esc([c.title, c.company].filter(Boolean).join(' at ')) + '</div></div><button class="x" id="cx" aria-label="Close">×</button></div>' +
      '<div class="dbody">' + statusBox(c) + '<div class="facts">' +
      (c.pool === 'targeted'
        ? fact('Department', c.function) + fact('Location', c.location) + fact('Source', 'Targeted companies search') + fact('Batch', c.searchBatch) + fact('Added on', c.addedOn)
        : fact('Industry', c.industry) + fact('Company size', c.companySize) + fact('Location', c.location) +
          fact('Major', c.major) + fact('Degree type', c.gucLink) + fact('Graduated', c.gradYear) +
          fact('Experience band', c.band) + fact('Batch', c.searchBatch) + fact('Added on', c.addedOn)) +
      '</div>' + expHtml(c) + (safeUrl(c.linkedinUrl) ? '<a class="btn" href="' + esc(c.linkedinUrl) + '" target="_blank" rel="noopener" style="align-self:flex-start;text-decoration:none">Open LinkedIn profile</a>' : '') +
      '<div><div class="muted" style="font-size:12px;font-weight:600;margin-bottom:6px">Notes</div><div class="notes">' + (c.notes ? esc(c.notes) : '<span class="muted">No notes yet.</span>') + '</div></div></div>' +
      (isAdmin() ? '<div class="dfoot"><button class="btn danger small" id="del">Delete</button><div class="actions"><button class="btn small" id="ed">Edit</button></div></div>' : '') + '</div></div>';
    document.getElementById('cx').onclick = closeModal;
    document.getElementById('ov').onclick = function (e) { if (e.target.id === 'ov') closeModal(); };
    var on = function (id, fn) { var el = document.getElementById(id); if (el) el.onclick = fn; };
    on('st-short', function () { closeModal(); setStatus(c, 'shortlisted'); });
    on('st-irr', function () { closeModal(); setStatus(c, 'irrelevant'); });
    on('st-pool', function () { closeModal(); setStatus(c, ''); });
    on('st-iv', function () { markInterviewed(c.id, (document.getElementById('st-date') || {}).value); });
    var dt = document.getElementById('st-date'), ivb = document.getElementById('st-iv');
    if (dt && ivb) { ivb.disabled = !dt.value; dt.oninput = function () { ivb.disabled = !dt.value; }; }
    if (!isAdmin()) return;
    document.getElementById('ed').onclick = function () { openEdit(c); };
    document.getElementById('del').onclick = function () {
      if (!window.confirm('Delete ' + c.name + ' from the talent pool?')) return;
      api('DELETE', '/api/candidates/' + c.id).then(function () { closeModal(); toast('Deleted'); return load(); }).catch(function (e) { toast(e.message); });
    };
  }

  function expHtml(c) {
    var e = exp(c);
    if (!e.length) return '';
    return '<div><div class="muted" style="font-size:12px;font-weight:600;margin-bottom:6px">Work history and industries</div><table class="hist"><tbody>' +
      e.map(function (x) {
        return '<tr><td><b>' + esc(x.company) + '</b>' + (x.title ? '<div class="sub">' + esc(x.title) + '</div>' : '') + '</td><td>' + esc(x.industry || '') + '</td><td class="sub">' + esc([x.from, x.to].filter(Boolean).join(' to ')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function openEdit(c) {
    var isNew = !c; c = c || {};
    modal.innerHTML = '<div class="overlay" id="ov"><div class="dialog" role="dialog" aria-modal="true">' +
      '<div class="dhead"><div><div class="k">Talent Pool</div><h2>' + (isNew ? 'Add candidate' : 'Edit ' + esc(c.name)) + '</h2></div><button class="x" id="cx" aria-label="Close">×</button></div>' +
      '<form class="dbody" id="ef"><div class="form">' +
      EDIT_FIELDS.map(function (f) {
        return '<label>' + esc(f[1]) + '<input name="' + f[0] + '" value="' + esc(c[f[0]] == null ? '' : c[f[0]]) + '"' + (f[0] === 'name' ? ' required' : '') + '></label>';
      }).join('') +
      '<label class="wide">Notes<textarea name="notes" rows="4">' + esc(c.notes || '') + '</textarea></label></div>' +
      '<div class="actions"><button class="btn dark" type="submit">Save</button></div></form></div></div>';
    document.getElementById('cx').onclick = closeModal;
    document.getElementById('ef').addEventListener('submit', function (e) {
      e.preventDefault();
      var body = {};
      new FormData(e.target).forEach(function (v, k) { body[k] = v; });
      if (isNew && !body.addedOn) body.addedOn = new Date().toISOString().slice(0, 10);
      var p = isNew ? api('POST', '/api/candidates', body) : api('PUT', '/api/candidates/' + c.id, body);
      p.then(function () { closeModal(); toast('Saved'); return load(); }).catch(function (err) { toast(err.message); });
    });
  }

  function exportXlsx() {
    if (!window.XLSX) { toast('Excel export could not load. Check your connection.'); return; }
    var rows = sorted(filtered()).map(function (c) {
      var o = {}; var x = Object.assign({}, c, { statusLabel: c.status ? c.status.charAt(0).toUpperCase() + c.status.slice(1) : '', expText: exp(c).map(function (e) { return e.company + ' (' + (e.industry || '?') + (e.from ? ', ' + [e.from, e.to].filter(Boolean).join(' to ') : '') + ')'; }).join('; ') });
      EXPORT_COLS.forEach(function (ec) { o[ec[1]] = x[ec[0]] == null ? '' : x[ec[0]]; }); return o;
    });
    var ws = XLSX.utils.json_to_sheet(rows, { header: EXPORT_COLS.map(function (e) { return e[1]; }) });
    ws['!cols'] = EXPORT_COLS.map(function (e) { return { wch: e[0] === 'linkedinUrl' ? 45 : e[0] === 'notes' ? 40 : 22 }; });
    ws['!autofilter'] = { ref: ws['!ref'] };
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Talent Pool');
    XLSX.writeFile(wb, 'Fullstock Talent Pool ' + new Date().toISOString().slice(0, 10) + '.xlsx');
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeModal(); if (state.open) { state.open = ''; render(); } } });
  document.addEventListener('click', function () { if (state.open) { state.open = ''; render(); } });
  if (getKey()) load().catch(function () {}); else renderLogin();
})();
