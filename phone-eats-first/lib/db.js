// Tiny JSON-file store. Good enough for a localhost app; swap for SQLite later.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.PEF_DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const PALETTE = ['#FF6B1A', '#E85D04', '#F48C06', '#DC2F02', '#FFA62B', '#C1440E', '#FF8C42', '#B5520B'];

const SEED_USERS = [
  {
    name: 'Maya',
    source: 'quiz',
    cuisines: { japanese: 1, korean: 0.95, chinese: 0.8, thai: 0.7, vietnamese: 0.75, seafood: 0.6, bar: 0.5 },
    dislikes: ['steak'],
    priceRange: [2, 3],
    spice: 4,
    adventure: 0.9,
    dietary: [],
    vibes: ['lively', 'lateNight'],
    maxDistance: 2,
  },
  {
    name: 'Dev',
    source: 'quiz',
    cuisines: { indian: 1, thai: 0.85, ethiopian: 0.8, middle_eastern: 0.75, vegetarian: 0.9, mexican: 0.6, cafe: 0.5 },
    dislikes: ['bbq', 'steak'],
    priceRange: [1, 2],
    spice: 5,
    adventure: 0.7,
    dietary: ['vegetarian'],
    vibes: ['hole', 'cozy'],
    maxDistance: 1.5,
  },
  {
    name: 'Luca',
    source: 'beli',
    cuisines: { italian: 1, pizza: 0.9, french: 0.8, steak: 0.75, seafood: 0.7, spanish: 0.6, bar: 0.6 },
    dislikes: [],
    priceRange: [2, 4],
    spice: 2,
    adventure: 0.4,
    dietary: [],
    vibes: ['date', 'cozy'],
    maxDistance: 3,
    beli: [
      { name: 'Nonna Pia Trattoria', score: 9.3, cuisines: ['italian'], price: 3 },
      { name: 'Coal Oven Pizzeria', score: 8.8, cuisines: ['pizza'], price: 2 },
      { name: 'Maison Rouge Bistro', score: 8.1, cuisines: ['french'], price: 3 },
      { name: 'Double Smash Burgers', score: 5.2, cuisines: ['burger'], price: 1 },
    ],
  },
  {
    name: 'Rosa',
    source: 'quiz',
    cuisines: { mexican: 1, bbq: 0.9, burger: 0.85, latin: 0.85, caribbean: 0.8, american: 0.7, pizza: 0.6 },
    dislikes: ['french'],
    priceRange: [1, 2],
    spice: 5,
    adventure: 0.6,
    dietary: [],
    vibes: ['hole', 'lively', 'outdoor'],
    maxDistance: 2,
  },
];

function newId() {
  return crypto.randomBytes(6).toString('hex');
}

function load() {
  if (!fs.existsSync(DB_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const users = SEED_USERS.map((u, i) => ({
      id: newId(),
      color: PALETTE[i % PALETTE.length],
      createdAt: new Date().toISOString(),
      seeded: true,
      beli: [],
      ...u,
    }));
    save({ users, accounts: [], sessions: [] });
  }
  const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  // Older data files (before accounts) only have users.
  db.users = db.users || [];
  db.accounts = db.accounts || [];
  db.sessions = db.sessions || [];
  return db;
}

function save(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function newProfile(db, fields) {
  return {
    id: newId(),
    color: PALETTE[db.users.length % PALETTE.length],
    createdAt: new Date().toISOString(),
    source: null,
    cuisines: {},
    dislikes: [],
    priceRange: [1, 3],
    spice: 3,
    adventure: 0.5,
    dietary: [],
    vibes: [],
    maxDistance: 2,
    beli: [],
    ...fields,
  };
}

const store = {
  listUsers() {
    return load().users;
  },
  getUser(id) {
    return load().users.find((u) => u.id === id) || null;
  },
  createUser(fields) {
    const db = load();
    const user = newProfile(db, fields);
    db.users.push(user);
    save(db);
    return user;
  },
  updateUser(id, fields) {
    const db = load();
    const user = db.users.find((u) => u.id === id);
    if (!user) return null;
    Object.assign(user, fields, { id, updatedAt: new Date().toISOString() });
    save(db);
    return user;
  },
  deleteUser(id) {
    const db = load();
    const before = db.users.length;
    db.users = db.users.filter((u) => u.id !== id);
    save(db);
    return db.users.length < before;
  },

  // ---------- Accounts ----------
  // An account is the login (email + password hash). It owns exactly one taste profile
  // (a "user" above), linked by account.profileId.
  findAccountByEmail(email) {
    return load().accounts.find((a) => a.email === email) || null;
  },
  getAccount(id) {
    return load().accounts.find((a) => a.id === id) || null;
  },
  /** Creates the account and its taste profile together. Returns null if the email is taken. */
  createAccount({ email, passwordHash, name }) {
    const db = load();
    if (db.accounts.some((a) => a.email === email)) return null;
    const profile = newProfile(db, { name });
    const account = { id: newId(), email, passwordHash, profileId: profile.id, createdAt: new Date().toISOString() };
    profile.accountId = account.id;
    db.users.push(profile);
    db.accounts.push(account);
    save(db);
    return { account, profile };
  },
  touchLogin(accountId) {
    const db = load();
    const account = db.accounts.find((a) => a.id === accountId);
    if (account) {
      account.lastLoginAt = new Date().toISOString();
      save(db);
    }
  },
  /** Deletes the account, its taste profile and all of its sessions. */
  deleteAccount(accountId) {
    const db = load();
    const account = db.accounts.find((a) => a.id === accountId);
    if (!account) return false;
    db.accounts = db.accounts.filter((a) => a.id !== accountId);
    db.users = db.users.filter((u) => u.id !== account.profileId);
    db.sessions = db.sessions.filter((s) => s.accountId !== accountId);
    save(db);
    return true;
  },

  // ---------- Sessions ----------
  createSession({ tokenHash, accountId, expiresAt }) {
    const db = load();
    const now = Date.now();
    db.sessions = db.sessions.filter((s) => Date.parse(s.expiresAt) > now); // prune while we're here
    db.sessions.push({ tokenHash, accountId, expiresAt, createdAt: new Date().toISOString() });
    save(db);
  },
  /** Returns { account, profile } for a live session, or null. */
  getSession(tokenHash) {
    const db = load();
    const session = db.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session || Date.parse(session.expiresAt) <= Date.now()) return null;
    const account = db.accounts.find((a) => a.id === session.accountId);
    if (!account) return null;
    const profile = db.users.find((u) => u.id === account.profileId) || null;
    return { account, profile };
  },
  deleteSession(tokenHash) {
    const db = load();
    db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
    save(db);
  },
};

module.exports = store;
