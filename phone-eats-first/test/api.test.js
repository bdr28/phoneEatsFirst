// Boots the real server on a throwaway port and data dir, then walks the account flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
let server;
let dataDir;
let cookie = '';

async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
}

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pef-'));
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT, PEF_DATA_DIR: dataDir, PEF_DEMO: '1', GOOGLE_PLACES_API_KEY: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/meta`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

test.after(() => {
  server?.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('meta is public and lists the mood chips', async () => {
  const { status, data } = await call('GET', '/api/meta');
  assert.equal(status, 200);
  assert.ok(data.moods.some((m) => m.id === 'trendy'));
});

test('everything else needs a session', async () => {
  assert.equal((await call('GET', '/api/discover?lat=40.7&lng=-74')).status, 401);
  assert.equal((await call('GET', '/api/users')).status, 401);
});

test('sign up, discover with a mood, sign out, sign in', async () => {
  const creds = { name: 'Ci', email: 'ci@example.com', password: 'correct horse battery' };
  const up = await call('POST', '/api/auth/signup', creds);
  assert.equal(up.status, 201);
  assert.ok(cookie.startsWith('pef_session='));

  const plain = await call('GET', '/api/discover?lat=40.7&lng=-74&radius=1.5');
  assert.equal(plain.status, 200);
  assert.ok(plain.data.results.length > 0);

  const mood = await call('GET', '/api/discover?lat=40.7&lng=-74&radius=1.5&mood=cheap&craving=sushi');
  assert.equal(mood.status, 200);
  assert.ok(mood.data.results.length > 0);
  assert.notDeepEqual(
    mood.data.results.map((r) => r.score),
    plain.data.results.map((r) => r.score),
    'a mood should change the scores'
  );

  assert.equal((await call('POST', '/api/auth/logout')).status, 200);
  cookie = '';
  assert.equal((await call('GET', '/api/auth/me')).status, 401);

  const bad = await call('POST', '/api/auth/login', { email: creds.email, password: 'wrong password!!' });
  assert.equal(bad.status, 401);
  const ok = await call('POST', '/api/auth/login', { email: creds.email, password: creds.password });
  assert.equal(ok.status, 200);
});

test('cross-site style writes are refused', async () => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ email: 'a@b.co', password: 'x' }),
  });
  assert.equal(res.status, 403);
});
