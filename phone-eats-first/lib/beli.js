// Beli list import.
// Beli has no public API, so we accept whatever the user can get out of the app:
//   - a CSV export (any column order; we look for name / score / cuisine / price / city)
//   - JSON (an array of objects, or { list: [...] } / { restaurants: [...] })
//   - plain text copied from a shared list, one place per line, e.g.
//       "1. Lucali — Pizza · Carroll Gardens · $$ · 9.4"
// We then infer a taste profile from the ratings.

const { CUISINES, toCuisineIds, guessCuisineFromName, parsePrice } = require('./taste');

const NAME_KEYS = ['name', 'restaurant', 'restaurant name', 'place', 'title', 'spot'];
const SCORE_KEYS = ['score', 'rating', 'beli score', 'my score', 'your score', 'rank score', 'stars'];
const CUISINE_KEYS = ['cuisine', 'cuisines', 'category', 'categories', 'type', 'tags', 'food'];
const PRICE_KEYS = ['price', 'price range', 'price level', 'cost', '$'];
const CITY_KEYS = ['city', 'neighborhood', 'neighbourhood', 'location', 'area', 'address'];
const NOTE_KEYS = ['notes', 'note', 'comment', 'review'];

function pick(obj, keys) {
  for (const k of Object.keys(obj)) {
    if (keys.includes(k.trim().toLowerCase())) {
      const v = obj[k];
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
  }
  return undefined;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',' || ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function normalizeScore(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = parseFloat(String(v).replace(/[^0-9.]/g, ''));
  if (Number.isNaN(n)) return null;
  if (n <= 5 && /star/i.test(String(v))) return n * 2;
  if (n > 10 && n <= 100) return n / 10;
  return n > 10 ? null : n;
}

function toEntry(obj) {
  const name = pick(obj, NAME_KEYS);
  if (!name) return null;
  const cuisineRaw = pick(obj, CUISINE_KEYS);
  let cuisines = toCuisineIds(Array.isArray(cuisineRaw) ? cuisineRaw.join(',') : cuisineRaw);
  if (!cuisines.length) cuisines = guessCuisineFromName(name);
  return {
    name: String(name).trim(),
    score: normalizeScore(pick(obj, SCORE_KEYS)),
    cuisines,
    price: parsePrice(pick(obj, PRICE_KEYS)),
    city: pick(obj, CITY_KEYS) ? String(pick(obj, CITY_KEYS)).trim() : null,
    note: pick(obj, NOTE_KEYS) ? String(pick(obj, NOTE_KEYS)).trim() : null,
  };
}

function parseTextLine(line) {
  let s = line.trim();
  if (!s) return null;
  s = s.replace(/^(#?\d+[.)]?|[-*•])\s+/, ''); // strip "1." / "#1" / bullets
  const parts = s.split(/\s+[—–\-|·•]\s+|\t|\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;

  // A trailing score may be glued to the last part: "Lucali 9.4"
  const last = parts[parts.length - 1];
  const glued = last.match(/^(.*\S)\s+(\d{1,2}(?:\.\d)?)$/);
  if (glued && parts.length === 1) {
    parts[0] = glued[1];
    parts.push(glued[2]);
  }

  const entry = { name: parts[0], score: null, cuisines: [], price: null, city: null, note: null };
  const rest = [];
  for (const p of parts.slice(1)) {
    if (/^\d{1,2}(\.\d+)?(\/10)?$/.test(p) && entry.score == null) entry.score = normalizeScore(p);
    else if (/^\${1,4}$/.test(p)) entry.price = p.length;
    else {
      const c = toCuisineIds(p);
      if (c.length) entry.cuisines.push(...c);
      else rest.push(p);
    }
  }
  if (!entry.cuisines.length) entry.cuisines = guessCuisineFromName(entry.name);
  if (rest.length) entry.city = rest.join(', ');
  return entry;
}

function parseBeli(input) {
  const text = String(input || '').trim();
  if (!text) return [];

  // JSON
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      let data = JSON.parse(text);
      if (!Array.isArray(data)) data = data.list || data.restaurants || data.places || data.items || data.data || [];
      return data.map((d) => (typeof d === 'string' ? parseTextLine(d) : toEntry(d))).filter(Boolean);
    } catch (_) {
      /* fall through to text */
    }
  }

  // CSV with a header row we recognise
  const firstLine = text.split(/\r?\n/)[0].toLowerCase();
  const headerCells = firstLine.split(/[,\t]/).map((c) => c.replace(/"/g, '').trim());
  if (headerCells.length > 1 && headerCells.some((c) => NAME_KEYS.includes(c))) {
    const rows = parseCsv(text);
    const header = rows.shift().map((h) => h.trim());
    return rows
      .map((r) => toEntry(Object.fromEntries(header.map((h, i) => [h, r[i]]))))
      .filter(Boolean);
  }

  // Plain text, one per line
  return text
    .split(/\r?\n/)
    .map(parseTextLine)
    .filter((e) => e && e.name && e.name.length > 1 && !/^(my )?(list|been|want to try|beli)$/i.test(e.name));
}

/** Turn a parsed Beli list into the same shape the quiz produces. */
function inferProfile(entries) {
  const tally = {};
  for (const e of entries) {
    const score = e.score == null ? 7 : e.score; // unrated places still count as "been & liked-ish"
    for (const c of e.cuisines) {
      tally[c] = tally[c] || { sum: 0, n: 0 };
      tally[c].sum += score;
      tally[c].n += 1;
    }
  }

  const cuisines = {};
  const maxN = Math.max(1, ...Object.values(tally).map((t) => t.n));
  for (const [id, t] of Object.entries(tally)) {
    const avg = t.sum / t.n; // 0-10
    const quality = Math.max(0, Math.min(1, (avg - 4) / 5.5)); // 4 → 0, 9.5 → 1
    const frequency = Math.sqrt(t.n / maxN);
    cuisines[id] = +(0.6 * quality + 0.4 * frequency).toFixed(2);
  }
  const dislikes = Object.entries(tally)
    .filter(([, t]) => t.sum / t.n < 5)
    .map(([id]) => id);

  const lovedPrices = entries.filter((e) => e.price && (e.score == null || e.score >= 7)).map((e) => e.price);
  let priceRange = [1, 3];
  if (lovedPrices.length >= 2) {
    lovedPrices.sort((a, b) => a - b);
    priceRange = [lovedPrices[0], lovedPrices[lovedPrices.length - 1]];
  } else if (lovedPrices.length === 1) {
    priceRange = [Math.max(1, lovedPrices[0] - 1), Math.min(4, lovedPrices[0] + 1)];
  }

  const distinct = Object.keys(tally).length;
  const adventure = +Math.min(1, distinct / Math.max(6, CUISINES.length * 0.45)).toFixed(2);

  return { cuisines, dislikes, priceRange, adventure };
}

module.exports = { parseBeli, inferProfile };
