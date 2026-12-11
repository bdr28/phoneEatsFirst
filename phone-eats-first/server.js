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
const { parseBeli, inferProfile } = require('./lib/beli');
const { findNearby, geocode } = require('./lib/places');
const { rankForUser, rankForTable, METERS_PER_MILE } = require('./lib/scoring');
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
  const { beli, ...rest } = u;
  return { ...rest, beliCount: (beli || []).length };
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
      liveSource: process.env.PEF_DEMO === '1' ? 'demo' : process.env.GOOGLE_PLACES_API_KEY ? 'google' : 'openstreetmap',
      // The Maps JavaScript API key is sent to the browser by design. Restrict it to your
      // site's referrers in Google Cloud. Keep GOOGLE_PLACES_API_KEY server-only.
      maps: {
        key: process.env.GOOGLE_MAPS_API_KEY || null,
        mapId: process.env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
      },
    });
  }

  if (resource === 'users') {
    if (!id && req.method === 'GET') return send(res, 200, store.listUsers().map(publicUser));
    if (!id && req.method === 'POST') {
      const body = cleanProfile(await readBody(req));
      if (!body.name) return send(res, 400, { error: 'Add a name to create a profile.' });
      return send(res, 201, publicUser(store.createUser(body)));
    }
    if (id && !sub && req.method === 'GET') {
      const u = store.getUser(id);
      return u ? send(res, 200, { ...publicUser(u), beli: u.beli }) : send(res, 404, { error: 'No profile with that id.' });
    }
    if (id && !sub && (req.method === 'PUT' || req.method === 'PATCH')) {
      const u = store.updateUser(id, cleanProfile(await readBody(req)));
      return u ? send(res, 200, publicUser(u)) : send(res, 404, { error: 'No profile with that id.' });
    }
    if (id && !sub && req.method === 'DELETE') {
      return store.deleteUser(id) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'No profile with that id.' });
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
    const user = store.getUser(q.get('userId'));
    if (!user) return send(res, 404, { error: 'Pick a profile first.' });
    const loc = readLocation(q);
    const { source, places, note } = await findNearby(loc.lat, loc.lng, loc.radius);
    const ranked = rankForUser(user, places, { priceFilter: loc.prices }).slice(0, 40);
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
    const results = rankForTable(users, places, { priceFilter: loc.prices, limit: 20 });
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
