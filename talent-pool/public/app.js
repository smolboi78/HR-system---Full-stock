/* Fullstock Talent Pool: central recruitment system (vanilla JS, no build step). */
(function () {
  'use strict';

  // ---------- constants ----------
  var BAND_ORDER = ['Junior w/ experience (3-5)', 'Mid (6-10)', 'Senior (10+)', 'Early (<3 yrs)', 'Unknown'];
  var FLOW = ['nesma', 'omar', 'hesham', 'phoned', 'scheduled', 'interviewed', 'offer', 'hired'];
  var ENDED = ['not_interested', 'rejected_after', 'rejected'];
  var NEEDS_REASON = { rejected: 1, rejected_after: 1, not_interested: 1 };
  var SEE_FROM = { hr: -1, level1: 0, level2: -1 };
  var MOVES = {
    level1: {
      // Omar moves people along the funnel like Nesma, except Hesham's own decisions (picking from Omar's shortlist, approving after the phone screen)
      nesma: ['omar', 'rejected'], omar: ['nesma', 'rejected'],
      hesham: ['phoned', 'scheduled', 'omar', 'rejected', 'not_interested'],
      phoned: ['scheduled', 'rejected', 'hesham'],
      scheduled: ['interviewed', 'rejected_after', 'rejected', 'not_interested', 'hesham'],
      interviewed: ['offer', 'rejected_after', 'not_interested'],
      offer: ['hired', 'not_interested', 'rejected_after'],
      hired: ['offer'], not_interested: ['nesma'], rejected_after: ['interviewed'], rejected: ['nesma']
    },
    level2: {
      omar: ['hesham', 'rejected'],
      hesham: ['omar', 'scheduled', 'rejected', 'not_interested'],
      phoned: ['approve', 'rejected'],
      scheduled: ['hesham', 'interviewed', 'rejected_after', 'rejected', 'not_interested'],
      interviewed: ['offer', 'rejected_after', 'not_interested'],
      offer: ['hired', 'not_interested', 'rejected_after']
    }
  };
  // What HR sees as the natural next steps from each stage (HR can move anywhere; these are the buttons).
  var HR_NEXT = {
    nesma: ['omar', 'rejected'],
    omar: ['hesham', 'nesma', 'rejected'],
    hesham: ['phoned', 'scheduled', 'omar', 'rejected', 'not_interested'],
    phoned: ['scheduled', 'approve', 'rejected', 'hesham'],
    scheduled: ['interviewed', 'rejected_after', 'rejected', 'not_interested', 'hesham'],
    interviewed: ['offer', 'rejected_after', 'not_interested'],
    offer: ['hired', 'not_interested', 'rejected_after'],
    hired: ['offer'],
    not_interested: ['nesma'],
    rejected_after: ['interviewed'],
    rejected: ['nesma']
  };
  var LEVEL_LABEL = { hr: 'HR (full access)', level1: "Omar's level (reviews Nesma's shortlist and moves people along the funnel)", level2: "Hesham's level (reviews Omar's shortlist)" };
  var STAGE_DESC = {
    nesma: "Candidates Nesma picked from the pool for a role. Omar reviews them here: move the ones he wants to Omar's shortlist, reject the rest with a reason.",
    omar: "Omar's picks. Hesham reviews them here: move the ones he wants to Hesham's shortlist, reject the rest with a reason.",
    hesham: "Hesham's picks. \"Interview right away\" people go straight to Interview scheduled. \"Phone interview first\" people get a phone screen, then Nesma or Omar moves them to Phone screening done with the feedback.",
    phoned: 'Phone screen done, with the feedback. Hesham reads it and either approves for an interview or rejects with a reason. Approved people stay here until Nesma or Omar books the interview date, which moves them to Interview scheduled.',
    scheduled: 'Interviews booked. After the interview, move them to Interviewed & shortlisted or Rejected after interview.',
    interviewed: 'Interviewed and still in the running.',
    offer: 'An offer is out or being prepared.',
    hired: 'Hired.',
    not_interested: 'Candidates who were not interested, with the reason.',
    rejected_after: 'Rejected after the interview, with the reason.',
    rejected: 'Everyone rejected before an interview, at any stage, with who rejected them and why.'
  };
  var FILTERS = [
    { key: 'rejby', label: 'Hide rejected', exclude: true },
    { key: 'school', label: 'University' },
    { key: 'function', label: 'Function' },
    { key: 'band', label: 'Experience band', order: BAND_ORDER },
    { key: 'industry', label: 'Current industry' },
    { key: 'industries', label: 'Industry (ever worked in)', multi: true },
    { key: 'company', label: 'Company' },
    { key: 'majorGroup', label: 'Major group' },
    { key: 'major', label: 'Major' },
    { key: 'gucLink', label: 'Degree type' },
    { key: 'location', label: 'Location' },
    { key: 'title', label: 'Job title' },
    { key: 'searchBatch', label: 'Batch / source list' },
    { key: 'source', label: 'Source' }
  ];
  var MULTI = { industries: true };
  var EDIT_FIELDS = [
    ['name', 'Name'], ['title', 'Current title'], ['company', 'Company'], ['industry', 'Industry'],
    ['function', 'Function'], ['location', 'Location'], ['linkedinUrl', 'LinkedIn URL'],
    ['phone', 'Phone'], ['email', 'Email'], ['package', 'Current package'], ['expectedPackage', 'Expected package'],
    ['noticePeriod', 'Notice period'], ['source', 'Source (headhunting, applied, referral...)'], ['referredBy', 'Referred by'],
    ['school', 'University'], ['major', 'Major'], ['majorGroup', 'Major group'], ['gucLink', 'Degree type'],
    ['gradYear', 'Graduation year'], ['band', 'Experience band'], ['searchBatch', 'Batch / source list']
  ];

  var state = {
    me: null, stages: [], label: {}, mailReady: false,
    people: [], byId: {}, apps: [], roles: [],
    tab: '', f: {}, msq: {}, open: '', q: '', yFrom: '', yTo: '', sort: 'name', dir: 1,
    roleF: [], sel: {}, users: null, notifs: null, interviews: null
  };
  var app = document.getElementById('app');
  var modal = document.getElementById('modal');

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'show';
    clearTimeout(toast.h); toast.h = setTimeout(function () { t.className = ''; }, 3200);
  }
  // File links: when signed in with the HR access key (no cookie), a plain link has no key, so fetch it with the key and open the file.
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[data-dl]');
    if (!a || !adminKey()) return;
    ev.preventDefault();
    var w = window.open('', '_blank');
    fetch('/api/files/' + a.dataset.dl, { headers: { 'x-access-key': adminKey() }, credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('Could not open the file.');
      return r.blob();
    }).then(function (b) {
      var u = URL.createObjectURL(b);
      if (w) w.location.href = u; else { var l = document.createElement('a'); l.href = u; l.download = a.dataset.name || 'file'; l.click(); }
      setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
    }).catch(function (e) { if (w) w.close(); toast(e.message); });
  });
  function api(method, url, body) {
    var opts = { method: method, headers: {}, credentials: 'same-origin' };
    var k = adminKey();
    if (k) opts.headers['x-access-key'] = k;
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && url.indexOf('/auth/') !== 0) { renderLogin(); throw new Error('Please sign in.'); }
        if (!r.ok) throw new Error(j.error || 'Something went wrong.');
        return j;
      });
    });
  }
  function adminKey() { try { return sessionStorage.getItem('fullstock-talent-key') || ''; } catch (e) { return ''; } }
  function fmtDate(d) {
    if (!d) return '';
    var s = String(d), p = s.slice(0, 10).split('-');
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (p.length !== 3 || !m[+p[1] - 1]) return s;
    var out = (+p[2]) + ' ' + m[+p[1] - 1] + ' ' + p[0];
    var t = s.match(/T(\d{2}):(\d{2})/);
    if (t && s.length <= 16) out += ', ' + t[1] + ':' + t[2];
    return out;
  }
  function exp(c) { try { return JSON.parse(c.experience || '[]') || []; } catch (e) { return []; } }
  function vals(c, key) {
    if (key === 'rejby') {
      var r = [];
      (c.apps || []).forEach(function (a) { if (REJ[a.stage]) { var t = rejectedBy(a); if (r.indexOf(t) < 0) r.push(t); } });
      if (r.length) r.push('Rejected by anyone');
      return r;
    }
    if (key === 'school') {
      var sc = (c.schools || c.school || '').split(' | ').map(function (x) { return x.trim(); }).filter(Boolean);
      return sc.length ? sc : ['Not checked yet'];
    }
    if (!MULTI[key]) return [c[key] || 'Not stated'];
    var v = (c[key] || '').split(' | ').filter(Boolean);
    return v.length ? v : ['Not yet checked'];
  }
  function setComms(r) {
    state.lastComm = {}; (r.last || []).forEach(function (l) { state.lastComm[l.candidateId] = l; });
    state.followUps = r.followUps || [];
  }
  function loadComms() { return api('GET', '/api/comms-summary').then(setComms); }
  function dueCount() { var t = new Date().toISOString().slice(0, 10); return (state.followUps || []).filter(function (f) { return f.followUp.slice(0, 10) <= t; }).length; }
  function level() { return state.me ? state.me.level : ''; }
  function isHr() { return level() === 'hr'; }
  function fullView() { return isHr() || level() === 'level2' || level() === 'level1'; }
  function canSee(a) { return fullView() || FLOW.indexOf(a.furthest || a.stage) >= SEE_FROM[level()]; }
  function allowedMoves(stage) {
    if (isHr()) return HR_NEXT[stage] || [];
    return ((MOVES[level()] || {})[stage]) || [];
  }
  function stageLabel(k) { return state.label[k] || k; }
  function roleTitle(id) { var r = state.roles.filter(function (x) { return x.id === id; })[0]; return r ? r.title : ''; }
  function closeModal() { modal.innerHTML = ''; }
  function fileToDataUrl(file) {
    return new Promise(function (ok, bad) {
      var r = new FileReader();
      r.onload = function () { ok(r.result); };
      r.onerror = function () { bad(new Error('Could not read the file.')); };
      r.readAsDataURL(file);
    });
  }

  // ---------- tabs ----------
  function tabs() {
    var t = [];
    if (fullView()) {
      t.push({ key: 'pool', label: 'General pool', group: 'Pool' });
      if (level() !== 'level1') t.push({ key: 'targeted', label: 'Targeted companies search', group: 'Pool' });
    }
    state.stages.forEach(function (s) {
      if (s.key === 'rejected') return; // rejected before an interview: they stay in the pool with a label, no tab
      if (fullView() || level() === 'level1' || FLOW.indexOf(s.key) >= 1 || ENDED.indexOf(s.key) >= 0) t.push({ key: s.key, label: s.label, group: 'Funnel', stage: true });
    });
    if (isHr() || level() === 'level1') t.push({ key: 'fu', label: 'Follow-ups due', group: 'Records' });
    t.push({ key: 'hrej', label: 'Rejected by Hesham', group: 'Records' });
    if (isHr()) t.push({ key: 'orej', label: 'Rejected by Omar', group: 'Records' });
    t.push({ key: 'ivlog', label: 'Interviews log', group: 'Records' });
    if (isHr()) {
      t.push({ key: 'roles', label: 'Roles', group: 'Settings' });
      t.push({ key: 'users', label: 'Users & notifications', group: 'Settings' });
    }
    return t;
  }
  function tabCount(key) {
    if (key === 'pool') return state.people.length;
    if (key === 'targeted') return state.people.filter(function (c) { return c.pool === 'targeted'; }).length;
    if (key === 'roles') return state.roles.filter(function (r) { return r.status !== 'closed'; }).length;
    if (key === 'fu') return dueCount() || '';
    if (key === 'ivlog' || key === 'users' || key === 'hrej' || key === 'orej') return '';
    return state.apps.filter(function (a) { return a.stage === key; }).length;
  }

  // ---------- data ----------
  function load() {
    return api('GET', '/api/me').then(function (m) {
      state.me = m.user; state.stages = m.stages; state.mailReady = m.mailReady;
      if (!state.hideLoaded) { state.hideLoaded = true; loadHide(); }
      state.label = {}; m.stages.forEach(function (s) { state.label[s.key] = s.label; });
      if (!state.tab || !tabs().some(function (t) { return t.key === state.tab; })) {
        state.tab = isHr() ? 'pool' : level() === 'level1' ? 'nesma' : 'omar';
      }
      return Promise.all([api('GET', '/api/candidates'), api('GET', '/api/roles'), api('GET', '/api/comms-summary')]);
    }).then(function (r) {
      state.people = r[0].candidates || [];
      state.apps = r[0].applications || [];
      state.roles = r[1].roles || [];
      setComms(r[2]);
      state.byId = {};
      state.people.forEach(function (p) { p.apps = []; state.byId[p.id] = p; });
      state.apps.forEach(function (a) { var p = state.byId[a.candidateId]; if (p) p.apps.push(a); });
      render();
    });
  }

  // ---------- login / setup ----------
  function shell(inner) {
    document.getElementById('side').innerHTML = '';
    document.body.classList.add('nologin');
    app.innerHTML = '<div class="login"><div class="top"><div class="lk">Fullstock HR</div><h1>Talent Pool</h1></div>' + inner + '</div>';
  }
  function renderLogin(err) {
    shell('<form id="lf"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required>' +
      '<label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required>' +
      (err ? '<div class="err">' + esc(err) + '</div>' : '') +
      '<button class="btn dark" type="submit">Sign in</button><p class="muted small">Forgot your password? Ask Nesma for a new link.</p>' +
      '<button type="button" class="link small" id="usekey">HR: sign in with the access key</button></form>');
    document.getElementById('usekey').onclick = function () {
      shell('<form id="kf"><label for="ak">HR access key</label><input id="ak" type="password" autocomplete="off" required><div id="kerr" class="err"></div><button class="btn dark" type="submit">Sign in</button></form>');
      document.getElementById('kf').addEventListener('submit', function (e) {
        e.preventDefault();
        try { sessionStorage.setItem('fullstock-talent-key', document.getElementById('ak').value.trim()); } catch (x) { /* ignore */ }
        load().catch(function () { try { sessionStorage.removeItem('fullstock-talent-key'); } catch (x) { /* ignore */ } renderLogin('That access key is not right.'); });
      });
    };
    document.getElementById('lf').addEventListener('submit', function (e) {
      e.preventDefault();
      api('POST', '/auth/login', { email: document.getElementById('em').value, password: document.getElementById('pw').value })
        .then(function () { return load(); }).catch(function (x) { renderLogin(x.message); });
    });
  }
  function renderSetup(token) {
    fetch('/auth/setup/' + encodeURIComponent(token)).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
      if (!x.ok) { shell('<div class="pad"><div class="err">' + esc(x.j.error) + '</div><a class="btn" href="/">Go to sign in</a></div>'); return; }
      shell('<form id="sf"><p>Hi ' + esc(x.j.name) + ', set your password for <b>' + esc(x.j.email) + '</b>.</p>' +
        '<label for="p1">New password (at least 8 characters)</label><input id="p1" type="password" autocomplete="new-password" minlength="8" required>' +
        '<label for="p2">Type it again</label><input id="p2" type="password" autocomplete="new-password" minlength="8" required><div id="serr" class="err"></div>' +
        '<button class="btn dark" type="submit">Save and sign in</button></form>');
      document.getElementById('sf').addEventListener('submit', function (e) {
        e.preventDefault();
        var a = document.getElementById('p1').value, b = document.getElementById('p2').value;
        if (a !== b) { document.getElementById('serr').textContent = 'The two passwords do not match.'; return; }
        api('POST', '/auth/setup', { token: token, password: a }).then(function () {
          history.replaceState(null, '', '/'); return load();
        }).catch(function (er) { document.getElementById('serr').textContent = er.message; });
      });
    });
  }

  // ---------- side ----------
  function renderSide() {
    var side = document.getElementById('side');
    var groups = [], html = '<div class="sidebrand"><span>Fullstock</span> Talent Pool</div><nav>';
    tabs().forEach(function (t) {
      if (groups.indexOf(t.group) < 0) { groups.push(t.group); html += '<div class="navgroup">' + esc(t.group) + '</div>'; }
      var n = tabCount(t.key);
      html += '<button class="tab' + (state.tab === t.key ? ' on' : '') + (ENDED.indexOf(t.key) >= 0 ? ' end' : '') + '" data-tab="' + t.key + '"><span>' + esc(t.label) + '</span>' + (n !== '' ? '<em>' + n + '</em>' : '') + '</button>';
    });
    html += '</nav><div class="sidefoot"><div>Signed in as <b>' + esc(state.me.name) + '</b></div><button class="link" id="logout">Sign out</button></div>';
    side.innerHTML = html;
    side.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.dataset.tab; state.open = ''; state.sel = {}; render(); window.scrollTo(0, 0); });
    });
    document.getElementById('logout').onclick = function () { try { sessionStorage.removeItem('fullstock-talent-key'); localStorage.removeItem('fullstock-talent-key'); } catch (e) { /* ignore */ } api('POST', '/auth/logout').then(function () { state.me = null; renderLogin(); }); };
  }

  // ---------- main render ----------
  function render() {
    document.body.classList.remove('nologin');
    renderSide();
    var t = tabs().filter(function (x) { return x.key === state.tab; })[0];
    if (t.key === 'pool' || t.key === 'targeted') renderPool(t);
    else if (t.stage) renderStage(t);
    else if (t.key === 'ivlog') renderIvLog();
    else if (t.key === 'hrej') renderHrej();
    else if (t.key === 'orej') renderHrej('omar');
    else if (t.key === 'fu') renderFu();
    else if (t.key === 'roles') renderRoles();
    else if (t.key === 'users') renderUsers();
  }
  function hero(sub, actions) {
    return '<header class="hero"><div class="brandrow"><img src="img/fullstock-logo.png" alt="Fullstock"><div><div class="k">Fullstock HR</div><h1>Talent Pool</h1>' +
      '<p>' + esc(sub) + '</p></div></div><div class="actions">' + (actions || '') + '</div></header>';
  }
  function intro(title, desc) { return '<section class="tabintro"><h2>' + esc(title) + '</h2><p>' + esc(desc) + '</p></section>'; }

  // ---------- pool ----------
  function poolRows(skipKey) {
    var q = state.q.trim().toLowerCase();
    var yf = parseInt(state.yFrom, 10), yt = parseInt(state.yTo, 10);
    return state.people.filter(function (c) {
      if (state.tab === 'targeted' && c.pool !== 'targeted') return false;
      for (var k in state.f) {
        var sel = state.f[k];
        if (k === skipKey || !sel || !sel.length) continue;
        var cv = vals(c, k);
        var hit = sel.some(function (v) { return cv.indexOf(v) >= 0; });
        if (k === 'rejby' ? hit : !hit) return false;
      }
      if (!isNaN(yf) && !(c.gradYear >= yf)) return false;
      if (!isNaN(yt) && !(c.gradYear <= yt)) return false;
      if (q) {
        var hay = [c.name, c.title, c.company, c.industry, c.industries, exp(c).map(function (e) { return e.company; }).join(' '), c.major, c.location, c.function, c.notes, c.school].join(' ').toLowerCase();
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
  function isSel(k, v) { return (state.f[k] || []).indexOf(v) >= 0; }
  function saveHide() { try { localStorage.setItem('tp-hide-rejected-' + (state.me && state.me.id), JSON.stringify(state.f.rejby || [])); } catch (e) { /* ignore */ } }
  function loadHide() { try { var v = JSON.parse(localStorage.getItem('tp-hide-rejected-' + (state.me && state.me.id)) || '[]'); if (v.length) state.f.rejby = v; } catch (e) { /* ignore */ } }
  function toggleF(k, v) {
    var a = (state.f[k] || []).slice(), i = a.indexOf(v);
    if (i >= 0) a.splice(i, 1); else a.push(v);
    state.f[k] = a;
    if (k === 'rejby') saveHide();
  }
  function barsHtml(rowsFn, key, title, order, limit) {
    var m = counts(rowsFn(key), key);
    var items = Object.keys(m).map(function (k) { return { k: k, n: m[k] }; });
    if (order) items.sort(function (a, b) { return order.indexOf(a.k) - order.indexOf(b.k); });
    else items.sort(function (a, b) { return b.n - a.n || a.k.localeCompare(b.k); });
    if (limit && items.length > limit) items = items.slice(0, limit);
    var max = Math.max.apply(null, items.map(function (i) { return i.n; }).concat([1]));
    return '<div class="card"><div class="cardhead"><h2>' + esc(title) + '</h2></div><div class="bars">' +
      (items.length ? items.map(function (i) {
        return '<button class="bar' + (isSel(key, i.k) ? ' sel' : '') + '" data-bar="' + esc(key) + '" data-val="' + esc(i.k) + '">' +
          '<span class="lab">' + esc(i.k) + '</span><span class="track"><span class="fill" style="width:' + (i.n / max * 100) + '%"></span></span><span class="n">' + i.n + '</span></button>';
      }).join('') : '<div class="muted">No candidates match.</div>') + '</div></div>';
  }
  function filtersHtml(rowsFn, defs, withYears) {
    var anyFilter = state.q || state.yFrom || state.yTo || Object.keys(state.f).some(function (k) { return state.f[k] && state.f[k].length; });
    var html = '<section class="card"><div class="cardhead"><h2>Filters</h2>' + (anyFilter ? '<button class="btn small ghost" id="reset">Clear all filters</button>' : '') + '</div><div class="filters">' +
      '<label class="search">Search<input id="q" type="search" placeholder="Name, title, company, major, notes..." value="' + esc(state.q) + '" class="' + (state.q ? 'on' : '') + '"></label>';
    defs.forEach(function (fd) {
      var m = counts(rowsFn(fd.key), fd.key);
      var keys = Object.keys(m);
      (state.f[fd.key] || []).forEach(function (v) { if (keys.indexOf(v) < 0) keys.push(v); });
      keys.sort(fd.order ? function (a, b) { return fd.order.indexOf(a) - fd.order.indexOf(b); } : function (a, b) { return a.localeCompare(b); });
      var sel = state.f[fd.key] || [];
      var lab = fd.exclude ? (!sel.length ? 'Show everyone' : 'Hiding: ' + (sel.length === 1 ? sel[0].replace('Rejected by ', '') : sel.length + ' choices'))
        : !sel.length ? 'All' : sel.length === 1 ? sel[0] : sel.length + ' selected';
      var open = state.open === fd.key;
      html += '<div class="ms' + (open ? ' open' : '') + '"><span class="mslab">' + esc(fd.label) + '</span>' +
        '<button type="button" class="msbtn' + (sel.length ? ' on' : '') + '" data-msbtn="' + fd.key + '"><span>' + esc(lab) + '</span><span class="caret">▾</span></button>' +
        (open ? '<div class="mspanel"><div class="mstop"><span>' + sel.length + ' selected</span>' + (sel.length ? '<button type="button" class="link" data-msclear="' + fd.key + '">Clear</button>' : '') + '</div>' +
          '<input type="search" class="mssearch" data-mssearch="' + fd.key + '" placeholder="Search ' + esc(fd.label.toLowerCase()) + '..." value="' + esc(state.msq[fd.key] || '') + '">' +
          '<div class="msnone" hidden>No matches.</div>' +
          keys.map(function (k) { return '<label class="opt" data-txt="' + esc(k.toLowerCase()) + '"><input type="checkbox" data-msopt="' + fd.key + '" value="' + esc(k) + '"' + (sel.indexOf(k) >= 0 ? ' checked' : '') + '><span>' + esc(k) + '</span><em>' + (m[k] || 0) + '</em></label>'; }).join('') +
          '</div>' : '') + '</div>';
    });
    if (withYears) html += '<label>Graduation year<span class="yr"><input id="yf" type="number" placeholder="From" value="' + esc(state.yFrom) + '" class="' + (state.yFrom ? 'on' : '') + '"><input id="yt" type="number" placeholder="To" value="' + esc(state.yTo) + '" class="' + (state.yTo ? 'on' : '') + '"></span></label>';
    return html + '</div></section>';
  }
  var REJ = { rejected: 1, rejected_after: 1 };
  function rejectedBy(a) {
    var who = String(a.reasonBy || '').replace(/\s*\(.*\)\s*$/, '').trim().split(/\s+/)[0] || '';
    if (/^old$/i.test(who)) who = '';
    return who ? 'Rejected by ' + who : 'Rejected';
  }
  // A person counts as rejected in the pool when every role they were in ended in a rejection.
  function byHesham(a) { return /^hesham/i.test(String(a.reasonBy || '').trim()); }
  function isRejected(p) {
    var apps = p.apps || [];
    return apps.length > 0 && apps.every(function (a) { return ENDED.indexOf(a.stage) >= 0; }) && apps.some(function (a) { return REJ[a.stage] && byHesham(a); });
  }
  function activeChips(p) {
    return (p.apps || []).map(function (a) {
      if (REJ[a.stage]) return '<span class="pill ' + (byHesham(a) ? 'rejby' : 'rejlab') + '" title="' + esc((a.reason || '') + (a.reasonBy ? ' (' + a.reasonBy + ')' : '')) + '">' + esc(rejectedBy(a)) + ' · ' + esc(a.roleTitle) + '</span>';
      return '<span class="pill st-' + esc(a.stage) + '" title="' + esc(a.roleTitle) + '">' + esc(stageLabel(a.stage)) + ' · ' + esc(a.roleTitle) + '</span>';
    }).join(' ');
  }
  var POOL_COLS = [
    { key: 'name', label: 'Name' }, { key: 'title', label: 'Title' }, { key: 'company', label: 'Company' },
    { key: 'industry', label: 'Industry' }, { key: 'function', label: 'Function' }, { key: 'school', label: 'University' },
    { key: 'gradYear', label: 'Graduated', num: true }, { key: 'band', label: 'Band' }, { key: 'location', label: 'Location' }
  ];
  function sortRows(rows, cols, get) {
    var col = cols.filter(function (c) { return c.key === state.sort; })[0] || cols[0];
    get = get || function (r, k) { return r[k]; };
    return rows.slice().sort(function (a, b) {
      var x = get(a, col.key), y = get(b, col.key);
      if (col.num) { x = x == null || x === '' ? -Infinity : +x; y = y == null || y === '' ? -Infinity : +y; return (x - y) * state.dir; }
      if (col.key === 'band') return (BAND_ORDER.indexOf(x) - BAND_ORDER.indexOf(y)) * state.dir;
      return String(x || '').localeCompare(String(y || ''), undefined, { sensitivity: 'base' }) * state.dir;
    });
  }
  function renderPool(t) {
    var rows = poolRows();
    var total = t.key === 'targeted' ? tabCount('targeted') : state.people.length;
    var nSel = Object.keys(state.sel).length;
    var inFunnel = rows.filter(function (c) { return c.apps.some(function (a) { return ENDED.indexOf(a.stage) < 0; }); }).length;
    var html = hero('Every candidate Fullstock has found, from any university or source.',
      (isHr() ? '<button class="btn dark" id="add">Add candidate</button>' : '') + '<button class="btn ghost" id="xls">Export to Excel</button>') +
      intro(t.label, t.key === 'targeted'
        ? 'People found by searching target companies directly (Q-commerce: Amazon, noon, Talabat, Breadfast, Rabbit). They are part of the general pool too.'
        : (isHr() ? 'Everyone we have headhunted or received, from any university. Tick candidates and add them to Nesma\'s shortlist for a role. Click a row to open the full profile.' : 'Everyone we have headhunted or received, from any university. Rows in red were rejected by Hesham. Other rejections show as a label. Click a row to open the full profile.')) +
      '<section class="kpis"><div class="kpi dark"><div class="l">Matching filters</div><div class="v">' + rows.length + '</div></div>' +
      '<div class="kpi"><div class="l">Total in this view</div><div class="v">' + total + '</div></div>' +
      '<div class="kpi"><div class="l">In the funnel now</div><div class="v">' + inFunnel + '</div><div class="h">Of the matching candidates</div></div>' +
      '<div class="kpi"><div class="l">Universities</div><div class="v">' + Object.keys(counts(rows, 'school')).length + '</div></div></section>' +
      filtersHtml(poolRows, FILTERS, true) +
      '<section class="breaks">' + barsHtml(poolRows, 'industries', 'By industry ever worked in', null, 12) + barsHtml(poolRows, 'function', 'By function', null, 12) +
      barsHtml(poolRows, 'band', 'By experience band', BAND_ORDER) + barsHtml(poolRows, 'school', 'By university', null, 10) + '</section>';
    var srt = sortRows(rows, POOL_COLS);
    var shown = srt.slice(0, state.limit || 300);
    html += '<section class="card"><div class="cardhead"><h2>Candidates</h2><div class="actions">' +
      (!isHr() ? '<span class="muted">View only. Rows in red were rejected by Hesham.</span>' : nSel ? '<span class="selinfo">' + nSel + ' selected</span><button class="btn small dark" id="toShort">Add to Nesma\'s shortlist</button><button class="btn small ghost" id="clrSel">Clear selection</button>' : '<span class="muted">Tick candidates to add them to a role.</span>') +
      '</div></div><div class="tablebox"><table class="pool"><thead><tr>' + (isHr() ? '<th class="ck"><input type="checkbox" id="ckAll" title="Select all shown"></th>' : '') +
      POOL_COLS.map(function (c) { return '<th data-sort="' + c.key + '">' + esc(c.label) + (state.sort === c.key ? '<span class="ar">' + (state.dir > 0 ? '▲' : '▼') + '</span>' : '') + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      (shown.length ? shown.map(function (c) {
        return '<tr class="row' + (isRejected(c) ? ' rej' : '') + '" data-id="' + esc(c.id) + '">' + (isHr() ? '<td class="ck" data-stop><input type="checkbox" data-ck="' + esc(c.id) + '"' + (state.sel[c.id] ? ' checked' : '') + '></td>' : '') +
          '<td><div class="nm">' + esc(c.name) + '</div><div class="sub">' + (safeUrl(c.linkedinUrl) ? '<a href="' + esc(c.linkedinUrl) + '" target="_blank" rel="noopener" data-stop>LinkedIn</a>' : '') + ' ' + activeChips(c) + '</div></td>' +
          '<td title="' + esc(c.title) + '">' + esc(c.title) + '</td><td title="' + esc(c.company) + '">' + esc(c.company) + '</td><td>' + esc(c.industry) + '</td><td>' + esc(c.function) + '</td>' +
          '<td>' + esc(c.school) + '</td><td>' + esc(c.gradYear || '') + '</td><td>' + (c.band ? '<span class="pill">' + esc(c.band) + '</span>' : '') + '</td><td>' + esc(c.location) + '</td></tr>';
      }).join('') : '<tr><td colspan="10" class="empty">No candidates match these filters.</td></tr>') +
      '</tbody></table></div>' + (srt.length > shown.length ? '<button class="btn ghost small" id="more">Show more (' + (srt.length - shown.length) + ' left)</button>' : '') + '</section>';
    app.innerHTML = html;
    bindFilters(poolRows);
    bindRows();
    on('add', function () { openEdit(null); });
    on('xls', function () { exportXlsx(srt.map(personExport), 'Pool'); });
    on('more', function () { state.limit = (state.limit || 300) + 300; render(); });
    on('toShort', function () { openAddToRole(Object.keys(state.sel)); });
    on('clrSel', function () { state.sel = {}; render(); });
    var all = document.getElementById('ckAll');
    if (all) all.onclick = function () { shown.forEach(function (c) { if (all.checked) state.sel[c.id] = 1; else delete state.sel[c.id]; }); render(); };
    app.querySelectorAll('[data-ck]').forEach(function (cb) {
      cb.onclick = function (e) { e.stopPropagation(); if (cb.checked) state.sel[cb.dataset.ck] = 1; else delete state.sel[cb.dataset.ck]; render(); };
    });
  }

  // ---------- funnel stage ----------
  function stageApps() {
    var q = state.q.trim().toLowerCase();
    return state.apps.filter(function (a) {
      if (a.stage !== state.tab) return false;
      if (state.roleF.length && state.roleF.indexOf(a.roleId) < 0) return false;
      if (q) {
        var p = state.byId[a.candidateId] || {};
        var hay = [p.name, p.title, p.company, p.function, p.school, a.roleTitle, a.reason].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function nextPill(a) {
    var ap = a.stage === 'phoned' && a.approvedAt ? ' <span class="pill nx-int" title="' + esc('Approved by ' + (a.approvedBy || '') + ' on ' + fmtDate(a.approvedAt)) + '">Approved for interview</span>' : '';
    return ap + nextPill0(a);
  }
  function nextPill0(a) {
    if (!a.nextStep || ['hesham', 'phoned', 'scheduled'].indexOf(a.stage) < 0) return '';
    return a.nextStep === 'phone' ? ' <span class="pill nx-phone" title="' + esc(a.phoneNotes || '') + '">Phone interview first</span>' : ' <span class="pill nx-int">Interview right away</span>';
  }
  function moveBtnLabel(to, from) {
    if (to === 'rejected' && from === 'scheduled') return 'Reject, no interview';
    return { rejected: 'Reject', rejected_after: 'Reject after interview', not_interested: 'Not interested', scheduled: 'Schedule interview', phoned: 'Phone screening done', approve: 'Approve for interview' }[to] || ('Move to ' + stageLabel(to));
  }
  function renderStage(t) {
    var all = state.apps.filter(function (a) { return a.stage === t.key; });
    var rows = stageApps();
    var ended = ENDED.indexOf(t.key) >= 0;
    var roleIds = {};
    all.forEach(function (a) { roleIds[a.roleId] = (roleIds[a.roleId] || 0) + 1; });
    var nSel = Object.keys(state.sel).filter(function (id) { return rows.some(function (a) { return a.id === id; }); }).length;
    var moves = allowedMoves(t.key);
    var cols = [{ key: 'name', label: 'Name' }, { key: 'roleTitle', label: 'Role' }, { key: 'title', label: 'Current title' }, { key: 'company', label: 'Company' }, { key: 'school', label: 'University' }, { key: 'band', label: 'Band' }];
    if (t.key === 'scheduled') cols.push({ key: 'interviewAt', label: 'Interview' });
    if (t.key === 'phoned') cols.push({ key: 'phoneFeedback', label: 'Phone screening feedback' });
    if (ended) cols.push({ key: 'reason', label: 'Reason' }, { key: 'reasonBy', label: 'By' }, { key: 'endedFrom', label: 'At stage' });
    cols.push({ key: 'lastContact', label: 'Last contact' });
    cols.push({ key: 'stageAt', label: 'In this stage since' });
    var get = function (a, k) { var p = state.byId[a.candidateId] || {}; return k in a && ['name', 'title', 'company', 'school', 'band'].indexOf(k) < 0 ? a[k] : p[k]; };
    var srt = sortRows(rows, cols, get);
    var html = hero('One funnel for every role. Pick the role to narrow the list.', '<button class="btn ghost" id="xls">Export to Excel</button>') +
      intro(t.label, STAGE_DESC[t.key] || '') +
      '<section class="card"><div class="cardhead"><h2>Role</h2>' + (state.roleF.length ? '<button class="btn small ghost" id="clrRole">All roles</button>' : '') + '</div><div class="chips">' +
      '<button class="chip' + (!state.roleF.length ? ' on' : '') + '" data-role="">All roles <em>' + all.length + '</em></button>' +
      Object.keys(roleIds).sort(function (a, b) { return roleTitle(a).localeCompare(roleTitle(b)); }).map(function (rid) {
        return '<button class="chip' + (state.roleF.indexOf(rid) >= 0 ? ' on' : '') + '" data-role="' + esc(rid) + '">' + esc(roleTitle(rid)) + ' <em>' + roleIds[rid] + '</em></button>';
      }).join('') + '</div><label class="search1">Search<input id="q" type="search" placeholder="Name, company, reason..." value="' + esc(state.q) + '"></label></section>';
    html += '<section class="card"><div class="cardhead"><h2>' + rows.length + ' candidate' + (rows.length === 1 ? '' : 's') + '</h2><div class="actions">' +
      (moves.length ? (nSel ? '<span class="selinfo">' + nSel + ' selected</span>' + moves.map(function (to) {
        return '<button class="btn small ' + (NEEDS_REASON[to] ? 'danger' : 'dark') + '" data-bulk="' + to + '">' + esc(moveBtnLabel(to, t.key)) + '</button>';
      }).join('') : '<span class="muted">Tick candidates to move or reject them.</span>') : '<span class="muted">View only at this stage.</span>') +
      '</div></div><div class="tablebox"><table class="pool"><thead><tr>' + (moves.length ? '<th class="ck"><input type="checkbox" id="ckAll"></th>' : '') +
      cols.map(function (c) { return '<th data-sort="' + c.key + '">' + esc(c.label) + (state.sort === c.key ? '<span class="ar">' + (state.dir > 0 ? '▲' : '▼') + '</span>' : '') + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      (srt.length ? srt.map(function (a) {
        var p = state.byId[a.candidateId] || {};
        return '<tr class="row' + (a.onHold ? ' hold' : '') + '" data-id="' + esc(p.id) + '">' + (moves.length ? '<td class="ck" data-stop><input type="checkbox" data-ck="' + esc(a.id) + '"' + (state.sel[a.id] ? ' checked' : '') + '></td>' : '') +
          '<td><div class="nm">' + esc(p.name) + (a.onHold ? ' <span class="pill hold">On hold</span>' : '') + nextPill(a) + '</div><div class="sub">' + (safeUrl(p.linkedinUrl) ? '<a href="' + esc(p.linkedinUrl) + '" target="_blank" rel="noopener" data-stop>LinkedIn</a>' : '') + (p.interviews ? ' <span class="seen">' + p.interviews + ' interview' + (p.interviews > 1 ? 's' : '') + '</span>' : '') + '</div></td>' +
          '<td><b>' + esc(a.roleTitle) + '</b></td><td title="' + esc(p.title) + '">' + esc(p.title) + '</td><td title="' + esc(p.company) + '">' + esc(p.company) + '</td><td>' + esc(p.school) + '</td><td>' + (p.band ? '<span class="pill">' + esc(p.band) + '</span>' : '') + '</td>' +
          (t.key === 'scheduled' ? '<td>' + esc(fmtDate(a.interviewAt)) + '</td>' : '') +
          (t.key === 'phoned' ? '<td class="reason" title="' + esc(a.phoneFeedback) + '">' + esc(a.phoneFeedback) + '</td>' : '') +
          (ended ? '<td class="reason" title="' + esc(a.reason) + '">' + esc(a.reason) + '</td><td>' + esc(a.reasonBy) + '</td><td>' + esc(stageLabel(a.endedFrom)) + '</td>' : '') +
          '<td>' + lastContactCell(p.id) + '</td>' +
          '<td>' + esc(fmtDate(a.stageAt)) + (a.stageBy ? '<div class="sub">by ' + esc(a.stageBy) + '</div>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="' + (cols.length + 1) + '" class="empty">' + (all.length ? 'No candidates match.' : 'Nobody here yet.') + '</td></tr>') +
      '</tbody></table></div></section>';
    app.innerHTML = html;
    bindRows();
    var q = document.getElementById('q');
    q.oninput = function () { state.q = q.value; var pos = q.selectionStart; render(); var n = document.getElementById('q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
    app.querySelectorAll('[data-role]').forEach(function (b) {
      b.onclick = function () {
        var r = b.dataset.role;
        if (!r) state.roleF = [];
        else { var i = state.roleF.indexOf(r); if (i >= 0) state.roleF.splice(i, 1); else state.roleF.push(r); }
        render();
      };
    });
    on('clrRole', function () { state.roleF = []; render(); });
    on('xls', function () {
      exportXlsx(srt.map(function (a) {
        var o = personExport(state.byId[a.candidateId] || {});
        o.Role = a.roleTitle; o.Stage = stageLabel(a.stage); o['In stage since'] = fmtDate(a.stageAt); o['Moved by'] = a.stageBy || '';
        if (ended) { o.Reason = a.reason || ''; o['Rejected by'] = a.reasonBy || ''; o['At stage'] = stageLabel(a.endedFrom); }
        if (a.interviewAt) o.Interview = fmtDate(a.interviewAt);
        return o;
      }), t.label.replace(/[^\w ]/g, ''));
    });
    var allCk = document.getElementById('ckAll');
    if (allCk) allCk.onclick = function () { srt.forEach(function (a) { if (allCk.checked) state.sel[a.id] = 1; else delete state.sel[a.id]; }); render(); };
    app.querySelectorAll('[data-ck]').forEach(function (cb) {
      cb.onclick = function (e) { e.stopPropagation(); if (cb.checked) state.sel[cb.dataset.ck] = 1; else delete state.sel[cb.dataset.ck]; render(); };
    });
    app.querySelectorAll('[data-bulk]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.bulk === 'approve') { approve(Object.keys(state.sel).filter(function (id) { return rows.some(function (a) { return a.id === id; }); })); return; }
        var ids = Object.keys(state.sel).filter(function (id) { return rows.some(function (a) { return a.id === id; }); });
        openMove(ids, b.dataset.bulk);
      };
    });
  }

  // ---------- move dialogs ----------
  function dialog(title, kicker, body, foot) {
    modal.innerHTML = '<div class="overlay" id="ov"><div class="dialog" role="dialog" aria-modal="true">' +
      '<div class="dhead"><div><div class="k">' + esc(kicker) + '</div><h2>' + esc(title) + '</h2></div><button class="x" id="cx" aria-label="Close">×</button></div>' +
      '<div class="dbody">' + body + '</div>' + (foot ? '<div class="dfoot">' + foot + '</div>' : '') + '</div></div>';
    document.getElementById('cx').onclick = closeModal;
    document.getElementById('ov').onmousedown = function (e) { if (e.target.id === 'ov') closeModal(); };
  }
  function approve(appIds, after) {
    if (!appIds.length) return;
    dialog('Approve for interview', appIds.length + ' candidate' + (appIds.length > 1 ? 's' : ''),
      '<p>They stay in Phone screening done, marked "Approved for interview", until Nesma or Omar books the interview date.</p><label class="fld">Note for Nesma (optional)<textarea id="apnote" rows="2" placeholder="e.g. preferred days, who should attend"></textarea></label><div class="err" id="aperr"></div>',
      '<span></span><div class="actions"><button class="btn ghost small" id="apno">Cancel</button><button class="btn dark small" id="apgo">Approve for interview</button></div>');
    on('apno', closeModal);
    on('apgo', function () {
      api('POST', '/api/applications/approve', { ids: appIds, note: document.getElementById('apnote').value.trim() })
        .then(function (r) { closeModal(); state.sel = {}; toast(r.approved + ' approved for interview'); return load().then(function () { if (after) after(); }); })
        .catch(function (e) { document.getElementById('aperr').textContent = e.message; });
    });
  }
  function openMove(appIds, to, after) {
    if (!appIds.length) return;
    var names = appIds.map(function (id) {
      var a = state.apps.filter(function (x) { return x.id === id; })[0];
      var p = a && state.byId[a.candidateId];
      return p ? esc(p.name) + ' <span class="muted">(' + esc(a.roleTitle) + ')</span>' : '';
    });
    var needR = NEEDS_REASON[to];
    var askNext = to === 'hesham' && appIds.some(function (id) { var a = state.apps.filter(function (x) { return x.id === id; })[0]; return a && a.stage === 'omar'; });
    var qs = to === 'phoned' ? appIds.map(function (id) { var a = state.apps.filter(function (x) { return x.id === id; })[0]; return a && a.phoneNotes ? '<div><b>' + esc((state.byId[a.candidateId] || {}).name) + ':</b> ' + esc(a.phoneNotes) + '</div>' : ''; }).join('') : '';
    var body = '<div class="movelist">' + names.join('<br>') + '</div>' +
      (to === 'phoned' ? (qs ? '<div class="phonebox"><b>What Hesham wanted to find out</b>' + qs + '</div>' : '') +
        '<label class="fld">Phone screening feedback (required)<textarea id="mvfeedback" rows="5" placeholder="What came out of the call: answers to Hesham\'s questions, current package, notice period, impressions"></textarea></label>' : '') +
      (askNext ? '<div class="fld">Next step (required)<div class="choice">' +
        '<label class="chopt"><input type="radio" name="mvnext" value="interview"><span><b>Interview right away</b><em>Book the interview directly.</em></span></label>' +
        '<label class="chopt"><input type="radio" name="mvnext" value="phone"><span><b>Phone interview first</b></span></label></div></div>' +
        '<label class="fld" id="mvphoneBox" hidden>What do you want to find out in the phone interview? (required)<textarea id="mvphone" rows="3" placeholder="e.g. current package, notice period, why he left his last job, experience with cold chain"></textarea></label>' : '') +
      (to === 'scheduled' ? '<label class="fld">Interview date and time<input type="datetime-local" id="mvdate"></label>' : '') +
      '<label class="fld">' + (needR ? 'Reason (required)' : 'Note (optional)') + '<textarea id="mvreason" rows="3" placeholder="' + (needR ? 'Why? This is saved on the profile and shown in the pool.' : '') + '"></textarea></label><div class="err" id="mverr"></div>';
    var mvFrom = (state.apps.filter(function (x) { return x.id === appIds[0]; })[0] || {}).stage;
    dialog(moveBtnLabel(to, mvFrom), appIds.length + ' candidate' + (appIds.length > 1 ? 's' : ''), body,
      '<span></span><div class="actions"><button class="btn ghost small" id="mvno">Cancel</button><button class="btn small ' + (needR ? 'danger' : 'dark') + '" id="mvgo">' + esc(moveBtnLabel(to, mvFrom)) + '</button></div>');
    on('mvno', closeModal);
    modal.querySelectorAll('input[name=mvnext]').forEach(function (r) {
      r.onchange = function () { document.getElementById('mvphoneBox').hidden = r.value !== 'phone' || !r.checked; };
    });
    on('mvgo', function () {
      var reason = document.getElementById('mvreason').value.trim();
      if (needR && !reason) { document.getElementById('mverr').textContent = 'Write the reason first. It is required.'; return; }
      var d = document.getElementById('mvdate');
      var body = { ids: appIds, to: to, reason: reason };
      if (to === 'phoned') {
        body.phoneFeedback = document.getElementById('mvfeedback').value.trim();
        if (!body.phoneFeedback) { document.getElementById('mverr').textContent = 'Write the phone screening feedback first.'; return; }
      }
      if (askNext) {
        var pick = modal.querySelector('input[name=mvnext]:checked');
        if (!pick) { document.getElementById('mverr').textContent = 'Choose "Interview right away" or "Phone interview first".'; return; }
        body.nextStep = pick.value;
        if (pick.value === 'phone') {
          body.phoneNotes = document.getElementById('mvphone').value.trim();
          if (!body.phoneNotes) { document.getElementById('mverr').textContent = 'Write what you want to find out in the phone interview.'; return; }
        }
      }
      if (d && d.value) body.interviewAt = d.value;
      if (to === 'scheduled' && !body.interviewAt && appIds.some(function (id) { var a = state.apps.filter(function (x) { return x.id === id; })[0]; return a && a.stage === 'phoned'; })) {
        document.getElementById('mverr').textContent = 'Add the interview date and time first.'; return;
      }
      var go = function () {
        return api('POST', '/api/applications/move', body).then(function (r) {
          closeModal(); state.sel = {};
          toast(r.moved + ' moved to ' + stageLabel(to) + (r.errors && r.errors.length ? '. ' + r.errors.join(' ') : ''));
          return load().then(function () { if (after) after(); });
        });
      };
      // Notes on a normal move are saved as a note on each profile.
      var p = Promise.resolve();
      if (!needR && reason) {
        p = Promise.all(appIds.map(function (id) {
          var a = state.apps.filter(function (x) { return x.id === id; })[0];
          return api('POST', '/api/candidates/' + a.candidateId + '/notes', { text: reason, roleId: a.roleId });
        }));
        body.reason = '';
      }
      p.then(go).catch(function (e) { document.getElementById('mverr').textContent = e.message; });
    });
  }
  function roleOptions(selected, onlyOpen) {
    return state.roles.filter(function (r) { return !onlyOpen || r.status !== 'closed'; }).map(function (r) {
      return '<option value="' + esc(r.id) + '"' + (r.id === selected ? ' selected' : '') + '>' + esc(r.title) + (r.status !== 'open' ? ' (' + r.status.replace('_', ' ') + ')' : '') + '</option>';
    }).join('');
  }
  function openAddToRole(personIds, after) {
    var body = '<div class="movelist">' + personIds.map(function (id) { return esc((state.byId[id] || {}).name); }).join('<br>') + '</div>' +
      '<label class="fld">Role<select id="arole"><option value="">Choose the role...</option>' + roleOptions('', true) + '<option value="__new">+ New role...</option></select></label>' +
      '<label class="fld" id="newrole" hidden>New role title<input id="arnew" placeholder="e.g. Supply Chain Manager"></label><div class="err" id="arerr"></div>';
    dialog("Add to Nesma's shortlist", personIds.length + ' candidate' + (personIds.length > 1 ? 's' : ''), body,
      '<span></span><div class="actions"><button class="btn ghost small" id="arno">Cancel</button><button class="btn dark small" id="argo">Add</button></div>');
    var sel = document.getElementById('arole');
    sel.onchange = function () { document.getElementById('newrole').hidden = sel.value !== '__new'; };
    on('arno', closeModal);
    on('argo', function () {
      var err = document.getElementById('arerr');
      var p = Promise.resolve(sel.value);
      if (!sel.value) { err.textContent = 'Choose the role first.'; return; }
      if (sel.value === '__new') {
        var t = document.getElementById('arnew').value.trim();
        if (!t) { err.textContent = 'Type the role title.'; return; }
        p = api('POST', '/api/roles', { title: t }).then(function (r) { return r.id; });
      }
      p.then(function (rid) { return api('POST', '/api/applications', { roleId: rid, candidateIds: personIds }); })
        .then(function (r) {
          closeModal(); state.sel = {};
          toast(r.created + " added to Nesma's shortlist" + (r.skipped.length ? '. Skipped: ' + r.skipped.map(function (s) { return (s.name || '') + ' (' + s.why + ')'; }).join(', ') : ''));
          return load().then(function () { if (after) after(); });
        }).catch(function (e) { err.textContent = e.message; });
    });
  }

  // ---------- profile ----------
  function openProfile(id) {
    api('GET', '/api/candidates/' + id).then(function (d) { profileView(d); }).catch(function (e) { toast(e.message); });
  }
  // Previous / next arrows: step through the list the profile was opened from, in the same order.
  function navStep(id, dir) {
    var list = state.nav || [], i = list.indexOf(id);
    if (i < 0) return null;
    return list[i + dir] || null;
  }
  function addProfileNav(id) {
    var list = state.nav || [], i = list.indexOf(id);
    if (i < 0 || list.length < 2) return;
    var head = modal.querySelector('.dhead');
    if (!head) return;
    var prev = navStep(id, -1), next = navStep(id, 1);
    var box = document.createElement('div');
    box.className = 'pnav';
    box.innerHTML = '<button class="navbtn" id="pPrev" aria-label="Previous candidate" title="Previous candidate (left arrow key)"' + (prev ? '' : ' disabled') + '>&#8249;</button>' +
      '<span class="navpos">' + (i + 1) + ' of ' + list.length + '</span>' +
      '<button class="navbtn" id="pNext" aria-label="Next candidate" title="Next candidate (right arrow key)"' + (next ? '' : ' disabled') + '>&#8250;</button>';
    head.insertBefore(box, document.getElementById('cx'));
    if (prev) document.getElementById('pPrev').onclick = function () { openProfile(prev); };
    if (next) document.getElementById('pNext').onclick = function () { openProfile(next); };
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return;
    var b = document.getElementById(e.key === 'ArrowLeft' ? 'pPrev' : 'pNext');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });
  function fact(l, v) { return '<div><div class="l">' + esc(l) + '</div><div>' + (v ? esc(v) : '<span class="muted">Not stated</span>') + '</div></div>'; }
  function scoreTxt(s, m) { if (s == null) return ''; return (+s) + (m ? ' / ' + (+m) + ' (' + Math.round(s / m * 100) + '%)' : ''); }
  function profileView(d) {
    var c = d.candidate;
    var appsHtml = d.applications.length ? d.applications.map(function (a) {
      var moves = allowedMoves(a.stage).filter(function (m) { return !(m === 'approve' && a.approvedAt); });
      return '<div class="appcard' + (ENDED.indexOf(a.stage) >= 0 ? ' ended' : '') + '"><div class="apphead"><div><b>' + esc(a.roleTitle) + '</b> <span class="pill st-' + esc(a.stage) + '">' + esc(stageLabel(a.stage)) + '</span>' +
        (a.onHold ? ' <span class="pill hold">On hold' + (a.holdNote ? ': ' + esc(a.holdNote) : '') + '</span>' : '') + nextPill(a) +
        (a.nextStep === 'phone' && a.phoneNotes ? '<div class="phonebox"><b>Hesham wants to find out on the phone:</b> ' + esc(a.phoneNotes) + '</div>' : '') +
        (a.phoneFeedback ? '<div class="phonebox fb"><b>Phone screening feedback:</b> ' + esc(a.phoneFeedback) + '</div>' : '') +
        '<div class="sub">Since ' + esc(fmtDate(a.stageAt)) + (a.stageBy ? ' · by ' + esc(a.stageBy) : '') + (a.interviewAt ? ' · Interview ' + esc(fmtDate(a.interviewAt)) : '') + '</div>' +
        (a.criteria ? (function () { try { var cr = JSON.parse(a.criteria); return '<div class="sub">' + (a.score != null ? 'Screening score ' + esc(a.score) + ' · ' : '') + cr.map(function (x) { return esc(x.q) + ': <b>' + esc(x.verdict) + '</b>'; }).join(' · ') + '</div>'; } catch (e) { return ''; } })() : '') +
        (a.reason ? '<div class="reasonbox"><b>Reason' + (a.reasonBy ? ' (' + esc(a.reasonBy) + ', at ' + esc(stageLabel(a.endedFrom)) + ')' : '') + ':</b> ' + esc(a.reason) + '</div>' : '') +
        '</div></div><div class="actions">' + moves.map(function (to) {
          return '<button class="btn small ' + (NEEDS_REASON[to] ? 'danger' : 'ghost') + '" data-pmove="' + esc(a.id) + '" data-to="' + to + '">' + esc(moveBtnLabel(to, a.stage)) + '</button>';
        }).join('') + (isHr() ? '<button class="btn small ghost" data-hold="' + esc(a.id) + '">' + (a.onHold ? 'Take off hold' : 'Put on hold') + '</button><button class="btn small ghost" data-rmapp="' + esc(a.id) + '">Remove from role</button>' : '') + '</div></div>';
    }).join('') : '<div class="muted">Not in any role yet.</div>';
    var ivHtml = d.interviews.length ? '<table class="hist"><tbody>' + d.interviews.map(function (i) {
      return '<tr><td><b>' + esc(fmtDate(i.date) || 'No date') + '</b><div class="sub">' + esc(i.roleTitle || '') + '</div></td><td>' + esc(i.interviewer || '') + (i.sheet ? '<div class="sub">' + esc(i.sheet) + '</div>' : '') + '</td>' +
        '<td>' + (i.techScore != null ? 'Technical ' + esc(scoreTxt(i.techScore, i.techMax)) + '<br>' : '') + (i.behScore != null ? 'Behavioral ' + esc(scoreTxt(i.behScore, i.behMax)) : '') + '</td>' +
        '<td class="cmt">' + esc(i.comment || '') + (i.fileId ? '<div><a href="/api/files/' + esc(i.fileId) + '" data-dl="' + esc(i.fileId) + '" target="_blank" rel="noopener">Report</a></div>' : '') + '</td>' +
        (isHr() ? '<td><button class="link" data-ivdel="' + esc(i.id) + '">Delete</button></td>' : '') + '</tr>';
    }).join('') + '</tbody></table>' : '<div class="muted">No interviews recorded.</div>';
    var filesHtml = d.files.length ? d.files.map(function (f) {
      return '<div class="filerow"><a href="/api/files/' + esc(f.id) + '" data-dl="' + esc(f.id) + '" data-name="' + esc(f.fileName) + '" target="_blank" rel="noopener">' + esc(f.fileName) + '</a> <span class="pill">' + esc(f.kind === 'cv' ? 'CV' : f.kind === 'report' ? 'Interview report' : 'File') + '</span> <span class="sub">' + esc(fmtDate(f.uploadedAt)) + '</span>' +
        (isHr() ? ' <button class="link" data-fdel="' + esc(f.id) + '">Delete</button>' : '') + '</div>';
    }).join('') : '<div class="muted">No files.</div>';
    var evs = d.events.filter(function (e) { return e.type !== 'import'; });
    // Sort note events: profile summaries (imported from the old board / ATS), system records (moves, holds, imports) and real team notes.
    var isSummary = function (e) { return e.type === 'note' && (/\(old ATS\)/.test(e.byName || '') || (/\(old sign-off board\)/.test(e.byName || '') && /^Screening notes:/.test(e.text || ''))); };
    var isSystem = function (e) { return e.type === 'note' && /^Nesma$/.test(e.byName || '') && /^(Came from the old sign-off board|Reason updated|Put on hold|Taken off hold|Marked "Phone|Moved back|Put back|Removed from|Outreach \(from|Headhunting tracker|Full name:|Found only in the Outlook|Merged |Messaged on LinkedIn|Outlook:|SC & Sales Candidates sheet|Phone: )/.test(e.text || ''); };
    var sumSeen = {};
    var sumParts = [];
    if (c.notes) { sumParts.push({ text: c.notes }); sumSeen[c.notes.trim()] = 1; }
    evs.filter(isSummary).forEach(function (e) {
      var t = (e.text || '').replace(/^Screening notes:\s*/, '').trim();
      if (!t || sumSeen[t]) return; sumSeen[t] = 1; sumParts.push({ text: t, role: e.roleTitle, at: e.at, by: e.byName });
    });
    var summaryHtml = sumParts.map(function (x) {
      return '<div class="sumblock">' + (x.role || x.at ? '<div class="sub">' + (x.role ? '<span class="pill">' + esc(x.role) + '</span> ' : '') + esc([x.at ? fmtDate(x.at) : '', x.by ? x.by.replace(/^Nesma /, 'from the ') : ''].filter(Boolean).join(' · ')) + '</div>' : '') + '<div class="notes">' + esc(x.text) + '</div></div>';
    }).join('');
    evs = evs.filter(function (e) { return !isSummary(e); }).map(function (e) { return isSystem(e) ? Object.assign({}, e, { type: 'record' }) : e; });
    var noteHtml = evs.filter(function (e) { return e.type === 'note'; }).map(function (e) {
      return '<div class="lrow"><div class="ldate">' + esc(fmtDate(e.at)) + '</div><div class="lwho">' + esc(e.byName || '') + '</div><div class="ltext">' + (e.roleTitle ? '<span class="pill">' + esc(e.roleTitle) + '</span> ' : '') + esc(e.text || '') + '</div></div>';
    }).join('');
    var actHtml = evs.filter(function (e) { return e.type !== 'note'; }).map(function (e) {
      var what = e.type === 'move'
        ? (e.fromStage ? esc(stageLabel(e.fromStage)) + ' → ' : 'Added to ') + '<b>' + esc(stageLabel(e.toStage)) + '</b>' + (e.roleTitle ? ' (' + esc(e.roleTitle) + ')' : '')
        : esc(e.type === 'created' ? 'Added to the pool' : e.type === 'interview' ? 'Interview recorded' : e.type === 'legacy' ? 'Old sign-off board' + (e.roleTitle ? ' (' + e.roleTitle + ')' : '') : e.type === 'record' ? 'Record' + (e.roleTitle ? ' (' + e.roleTitle + ')' : '') : e.type);
      return '<div class="lrow"><div class="ldate">' + esc(fmtDate(e.at)) + '</div><div class="lwho">' + esc(e.byName || '') + '</div><div class="ltext">' + what + (e.text && e.type !== 'created' ? '<div class="sub">' + esc(e.text) + '</div>' : '') + '</div></div>';
    }).join('');
    var comms = d.comms || [];
    var today = new Date().toISOString().slice(0, 10);
    var openFu = comms.filter(function (m) { return m.followUp && !m.followUpDone; }).sort(function (x, y) { return x.followUp.localeCompare(y.followUp); })[0];
    var lastC = comms[0];
    var canLogIt = isHr() || level() === 'level1';
    var commHtml = comms.length ? '<div class="clog">' + comms.map(function (m) {
      var mine = isHr() || (level() === 'level1' && m.byName === state.me.name);
      return '<div class="crow"><div class="cdate">' + esc(fmtDate(m.at)) + '</div>' +
        '<div class="cmeta"><span class="chan ch-' + esc(m.channel.split(' ')[0].toLowerCase()) + '">' + esc(m.channel) + '</span><span class="cby">' + esc(m.byName || '') + '</span>' + (m.roleTitle ? '<span class="sub">' + esc(m.roleTitle) + '</span>' : '') + '</div>' +
        '<div class="ctext">' + esc(m.outcome) + (m.followUp ? '<div class="cfu' + (!m.followUpDone && m.followUp.slice(0, 10) <= today ? ' due' : '') + (m.followUpDone ? ' done' : '') + '">Follow up: ' + esc(fmtDate(m.followUp)) + (m.followUpDone ? ' (done)' : '') +
          (mine && !m.followUpDone ? ' <button class="link" data-fudone="' + esc(m.id) + '">Mark done</button>' : '') + '</div>' : '') +
          (m.source ? '<div class="csrc">From: ' + esc(m.source) + '</div>' : '') + '</div>' +
        (mine ? '<div class="cact"><button class="link" data-cedit="' + esc(m.id) + '">Edit</button><button class="link" data-cdel="' + esc(m.id) + '">Delete</button></div>' : '<div></div>') + '</div>';
    }).join('') + '</div>' : '<div class="muted">No contact logged yet.</div>';
    var commForm = canLogIt ? '<div class="cform" id="cform"><div class="cgrid">' +
      '<label>Date<input type="date" id="cAt" value="' + today + '"></label>' +
      '<label>How<select id="cCh"><option>Phone call</option><option>WhatsApp message</option><option>Email</option><option>LinkedIn message</option></select></label>' +
      '<label>Role (optional)<select id="cRole"><option value="">Not for a specific role</option>' + d.applications.map(function (a) { return '<option value="' + esc(a.roleId) + '">' + esc(a.roleTitle) + '</option>'; }).join('') +
        // the person's own roles first, then every other open role
        (function () { var other = state.roles.filter(function (r) { return r.status !== 'closed' && !/^Demo/.test(r.title) && !d.applications.some(function (a) { return a.roleId === r.id; }); }).sort(function (x, y) { return x.title.localeCompare(y.title); });
          return other.length ? '<optgroup label="' + (d.applications.length ? 'Other open roles' : 'Open roles') + '">' + other.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.title) + '</option>'; }).join('') + '</optgroup>' : ''; })() + '</select></label>' +
      '<label>Follow up on (optional)<input type="date" id="cFu"></label></div>' +
      '<label class="wide">What happened<textarea id="cOut" rows="2" placeholder="e.g. No answer, will call again tomorrow / Interested, sent the JD / Current package 30k, notice 1 month"></textarea></label>' +
      '<input type="hidden" id="cEditId"><div class="err" id="cErr"></div><div class="actions"><button class="btn small ghost" id="cCancel" hidden>Cancel edit</button><button class="btn small dark" id="cSave">Add to log</button></div></div>' : '';
    var summary = '<div class="glance">' +
      '<div><div class="l">Phone</div><div>' + (c.phone ? '<a href="tel:' + esc(c.phone.split(/[\/,]/)[0].trim()) + '">' + esc(c.phone) + '</a>' : '<span class="muted">Not stated</span>') + '</div></div>' +
      '<div><div class="l">Email</div><div>' + (c.email ? '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '<span class="muted">Not stated</span>') + '</div></div>' +
      '<div><div class="l">Now</div><div>' + esc([c.title, c.company].filter(Boolean).join(' at ') || 'Not stated') + '</div></div>' +
      '<div><div class="l">Last contact</div><div>' + (lastC ? '<b>' + esc(fmtDate(lastC.at)) + '</b> · ' + esc(lastC.channel) + ' · ' + esc(lastC.byName || '') + '<div class="sub">' + esc(lastC.outcome) + '</div>' : '<span class="muted">No contact logged</span>') + '</div></div>' +
      '<div><div class="l">Next follow-up</div><div>' + (openFu ? '<span class="' + (openFu.followUp.slice(0, 10) <= today ? 'duetxt' : '') + '">' + esc(fmtDate(openFu.followUp)) + '</span>' : '<span class="muted">None</span>') + '</div></div>' +
      '<div class="groles"><div class="l">Roles</div><div class="gpills">' + (d.applications.length ? d.applications.map(function (a) { return '<span class="pill st-' + esc(a.stage) + '">' + esc(a.roleTitle) + ': ' + esc(stageLabel(a.stage)) + '</span>'; }).join(' ') : '<span class="muted">In the pool, no role</span>') + '</div></div>' +
      '</div>';
    var body = summary +
      '<div class="links">' + (safeUrl(c.linkedinUrl) ? '<a class="btn small" href="' + esc(c.linkedinUrl) + '" target="_blank" rel="noopener">Open LinkedIn profile</a>' : '') +
      (isHr() ? '<button class="btn small ghost" id="pAddRole">Add to a role</button>' : '') + '</div>' +
      '<section><h3>Communication log</h3>' + commForm + commHtml + '</section>' +
      '<section><h3>Roles and stages</h3>' + appsHtml + '</section>' +
      (summaryHtml ? '<section><h3>Summary</h3>' + summaryHtml + '</section>' : '') +
      '<section><h3>Interviews</h3>' + ivHtml + (isHr() ? '<button class="btn small ghost" id="pAddIv">Add interview</button>' : '') + '</section>' +
      '<section><h3>Files</h3>' + filesHtml + (isHr() ? '<label class="btn small ghost upl">Upload CV or file<input type="file" id="pUp" hidden></label>' : '') + '</section>' +
      '<section><h3>Internal notes</h3><div class="addnote"><textarea id="pNote" rows="2" placeholder="A note for the team (not contact with the candidate)"></textarea><button class="btn small dark" id="pNoteGo">Add note</button></div><div class="llist">' + (noteHtml || '<div class="muted">No notes.</div>') + '</div></section>' +
      '<details class="sect"><summary>Profile details</summary><div class="facts">' + fact('Industry', c.industry) + fact('Function', c.function) + fact('Location', c.location) +
      fact('University', c.school) + (c.schools && c.schools !== c.school ? fact('All universities', c.schools.split(' | ').join(', ')) : '') + fact('Major', c.major) + fact('Degree type', c.gucLink) + fact('Graduated', c.gradYear) + fact('Experience band', c.band) +
      fact('Current package', c.package) + fact('Expected package', c.expectedPackage) + fact('Notice period', c.noticePeriod) +
      fact('Source', [c.source, c.referredBy ? 'referred by ' + c.referredBy : ''].filter(Boolean).join(', ')) + fact('Found in', c.searchBatch) + fact('Added on', c.addedOn) + '</div>' +
      (exp(c).length ? '<h4>Work history and industries</h4><table class="hist"><tbody>' + exp(c).map(function (x) {
        return '<tr><td><b>' + esc(x.company) + '</b>' + (x.title ? '<div class="sub">' + esc(x.title) + '</div>' : '') + '</td><td>' + esc(x.industry || '') + '</td><td class="sub">' + esc([x.from, x.to].filter(Boolean).join(' to ')) + '</td></tr>';
      }).join('') + '</tbody></table>' : '') + '</details>' +
      '<details class="sect"><summary>Activity (stage moves and system changes)</summary><div class="llist">' + (actHtml || '<div class="muted">Nothing yet.</div>') + '</div></details>';
    dialog(c.name, c.function || 'Candidate', body, isHr() ? '<button class="btn danger small" id="pDel">Delete profile</button><div class="actions"><button class="btn small" id="pEd">Edit details</button></div>' : '');
    var re = function () { openProfile(c.id); };
    addProfileNav(c.id);
    modal.querySelectorAll('[data-pmove]').forEach(function (b) {
      b.onclick = function () { if (b.dataset.to === 'approve') approve([b.dataset.pmove], re); else openMove([b.dataset.pmove], b.dataset.to, re); };
    });
    modal.querySelectorAll('[data-hold]').forEach(function (b) {
      b.onclick = function () {
        var a = d.applications.filter(function (x) { return x.id === b.dataset.hold; })[0];
        var note = a.onHold ? '' : window.prompt('Why on hold? (optional)') || '';
        api('PATCH', '/api/applications/' + a.id, { onHold: !a.onHold, holdNote: note }).then(function () { return load(); }).then(re).catch(function (e) { toast(e.message); });
      };
    });
    modal.querySelectorAll('[data-rmapp]').forEach(function (b) {
      b.onclick = function () {
        if (!window.confirm('Remove this person from the role? The history stays on the profile.')) return;
        api('DELETE', '/api/applications/' + b.dataset.rmapp).then(function () { return load(); }).then(re).catch(function (e) { toast(e.message); });
      };
    });
    modal.querySelectorAll('[data-ivdel]').forEach(function (b) {
      b.onclick = function () { if (window.confirm('Delete this interview record?')) api('DELETE', '/api/interviews/' + b.dataset.ivdel).then(function () { return load(); }).then(re).catch(function (e) { toast(e.message); }); };
    });
    modal.querySelectorAll('[data-fdel]').forEach(function (b) {
      b.onclick = function () { if (window.confirm('Delete this file?')) api('DELETE', '/api/files/' + b.dataset.fdel).then(function () { return load(); }).then(re).catch(function (e) { toast(e.message); }); };
    });
    var cReset = function () { document.getElementById('cEditId').value = ''; document.getElementById('cOut').value = ''; document.getElementById('cFu').value = ''; document.getElementById('cSave').textContent = 'Add to log'; document.getElementById('cCancel').hidden = true; };
    on('cSave', function () {
      var eid = document.getElementById('cEditId').value;
      var b = { at: document.getElementById('cAt').value, channel: document.getElementById('cCh').value, outcome: document.getElementById('cOut').value.trim(), followUp: document.getElementById('cFu').value || null, roleId: document.getElementById('cRole').value || null };
      if (!b.outcome) { document.getElementById('cErr').textContent = 'Write what happened.'; return; }
      (eid ? api('PATCH', '/api/comms/' + eid, b) : api('POST', '/api/candidates/' + c.id + '/comms', b))
        .then(function () { toast(eid ? 'Updated' : 'Added to the log'); return loadComms(); }).then(re).catch(function (e) { document.getElementById('cErr').textContent = e.message; });
    });
    on('cCancel', cReset);
    modal.querySelectorAll('[data-cedit]').forEach(function (b) {
      b.onclick = function () {
        var m = comms.filter(function (x) { return x.id === b.dataset.cedit; })[0];
        document.getElementById('cEditId').value = m.id; document.getElementById('cAt').value = m.at.slice(0, 10); document.getElementById('cCh').value = m.channel;
        document.getElementById('cOut').value = m.outcome; document.getElementById('cFu').value = (m.followUp || '').slice(0, 10); document.getElementById('cRole').value = m.roleId || '';
        document.getElementById('cSave').textContent = 'Save changes'; document.getElementById('cCancel').hidden = false;
        document.getElementById('cform').scrollIntoView({ block: 'center' });
      };
    });
    modal.querySelectorAll('[data-cdel]').forEach(function (b) {
      b.onclick = function () { if (window.confirm('Delete this log entry?')) api('DELETE', '/api/comms/' + b.dataset.cdel).then(loadComms).then(re).catch(function (e) { toast(e.message); }); };
    });
    modal.querySelectorAll('[data-fudone]').forEach(function (b) {
      b.onclick = function () { api('PATCH', '/api/comms/' + b.dataset.fudone, { followUpDone: true }).then(loadComms).then(re).catch(function (e) { toast(e.message); }); };
    });
    on('pNoteGo', function () {
      var t = document.getElementById('pNote').value.trim();
      if (!t) return;
      api('POST', '/api/candidates/' + c.id + '/notes', { text: t }).then(re).catch(function (e) { toast(e.message); });
    });
    on('pAddRole', function () { openAddToRole([c.id], re); });
    on('pAddIv', function () { openInterview(c, d.applications, re); });
    var up = document.getElementById('pUp');
    if (up) up.onchange = function () {
      var f = up.files[0]; if (!f) return;
      if (f.size > 15e6) { toast('That file is too big (15 MB max).'); return; }
      var kind = /cv|resume|سيرة/i.test(f.name) || window.confirm('Is this the CV? (OK = CV, Cancel = other file)') ? 'cv' : 'other';
      fileToDataUrl(f).then(function (data) { return api('POST', '/api/candidates/' + c.id + '/files', { kind: kind, fileName: f.name, data: data }); })
        .then(function () { toast('Uploaded'); return load(); }).then(re).catch(function (e) { toast(e.message); });
    };
    on('pEd', function () { openEdit(c); });
    on('pDel', function () {
      if (!window.confirm('Delete ' + c.name + ' completely, with their history, interviews and files?')) return;
      api('DELETE', '/api/candidates/' + c.id).then(function () { closeModal(); toast('Deleted'); return load(); }).catch(function (e) { toast(e.message); });
    });
  }
  function openInterview(c, apps, after) {
    var body = '<div class="form">' +
      '<label>Role<select name="roleId"><option value="">Not linked to a role</option>' + apps.map(function (a) { return '<option value="' + esc(a.roleId) + '">' + esc(a.roleTitle) + '</option>'; }).join('') + '</select></label>' +
      '<label>Interview date<input type="date" name="date"></label><label>Interviewer<input name="interviewer" placeholder="e.g. Hesham Hamouda"></label>' +
      '<label>Sheet<select name="sheet"><option>Both</option><option>Technical</option><option>Behavioral</option></select></label>' +
      '<label>Technical score<input type="number" step="any" name="techScore"></label><label>Technical max<input type="number" step="any" name="techMax"></label>' +
      '<label>Behavioral score<input type="number" step="any" name="behScore"></label><label>Behavioral max<input type="number" step="any" name="behMax"></label>' +
      '<label class="wide">Comment<textarea name="comment" rows="3"></textarea></label>' +
      '<label class="wide">Report PDF from the Report Generator (optional)<input type="file" name="report" accept="application/pdf"></label></div><div class="err" id="iverr"></div>';
    dialog('Add interview', c.name, '<form id="ivf">' + body + '</form>', '<span></span><button class="btn dark small" id="ivgo">Save interview</button>');
    on('ivgo', function () {
      var fm = document.getElementById('ivf'), o = {};
      ['roleId', 'date', 'interviewer', 'sheet', 'techScore', 'techMax', 'behScore', 'behMax', 'comment'].forEach(function (k) { o[k] = fm.elements[k].value; });
      var f = fm.elements.report.files[0];
      var p = f ? fileToDataUrl(f).then(function (data) { return api('POST', '/api/candidates/' + c.id + '/files', { kind: 'report', fileName: f.name, data: data }); }).then(function (r) { o.fileId = r.id; }) : Promise.resolve();
      p.then(function () { return api('POST', '/api/candidates/' + c.id + '/interviews', o); })
        .then(function () { toast('Interview saved'); return load(); }).then(after).catch(function (e) { document.getElementById('iverr').textContent = e.message; });
    });
  }
  function openEdit(c) {
    var isNew = !c; c = c || {};
    dialog(isNew ? 'Add candidate' : 'Edit ' + c.name, 'Talent Pool',
      '<form id="ef"><div class="form">' + EDIT_FIELDS.map(function (f) {
        return '<label>' + esc(f[1]) + '<input name="' + f[0] + '" value="' + esc(c[f[0]] == null ? '' : c[f[0]]) + '"' + (f[0] === 'name' ? ' required' : '') + '></label>';
      }).join('') + '<label class="wide">Screening notes<textarea name="notes" rows="4">' + esc(c.notes || '') + '</textarea></label></div></form>',
      '<span></span><button class="btn dark" id="efgo">Save</button>');
    on('efgo', function () {
      var fm = document.getElementById('ef');
      if (!fm.reportValidity()) return;
      var body = {};
      new FormData(fm).forEach(function (v, k) { body[k] = v; });
      var p = isNew ? api('POST', '/api/candidates', body) : api('PUT', '/api/candidates/' + c.id, body);
      p.then(function (r) { toast('Saved'); return load().then(function () { openProfile(r.id); }); }).catch(function (err) { toast(err.message); });
    });
  }

  // ---------- interviews log ----------
  function lastContactCell(id) {
    var l = (state.lastComm || {})[id];
    return l ? esc(fmtDate(l.lastAt)) + '<div class="sub">' + esc(l.channel) + ' · ' + esc(l.byName || '') + '</div>' : '<span class="muted">None</span>';
  }
  function renderFu() {
    var t = new Date().toISOString().slice(0, 10);
    var rows = (state.followUps || []).slice().sort(function (x, y) { return x.followUp.localeCompare(y.followUp); });
    app.innerHTML = hero('Who to contact, and when.', '') + intro('Follow-ups due', 'Every open follow-up date from the communication log, oldest first. Overdue and today are highlighted. Adding a new log entry for a person closes their earlier follow-ups.') +
      '<section class="card"><div class="tablebox"><table class="pool"><thead><tr><th>Follow up on</th><th>Name</th><th>Phone</th><th>Role</th><th>Last entry</th><th>Logged by</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (f) {
        var due = f.followUp.slice(0, 10) <= t;
        return '<tr class="row' + (due ? ' fudue' : '') + '" data-id="' + esc(f.candidateId) + '"><td><b>' + esc(fmtDate(f.followUp)) + '</b>' + (f.followUp.slice(0, 10) < t ? '<div class="sub">Overdue</div>' : f.followUp.slice(0, 10) === t ? '<div class="sub">Today</div>' : '') + '</td>' +
          '<td><div class="nm">' + esc(f.name) + '</div><div class="sub">' + esc([f.lastPosition, f.lastCompany].filter(Boolean).join(' at ')) + '</div></td><td>' + esc(f.phone || '') + '</td><td>' + esc(f.roleTitle || '') + '</td>' +
          '<td class="reason">' + esc(fmtDate(f.at)) + ' · ' + esc(f.channel) + '<div class="sub">' + esc(f.outcome) + '</div></td><td>' + esc(f.byName || '') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="empty">No follow-ups open.</td></tr>') + '</tbody></table></div></section>';
    bindRows();
  }
  function renderHrej(who) {
    var W = who === 'omar'
      ? { url: '/api/omar-rejections', nm: 'Omar', hero: 'Candidates Omar rejected, with his reasons and notes.', intro: 'Everyone Omar rejected, at any stage, newest first, with his reason and notes. Click a row to open the profile.', title: 'Rejected by Omar', none: 'Omar has not rejected anyone yet.' }
      : { url: '/api/hesham-rejections', nm: 'Hesham', hero: 'Candidates Hesham rejected from Omar\'s shortlist, with his reasons and notes.', intro: 'Everyone Hesham rejected from Omar\'s shortlist, newest first, with his reason and notes. Click a row to open the profile.', title: 'Rejected by Hesham', none: 'Hesham has not rejected anyone yet.' };
    app.innerHTML = '<p class="muted">Loading...</p>';
    api('GET', W.url).then(function (r) {
      var rows = r.rejections;
      var q = state.q.trim().toLowerCase();
      var go = function () {
        var list = rows.filter(function (x) { return !q || [x.name, x.roleTitle, x.reason, x.lastCompany].concat(x.heshamNotes.map(function (n) { return n.text; })).join(' ').toLowerCase().indexOf(q) >= 0; });
        app.innerHTML = hero(W.hero, '<button class="btn ghost" id="xls">Export to Excel</button>') +
          intro(W.title, W.intro) +
          '<section class="card"><label class="search1">Search<input id="q" type="search" value="' + esc(state.q) + '" placeholder="Name, role, reason, note..."></label><div class="tablebox"><table class="pool"><thead><tr><th>Name</th><th>Role</th><th>Rejected on</th><th>From</th><th>' + W.nm + '\'s reason</th><th>' + W.nm + '\'s notes</th></tr></thead><tbody>' +
          (list.length ? list.map(function (x) {
            return '<tr class="row" data-id="' + esc(x.candidateId) + '"><td><div class="nm">' + esc(x.name) + '</div><div class="sub">' + esc([x.lastPosition, x.lastCompany].filter(Boolean).join(' at ')) + '</div></td>' +
              '<td><b>' + esc(x.roleTitle) + '</b></td><td>' + esc(fmtDate(x.rejectedAt)) + '</td><td>' + esc(stageLabel(x.rejectedFrom)) + '</td>' +
              '<td class="reason">' + esc(x.reason) + '</td>' +
              '<td class="reason">' + (x.heshamNotes.length ? x.heshamNotes.map(function (n) { return '<div class="hnote"><span class="sub">' + esc(fmtDate(n.at)) + '</span> ' + esc(n.text) + '</div>'; }).join('') : '<span class="muted">No notes</span>') + '</td></tr>';
          }).join('') : '<tr><td colspan="6" class="empty">' + (rows.length ? 'No matches.' : W.none) + '</td></tr>') +
          '</tbody></table></div></section>';
        bindRows();
        var qi = document.getElementById('q');
        qi.oninput = function () { state.q = qi.value; q = state.q.trim().toLowerCase(); var pos = qi.selectionStart; go(); var n = document.getElementById('q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
        on('xls', function () {
          exportXlsx(list.map(function (x) { return { Name: x.name, 'Last position': x.lastPosition || '', 'Last company': x.lastCompany || '', Role: x.roleTitle, 'Rejected on': (x.rejectedAt || '').slice(0, 10), From: stageLabel(x.rejectedFrom), [W.nm + '\'s reason']: x.reason || '', [W.nm + '\'s notes']: x.heshamNotes.map(function (n) { return n.at.slice(0, 10) + ': ' + n.text; }).join(' | ') }; }), W.title);
        });
      };
      go();
    }).catch(function (e) { toast(e.message); });
  }
  function renderIvLog() {
    var go = function () {
      var rows = state.interviews;
      var q = state.q.trim().toLowerCase();
      if (q) rows = rows.filter(function (i) { return [i.name, i.lastPosition, i.lastCompany, i.roleTitle, i.interviewer].join(' ').toLowerCase().indexOf(q) >= 0; });
      app.innerHTML = hero('Every interview recorded, newest first.', '<button class="btn ghost" id="xls">Export to Excel</button>') + intro('Interviews log', 'All interviews held, from the old ATS log and every interview added on a profile. Click a row to open the profile.') +
        '<section class="card"><label class="search1">Search<input id="q" type="search" value="' + esc(state.q) + '" placeholder="Name, role, interviewer..."></label><div class="tablebox"><table class="pool"><thead><tr><th>#</th><th>Name</th><th>Last position</th><th>Last company</th><th>Role</th><th>Interview date</th><th>Interviewer</th><th>Technical</th><th>Behavioral</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (i, n) {
          return '<tr class="row" data-id="' + esc(i.candidateId) + '"><td>' + (n + 1) + '</td><td class="nm">' + esc(i.name) + '</td><td>' + esc(i.lastPosition) + '</td><td>' + esc(i.lastCompany) + '</td><td>' + esc(i.roleTitle) + '</td><td>' + esc(fmtDate(i.date)) + '</td><td>' + esc(i.interviewer) + '</td><td>' + esc(scoreTxt(i.techScore, i.techMax)) + '</td><td>' + esc(scoreTxt(i.behScore, i.behMax)) + '</td></tr>';
        }).join('') : '<tr><td colspan="9" class="empty">No interviews yet.</td></tr>') + '</tbody></table></div></section>';
      bindRows();
      var qi = document.getElementById('q');
      qi.oninput = function () { state.q = qi.value; var pos = qi.selectionStart; go(); var n = document.getElementById('q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
      on('xls', function () {
        exportXlsx(rows.map(function (i, n) { return { '#': n + 1, Name: i.name, 'Last position': i.lastPosition || '', 'Last company': i.lastCompany || '', Role: i.roleTitle || '', 'Interview date': i.date || '', Interviewer: i.interviewer || '', Technical: scoreTxt(i.techScore, i.techMax), Behavioral: scoreTxt(i.behScore, i.behMax), Comment: i.comment || '' }; }), 'Interviews');
      });
    };
    app.innerHTML = '<p class="muted">Loading...</p>';
    api('GET', '/api/interviews').then(function (r) { state.interviews = r.interviews; go(); }).catch(function (e) { toast(e.message); });
  }

  // ---------- roles ----------
  function renderRoles() {
    var stagesShown = FLOW.concat(ENDED);
    var html = hero('Roles you are hiring for. Every candidate in the funnel is linked to one.', '<button class="btn dark" id="newRole">Add role</button>') + intro('Roles', 'Open roles show when adding candidates to Nesma\'s shortlist. Closed roles keep their history.') +
      '<section class="card"><div class="tablebox"><table class="pool"><thead><tr><th>Role</th><th>Status</th>' + stagesShown.map(function (s) { return '<th>' + esc(stageLabel(s)) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
      (state.roles.length ? state.roles.map(function (r) {
        return '<tr><td class="nm">' + esc(r.title) + (r.department ? '<div class="sub">' + esc(r.department) + '</div>' : '') + '</td><td><span class="pill rs-' + esc(r.status) + '">' + esc(r.status.replace('_', ' ')) + '</span></td>' +
          stagesShown.map(function (s) { var n = state.apps.filter(function (a) { return a.roleId === r.id && a.stage === s; }).length; return '<td>' + (n && s !== 'rejected' ? '<button class="link" data-goto="' + s + '" data-rid="' + esc(r.id) + '">' + n + '</button>' : '<span class="muted">0</span>') + '</td>'; }).join('') +
          '<td><button class="btn small ghost" data-redit="' + esc(r.id) + '">Edit</button></td></tr>';
      }).join('') : '<tr><td colspan="13" class="empty">No roles yet.</td></tr>') + '</tbody></table></div></section>';
    app.innerHTML = html;
    on('newRole', function () { openRole(null); });
    app.querySelectorAll('[data-redit]').forEach(function (b) { b.onclick = function () { openRole(state.roles.filter(function (r) { return r.id === b.dataset.redit; })[0]); }; });
    app.querySelectorAll('[data-goto]').forEach(function (b) { b.onclick = function () { state.tab = b.dataset.goto; state.roleF = [b.dataset.rid]; state.sel = {}; render(); }; });
  }
  function openRole(r) {
    var isNew = !r; r = r || { status: 'open' };
    dialog(isNew ? 'Add role' : 'Edit role', 'Roles', '<div class="form"><label>Title<input id="rt" value="' + esc(r.title || '') + '"></label><label>Department<input id="rd" value="' + esc(r.department || '') + '"></label>' +
      '<label>Status<select id="rs">' + ['open', 'on_hold', 'closed'].map(function (s) { return '<option value="' + s + '"' + (r.status === s ? ' selected' : '') + '>' + s.replace('_', ' ') + '</option>'; }).join('') + '</select></label>' +
      '<label class="wide">Notes<textarea id="rn" rows="3">' + esc(r.notes || '') + '</textarea></label></div><div class="err" id="rerr"></div>', '<span></span><button class="btn dark small" id="rgo">Save</button>');
    on('rgo', function () {
      var b = { title: document.getElementById('rt').value, department: document.getElementById('rd').value, status: document.getElementById('rs').value, notes: document.getElementById('rn').value };
      (isNew ? api('POST', '/api/roles', b) : api('PATCH', '/api/roles/' + r.id, b)).then(function () { closeModal(); toast('Saved'); return load(); }).catch(function (e) { document.getElementById('rerr').textContent = e.message; });
    });
  }

  // ---------- users ----------
  function renderUsers() {
    app.innerHTML = '<p class="muted">Loading...</p>';
    Promise.all([api('GET', '/api/users'), api('GET', '/api/notifications')]).then(function (r) {
      var users = r[0].users, notifs = r[1].notifications;
      var html = hero('Each person signs in with their own email and password.', '<button class="btn dark" id="newUser">Add user</button>') +
        intro('Users & notifications', 'Omar\'s level sees Nesma\'s shortlist onwards and decides who moves to Omar\'s shortlist. Hesham\'s level sees Omar\'s shortlist onwards. Every rejection needs a reason. The next person in the chain gets an email when candidates reach them.') +
        (state.mailReady ? '' : '<section class="warnbox"><b>Emails are not being sent yet.</b> Notifications are saved below but not delivered until email sending is set up (RESEND_API_KEY and MAIL_FROM in Railway).</section>') +
        '<section class="card"><div class="tablebox"><table class="pool"><thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Password</th><th>Emails</th><th>Status</th><th></th></tr></thead><tbody>' +
        users.map(function (u) {
          return '<tr><td class="nm">' + esc(u.name) + '</td><td>' + esc(u.email) + '</td><td>' + esc(LEVEL_LABEL[u.level]) + '</td><td>' + (u.hasPassword ? 'Set' : '<span class="pill flag">Not set yet</span>') + '</td>' +
            '<td><label class="tog"><input type="checkbox" data-unotify="' + esc(u.id) + '"' + (u.notify ? ' checked' : '') + '> On</label></td><td>' + (u.active ? 'Active' : '<span class="muted">Disabled</span>') + '</td>' +
            '<td class="acts"><button class="btn small ghost" data-ulink="' + esc(u.id) + '">' + (u.hasPassword ? 'Password reset link' : 'Set-password link') + '</button>' +
            '<button class="btn small ghost" data-uedit="' + esc(u.id) + '">Edit</button>' + (u.id !== state.me.id ? '<button class="btn small ' + (u.active ? 'danger' : 'ghost') + '" data-uact="' + esc(u.id) + '">' + (u.active ? 'Disable' : 'Enable') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></section>' +
        '<section class="card"><div class="cardhead"><h2>Notification log</h2><span class="muted">Last 200</span></div><div class="tablebox"><table class="pool"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th></tr></thead><tbody>' +
        (notifs.length ? notifs.map(function (n) {
          return '<tr><td>' + esc(fmtDate(n.createdAt)) + '</td><td>' + esc(n.toName) + '<div class="sub">' + esc(n.toEmail) + '</div></td><td>' + esc(n.subject) + '</td><td>' + (n.sentAt ? '<span class="pill st-hired">Sent</span>' : '<span class="pill flag" title="' + esc(n.error) + '">Not sent</span>') + '</td></tr>';
        }).join('') : '<tr><td colspan="4" class="empty">No notifications yet.</td></tr>') + '</tbody></table></div></section>';
      app.innerHTML = html;
      on('newUser', function () { openUser(null); });
      app.querySelectorAll('[data-uedit]').forEach(function (b) { b.onclick = function () { openUser(users.filter(function (u) { return u.id === b.dataset.uedit; })[0]); }; });
      app.querySelectorAll('[data-unotify]').forEach(function (cb) { cb.onchange = function () { api('PATCH', '/api/users/' + cb.dataset.unotify, { notify: cb.checked }).then(function () { toast('Saved'); }).catch(function (e) { toast(e.message); }); }; });
      app.querySelectorAll('[data-uact]').forEach(function (b) {
        b.onclick = function () {
          var u = users.filter(function (x) { return x.id === b.dataset.uact; })[0];
          if (u.active && !window.confirm('Disable ' + u.name + '? They will be signed out and cannot sign in.')) return;
          api('PATCH', '/api/users/' + u.id, { active: !u.active }).then(renderUsers).catch(function (e) { toast(e.message); });
        };
      });
      app.querySelectorAll('[data-ulink]').forEach(function (b) {
        b.onclick = function () { api('POST', '/api/users/' + b.dataset.ulink + '/link', { send: state.mailReady }).then(function (r) { showLink(r.setupLink, state.mailReady); }).catch(function (e) { toast(e.message); }); };
      });
    }).catch(function (e) { toast(e.message); });
  }
  function showLink(link, sent) {
    dialog('Set-password link', 'Valid for 7 days', '<p>' + (sent ? 'We emailed this link. You can also copy it and send it yourself.' : 'Copy this link and send it to them yourself (email sending is not set up yet).') + ' It works once.</p><input class="linkbox" id="lk" readonly value="' + esc(link) + '">',
      '<span></span><button class="btn dark small" id="cp">Copy link</button>');
    on('cp', function () { var i = document.getElementById('lk'); i.select(); try { navigator.clipboard.writeText(i.value); } catch (e) { document.execCommand('copy'); } toast('Copied'); });
  }
  function openUser(u) {
    var isNew = !u; u = u || { level: 'level1', notify: true };
    dialog(isNew ? 'Add user' : 'Edit ' + u.name, 'Users', '<div class="form"><label>Name<input id="un" value="' + esc(u.name || '') + '"></label><label>Email<input id="ue" type="email" value="' + esc(u.email || '') + '"></label>' +
      '<label class="wide">Access<select id="ul">' + ['hr', 'level1', 'level2'].map(function (l) { return '<option value="' + l + '"' + (u.level === l ? ' selected' : '') + '>' + esc(LEVEL_LABEL[l]) + '</option>'; }).join('') + '</select></label></div><div class="err" id="uerr"></div>',
      '<span></span><button class="btn dark small" id="ugo">' + (isNew ? 'Add and get set-password link' : 'Save') + '</button>');
    on('ugo', function () {
      var b = { name: document.getElementById('un').value, email: document.getElementById('ue').value, level: document.getElementById('ul').value, sendInvite: state.mailReady };
      (isNew ? api('POST', '/api/users', b) : api('PATCH', '/api/users/' + u.id, b)).then(function (r) {
        if (isNew) showLink(r.setupLink, state.mailReady); else { closeModal(); toast('Saved'); }
        renderUsers();
      }).catch(function (e) { document.getElementById('uerr').textContent = e.message; });
    });
  }

  // ---------- shared bindings ----------
  function on(id, fn) { var el = document.getElementById(id); if (el) el.onclick = fn; }
  function bindRows() {
    app.querySelectorAll('tr.row').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('[data-stop]')) return;
        var ids = [];
        app.querySelectorAll('tr.row').forEach(function (r) { if (ids.indexOf(r.dataset.id) < 0) ids.push(r.dataset.id); });
        state.nav = ids;
        openProfile(tr.dataset.id);
      });
    });
    app.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        if (state.sort === th.dataset.sort) state.dir = -state.dir; else { state.sort = th.dataset.sort; state.dir = 1; }
        render();
      });
    });
  }
  function bindFilters() {
    var q = document.getElementById('q');
    q.addEventListener('input', function () {
      state.q = q.value; var pos = q.selectionStart; render();
      var n = document.getElementById('q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    });
    ['yf', 'yt'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', function () { state[id === 'yf' ? 'yFrom' : 'yTo'] = el.value; render(); });
    });
    app.querySelectorAll('[data-msbtn]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); if (state.open) delete state.msq[state.open]; state.open = state.open === b.dataset.msbtn ? '' : b.dataset.msbtn; render(); });
    });
    app.querySelectorAll('[data-msopt]').forEach(function (cb) {
      cb.addEventListener('change', function () { toggleF(cb.dataset.msopt, cb.value); keepScroll(render); });
    });
    app.querySelectorAll('[data-msclear]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); state.f[b.dataset.msclear] = []; saveHide(); render(); });
    });
    app.querySelectorAll('.mspanel').forEach(function (p) { p.addEventListener('click', function (e) { e.stopPropagation(); }); });
    app.querySelectorAll('[data-mssearch]').forEach(function (inp) {
      var apply = function () {
        var q = inp.value.trim().toLowerCase(), shown = 0;
        state.msq[inp.dataset.mssearch] = inp.value;
        inp.parentNode.querySelectorAll('.opt').forEach(function (o) {
          var hit = !q || o.dataset.txt.indexOf(q) >= 0;
          o.style.display = hit ? '' : 'none'; if (hit) shown++;
        });
        inp.parentNode.querySelector('.msnone').hidden = shown > 0;
      };
      inp.addEventListener('input', apply);
      inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') { state.open = ''; render(); } });
      apply();
      if (inp.dataset.focus !== 'no') { var v = inp.value; inp.focus(); inp.setSelectionRange(v.length, v.length); }
    });
    on('reset', function () { state.f = {}; saveHide(); state.msq = {}; state.q = ''; state.yFrom = ''; state.yTo = ''; render(); });
    app.querySelectorAll('[data-bar]').forEach(function (b) {
      b.addEventListener('click', function () { toggleF(b.dataset.bar, b.dataset.val); render(); });
    });
  }
  function keepScroll(fn) {
    var p = document.querySelector('.ms.open .mspanel'), t = p ? p.scrollTop : 0;
    fn(); var n = document.querySelector('.ms.open .mspanel'); if (n) n.scrollTop = t;
  }

  // ---------- export ----------
  function personExport(c) {
    return {
      Name: c.name || '', 'Current title': c.title || '', Company: c.company || '', Industry: c.industry || '', 'Industries worked in': c.industries || '',
      Function: c.function || '', University: c.school || '', Major: c.major || '', 'Degree type': c.gucLink || '', 'Graduation year': c.gradYear || '',
      'Experience band': c.band || '', Location: c.location || '', Phone: c.phone || '', Email: c.email || '', 'Current package': c.package || '',
      'Expected package': c.expectedPackage || '', Source: c.source || '', 'Found in': c.searchBatch || '', LinkedIn: c.linkedinUrl || '',
      'Roles and stages': (c.apps || []).map(function (a) { return a.roleTitle + ': ' + stageLabel(a.stage); }).join('; ')
    };
  }
  function exportXlsx(rows, sheet) {
    if (!window.XLSX) { toast('Excel export could not load. Check your connection.'); return; }
    var ws = XLSX.utils.json_to_sheet(rows);
    ws['!autofilter'] = ws['!ref'] ? { ref: ws['!ref'] } : undefined;
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, (sheet || 'Sheet').slice(0, 30));
    XLSX.writeFile(wb, 'Fullstock Talent Pool ' + (sheet || '') + ' ' + new Date().toISOString().slice(0, 10) + '.xlsx');
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeModal(); if (state.open) { state.open = ''; render(); } } });
  document.addEventListener('click', function () { if (state.open) { state.open = ''; render(); } });
  var m = location.hash.match(/setup=([a-f0-9]+)/);
  if (m) renderSetup(m[1]);
  else load().catch(function () { /* renderLogin already shown on 401 */ });
})();
