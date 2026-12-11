// Accounts, password hashing and sessions. Node built-ins only.
//
// Passwords: scrypt with a random 16-byte salt per account, compared in constant time.
// Sessions:  a random 32-byte token in an httpOnly cookie. Only its SHA-256 is stored,
//            so a leaked data/db.json can't be used to sign in as anyone.

const crypto = require('crypto');

const SESSION_COOKIE = 'pef_session';
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

function scrypt(password, salt, { N, r, p, keylen } = SCRYPT) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const [algo, N, r, p, saltB64, keyB64] = String(stored || '').split('$');
  if (algo !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), { N: +N, r: +r, p: +p, keylen: expected.length });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Spend the same time on unknown emails as on wrong passwords, so login timing
// doesn't reveal which emails have accounts.
let dummyHash = null;
async function burnTime(password) {
  dummyHash = dummyHash || (await hashPassword('not-a-real-password'));
  await verifyPassword(password, dummyHash);
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/** Returns an error message, or null when the sign-up fields are usable. */
function validateSignup({ email, password, name }) {
  if (!String(name || '').trim()) return 'Add your first name.';
  if (!EMAIL_RE.test(normalizeEmail(email))) return 'Enter a valid email address.';
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return `Use a password with at least ${MIN_PASSWORD} characters.`;
  if (password.length > 200) return 'That password is too long (200 characters max).';
  return null;
}

// ---------- Cookies ----------
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

function isSecureRequest(req) {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (process.env.COOKIE_SECURE === '0') return false;
  return req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function sessionCookie(req, token, maxAgeSeconds) {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

// ---------- Login rate limiting (in memory; resets on restart) ----------
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function clientIp(req) {
  return (process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
}

function tooManyAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
  attempts.set(key, list);
  return list.length >= MAX_ATTEMPTS;
}
function recordFailure(key) {
  const list = attempts.get(key) || [];
  list.push(Date.now());
  attempts.set(key, list);
}
function clearFailures(key) {
  attempts.delete(key);
}

module.exports = {
  SESSION_COOKIE,
  SESSION_DAYS,
  MIN_PASSWORD,
  hashPassword,
  verifyPassword,
  burnTime,
  newToken,
  hashToken,
  normalizeEmail,
  validateSignup,
  parseCookies,
  sessionCookie,
  clientIp,
  tooManyAttempts,
  recordFailure,
  clearFailures,
};
