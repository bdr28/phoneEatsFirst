// Tiny JSON-file store. Good enough for a localhost app; swap for SQLite later.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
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
    save({ users });
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function save(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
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
    const user = {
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
};

module.exports = store;
