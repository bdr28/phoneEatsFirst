// Phone Eats First — localhost server. No dependencies; needs Node 18+.
//   node server.js            → http://localhost:3000
//   PORT=4000 node server.js
//   GOOGLE_PLACES_API_KEY=... node server.js   (optional: real price levels + ratings)
//   GOOGLE_MAPS_API_KEY=... node server.js     (optional: Google Maps view of the spots)
//   PEF_DEMO=1 node server.js                  (skip live map data, use demo neighborhood)
// Any of these can also go in a .env file next to this one (see .env.example).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// Minimal .env loader (KEY=value per line). Real environment variables win.
(function loadDotEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
})();

const store = require('./lib/db');
const auth = require('./lib/auth');
const { parseBeli, inferProfile } = require('./lib/beli');
const { findNearby, geocode } = require('./lib/places');
const { rankForUser, rankForTable, METERS_PER_MILE } = require('./lib/scoring');
const { MOODS, parseMood } = require('./lib/mood');
const { CUISINES, PRICE_LABELS } = require('./lib/taste');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 3 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Request body is too large (3 MB max).'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Body must be valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function publicUser(u) {
  const { beli, accountId, ...rest } = u;
  return { ...rest, beliCount: (beli || []).length };
}

// ---------- Sessions & request checks ----------
function readSession(req) {
  const token = auth.parseCookies(req.headers.cookie)[auth.SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = auth.hashToken(token);
  const found = store.getSession(tokenHash);
  return found && found.profile ? { ...found, tokenHash } : null;
}

function startSession(req, res, accountId) {
  const token = auth.newToken();
  const maxAge = auth.SESSION_DAYS * 24 * 60 * 60;
  store.createSession({ tokenHash: auth.hashToken(token), accountId, expiresAt: new Date(Date.now() + maxAge * 1000).toISOString() });
  res.setHeader('Set-Cookie', auth.sessionCookie(req, token, maxAge));
}

function endSession(req, res, session) {
  if (session) store.deleteSession(session.tokenHash);
  res.setHeader('Set-Cookie', auth.sessionCookie(req, '', 0));
}

function accountJson(session) {
  return { account: { id: session.account.id, email: session.account.email }, user: publicUser(session.profile) };
}

// Blocks cross-site writes: browsers can't send a cross-site JSON request without a CORS
// preflight (which this server never approves), and the Origin, when sent, must be ours.
function checkWriteRequest(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const origin = req.headers.origin;
  if (origin) {
    let host = null;
    try {
      host = new URL(origin).host;
    } catch {}
    if (host !== req.headers.host) return 'Cross-site requests are not allowed.';
  }
  if (!String(req.headers['content-type'] || '').includes('application/json')) return 'Send requests as JSON.';
  return null;
}

function readLocation(q) {
  const lat = parseFloat(q.get('lat'));
  const lng = parseFloat(q.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw Object.assign(new Error('A valid lat and lng are required.'), { status: 400 });
  }
  const miles = Math.min(10, Math.max(0.25, parseFloat(q.get('radius')) || 1.5));
  const prices = (q.get('price') || '')
    .split(',')
    .map(Number)
    .filter((n) => n >= 1 && n <= 4);
  return { lat, lng, radius: miles * METERS_PER_MILE, prices };
}

const PROFILE_FIELDS = ['name', 'cuisines', 'dislikes', 'priceRange', 'spice', 'adventure', 'dietary', 'vibes', 'maxDistance', 'source'];
function cleanProfile(body) {
  const out = {};
  for (const k of PROFILE_FIELDS) if (body[k] !== undefined) out[k] = body[k];
  if (out.name !== undefined) out.name = String(out.name).trim().slice(0, 40);
  if (out.priceRange) {
    const [a, b] = out.priceRange.map((n) => Math.min(4, Math.max(1, Math.round(n))));
    out.priceRange = [Math.min(a, b), Math.max(a, b)];
  }
  return out;
}

async function handleApi(req, res, url) {
  const q = url.searchParams;
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const [resource, id, sub] = parts;

  if (resource === 'meta' && req.method === 'GET') {
    return send(res, 200, {
      cuisines: CUISINES.map(({ id, label, emoji }) => ({ id, label, emoji })),
      prices: PRICE_LABELS,
      moods: MOODS,
      liveSource: process.env.PEF_DEMO === '1' ? 'demo' : process.env.GOOGLE_PLACES_API_KEY ? 'google' : 'openstreetmap',
      // The Maps JavaScript API key is sent to the browser by design. Restrict it to your
      // site's referrers in Google Cloud. Keep GOOGLE_PLACES_API_KEY server-only.
      maps: {
        key: process.env.GOOGLE_MAPS_API_KEY || null,
        mapId: process.env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
      },
    });
  }

  const writeProblem = checkWriteRequest(req);
  if (writeProblem) return send(res, 403, { error: writeProblem });

  // ---------- Auth (no session needed) ----------
  if (resource === 'auth') {
    const session = readSession(req);

    if (id === 'me' && req.method === 'GET') {
      return session ? send(res, 200, accountJson(session)) : send(res, 401, { error: 'Not signed in.' });
    }

    if (id === 'signup' && req.method === 'POST') {
      const body = await readBody(req);
      const limitKey = `signup:${auth.clientIp(req)}`;
      if (auth.tooManyAttempts(limitKey)) return send(res, 429, { error: 'Too many sign-ups from this network. Try again in 15 minutes.' });
      const problem = auth.validateSignup(body);
      if (problem) return send(res, 400, { error: problem });
      auth.recordFailure(limitKey); // counts every sign-up attempt, not only failures
      const created = store.createAccount({
        email: auth.normalizeEmail(body.email),
        passwordHash: await auth.hashPassword(body.password),
        name: String(body.name).trim().slice(0, 40),
      });
      if (!created) return send(res, 409, { error: 'An account with that email already exists. Sign in instead.' });
      startSession(req, res, created.account.id);
      return send(res, 201, { account: { id: created.account.id, email: created.account.email }, user: publicUser(created.profile) });
    }

    if (id === 'login' && req.method === 'POST') {
      const body = await readBody(req);
      const email = auth.normalizeEmail(body.email);
      const limitKey = `login:${auth.clientIp(req)}:${email}`;
      if (auth.tooManyAttempts(limitKey)) return send(res, 429, { error: 'Too many sign-in attempts. Try again in 15 minutes.' });
      const account = email ? store.findAccountByEmail(email) : null;
      const password = typeof body.password === 'string' ? body.password : '';
      const ok = account ? await auth.verifyPassword(password, account.passwordHash) : (await auth.burnTime(password), false);
      if (!ok) {
        auth.recordFailure(limitKey);
        return send(res, 401, { error: "That email and password don't match." });
      }
      auth.clearFailures(limitKey);
      store.touchLogin(account.id);
      startSession(req, res, account.id);
      const profile = store.getUser(account.profileId);
      return send(res, 200, { account: { id: account.id, email: account.email }, user: profile ? publicUser(profile) : null });
    }

    if (id === 'logout' && req.method === 'POST') {
      endSession(req, res, session);
      return send(res, 200, { ok: true });
    }

    if (id === 'account' && req.method === 'DELETE') {
      if (!session) return send(res, 401, { error: 'Sign in to continue.' });
      const body = await readBody(req);
      const limitKey = `delete:${session.account.id}`;
      if (auth.tooManyAttempts(limitKey)) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
      if (!(await auth.verifyPassword(String(body.password || ''), session.account.passwordHash))) {
        auth.recordFailure(limitKey);
        return send(res, 403, { error: 'That password is incorrect.' });
      }
      store.deleteAccount(session.account.id);
      endSession(req, res, null);
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: `No API route for ${req.method} ${url.pathname}` });
  }

  // ---------- Everything below needs a signed-in user ----------
  const session = readSession(req);
  if (!session) return send(res, 401, { error: 'Sign in to continue.' });
  const me = session.profile;

  if (resource === 'users') {
    if (!id && req.method === 'GET') return send(res, 200, store.listUsers().map(publicUser));
    if (id && !sub && req.method === 'GET') {
      const u = store.getUser(id);
      if (!u) return send(res, 404, { error: 'No profile with that id.' });
      return send(res, 200, u.id === me.id ? { ...publicUser(u), beli: u.beli } : publicUser(u));
    }
    if (id && id !== me.id && (req.method !== 'GET')) {
      return send(res, 403, { error: 'You can only change your own profile.' });
    }
    if (id && !sub && (req.method === 'PUT' || req.method === 'PATCH')) {
      const u = store.updateUser(id, cleanProfile(await readBody(req)));
      return u ? send(res, 200, publicUser(u)) : send(res, 404, { error: 'No profile with that id.' });
    }
    if (id && !sub && req.method === 'DELETE') {
      return send(res, 405, { error: 'Delete your account from My taste instead.' });
    }
    if (id && sub === 'beli' && req.method === 'POST') {
      const user = store.getUser(id);
      if (!user) return send(res, 404, { error: 'No profile with that id.' });
      const body = await readBody(req);
      const entries = parseBeli(body.text);
      if (!entries.length) {
        return send(res, 422, { error: "Couldn't find any restaurants in that list. Paste one place per line, or a CSV with a name column." });
      }
      if (body.preview) return send(res, 200, { entries, profile: inferProfile(entries) });
      const inferred = inferProfile(entries);
      const merged = {
        beli: entries,
        cuisines: { ...user.cuisines, ...inferred.cuisines },
        dislikes: [...new Set([...(user.dislikes || []), ...inferred.dislikes])],
        priceRange: user.source === 'quiz' ? user.priceRange : inferred.priceRange,
        adventure: user.source === 'quiz' ? user.adventure : inferred.adventure,
        source: user.source === 'quiz' ? 'both' : 'beli',
      };
      return send(res, 200, { user: publicUser(store.updateUser(id, merged)), entries: entries.length, profile: inferred });
    }
  }

  if (resource === 'geocode' && req.method === 'GET') {
    const term = (q.get('q') || '').trim();
    if (!term) return send(res, 400, { error: 'Type a neighborhood, address or city.' });
    try {
      const hit = await geocode(term);
      return hit ? send(res, 200, hit) : send(res, 404, { error: `No place found for "${term}".` });
    } catch (err) {
      return send(res, 502, { error: `Location lookup is unavailable right now (${err.message}).` });
    }
  }

  if (resource === 'discover' && req.method === 'GET') {
    const loc = readLocation(q);
    const { source, places, note } = await findNearby(loc.lat, loc.lng, loc.radius);
    const ranked = rankForUser(me, places, { priceFilter: loc.prices, radius: loc.radius, mood: parseMood(q.get('mood'), q.get('craving')) }).slice(0, 40);
    return send(res, 200, { source, note, count: places.length, results: ranked });
  }

  if (resource === 'table' && req.method === 'POST') {
    const body = await readBody(req);
    const ids = [...new Set(body.userIds || [])];
    const users = ids.map((i) => store.getUser(i)).filter(Boolean);
    if (users.length < 2) return send(res, 400, { error: 'Seat at least two people to set the table.' });
    const params = new URLSearchParams({ lat: body.lat, lng: body.lng, radius: body.radius || 1.5, price: (body.price || []).join(',') });
    const loc = readLocation(params);
    const { source, places, note } = await findNearby(loc.lat, loc.lng, loc.radius);
    const results = rankForTable(users, places, { priceFilter: loc.prices, radius: loc.radius, limit: 20, mood: parseMood(body.mood?.tags, body.mood?.craving) });
    return send(res, 200, { source, note, count: places.length, diners: users.map(publicUser), results });
  }

  return send(res, 404, { error: `No API route for ${req.method} ${url.pathname}` });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // single-page app fallback
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.status ? err.message : 'Something broke on the server. Check the terminal for details.' });
  }
});

server.listen(PORT, () => {
  const src = process.env.PEF_DEMO === '1' ? 'demo data' : process.env.GOOGLE_PLACES_API_KEY ? 'Google Places' : 'OpenStreetMap';
  console.log(`\n  🍊 Phone Eats First is running → http://localhost:${PORT}`);
  console.log(`     Restaurant data: ${src}`);
  console.log(`     Map: ${process.env.GOOGLE_MAPS_API_KEY ? 'Google Maps' : 'built-in (set GOOGLE_MAPS_API_KEY for Google Maps)'}\n`);
});
