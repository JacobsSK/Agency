/**
 * AgencyForge — server.js
 * Part of the Forge suite. Standard conventions:
 *   - Express, deployed on Railway via GitHub
 *   - Claude API proxied server-side through POST /api/claude
 *   - GET /api/health for proxy detection (frontend routes proxy-first, direct fallback)
 *   - Railway Volume persistence at /app/data (mount a Volume at /app/data in Railway)
 *   - All third-party integrations stubbed as 501 endpoints with wiring comments
 *
 * ENVIRONMENT VARIABLES (Railway → Variables):
 *   ANTHROPIC_API_KEY     required for /api/claude in deployed mode
 *   APP_PASSWORD          required — password for every /api route except /api/health
 *   AI_LIMIT_PER_HOUR     optional — AI calls per visitor per hour (default 30)
 *   AI_LIMIT_PER_DAY      optional — AI calls per day for the whole app (default 300)
 *   GOOGLE_PLACES_API_KEY optional — wire in the Places stub below
 *   RESEND_API_KEY        optional — wire in the Resend stub below
 *   TWILIO_ACCOUNT_SID    optional — wire in the Twilio stub below
 *   TWILIO_AUTH_TOKEN     optional
 *   TWILIO_FROM_NUMBER    optional
 *   CALENDLY_TOKEN        optional — wire in the Calendly stub below
 *   PROXYCURL_API_KEY     optional — wire in the LinkedIn/Proxycurl stub below
 *   ESIGN_API_KEY         optional — wire in the e-signature stub below
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const security = require('./security');

const app = express();
const PORT = process.env.PORT || 3000;

// The AI call is fixed here on the server. Whatever model or reply length the
// browser sends is ignored.
const AI_MODEL = 'claude-sonnet-4-6';
const AI_MAX_TOKENS = 2500;

// App password on every /api route (except /api/health) + serves /auth.js.
// Runs before the body is read, so strangers can't even upload data.
security.install(app);
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ------------------------------------------------------------------ */
/* Persistence — Railway Volume at /app/data, local ./data fallback    */
/* ------------------------------------------------------------------ */

const RAILWAY_DATA = '/app/data';
const LOCAL_DATA = path.join(__dirname, 'data');
let DATA_DIR = LOCAL_DATA;
try {
  if (fs.existsSync(RAILWAY_DATA)) {
    fs.accessSync(RAILWAY_DATA, fs.constants.W_OK);
    DATA_DIR = RAILWAY_DATA;
  } else {
    if (!fs.existsSync(LOCAL_DATA)) fs.mkdirSync(LOCAL_DATA, { recursive: true });
  }
} catch (e) {
  if (!fs.existsSync(LOCAL_DATA)) fs.mkdirSync(LOCAL_DATA, { recursive: true });
  DATA_DIR = LOCAL_DATA;
}
const STATE_FILE = path.join(DATA_DIR, 'agencyforge-state.json');

/* ------------------------------------------------------------------ */
/* Health — used by the frontend to detect proxy availability          */
/* ------------------------------------------------------------------ */

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'agencyforge',
    version: '1.0.0',
    persistence: DATA_DIR,
    claudeProxy: !!process.env.ANTHROPIC_API_KEY
  });
});

/* ------------------------------------------------------------------ */
/* State — GET/PUT full app state as JSON on the Volume                */
/* ------------------------------------------------------------------ */

app.get('/api/state', (req, res) => {
  try {
    if (!fs.existsSync(STATE_FILE)) return res.json({ exists: false, state: null });
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    res.json({ exists: true, state: JSON.parse(raw) });
  } catch (e) {
    res.status(500).json({ error: 'state_read_failed', detail: String(e.message) });
  }
});

app.put('/api/state', (req, res) => {
  try {
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(req.body, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE); // atomic-ish write to survive mid-write crashes
    res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: 'state_write_failed', detail: String(e.message) });
  }
});

/* ------------------------------------------------------------------ */
/* Claude proxy — frontend never sees the API key                      */
/* ------------------------------------------------------------------ */

app.post('/api/claude', security.aiLimit, async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return res.status(503).json({
      error: 'no_api_key',
      message: 'Set ANTHROPIC_API_KEY in Railway → Variables to enable the Claude proxy.'
    });
  }
  const body = security.lockedClaudeBody(req.body, { model: AI_MODEL, maxTokens: AI_MAX_TOKENS });
  if (!body) return res.status(400).json({ error: 'bad_request', message: 'messages[] is required.' });
  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body)
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'upstream_failed', detail: String(e.message) });
  }
});

/* ------------------------------------------------------------------ */
/* 501 stub pattern                                                    */
/* Every stub is a REAL route returning 501 + a JSON body that tells   */
/* the operator exactly what to wire. The frontend already handles     */
/* 501 gracefully, so activating an integration requires only          */
/* server-side changes in this file.                                   */
/* ------------------------------------------------------------------ */

function stub(res, integration, envVars, wiring) {
  return res.status(501).json({
    error: 'not_implemented',
    integration,
    required_env: envVars,
    wiring
  });
}

/* ---- Google Places (lead sourcing) — same stub shape as LeadForge -- */
app.post('/api/integrations/places/search', (req, res) => {
  // WIRING:
  // 1. Set GOOGLE_PLACES_API_KEY in Railway Variables.
  // 2. Replace this stub with a call to the Places Text Search API:
  //    const { category, location, radiusMeters } = req.body;
  //    const url = `https://places.googleapis.com/v1/places:searchText`;
  //    const r = await fetch(url, { method:'POST', headers:{
  //      'Content-Type':'application/json',
  //      'X-Goog-Api-Key': process.env.GOOGLE_PLACES_API_KEY,
  //      'X-Goog-FieldMask':'places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.rating,places.userRatingCount'
  //    }, body: JSON.stringify({ textQuery: `${category} in ${location}` })});
  //    const data = await r.json();
  //    Map data.places[] → [{ name, industry: category, phone, website, source:'places', notes:address }]
  //    and return res.json({ ok:true, prospects: mapped });
  if (process.env.GOOGLE_PLACES_API_KEY) {
    // Key present but call not wired yet — still 501 so nothing silently half-works.
  }
  return stub(res, 'google_places', ['GOOGLE_PLACES_API_KEY'],
    'POST { category, location, radiusMeters } → returns candidate prospects. See wiring comments in server.js.');
});

/* ---- Resend (cold email sends) ------------------------------------ */
app.post('/api/integrations/resend/send', (req, res) => {
  // WIRING:
  // 1. Set RESEND_API_KEY in Railway Variables.
  // 2. Replace this stub:
  //    const { to, subject, html, from } = req.body;
  //    const r = await fetch('https://api.resend.com/emails', { method:'POST', headers:{
  //      'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type':'application/json'
  //    }, body: JSON.stringify({ from: from || 'you@yourdomain.com', to, subject, html })});
  //    return res.status(r.status).json(await r.json());
  return stub(res, 'resend', ['RESEND_API_KEY'],
    'POST { to, subject, html } → sends email via Resend. See wiring comments in server.js.');
});

/* ---- Twilio (SMS outreach) ---------------------------------------- */
app.post('/api/integrations/twilio/sms', (req, res) => {
  // WIRING:
  // 1. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER.
  // 2. Replace this stub:
  //    const { to, body } = req.body;
  //    const sid = process.env.TWILIO_ACCOUNT_SID;
  //    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  //    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
  //      method:'POST', headers:{ 'Authorization':`Basic ${auth}`, 'Content-Type':'application/x-www-form-urlencoded' },
  //      body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM_NUMBER, Body: body })
  //    });
  //    return res.status(r.status).json(await r.json());
  return stub(res, 'twilio', ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'],
    'POST { to, body } → sends SMS via Twilio. See wiring comments in server.js.');
});

/* ---- Calendly (audit call booking webhook) ------------------------- */
app.post('/api/integrations/calendly/webhook', (req, res) => {
  // WIRING:
  // 1. Set CALENDLY_TOKEN, create a webhook subscription pointing at this route:
  //    POST https://api.calendly.com/webhook_subscriptions with events ['invitee.created']
  // 2. Replace this stub: parse req.body.payload → match invitee email to a prospect,
  //    push an outreach event { type:'audit_booked' } and advance stage to 'audit_booked'
  //    by loading STATE_FILE, mutating, and writing back.
  return stub(res, 'calendly', ['CALENDLY_TOKEN'],
    'Webhook receiver for invitee.created → auto-advances prospect to Audit Booked. See wiring comments in server.js.');
});

/* ---- LinkedIn / Proxycurl (profile enrichment) ---------------------- */
app.post('/api/integrations/linkedin/enrich', (req, res) => {
  // WIRING:
  // 1. Set PROXYCURL_API_KEY.
  // 2. Replace this stub:
  //    const { linkedinUrl, companyDomain } = req.body;
  //    const r = await fetch(`https://nubela.co/proxycurl/api/v2/linkedin?url=${encodeURIComponent(linkedinUrl)}`,
  //      { headers: { 'Authorization': `Bearer ${process.env.PROXYCURL_API_KEY}` } });
  //    return res.status(r.status).json(await r.json());
  return stub(res, 'linkedin_proxycurl', ['PROXYCURL_API_KEY'],
    'POST { linkedinUrl | companyDomain } → returns enrichment data (team size, roles). See wiring comments in server.js.');
});

/* ---- E-signature (contract signing link) — matches DealForge pattern */
app.post('/api/integrations/esign/create', (req, res) => {
  // WIRING (Documenso / SignWell / Dropbox Sign all fit this shape):
  // 1. Set ESIGN_API_KEY.
  // 2. Replace this stub:
  //    const { proposalId, clientName, clientEmail, documentHtml } = req.body;
  //    Create a document via your provider's API, request a signing link, and return
  //    res.json({ ok:true, signingUrl, documentId });
  // 3. Optionally add a webhook route to auto-mark the proposal signed on completion.
  return stub(res, 'esignature', ['ESIGN_API_KEY'],
    'POST { proposalId, clientName, clientEmail, documentHtml } → returns { signingUrl }. See wiring comments in server.js.');
});

/* ---- Integration status panel (Settings tab reads this) ------------ */
app.get('/api/integrations/status', (req, res) => {
  res.json({
    ok: true,
    integrations: {
      claude_proxy:      { keyPresent: !!process.env.ANTHROPIC_API_KEY,     wired: !!process.env.ANTHROPIC_API_KEY },
      google_places:     { keyPresent: !!process.env.GOOGLE_PLACES_API_KEY, wired: false },
      resend:            { keyPresent: !!process.env.RESEND_API_KEY,        wired: false },
      twilio:            { keyPresent: !!process.env.TWILIO_ACCOUNT_SID,    wired: false },
      calendly:          { keyPresent: !!process.env.CALENDLY_TOKEN,        wired: false },
      linkedin_proxycurl:{ keyPresent: !!process.env.PROXYCURL_API_KEY,     wired: false },
      esignature:        { keyPresent: !!process.env.ESIGN_API_KEY,         wired: false }
    }
  });
});

/* ------------------------------------------------------------------ */

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`AgencyForge running on :${PORT} — data dir: ${DATA_DIR}`);
});
