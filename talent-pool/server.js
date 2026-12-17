// Fullstock Talent Pool: Fullstock's central recruitment system.
// One profile per person (any university), a general pool everyone headhunted lands in,
// and one funnel across all roles: Nesma's shortlist -> Omar's shortlist -> Hesham's shortlist
// -> Interview scheduled -> Interviewed & shortlisted -> Offer -> Hired
// (plus Not interested, Rejected after interview and Rejected, each needing a reason).
// Express + node:sqlite, same stack as the old ATS and sign-off board.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'talent.db');
// System key for scripts (imports, the scheduled LinkedIn search). Acts as HR. Set in Railway, never committed.
const ADMIN_KEY = process.env.TALENT_ADMIN_KEY || '';
// Notification emails go through Resend (https://resend.com) when these are set; otherwise they are only logged.
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const MAIL_FROM = process.env.MAIL_FROM || '';
const APP_URL = (process.env.APP_URL || 'https://fullstock-talent-pool-production.up.railway.app').replace(/\/+$/, '');
const SESSION_DAYS = 30;

// ---------- funnel ----------
const STAGES = [
  { key: 'nesma', label: "Nesma's shortlist" },
  { key: 'omar', label: "Omar's shortlist" },
  { key: 'hesham', label: "Hesham's shortlist" },
  { key: 'phoned', label: 'Phone screening done' },
  { key: 'scheduled', label: 'Interview scheduled' },
  { key: 'interviewed', label: 'Interviewed & shortlisted' },
  { key: 'offer', label: 'Offer' },
  { key: 'hired', label: 'Hired' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'rejected_after', label: 'Rejected after interview' },
  { key: 'rejected', label: 'Rejected' }
];
const STAGE_KEYS = STAGES.map((s) => s.key);
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const FLOW = ['nesma', 'omar', 'hesham', 'phoned', 'scheduled', 'interviewed', 'offer', 'hired'];
const ENDED = ['not_interested', 'rejected_after', 'rejected'];
const NEEDS_REASON = { rejected: true, rejected_after: true, not_interested: true };
const flowIdx = (k) => FLOW.indexOf(k);

// Access levels. hr = Nesma (everything). level1 = Omar. level2 = Hesham.
const LEVELS = ['hr', 'level1', 'level2'];
// Furthest stage a candidate must have reached for the user to see them.
// Hesham's level sees everything (general pool, targeted search, every funnel stage) but can only move people from Omar's shortlist onwards.
const SEE_FROM = { hr: -1, level1: 0, level2: -1 };
// Everyone signed in can see the general pool and every profile; what each level can MOVE is limited by MOVES.
const fullView = (u) => u.level === 'hr' || u.level === 'level2' || u.level === 'level1';
// Which moves each level can make: from stage -> allowed targets.
const MOVES = {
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
    // after Nesma's phone screen, Hesham reads the feedback and either books the interview or rejects with a reason
    // Hesham approves (stays in Phone screening done, marked approved) or rejects; Nesma books the date to move them on
    phoned: ['rejected'],
    scheduled: ['hesham', 'interviewed', 'rejected_after', 'rejected', 'not_interested'],
    interviewed: ['offer', 'rejected_after', 'not_interested'],
    offer: ['hired', 'not_interested', 'rejected_after']
  }
};
function canMove(user, from, to) {
  if (!STAGE_KEYS.includes(to) || from === to) return false;
  if (user.level === 'hr') return true;
  const m = MOVES[user.level] || {};
  return (m[from] || []).includes(to);
}
function canSee(user, app) {
  if (fullView(user)) return true;
  return flowIdx(app.furthest || app.stage) >= SEE_FROM[user.level];
}

// ---------- database ----------
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title TEXT, company TEXT, industry TEXT, companySize TEXT, function TEXT,
    major TEXT, majorGroup TEXT, gucLink TEXT, gradYear INTEGER, yearsExp INTEGER, band TEXT,
    location TEXT, linkedinUrl TEXT UNIQUE, school TEXT, searchBatch TEXT, addedOn TEXT, notes TEXT,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, level TEXT NOT NULL,
    passwordHash TEXT, setupToken TEXT, setupExpires TEXT, notify INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    createdAt TEXT NOT NULL, expiresAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE COLLATE NOCASE, department TEXT,
    status TEXT NOT NULL DEFAULT 'open', notes TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY,
    candidateId TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    roleId TEXT NOT NULL REFERENCES roles(id),
    stage TEXT NOT NULL, furthest TEXT NOT NULL,
    reason TEXT, reasonBy TEXT, endedFrom TEXT,
    onHold INTEGER NOT NULL DEFAULT 0, holdNote TEXT,
    interviewAt TEXT, score INTEGER, criteria TEXT, rank INTEGER,
    stageAt TEXT NOT NULL, stageBy TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
    UNIQUE (candidateId, roleId)
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    candidateId TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    roleId TEXT, type TEXT NOT NULL, at TEXT NOT NULL, byName TEXT, byLevel TEXT,
    fromStage TEXT, toStage TEXT, text TEXT
  );
  CREATE TABLE IF NOT EXISTS interviews (
    id TEXT PRIMARY KEY,
    candidateId TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    roleId TEXT, date TEXT, interviewer TEXT, sheet TEXT,
    techScore REAL, techMax REAL, behScore REAL, behMax REAL, comment TEXT,
    fileId TEXT, source TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    candidateId TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, fileName TEXT NOT NULL, data TEXT NOT NULL,
    uploadedAt TEXT NOT NULL, uploadedBy TEXT
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, toEmail TEXT, toName TEXT, subject TEXT, body TEXT,
    createdAt TEXT NOT NULL, sentAt TEXT, error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_app_cand ON applications(candidateId);
  CREATE INDEX IF NOT EXISTS idx_app_stage ON applications(stage);
  CREATE INDEX IF NOT EXISTS idx_ev_cand ON events(candidateId);
  CREATE INDEX IF NOT EXISTS idx_iv_cand ON interviews(candidateId);
  CREATE INDEX IF NOT EXISTS idx_file_cand ON files(candidateId);
  CREATE TABLE IF NOT EXISTS comms (
    id TEXT PRIMARY KEY,
    candidateId TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    roleId TEXT, at TEXT NOT NULL, channel TEXT NOT NULL, outcome TEXT NOT NULL,
    followUp TEXT, followUpDone INTEGER NOT NULL DEFAULT 0,
    byName TEXT, byLevel TEXT, source TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_comms_cand ON comms(candidateId);
`);
// Person columns added after launch (non-destructive).
// industries: every industry worked in (" | " separated). experience: JSON work history.
// pool: '' for the general pool, 'targeted' for targeted company searches.
// legacyKey: id in the old sign-off board / ATS, so re-running the migration never duplicates people.
const have = db.prepare('PRAGMA table_info(candidates)').all().map((c) => c.name);
['industries', 'experience', 'viewedAt', 'status', 'statusAt', 'statusBy', 'interviewDate', 'pool',
  'phone', 'email', 'package', 'expectedPackage', 'noticePeriod', 'source', 'referredBy', 'legacyKey', 'schools']
  .forEach((c) => { if (!have.includes(c)) db.exec(`ALTER TABLE candidates ADD COLUMN ${c} TEXT`); });
// Hesham's choice when he takes someone from Omar's shortlist: 'interview' (interview right away) or 'phone' (phone interview first),
// with what he wants to find out on the phone.
const haveApp = db.prepare('PRAGMA table_info(applications)').all().map((c) => c.name);
['nextStep', 'phoneNotes', 'phoneFeedback', 'approvedAt', 'approvedBy'].forEach((c) => { if (!haveApp.includes(c)) db.exec(`ALTER TABLE applications ADD COLUMN ${c} TEXT`); });
const NEXT_LABEL = { interview: 'Interview right away', phone: 'Phone interview first' };

// Every field a person row can hold.
const FIELDS = [
  'name', 'title', 'company', 'industry', 'companySize', 'function', 'major', 'majorGroup',
  'gucLink', 'gradYear', 'yearsExp', 'band', 'location', 'linkedinUrl', 'school', 'searchBatch',
  'addedOn', 'notes', 'industries', 'experience', 'pool', 'phone', 'email', 'package',
  'expectedPackage', 'noticePeriod', 'source', 'referredBy', 'legacyKey', 'schools'
];

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const str = (v) => (v === undefined || v === null ? null : String(v).trim() || null);
const int = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};
const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
function clean(b) {
  const o = {};
  FIELDS.forEach((f) => {
    if (!(f in b)) return;
    if (f === 'experience' && b[f] && typeof b[f] === 'object') { o[f] = JSON.stringify(b[f]); return; }
    o[f] = f === 'gradYear' || f === 'yearsExp' ? int(b[f]) : str(b[f]);
  });
  return o;
}
function normUrl(u) {
  const s = str(u);
  if (!s) return null;
  return s.replace(/[?#].*$/, '').replace(/\/+$/, '') + '/';
}
const getPerson = (id) => db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
const getApp = (id) => db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
const getRole = (id) => db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
function logEvent(e) {
  db.prepare(`INSERT INTO events (id, candidateId, roleId, type, at, byName, byLevel, fromStage, toStage, text)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(uid(), e.candidateId, e.roleId || null, e.type, e.at || now(), e.byName || null, e.byLevel || null,
      e.fromStage || null, e.toStage || null, e.text || null);
}

// ---------- passwords and sessions ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${h}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, h] = stored.split('$');
  const a = Buffer.from(h, 'hex');
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function safeEqual(a, b) {
  const x = Buffer.from(a || '');
  const y = Buffer.from(b || '');
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setSessionCookie(res, sid, maxAgeSec) {
  const secure = res.req && res.req.secure ? ' Secure;' : '';
  res.setHeader('Set-Cookie', `tp_sid=${sid}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${maxAgeSec}`);
}
const publicUser = (u) => u && ({ id: u.id, name: u.name, email: u.email, level: u.level, notify: !!u.notify, active: !!u.active, hasPassword: !!u.passwordHash, createdAt: u.createdAt });
const attempts = new Map(); // simple login throttle: 10 tries per 15 minutes per email
function throttled(key) {
  const t = Date.now();
  const a = (attempts.get(key) || []).filter((x) => t - x < 15 * 60 * 1000);
  attempts.set(key, a);
  return a.length >= 10;
}

// ---------- email ----------
async function sendMail(toEmail, toName, subject, text) {
  const id = uid();
  db.prepare('INSERT INTO notifications (id, toEmail, toName, subject, body, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, toEmail, toName, subject, text, now());
  if (!RESEND_API_KEY || !MAIL_FROM) {
    db.prepare('UPDATE notifications SET error = ? WHERE id = ?').run('Email sending is not set up yet (RESEND_API_KEY / MAIL_FROM).', id);
    return;
  }
  try {
    const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' +
      text.split('\n').map((l) => l.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))).join('<br>') + '</div>';
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [toEmail], subject, html, text })
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
    db.prepare('UPDATE notifications SET sentAt = ? WHERE id = ?').run(now(), id);
  } catch (e) {
    db.prepare('UPDATE notifications SET error = ? WHERE id = ?').run(String(e.message || e), id);
  }
}
// After a batch of moves: tell the next person in the chain, once per batch.
function notifyMoves(moved, actor) {
  const byStage = {};
  moved.forEach((m) => { (byStage[m.to] = byStage[m.to] || []).push(m); });
  const who = { nesma: 'level1', omar: 'level2', hesham: 'hr', phoned: 'level2' };
  Object.keys(byStage).forEach((stage) => {
    const level = who[stage];
    if (!level) return;
    const list = byStage[stage];
    const users = db.prepare('SELECT * FROM users WHERE level = ? AND active = 1 AND notify = 1').all(level);
    const lines = list.map((m) => `- ${m.name}${m.title ? ` (${m.title}${m.company ? ' at ' + m.company : ''})` : ''}, for ${m.role}${m.next ? `: ${m.next}` : ''}`);
    const subject = `${list.length} new candidate${list.length > 1 ? 's' : ''} in ${STAGE_LABEL[stage]}`;
    users.forEach((u) => {
      if (u.id === actor.id) return;
      const body = `Hi ${u.name.split(' ')[0]},\n\n${actor.name} moved ${list.length} candidate${list.length > 1 ? 's' : ''} to ${STAGE_LABEL[stage]}:\n\n${lines.join('\n')}\n\nOpen the Talent Pool to review them: ${APP_URL}\n\nFullstock Talent Pool`;
      sendMail(u.email, u.name, subject, body);
    });
  });
}

// ---------- app ----------
const app = express();
app.set('trust proxy', 1); // Railway terminates HTTPS in front of us
app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true }));

// Who is calling: a signed-in person (cookie) or a script (system key, acts as HR).
function identify(req) {
  const k = req.get('x-access-key') || '';
  if (k && ADMIN_KEY && safeEqual(k, ADMIN_KEY)) return { id: 'system', name: 'Nesma', level: 'hr', system: true };
  const sid = cookies(req).tp_sid;
  if (!sid) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid);
  if (!s || s.expiresAt < now()) return null;
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(s.userId);
  return u || null;
}

// ---- auth (no session needed) ----
app.post('/auth/login', (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const pw = String((req.body || {}).password || '');
  if (throttled(email)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const u = db.prepare('SELECT * FROM users WHERE lower(email) = ? AND active = 1').get(email);
  if (!u || !checkPassword(pw, u.passwordHash)) {
    attempts.get(email).push(Date.now());
    return res.status(401).json({ error: 'Wrong email or password.' });
  }
  const sid = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (id, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?)')
    .run(sid, u.id, now(), new Date(Date.now() + SESSION_DAYS * 864e5).toISOString());
  setSessionCookie(res, sid, SESSION_DAYS * 86400);
  res.json({ user: publicUser(u) });
});
app.post('/auth/logout', (req, res) => {
  const sid = cookies(req).tp_sid;
  if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
  setSessionCookie(res, '', 0);
  res.json({ ok: true });
});
// Invite link: set (or reset) your own password.
app.get('/auth/setup/:token', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE setupToken = ? AND active = 1').get(req.params.token);
  if (!u || !u.setupExpires || u.setupExpires < now()) return res.status(404).json({ error: 'This link has expired. Ask Nesma for a new one.' });
  res.json({ name: u.name, email: u.email });
});
app.post('/auth/setup', (req, res) => {
  const b = req.body || {};
  const pw = String(b.password || '');
  if (pw.length < 8) return res.status(400).json({ error: 'Use at least 8 characters.' });
  const u = db.prepare('SELECT * FROM users WHERE setupToken = ? AND active = 1').get(String(b.token || ''));
  if (!u || !u.setupExpires || u.setupExpires < now()) return res.status(404).json({ error: 'This link has expired. Ask Nesma for a new one.' });
  db.prepare('UPDATE users SET passwordHash = ?, setupToken = NULL, setupExpires = NULL WHERE id = ?').run(hashPassword(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE userId = ?').run(u.id);
  const sid = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (id, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?)')
    .run(sid, u.id, now(), new Date(Date.now() + SESSION_DAYS * 864e5).toISOString());
  setSessionCookie(res, sid, SESSION_DAYS * 86400);
  res.json({ user: publicUser(u) });
});

// ---- everything under /api needs a user ----
app.use('/api', (req, res, next) => {
  const u = identify(req);
  if (!u) return res.status(401).json({ error: 'Please sign in.' });
  req.user = u;
  next();
});
const hrOnly = (req, res, next) => (req.user.level === 'hr' ? next() : res.status(403).json({ error: 'Only HR can do this.' }));

app.get('/api/me', (req, res) => res.json({
  user: req.user.system ? { id: 'system', name: req.user.name, level: 'hr' } : publicUser(req.user),
  stages: STAGES, mailReady: !!(RESEND_API_KEY && MAIL_FROM)
}));

// Applications the user may see, with role titles.
function visibleApps(user, candidateId) {
  const rows = candidateId
    ? db.prepare('SELECT a.*, r.title AS roleTitle FROM applications a JOIN roles r ON r.id = a.roleId WHERE a.candidateId = ?').all(candidateId)
    : db.prepare('SELECT a.*, r.title AS roleTitle FROM applications a JOIN roles r ON r.id = a.roleId').all();
  return rows.filter((a) => canSee(user, a));
}

// People list (lean: no work-history JSON for reviewers) + every application the user may see.
app.get('/api/candidates', (req, res) => {
  const apps = visibleApps(req.user);
  let people;
  if (fullView(req.user)) {
    people = db.prepare('SELECT * FROM candidates ORDER BY name COLLATE NOCASE').all();
  } else {
    const ids = new Set(apps.map((a) => a.candidateId));
    people = db.prepare('SELECT * FROM candidates ORDER BY name COLLATE NOCASE').all().filter((p) => ids.has(p.id));
  }
  const ivCount = {};
  db.prepare('SELECT candidateId, COUNT(*) AS n FROM interviews GROUP BY candidateId').all().forEach((r) => { ivCount[r.candidateId] = r.n; });
  const fileCount = {};
  db.prepare("SELECT candidateId, COUNT(*) AS n FROM files WHERE kind = 'cv' GROUP BY candidateId").all().forEach((r) => { fileCount[r.candidateId] = r.n; });
  people.forEach((p) => { p.interviews = ivCount[p.id] || 0; p.hasCv = !!fileCount[p.id]; });
  res.json({ candidates: people, applications: apps });
});

// Full profile.
app.get('/api/candidates/:id', (req, res) => {
  const p = getPerson(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  const apps = visibleApps(req.user, p.id);
  if (!fullView(req.user) && !apps.length) return res.status(404).json({ error: 'Not found.' });
  if (req.user.level === 'level2' && !p.viewedAt) db.prepare('UPDATE candidates SET viewedAt = ? WHERE id = ?').run(now(), p.id);
  const roleIds = new Set(apps.map((a) => a.roleId));
  let events = db.prepare('SELECT e.*, r.title AS roleTitle FROM events e LEFT JOIN roles r ON r.id = e.roleId WHERE e.candidateId = ? ORDER BY e.at DESC').all(p.id);
  if (!fullView(req.user)) events = events.filter((e) => !e.roleId || roleIds.has(e.roleId));
  const interviews = db.prepare('SELECT i.*, r.title AS roleTitle FROM interviews i LEFT JOIN roles r ON r.id = i.roleId WHERE i.candidateId = ? ORDER BY i.date DESC').all(p.id);
  const files = db.prepare('SELECT id, kind, fileName, uploadedAt, uploadedBy FROM files WHERE candidateId = ? ORDER BY uploadedAt DESC').all(p.id);
  const comms = db.prepare('SELECT m.*, r.title AS roleTitle FROM comms m LEFT JOIN roles r ON r.id = m.roleId WHERE m.candidateId = ? ORDER BY m.at DESC, m.createdAt DESC').all(p.id);
  res.json({ candidate: p, applications: apps, events, interviews, files, comms });
});

app.post('/api/candidates', hrOnly, (req, res) => {
  const c = clean(req.body || {});
  c.linkedinUrl = normUrl(req.body && req.body.linkedinUrl);
  if (!c.name) return res.status(400).json({ error: 'Name is required.' });
  if (!c.addedOn) c.addedOn = now().slice(0, 10);
  const keys = Object.keys(c);
  const id = uid();
  const t = now();
  try {
    db.prepare(`INSERT INTO candidates (id, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
      .run(id, ...keys.map((k) => c[k]), t, t);
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'This LinkedIn profile is already in the pool.' : e.message });
  }
  logEvent({ candidateId: id, type: 'created', byName: req.user.name, byLevel: 'hr', text: 'Added to the pool' });
  res.json(getPerson(id));
});

app.put('/api/candidates/:id', hrOnly, (req, res) => {
  const c = clean(req.body || {});
  if ('linkedinUrl' in (req.body || {})) c.linkedinUrl = normUrl(req.body.linkedinUrl);
  const keys = Object.keys(c);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update.' });
  try {
    const r = db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`)
      .run(...keys.map((k) => c[k]), now(), req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'Another profile already has this LinkedIn link.' : e.message });
  }
  res.json(getPerson(req.params.id));
});

app.delete('/api/candidates/:id', hrOnly, (req, res) => {
  const r = db.prepare('DELETE FROM candidates WHERE id = ?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

// Merge a duplicate profile (fromId) into this one. Blank fields are filled, history, interviews and files move over,
// and where both have the same role the more recent stage wins. The duplicate is then deleted.
app.post('/api/candidates/:id/merge', hrOnly, (req, res) => {
  const to = getPerson(req.params.id), from = getPerson(String((req.body || {}).fromId || ''));
  if (!to || !from || to.id === from.id) return res.status(400).json({ error: 'Choose two different profiles.' });
  const t = now();
  db.exec('BEGIN');
  try {
    const keys = FIELDS.filter((k) => k !== 'name' && k !== 'linkedinUrl' && from[k] != null && from[k] !== '' && (to[k] == null || to[k] === ''));
    if (keys.length) db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`).run(...keys.map((k) => from[k]), t, to.id);
    if (!to.linkedinUrl && from.linkedinUrl) { const u = from.linkedinUrl; db.prepare('UPDATE candidates SET linkedinUrl = NULL WHERE id = ?').run(from.id); db.prepare('UPDATE candidates SET linkedinUrl = ? WHERE id = ?').run(u, to.id); }
    if (from.notes && to.notes && from.notes !== to.notes) db.prepare('UPDATE candidates SET notes = ? WHERE id = ?').run(to.notes + '\n\n' + from.notes, to.id);
    db.prepare('SELECT * FROM applications WHERE candidateId = ?').all(from.id).forEach((a) => {
      const mine = db.prepare('SELECT * FROM applications WHERE candidateId = ? AND roleId = ?').get(to.id, a.roleId);
      if (!mine) { db.prepare('UPDATE applications SET candidateId = ? WHERE id = ?').run(to.id, a.id); return; }
      const keepFrom = a.stageAt > mine.stageAt;
      const drop = keepFrom ? mine : a, keep = keepFrom ? a : mine;
      logEvent({ candidateId: to.id, roleId: a.roleId, type: 'note', byName: req.user.name, byLevel: 'hr',
        text: `Merged a duplicate profile ("${from.name}"). It was at ${STAGE_LABEL[drop.stage]} (since ${String(drop.stageAt).slice(0, 10)}); kept the more recent ${STAGE_LABEL[keep.stage]} (since ${String(keep.stageAt).slice(0, 10)}).${drop.reason ? ' Old reason: ' + drop.reason : ''}` });
      db.prepare('DELETE FROM applications WHERE id = ?').run(drop.id);
      if (keepFrom) db.prepare('UPDATE applications SET candidateId = ? WHERE id = ?').run(to.id, a.id);
    });
    ['events', 'interviews', 'files', 'comms'].forEach((tb) => db.prepare(`UPDATE ${tb} SET candidateId = ? WHERE candidateId = ?`).run(to.id, from.id));
    db.prepare('DELETE FROM candidates WHERE id = ?').run(from.id);
    logEvent({ candidateId: to.id, type: 'note', byName: req.user.name, byLevel: 'hr', text: `Merged duplicate profile "${from.name}" (${from.searchBatch || 'no source'}) into this one.` });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return res.status(400).json({ error: e.message }); }
  res.json({ ok: true, candidate: getPerson(to.id) });
});

// Add or update many at once (LinkedIn batches, the scheduled search). Matches on LinkedIn URL. Pool only.
app.post('/api/import', hrOnly, (req, res) => {
  const list = Array.isArray(req.body && req.body.candidates) ? req.body.candidates : null;
  if (!list) return res.status(400).json({ error: 'Send { candidates: [...] }.' });
  let added = 0, updated = 0, skipped = 0;
  const find = db.prepare('SELECT id FROM candidates WHERE linkedinUrl = ?');
  db.exec('BEGIN');
  try {
    list.forEach((raw) => {
      const c = clean(raw || {});
      c.linkedinUrl = normUrl(raw && raw.linkedinUrl);
      if (!c.linkedinUrl) { skipped++; return; }
      const hit = find.get(c.linkedinUrl);
      if (!hit && !c.name) { skipped++; return; }
      const t = now();
      if (hit) {
        const keys = Object.keys(c).filter((k) => k !== 'notes');
        if (keys.length) db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`).run(...keys.map((k) => c[k]), t, hit.id);
        updated++;
      } else {
        const keys = Object.keys(c);
        const id = uid();
        db.prepare(`INSERT INTO candidates (id, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
          .run(id, ...keys.map((k) => c[k]), t, t);
        logEvent({ candidateId: id, type: 'created', byName: req.user.name, byLevel: 'hr', text: `Added to the pool${c.searchBatch ? ` (${c.searchBatch})` : ''}` });
        added++;
      }
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(400).json({ error: e.message });
  }
  res.json({ added, updated, skipped, total: db.prepare('SELECT COUNT(*) AS n FROM candidates').get().n });
});

// ---- notes ----
app.post('/api/candidates/:id/notes', (req, res) => {
  const p = getPerson(req.params.id);
  const text = str((req.body || {}).text);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  if (!text) return res.status(400).json({ error: 'Write a note first.' });
  if (!fullView(req.user) && !visibleApps(req.user, p.id).length) return res.status(404).json({ error: 'Not found.' });
  const roleId = str((req.body || {}).roleId);
  logEvent({ candidateId: p.id, roleId, type: 'note', byName: req.user.name, byLevel: req.user.level, text });
  res.json({ ok: true });
});

// ---- roles ----
app.get('/api/roles', (req, res) => {
  const roles = db.prepare('SELECT * FROM roles ORDER BY status = \'closed\', title COLLATE NOCASE').all();
  res.json({ roles });
});
app.post('/api/roles', hrOnly, (req, res) => {
  const b = req.body || {};
  const title = str(b.title);
  if (!title) return res.status(400).json({ error: 'Role title is required.' });
  const id = uid(); const t = now();
  try {
    db.prepare('INSERT INTO roles (id, title, department, status, notes, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, title, str(b.department), ['open', 'on_hold', 'closed'].includes(b.status) ? b.status : 'open', str(b.notes), t, t);
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'A role with this title already exists.' : e.message });
  }
  res.json(getRole(id));
});
app.patch('/api/roles/:id', hrOnly, (req, res) => {
  const r = getRole(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const next = {
    title: 'title' in b ? str(b.title) || r.title : r.title,
    department: 'department' in b ? str(b.department) : r.department,
    status: ['open', 'on_hold', 'closed'].includes(b.status) ? b.status : r.status,
    notes: 'notes' in b ? str(b.notes) : r.notes
  };
  try {
    db.prepare('UPDATE roles SET title = ?, department = ?, status = ?, notes = ?, updatedAt = ? WHERE id = ?')
      .run(next.title, next.department, next.status, next.notes, now(), r.id);
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'A role with this title already exists.' : e.message });
  }
  res.json(getRole(r.id));
});

// ---- funnel ----
// HR adds people from the pool to Nesma's shortlist for a role.
app.post('/api/applications', hrOnly, (req, res) => {
  const b = req.body || {};
  const role = getRole(str(b.roleId));
  const ids = Array.isArray(b.candidateIds) ? b.candidateIds : [];
  if (!role) return res.status(400).json({ error: 'Choose the role first.' });
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one candidate.' });
  const stage = STAGE_KEYS.includes(b.stage) ? b.stage : 'nesma';
  const created = [], skipped = [], moved = [];
  db.exec('BEGIN');
  try {
    ids.forEach((cid) => {
      const p = getPerson(cid);
      if (!p) { skipped.push({ id: cid, why: 'not found' }); return; }
      const ex = db.prepare('SELECT * FROM applications WHERE candidateId = ? AND roleId = ?').get(cid, role.id);
      const t = now();
      if (ex) {
        if (!ENDED.includes(ex.stage)) { skipped.push({ id: cid, name: p.name, why: `already in ${STAGE_LABEL[ex.stage]} for this role` }); return; }
        db.prepare('UPDATE applications SET stage = ?, reason = NULL, reasonBy = NULL, endedFrom = NULL, stageAt = ?, stageBy = ?, updatedAt = ? WHERE id = ?')
          .run(stage, t, req.user.name, t, ex.id);
        logEvent({ candidateId: cid, roleId: role.id, type: 'move', byName: req.user.name, byLevel: 'hr', fromStage: ex.stage, toStage: stage, text: 'Reopened for this role' });
      } else {
        db.prepare(`INSERT INTO applications (id, candidateId, roleId, stage, furthest, stageAt, stageBy, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uid(), cid, role.id, stage, FLOW.includes(stage) ? stage : 'nesma', t, req.user.name, t, t);
        logEvent({ candidateId: cid, roleId: role.id, type: 'move', byName: req.user.name, byLevel: 'hr', toStage: stage });
      }
      created.push(cid);
      moved.push({ to: stage, name: p.name, title: p.title, company: p.company, role: role.title });
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(400).json({ error: e.message });
  }
  if (!b.silent) notifyMoves(moved, req.user);
  res.json({ created: created.length, skipped });
});

// Move one or many applications. Rejections need a reason.
// Hesham approves people in Phone screening done for an interview. They stay in that stage, marked approved,
// until Nesma adds the interview date (that moves them to Interview scheduled).
app.post('/api/applications/approve', (req, res) => {
  if (!['hr', 'level2'].includes(req.user.level)) return res.status(403).json({ error: 'Only Hesham or HR can approve.' });
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids : [];
  const note = str((req.body || {}).note);
  const done = [];
  ids.forEach((id) => {
    const a = getApp(id);
    if (!a || a.stage !== 'phoned') return;
    const t = now();
    db.prepare('UPDATE applications SET approvedAt = ?, approvedBy = ?, updatedAt = ? WHERE id = ?').run(t, req.user.name, t, a.id);
    logEvent({ candidateId: a.candidateId, roleId: a.roleId, type: 'note', byName: req.user.name, byLevel: req.user.level, text: 'Approved for interview' + (note ? `: ${note}` : '') + '. Waiting for Nesma to book the date.' });
    const p = getPerson(a.candidateId);
    done.push(`- ${p.name}, for ${getRole(a.roleId).title}`);
  });
  if (!done.length) return res.status(400).json({ error: 'Only people in Phone screening done can be approved.' });
  db.prepare("SELECT * FROM users WHERE level = 'hr' AND active = 1 AND notify = 1").all().forEach((u) => {
    if (u.id === req.user.id) return;
    sendMail(u.email, u.name, `${done.length} approved for interview`, `Hi ${u.name.split(' ')[0]},\n\n${req.user.name} approved ${done.length} candidate${done.length > 1 ? 's' : ''} for an interview after the phone screening:\n\n${done.join('\n')}\n\nBook the interview date in the Talent Pool to move them to Interview scheduled: ${APP_URL}\n\nFullstock Talent Pool`);
  });
  res.json({ approved: done.length });
});

app.post('/api/applications/move', (req, res) => {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids : [];
  const to = String(b.to || '');
  const reason = str(b.reason);
  if (!STAGE_KEYS.includes(to)) return res.status(400).json({ error: 'Unknown stage.' });
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one candidate.' });
  if (NEEDS_REASON[to] && !reason) return res.status(400).json({ error: 'Write the reason first. It is required.' });
  const interviewAt = str(b.interviewAt);
  const nextStep = NEXT_LABEL[b.nextStep] ? b.nextStep : null;
  const phoneNotes = str(b.phoneNotes);
  if (to === 'hesham' && ids.some((id) => (getApp(id) || {}).stage === 'omar')) {
    if (!nextStep) return res.status(400).json({ error: 'Choose "Interview right away" or "Phone interview first".' });
    if (nextStep === 'phone' && !phoneNotes) return res.status(400).json({ error: 'Write what you want to find out in the phone interview.' });
  }
  const phoneFeedback = str(b.phoneFeedback);
  if (to === 'phoned' && !phoneFeedback) return res.status(400).json({ error: 'Write what came out of the phone screening.' });
  if (to === 'scheduled' && !interviewAt && ids.some((id) => (getApp(id) || {}).stage === 'phoned')) return res.status(400).json({ error: 'Add the interview date and time first.' });
  const errors = [], moved = [];
  db.exec('BEGIN');
  try {
    ids.forEach((id) => {
      const a = getApp(id);
      if (!a || !canSee(req.user, a)) { errors.push('One candidate was not found.'); return; }
      const p = getPerson(a.candidateId);
      if (!canMove(req.user, a.stage, to)) { errors.push(`${p.name}: you can't move from ${STAGE_LABEL[a.stage]} to ${STAGE_LABEL[to]}.`); return; }
      const t = now();
      const ended = ENDED.includes(to);
      const furthest = FLOW.includes(to) && flowIdx(to) > flowIdx(a.furthest) ? to : a.furthest;
      db.prepare(`UPDATE applications SET stage = ?, furthest = ?, reason = ?, reasonBy = ?, endedFrom = ?,
        interviewAt = COALESCE(?, interviewAt), onHold = CASE WHEN ? THEN 0 ELSE onHold END, stageAt = ?, stageBy = ?, updatedAt = ? WHERE id = ?`)
        .run(to, furthest, ended ? reason : null, ended ? req.user.name : null, ended ? a.stage : null,
          interviewAt, ended ? 1 : 0, t, req.user.name, t, a.id);
      logEvent({ candidateId: a.candidateId, roleId: a.roleId, type: 'move', byName: req.user.name, byLevel: req.user.level,
        fromStage: a.stage, toStage: to, text: reason || (to === 'scheduled' && interviewAt ? `Interview on ${interviewAt.replace('T', ' ')}` : null)
          || (to === 'hesham' && a.stage === 'omar' && nextStep ? NEXT_LABEL[nextStep] + (nextStep === 'phone' ? `. Find out: ${phoneNotes}` : '') : null) });
      if (to === 'phoned') {
        db.prepare('UPDATE applications SET phoneFeedback = ? WHERE id = ?').run(phoneFeedback, a.id);
        logEvent({ candidateId: a.candidateId, roleId: a.roleId, type: 'note', byName: req.user.name, byLevel: req.user.level, text: `Phone screening feedback: ${phoneFeedback}` });
      }
      if (to === 'hesham' && a.stage === 'omar' && nextStep) {
        db.prepare('UPDATE applications SET nextStep = ?, phoneNotes = ? WHERE id = ?').run(nextStep, nextStep === 'phone' ? phoneNotes : null, a.id);
      }
      moved.push({ to, name: p.name, title: p.title, company: p.company, role: getRole(a.roleId).title,
        next: to === 'phoned' ? `phone screening: ${phoneFeedback}` : to === 'hesham' && a.stage === 'omar' && nextStep ? NEXT_LABEL[nextStep] + (nextStep === 'phone' ? ` (find out: ${phoneNotes})` : '') : '' });
    });
    if (errors.length && !moved.length) { db.exec('ROLLBACK'); return res.status(400).json({ error: errors.join(' ') }); }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(400).json({ error: e.message });
  }
  notifyMoves(moved, req.user);
  res.json({ moved: moved.length, errors });
});

// HR edits: on hold, interview date/time, ranking, score.
app.patch('/api/applications/:id', (req, res) => {
  const a = getApp(req.params.id);
  if (!a || !canSee(req.user, a)) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const okKeys = req.user.level === 'level2' ? ['rank', 'nextStep', 'phoneNotes'] : ['rank'];
  if (req.user.level !== 'hr' && Object.keys(b).some((k) => !okKeys.includes(k))) return res.status(403).json({ error: 'Only HR can do this.' });
  const sets = [], vals = [];
  if ('onHold' in b) { sets.push('onHold = ?'); vals.push(b.onHold ? 1 : 0); }
  if ('holdNote' in b) { sets.push('holdNote = ?'); vals.push(str(b.holdNote)); }
  if ('interviewAt' in b) { sets.push('interviewAt = ?'); vals.push(str(b.interviewAt)); }
  if ('rank' in b) { sets.push('rank = ?'); vals.push(int(b.rank)); }
  if ('score' in b) { sets.push('score = ?'); vals.push(int(b.score)); }
  // HR corrections: reason text, the stage someone left from, and the furthest stage reached.
  if ('reason' in b) { sets.push('reason = ?'); vals.push(str(b.reason)); }
  if ('reasonBy' in b) { sets.push('reasonBy = ?'); vals.push(str(b.reasonBy)); }
  if ('endedFrom' in b && (b.endedFrom === null || STAGE_KEYS.includes(b.endedFrom))) { sets.push('endedFrom = ?'); vals.push(b.endedFrom); }
  if ('furthest' in b && FLOW.includes(b.furthest)) { sets.push('furthest = ?'); vals.push(b.furthest); }
  if ('nextStep' in b && (b.nextStep === null || NEXT_LABEL[b.nextStep])) { sets.push('nextStep = ?'); vals.push(b.nextStep); }
  if ('phoneNotes' in b) { sets.push('phoneNotes = ?'); vals.push(str(b.phoneNotes)); }
  if ('phoneFeedback' in b && req.user.level === 'hr') { sets.push('phoneFeedback = ?'); vals.push(str(b.phoneFeedback)); }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
  db.prepare(`UPDATE applications SET ${sets.join(', ')}, updatedAt = ? WHERE id = ?`).run(...vals, now(), a.id);
  if ('reason' in b) logEvent({ candidateId: a.candidateId, roleId: a.roleId, type: 'note', byName: req.user.name, byLevel: req.user.level, text: `Reason updated: ${str(b.reason) || '(cleared)'}` });
  if ('onHold' in b) logEvent({ candidateId: a.candidateId, roleId: a.roleId, type: 'note', byName: req.user.name, byLevel: req.user.level, text: b.onHold ? `Put on hold${b.holdNote ? ': ' + b.holdNote : ''}` : 'Taken off hold' });
  res.json(getApp(a.id));
});

app.delete('/api/applications/:id', hrOnly, (req, res) => {
  const a = getApp(req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found.' });
  db.prepare('DELETE FROM applications WHERE id = ?').run(a.id);
  logEvent({ candidateId: a.candidateId, roleId: null, type: 'note', byName: req.user.name, byLevel: 'hr', text: `Removed from ${getRole(a.roleId).title} (was in ${STAGE_LABEL[a.stage]})` });
  res.json({ ok: true });
});

// ---- interviews ----
const IV_FIELDS = ['roleId', 'date', 'interviewer', 'sheet', 'techScore', 'techMax', 'behScore', 'behMax', 'comment', 'fileId', 'source'];
function ivClean(b) {
  const o = {};
  IV_FIELDS.forEach((f) => { if (f in b) o[f] = /Score|Max/.test(f) ? num(b[f]) : str(b[f]); });
  return o;
}
// People Hesham (Hesham's login, level2) rejected before an interview, with his reason and every note he wrote on them.
// Old sign-off board rejections are not included: those happened before Omar's step existed.
// ---- communication log: real contact with the candidate (Nesma and Omar add; everyone can read) ----
const CHANNELS = ['Phone call', 'WhatsApp message', 'Email', 'LinkedIn message'];
const canLog = (u) => u.level === 'hr' || u.level === 'level1';
const dateOnly = (v) => { const x = str(v); return x && /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 16) : null; };
app.post('/api/candidates/:id/comms', (req, res) => {
  if (!canLog(req.user)) return res.status(403).json({ error: 'Only Nesma and Omar can add to the communication log.' });
  const p = getPerson(req.params.id); const b = req.body || {};
  if (!p) return res.status(404).json({ error: 'Not found.' });
  if (!CHANNELS.includes(b.channel)) return res.status(400).json({ error: 'Choose how you contacted them.' });
  const outcome = str(b.outcome);
  if (!outcome) return res.status(400).json({ error: 'Write what happened.' });
  const id = uid(); const t = now();
  db.prepare(`INSERT INTO comms (id, candidateId, roleId, at, channel, outcome, followUp, byName, byLevel, source, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, p.id, str(b.roleId), dateOnly(b.at) || t.slice(0, 16), b.channel, outcome,
    dateOnly(b.followUp), str(b.byName) && req.user.system ? str(b.byName) : req.user.name, req.user.system ? (str(b.byLevel) || 'hr') : req.user.level, str(b.source), t, t);
  // a new contact closes the earlier open follow-ups for this person
  // a new contact closes earlier open follow-ups (only those logged on or before this contact's date)
  if (!b.keepFollowUps) { const at = db.prepare('SELECT at FROM comms WHERE id = ?').get(id).at; db.prepare('UPDATE comms SET followUpDone = 1 WHERE candidateId = ? AND id != ? AND followUp IS NOT NULL AND at <= ?').run(p.id, id, at); }
  res.json(db.prepare('SELECT * FROM comms WHERE id = ?').get(id));
});
app.patch('/api/comms/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM comms WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Not found.' });
  if (!(req.user.level === 'hr' || (req.user.level === 'level1' && m.byName === req.user.name))) return res.status(403).json({ error: 'You can only edit your own entries.' });
  const b = req.body || {}; const sets = [], vals = [];
  if ('at' in b && dateOnly(b.at)) { sets.push('at = ?'); vals.push(dateOnly(b.at)); }
  if ('channel' in b && CHANNELS.includes(b.channel)) { sets.push('channel = ?'); vals.push(b.channel); }
  if ('outcome' in b && str(b.outcome)) { sets.push('outcome = ?'); vals.push(str(b.outcome)); }
  if ('followUp' in b) { sets.push('followUp = ?'); vals.push(dateOnly(b.followUp)); }
  if ('followUpDone' in b) { sets.push('followUpDone = ?'); vals.push(b.followUpDone ? 1 : 0); }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
  db.prepare(`UPDATE comms SET ${sets.join(', ')}, updatedAt = ? WHERE id = ?`).run(...vals, now(), m.id);
  res.json(db.prepare('SELECT * FROM comms WHERE id = ?').get(m.id));
});
app.delete('/api/comms/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM comms WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Not found.' });
  if (!(req.user.level === 'hr' || (req.user.level === 'level1' && m.byName === req.user.name))) return res.status(403).json({ error: 'You can only delete your own entries.' });
  db.prepare('DELETE FROM comms WHERE id = ?').run(m.id);
  res.json({ ok: true });
});
// Latest contact and open follow-up per person (for lists), and the follow-ups due list.
app.get('/api/comms-summary', (req, res) => {
  const last = db.prepare(`SELECT candidateId, MAX(at) AS lastAt, COUNT(*) AS n FROM comms GROUP BY candidateId`).all();
  const fu = db.prepare(`SELECT m.*, c.name, c.phone, c.title AS lastPosition, c.company AS lastCompany, r.title AS roleTitle
    FROM comms m JOIN candidates c ON c.id = m.candidateId LEFT JOIN roles r ON r.id = m.roleId
    WHERE m.followUp IS NOT NULL AND m.followUpDone = 0 ORDER BY m.followUp`).all();
  const lastRow = db.prepare('SELECT channel, outcome, byName FROM comms WHERE candidateId = ? ORDER BY at DESC, createdAt DESC LIMIT 1');
  res.json({ last: last.map((l) => ({ ...l, ...lastRow.get(l.candidateId) })), followUps: fu });
});

app.get('/api/hesham-rejections', (req, res) => {
  const rows = db.prepare(`SELECT a.*, r.title AS roleTitle, c.name, c.title AS lastPosition, c.company AS lastCompany, c.linkedinUrl
    FROM applications a JOIN roles r ON r.id = a.roleId JOIN candidates c ON c.id = a.candidateId
    WHERE a.stage = 'rejected'`).all();
  const lastMove = db.prepare(`SELECT * FROM events WHERE candidateId = ? AND roleId = ? AND type = 'move' AND toStage = 'rejected' ORDER BY at DESC LIMIT 1`);
  const notes = db.prepare(`SELECT at, byName, text, roleId FROM events WHERE candidateId = ? AND type = 'note' AND byLevel = 'level2' ORDER BY at DESC`);
  const out = [];
  rows.forEach((a) => {
    const ev = lastMove.get(a.candidateId, a.roleId);
    if (!ev || ev.byLevel !== 'level2' || ev.fromStage !== 'omar') return; // only people Hesham rejected from Omar's shortlist
    out.push({ ...a, rejectedAt: ev.at, rejectedBy: ev.byName, rejectedFrom: ev.fromStage,
      heshamNotes: notes.all(a.candidateId).filter((n) => !n.roleId || n.roleId === a.roleId) });
  });
  out.sort((x, y) => String(y.rejectedAt).localeCompare(String(x.rejectedAt)));
  res.json({ rejections: out });
});

// People Omar (level1) rejected, at any stage, with his reason and every note he wrote on them. HR only.
app.get('/api/omar-rejections', hrOnly, (req, res) => {
  const rows = db.prepare(`SELECT a.*, r.title AS roleTitle, c.name, c.title AS lastPosition, c.company AS lastCompany, c.linkedinUrl
    FROM applications a JOIN roles r ON r.id = a.roleId JOIN candidates c ON c.id = a.candidateId
    WHERE a.stage IN ('rejected', 'rejected_after')`).all();
  const lastMove = db.prepare(`SELECT * FROM events WHERE candidateId = ? AND roleId = ? AND type = 'move' AND toStage = ? ORDER BY at DESC LIMIT 1`);
  const notes = db.prepare(`SELECT at, byName, text, roleId FROM events WHERE candidateId = ? AND type = 'note' AND byLevel = 'level1' ORDER BY at DESC`);
  const out = [];
  rows.forEach((a) => {
    const ev = lastMove.get(a.candidateId, a.roleId, a.stage);
    const byOmar = ev ? ev.byLevel === 'level1' : /^omar/i.test(a.reasonBy || '');
    if (!byOmar) return;
    out.push({ ...a, rejectedAt: ev ? ev.at : a.stageAt, rejectedBy: ev ? ev.byName : a.reasonBy, rejectedFrom: ev ? ev.fromStage : a.endedFrom,
      heshamNotes: notes.all(a.candidateId).filter((n) => !n.roleId || n.roleId === a.roleId) });
  });
  out.sort((x, y) => String(y.rejectedAt).localeCompare(String(x.rejectedAt)));
  res.json({ rejections: out });
});

app.get('/api/interviews', (req, res) => {
  let rows = db.prepare(`SELECT i.*, r.title AS roleTitle, c.name, c.title AS lastPosition, c.company AS lastCompany
    FROM interviews i JOIN candidates c ON c.id = i.candidateId LEFT JOIN roles r ON r.id = i.roleId ORDER BY i.date DESC`).all();
  if (!fullView(req.user)) {
    const ok = new Set(visibleApps(req.user).map((a) => a.candidateId));
    rows = rows.filter((r) => ok.has(r.candidateId));
  }
  res.json({ interviews: rows });
});
app.post('/api/candidates/:id/interviews', hrOnly, (req, res) => {
  const p = getPerson(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  const o = ivClean(req.body || {});
  const keys = Object.keys(o);
  const id = uid(); const t = now();
  db.prepare(`INSERT INTO interviews (id, candidateId, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
    .run(id, p.id, ...keys.map((k) => o[k]), t, t);
  logEvent({ candidateId: p.id, roleId: o.roleId, type: 'interview', byName: req.user.name, byLevel: 'hr', text: `Interview${o.date ? ' on ' + o.date : ''}${o.interviewer ? ' with ' + o.interviewer : ''} recorded` });
  res.json(db.prepare('SELECT * FROM interviews WHERE id = ?').get(id));
});
app.put('/api/interviews/:id', hrOnly, (req, res) => {
  const o = ivClean(req.body || {});
  const keys = Object.keys(o);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update.' });
  const r = db.prepare(`UPDATE interviews SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`).run(...keys.map((k) => o[k]), now(), req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json(db.prepare('SELECT * FROM interviews WHERE id = ?').get(req.params.id));
});
app.delete('/api/interviews/:id', hrOnly, (req, res) => {
  const r = db.prepare('DELETE FROM interviews WHERE id = ?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

// ---- files (CVs, interview reports) ----
app.post('/api/candidates/:id/files', hrOnly, (req, res) => {
  const p = getPerson(req.params.id);
  const b = req.body || {};
  if (!p) return res.status(404).json({ error: 'Not found.' });
  const data = String(b.data || '');
  if (!/^data:[\w.+-]+\/[\w.+-]+;base64,/.test(data)) return res.status(400).json({ error: 'Send the file as a data URL.' });
  const id = uid();
  db.prepare('INSERT INTO files (id, candidateId, kind, fileName, data, uploadedAt, uploadedBy) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, p.id, ['cv', 'report', 'other'].includes(b.kind) ? b.kind : 'other', str(b.fileName) || 'file', data, str(b.uploadedAt) || now(), req.user.name);
  res.json({ id });
});
app.get('/api/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id);
  if (!f) return res.status(404).json({ error: 'Not found.' });
  if (!fullView(req.user) && !visibleApps(req.user, f.candidateId).length) return res.status(404).json({ error: 'Not found.' });
  const m = f.data.match(/^data:([^;]+);base64,(.*)$/s);
  if (!m) return res.status(500).json({ error: 'File is damaged.' });
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Content-Disposition', `inline; filename="${f.fileName.replace(/["\\\r\n]/g, '')}"`);
  res.send(Buffer.from(m[2], 'base64'));
});
app.delete('/api/files/:id', hrOnly, (req, res) => {
  const r = db.prepare('DELETE FROM files WHERE id = ?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

// ---- users (HR only) ----
app.get('/api/users', hrOnly, (req, res) => {
  res.json({ users: db.prepare('SELECT * FROM users ORDER BY createdAt').all().map(publicUser) });
});
function newSetupLink(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('UPDATE users SET setupToken = ?, setupExpires = ? WHERE id = ?').run(token, new Date(Date.now() + 7 * 864e5).toISOString(), userId);
  return `${APP_URL}/#setup=${token}`;
}
app.post('/api/users', hrOnly, (req, res) => {
  const b = req.body || {};
  const name = str(b.name), email = str(b.email) && String(b.email).trim().toLowerCase();
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Name and a valid email are required.' });
  if (!LEVELS.includes(b.level)) return res.status(400).json({ error: 'Choose the access level.' });
  const id = uid();
  try {
    db.prepare('INSERT INTO users (id, name, email, level, notify, active, createdAt) VALUES (?, ?, ?, ?, ?, 1, ?)').run(id, name, email, b.level, b.notify === false ? 0 : 1, now());
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'This email already has a login.' : e.message });
  }
  const link = newSetupLink(id);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (b.sendInvite) sendMail(u.email, u.name, 'Your Fullstock Talent Pool login', `Hi ${u.name.split(' ')[0]},\n\nSet your password for the Fullstock Talent Pool here (the link works for 7 days):\n${link}\n\nFullstock HR`);
  res.json({ user: publicUser(u), setupLink: link });
});
app.patch('/api/users/:id', hrOnly, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const next = {
    name: str(b.name) || u.name,
    email: str(b.email) ? String(b.email).trim().toLowerCase() : u.email,
    level: LEVELS.includes(b.level) ? b.level : u.level,
    notify: 'notify' in b ? (b.notify ? 1 : 0) : u.notify,
    active: 'active' in b ? (b.active ? 1 : 0) : u.active
  };
  try {
    db.prepare('UPDATE users SET name = ?, email = ?, level = ?, notify = ?, active = ? WHERE id = ?').run(next.name, next.email, next.level, next.notify, next.active, u.id);
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'This email already has a login.' : e.message });
  }
  if (!next.active) db.prepare('DELETE FROM sessions WHERE userId = ?').run(u.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id)) });
});
// New set-password link (first login or forgotten password).
app.post('/api/users/:id/link', hrOnly, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found.' });
  const link = newSetupLink(u.id);
  if ((req.body || {}).send) sendMail(u.email, u.name, 'Set your Fullstock Talent Pool password', `Hi ${u.name.split(' ')[0]},\n\nSet your password for the Fullstock Talent Pool here (the link works for 7 days):\n${link}\n\nFullstock HR`);
  res.json({ setupLink: link });
});
app.get('/api/notifications', hrOnly, (req, res) => {
  res.json({ notifications: db.prepare('SELECT id, toEmail, toName, subject, createdAt, sentAt, error FROM notifications ORDER BY createdAt DESC LIMIT 200').all() });
});

// ---- one-time import from the old sign-off board and ATS ----
// Each record carries legacyKey (board:<id> / ats:<id> / atslog:<id>); records already imported are skipped,
// and a person whose LinkedIn link is already in the pool is merged into that profile instead of duplicated.
app.post('/api/migrate', hrOnly, (req, res) => {
  const list = Array.isArray((req.body || {}).people) ? req.body.people : null;
  if (!list) return res.status(400).json({ error: 'Send { people: [...] }.' });
  const out = { added: 0, merged: 0, skipped: 0, applications: 0, interviews: 0, files: 0, events: 0 };
  const roleId = (title) => {
    const r = db.prepare('SELECT id FROM roles WHERE title = ? COLLATE NOCASE').get(title);
    if (r) return r.id;
    const id = uid(); const t = now();
    db.prepare('INSERT INTO roles (id, title, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)').run(id, title, 'open', t, t);
    return id;
  };
  db.exec('BEGIN');
  try {
    list.forEach((raw) => {
      const keyCol = str(raw.legacyKey);
      if (keyCol && db.prepare('SELECT 1 FROM events WHERE type = ? AND text = ?').get('import', keyCol)) { out.skipped++; return; }
      const c = clean(raw);
      c.linkedinUrl = normUrl(raw.linkedinUrl);
      let pid = c.linkedinUrl ? (db.prepare('SELECT id FROM candidates WHERE linkedinUrl = ?').get(c.linkedinUrl) || {}).id : null;
      if (!pid && raw.mergeInto) pid = (getPerson(raw.mergeInto) || {}).id;
      const t = now();
      if (pid) {
        // Only fill blanks on the existing profile; never overwrite what the pool already has.
        const cur = getPerson(pid);
        const keys = Object.keys(c).filter((k) => k !== 'name' && c[k] != null && (cur[k] == null || cur[k] === ''));
        if (keys.length) db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`).run(...keys.map((k) => c[k]), t, pid);
        out.merged++;
      } else {
        pid = uid();
        const keys = Object.keys(c);
        db.prepare(`INSERT INTO candidates (id, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
          .run(pid, ...keys.map((k) => c[k]), str(raw.createdAt) || t, t);
        out.added++;
      }
      if (keyCol) db.prepare('INSERT INTO events (id, candidateId, type, at, byName, text) VALUES (?, ?, ?, ?, ?, ?)').run(uid(), pid, 'import', t, 'Migration', keyCol);
      (raw.applications || []).forEach((a) => {
        const rid = roleId(a.roleTitle);
        if (db.prepare('SELECT 1 FROM applications WHERE candidateId = ? AND roleId = ?').get(pid, rid)) return;
        const at = str(a.stageAt) || t;
        db.prepare(`INSERT INTO applications (id, candidateId, roleId, stage, furthest, reason, reasonBy, endedFrom, onHold, holdNote,
          interviewAt, score, criteria, stageAt, stageBy, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(uid(), pid, rid, a.stage, a.furthest || (FLOW.includes(a.stage) ? a.stage : 'nesma'), str(a.reason), str(a.reasonBy), str(a.endedFrom),
            a.onHold ? 1 : 0, str(a.holdNote), str(a.interviewAt), int(a.score), a.criteria ? JSON.stringify(a.criteria) : null,
            at, str(a.stageBy), str(a.createdAt) || at, t);
        out.applications++;
      });
      const fileIds = {};
      (raw.files || []).forEach((f) => {
        const id = uid();
        db.prepare('INSERT INTO files (id, candidateId, kind, fileName, data, uploadedAt, uploadedBy) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(id, pid, f.kind || 'other', str(f.fileName) || 'file', String(f.data), str(f.uploadedAt) || t, 'Migration');
        if (f.ref) fileIds[f.ref] = id;
        out.files++;
      });
      (raw.interviews || []).forEach((i) => {
        const o = ivClean(i);
        if (i.roleTitle) o.roleId = roleId(i.roleTitle);
        if (i.fileRef && fileIds[i.fileRef]) o.fileId = fileIds[i.fileRef];
        const keys = Object.keys(o);
        db.prepare(`INSERT INTO interviews (id, candidateId, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
          .run(uid(), pid, ...keys.map((k) => o[k]), t, t);
        out.interviews++;
      });
      (raw.events || []).forEach((e) => {
        logEvent({ candidateId: pid, roleId: e.roleTitle ? roleId(e.roleTitle) : null, type: e.type || 'note', at: e.at, byName: e.byName,
          byLevel: e.byLevel, fromStage: e.fromStage, toStage: e.toStage, text: e.text });
        out.events++;
      });
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(400).json({ error: e.message });
  }
  res.json(out);
});

app.listen(PORT, () => console.log(`Fullstock Talent Pool on :${PORT}`));
