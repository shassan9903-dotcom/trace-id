require('dotenv').config();
const express = require('express');
const rateLimit = require('express-rate-limit');
const Database = require('better-sqlite3');
const { parsePhoneNumberFromString } = require('libphonenumber-js/max');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '700kb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(express.static('public'));
const crypto = require('crypto');

const db = new Database('data.db');
db.exec(`CREATE TABLE IF NOT EXISTS names(
  e164 TEXT NOT NULL, name TEXT NOT NULL, votes INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (e164, name));
  CREATE TABLE IF NOT EXISTS spam(e164 TEXT PRIMARY KEY, reports INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS optout(e164 TEXT PRIMARY KEY);`);
const isOut = n => !!db.prepare('SELECT 1 FROM optout WHERE e164=?').get(n);

const DEFAULT_COUNTRY = process.env.DEFAULT_COUNTRY || 'PK';
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
const parse = n => {
  const p = parsePhoneNumberFromString(String(n || ''), DEFAULT_COUNTRY);
  return p && p.isValid() ? p : null;
};

// ---- External APIs (optional) ----
async function numverify(e164) {
  const key = process.env.NUMVERIFY_KEY;
  if (!key) return null;
  try {
    // free plan supports http only
    const r = await fetch(`http://apilayer.net/api/validate?access_key=${key}&number=${encodeURIComponent(e164.replace('+', ''))}`);
    const j = await r.json();
    if (!j.valid) return null;
    return { carrier: j.carrier || null, line_type: j.line_type || null, location: j.location || null, country: j.country_name || null };
  } catch { return null; }
}
async function twilioName(e164) {
  const { TWILIO_SID: sid, TWILIO_TOKEN: tok } = process.env;
  if (!sid || !tok) return null;
  try {
    const r = await fetch(`https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(e164)}?Fields=caller_name`, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${tok}`).toString('base64') }
    });
    const j = await r.json();
    return (j.caller_name && j.caller_name.caller_name) || null;
  } catch { return null; }
}

// ---- Routes ----
app.get('/api/lookup', rateLimit({ windowMs: 60_000, limit: 20 }), async (req, res) => {
  const p = parse(req.query.number);
  if (!p) return res.status(400).json({ error: 'Invalid phone number. Use format +923001234567' });
  const e164 = p.number, out = isOut(e164);
  const [nv, cnam] = out ? [null, null] : await Promise.all([numverify(e164), twilioName(e164)]);
  const names = out ? [] : db.prepare('SELECT name, votes FROM names WHERE e164=? ORDER BY votes DESC LIMIT 3').all(e164);
  const sp = db.prepare('SELECT reports FROM spam WHERE e164=?').get(e164);
  res.json({
    e164, international: p.formatInternational(), national: p.formatNational(),
    country: p.country || null,
    line_type: (nv && nv.line_type) || p.getType() || null,
    carrier: nv ? nv.carrier : null, location: nv ? nv.location : null,
    registry_name: cnam, community_names: names,
    spam_reports: sp ? sp.reports : 0, opted_out: out
  });
});

// Add one name (own number, or with permission)
app.post('/api/contribute', rateLimit({ windowMs: 3_600_000, limit: 10 }), (req, res) => {
  const p = parse(req.body.number), name = cleanName(req.body.name);
  if (!p || name.length < 2) return res.status(400).json({ error: 'Valid number and a name (2+ chars) required.' });
  if (!req.body.consent) return res.status(400).json({ error: 'Consent checkbox required.' });
  if (isOut(p.number)) return res.status(403).json({ error: 'This number owner opted out.' });
  db.prepare(`INSERT INTO names(e164,name,votes) VALUES(?,?,1) ON CONFLICT(e164,name) DO UPDATE SET votes=votes+1`).run(p.number, name);
  res.json({ ok: true });
});

// Bulk import of the user's own contacts (CSV/VCF parsed in the browser). Stores name + number only.
app.post('/api/import', rateLimit({ windowMs: 86_400_000, limit: 3 }), (req, res) => {
  if (!req.body.consent) return res.status(400).json({ error: 'Consent required.' });
  const list = Array.isArray(req.body.contacts) ? req.body.contacts.slice(0, 3000) : [];
  const ins = db.prepare(`INSERT INTO names(e164,name,votes) VALUES(?,?,1) ON CONFLICT(e164,name) DO UPDATE SET votes=votes+1`);
  let added = 0;
  db.transaction(() => {
    for (const c of list) {
      const p = parse(c && c.number), name = cleanName(c && c.name);
      if (!p || name.length < 2 || isOut(p.number)) continue;
      ins.run(p.number, name); added++;
    }
  })();
  res.json({ ok: true, received: list.length, added });
});

app.post('/api/spam', rateLimit({ windowMs: 3_600_000, limit: 20 }), (req, res) => {
  const p = parse(req.body.number);
  if (!p) return res.status(400).json({ error: 'Invalid number.' });
  db.prepare('INSERT INTO spam(e164,reports) VALUES(?,1) ON CONFLICT(e164) DO UPDATE SET reports=reports+1').run(p.number);
  res.json({ ok: true });
});

// Opt-out with SMS OTP (Twilio Verify). Needs TWILIO_SID, TWILIO_TOKEN, TWILIO_VERIFY_SID.
const verify = (path, body) => fetch(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SID}/${path}`, {
  method: 'POST',
  headers: { Authorization: 'Basic ' + Buffer.from(`${process.env.TWILIO_SID}:${process.env.TWILIO_TOKEN}`).toString('base64'),
             'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(body)
}).then(r => r.json());
const verifyOn = () => process.env.TWILIO_SID && process.env.TWILIO_TOKEN && process.env.TWILIO_VERIFY_SID;

app.post('/api/optout/start', rateLimit({ windowMs: 3_600_000, limit: 5 }), async (req, res) => {
  const p = parse(req.body.number);
  if (!p) return res.status(400).json({ error: 'Invalid number.' });
  if (!verifyOn()) return res.status(503).json({ error: 'OTP not configured on this server.' });
  const j = await verify('Verifications', { To: p.number, Channel: 'sms' });
  res.json({ ok: j.status === 'pending' });
});
app.post('/api/optout/confirm', rateLimit({ windowMs: 3_600_000, limit: 10 }), async (req, res) => {
  const p = parse(req.body.number);
  if (!p || !verifyOn()) return res.status(400).json({ error: 'Not available.' });
  const j = await verify('VerificationCheck', { To: p.number, Code: String(req.body.code || '') });
  if (j.status !== 'approved') return res.status(400).json({ error: 'Wrong code.' });
  db.prepare('DELETE FROM names WHERE e164=?').run(p.number);
  db.prepare('INSERT OR IGNORE INTO optout(e164) VALUES(?)').run(p.number);
  res.json({ ok: true });
});


// ---- Live call feed: Twilio webhook -> website (Server-Sent Events) ----
const clients = new Set();
app.get('/api/live', (req, res) => {
  if (!process.env.LIVE_KEY || req.query.key !== process.env.LIVE_KEY) return res.sendStatus(401);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders(); res.write(': connected\n\n');
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  clients.add(res);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
});

function validTwilio(req) {
  const tok = process.env.TWILIO_TOKEN, base = process.env.PUBLIC_URL;
  if (!tok || !base) return false;
  const url = base.replace(/\/$/, '') + req.originalUrl;
  const data = Object.keys(req.body).sort().reduce((a, k) => a + k + req.body[k], url);
  const sig = crypto.createHmac('sha1', tok).update(data).digest('base64');
  const h = req.get('X-Twilio-Signature') || '';
  return h.length === sig.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(sig));
}

// Set this URL (POST) as the "A call comes in" webhook of your Twilio number.
app.post('/twilio/voice', (req, res) => {
  if (!validTwilio(req)) return res.sendStatus(403);
  const p = parse(req.body.From);
  const ev = { time: Date.now(), number: p ? p.formatInternational() : 'Private number', names: [], spam: 0 };
  if (p && !isOut(p.number)) {
    ev.names = db.prepare('SELECT name, votes FROM names WHERE e164=? ORDER BY votes DESC LIMIT 3').all(p.number);
    const sp = db.prepare('SELECT reports FROM spam WHERE e164=?').get(p.number);
    ev.spam = sp ? sp.reports : 0;
  }
  clients.forEach(c => c.write('data: ' + JSON.stringify(ev) + '\n\n'));
  const fwd = (process.env.FORWARD_TO || '').replace(/[^+\d]/g, '');
  res.type('text/xml').send(fwd ? `<Response><Dial>${fwd}</Dial></Response>`
                               : '<Response><Say>Thank you. Goodbye.</Say></Response>');
});

app.listen(process.env.PORT || 3000, () => console.log('Running on http://localhost:' + (process.env.PORT || 3000)));
