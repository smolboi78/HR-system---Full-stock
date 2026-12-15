// Fullstock Talent Pool: a database of headhunted candidates (starting with GUC alumni).
// Same stack as the ATS and the sign-off board (Express + node:sqlite) so they can be merged later.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'talent.db');
// Set in Railway's Variables tab, never committed. Without it the API refuses every request.
const ADMIN_KEY = process.env.TALENT_ADMIN_KEY || '';
// Hesham's own key: he can view, shortlist, mark irrelevant and mark interviewed, but not add, edit or delete.
const VIEWER_KEY = process.env.TALENT_VIEWER_KEY || '';

// Every field a candidate row can hold. Kept as plain text so new columns are easy to add.
const FIELDS = [
  'name', 'title', 'company', 'industry', 'companySize', 'function', 'major', 'majorGroup',
  'gucLink', 'gradYear', 'yearsExp', 'band', 'location', 'linkedinUrl', 'school', 'searchBatch',
  'addedOn', 'notes', 'industries', 'experience', 'status', 'interviewDate', 'pool'
];
const STATUSES = ['', 'shortlisted', 'irrelevant', 'interviewed'];

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
  CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title TEXT, company TEXT, industry TEXT, companySize TEXT, function TEXT,
    major TEXT, majorGroup TEXT, gucLink TEXT, gradYear INTEGER, yearsExp INTEGER, band TEXT,
    location TEXT, linkedinUrl TEXT UNIQUE, school TEXT, searchBatch TEXT, addedOn TEXT, notes TEXT,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  );
`);
// Columns added after launch. "industries" is every industry the person has worked in (" | " separated);
// "experience" is their full work history as JSON [{company, industry, title, from, to}].
// "pool" is empty for the GUC alumni pool and 'targeted' for people sourced from a targeted company search.
const have = db.prepare('PRAGMA table_info(candidates)').all().map((c) => c.name);
['industries', 'experience', 'viewedAt', 'status', 'statusAt', 'statusBy', 'interviewDate', 'pool'].forEach((c) => { if (!have.includes(c)) db.exec(`ALTER TABLE candidates ADD COLUMN ${c} TEXT`); });

const now = () => new Date().toISOString();
const str = (v) => (v === undefined || v === null ? null : String(v).trim() || null);
const int = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = parseInt(v, 10);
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

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true }));

function safeEqual(a, b) {
  const x = Buffer.from(a || '');
  const y = Buffer.from(b || '');
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}
app.use('/api', (req, res, next) => {
  if (!ADMIN_KEY) return res.status(401).json({ error: 'Server has no access key configured.' });
  const k = req.get('x-access-key') || '';
  if (safeEqual(k, ADMIN_KEY)) req.role = 'admin';
  else if (VIEWER_KEY && safeEqual(k, VIEWER_KEY)) req.role = 'hesham';
  else return res.status(401).json({ error: 'Missing or invalid access key.' });
  next();
});
const adminOnly = (req, res, next) => (req.role === 'admin' ? next() : res.status(403).json({ error: 'View-only access.' }));

app.get('/api/me', (req, res) => res.json({ role: req.role }));

// Hesham opened a candidate: only his views count.
app.post('/api/candidates/:id/viewed', (req, res) => {
  if (req.role !== 'hesham') return res.json({ ok: true, counted: false });
  const r = db.prepare('UPDATE candidates SET viewedAt = COALESCE(viewedAt, ?) WHERE id = ?').run(now(), req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true, counted: true });
});

// Shortlist / irrelevant / interviewed / back to the pool. Interviewed needs an interview date.
app.post('/api/candidates/:id/status', (req, res) => {
  const b = req.body || {};
  const status = String(b.status || '');
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status.' });
  const cur = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Not found.' });
  const date = str(b.interviewDate);
  if (status === 'interviewed') {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Set the interview date first.' });
    if (req.role !== 'admin' && cur.status !== 'shortlisted') return res.status(400).json({ error: 'Only shortlisted candidates can be moved to Interviewed.' });
  }
  db.prepare('UPDATE candidates SET status = ?, statusAt = ?, statusBy = ?, interviewDate = ?, updatedAt = ? WHERE id = ?')
    .run(status || null, now(), req.role === 'hesham' ? 'Hesham' : 'HR', status === 'interviewed' ? date : (status === 'shortlisted' ? cur.interviewDate : null), now(), req.params.id);
  res.json(db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id));
});

app.get('/api/candidates', (req, res) => {
  res.json({ candidates: db.prepare('SELECT * FROM candidates ORDER BY name COLLATE NOCASE').all() });
});

// Add or update many at once (used to load each LinkedIn batch). Matches on LinkedIn URL.
app.post('/api/import', adminOnly, (req, res) => {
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
        db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`)
          .run(...keys.map((k) => c[k]), t, hit.id);
        updated++;
      } else {
        const keys = Object.keys(c);
        db.prepare(`INSERT INTO candidates (id, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
          .run(crypto.randomUUID(), ...keys.map((k) => c[k]), t, t);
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

app.post('/api/candidates', adminOnly, (req, res) => {
  const c = clean(req.body || {});
  c.linkedinUrl = normUrl(req.body && req.body.linkedinUrl);
  if (!c.name) return res.status(400).json({ error: 'Name is required.' });
  const keys = Object.keys(c);
  const id = crypto.randomUUID();
  const t = now();
  try {
    db.prepare(`INSERT INTO candidates (id, ${keys.join(', ')}, createdAt, updatedAt) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
      .run(id, ...keys.map((k) => c[k]), t, t);
  } catch (e) {
    return res.status(400).json({ error: /UNIQUE/.test(e.message) ? 'This LinkedIn profile is already in the pool.' : e.message });
  }
  res.json(db.prepare('SELECT * FROM candidates WHERE id = ?').get(id));
});

app.put('/api/candidates/:id', adminOnly, (req, res) => {
  const c = clean(req.body || {});
  if ('linkedinUrl' in (req.body || {})) c.linkedinUrl = normUrl(req.body.linkedinUrl);
  const keys = Object.keys(c);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update.' });
  try {
    const r = db.prepare(`UPDATE candidates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`)
      .run(...keys.map((k) => c[k]), now(), req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  res.json(db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id));
});

app.delete('/api/candidates/:id', adminOnly, (req, res) => {
  const r = db.prepare('DELETE FROM candidates WHERE id = ?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Fullstock Talent Pool on :${PORT}`));
