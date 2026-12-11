// "What are you in the mood for today?" Transient preferences layered on top of a stored taste profile.
// A mood is never saved: it is sent with each discover / table request.

const { CUISINE_BY_ID, SPICY, MEAT_HEAVY, toCuisineIds } = require('./taste');

const COMFORT = new Set(['american', 'burger', 'pizza', 'italian', 'bbq', 'chinese', 'mexican', 'sandwich']);
const LIGHT = new Set(['vegetarian', 'japanese', 'mediterranean', 'greek', 'vietnamese', 'cafe', 'middle_eastern']);
const QUICK = new Set(['pizza', 'sandwich', 'burger', 'cafe', 'mexican', 'middle_eastern', 'chinese']);

// Quick-pick chips shown in the UI. `id` is what travels over the wire.
const MOODS = [
  { id: 'trendy', label: 'Trendy', emoji: '✨' },
  { id: 'hidden', label: 'Hidden gem', emoji: '💎' },
  { id: 'cheap', label: 'Cheap eats', emoji: '💸' },
  { id: 'treat', label: 'Treat myself', emoji: '🥂' },
  { id: 'quick', label: 'Quick bite', emoji: '⚡' },
  { id: 'comfort', label: 'Comfort food', emoji: '🍟' },
  { id: 'light', label: 'Light & fresh', emoji: '🥗' },
  { id: 'spicy', label: 'Spicy', emoji: '🌶️' },
  { id: 'lateNight', label: 'Open late', emoji: '🌙' },
  { id: 'outdoor', label: 'Outdoor seating', emoji: '🌳' },
];
const MOOD_BY_ID = Object.fromEntries(MOODS.map((m) => [m.id, m]));

/** Normalise untrusted input: known mood ids, plus cuisines pulled from free text ("sushi", "tacos or pho"). */
function parseMood(tags, craving) {
  const list = (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map((t) => String(t).trim())
    .filter((t) => MOOD_BY_ID[t]);
  const text = String(craving || '').trim().slice(0, 80);
  const cuisines = toCuisineIds(text.replace(/\s+(or|and)\s+/gi, ','));
  const tagSet = new Set(list);
  // Contradictory chips cancel out instead of fighting each other.
  for (const [a, b] of [['cheap', 'treat'], ['trendy', 'hidden'], ['comfort', 'light']]) {
    if (tagSet.has(a) && tagSet.has(b)) {
      tagSet.delete(a);
      tagSet.delete(b);
    }
  }
  const out = { tags: [...tagSet], cuisines, craving: text };
  return out.tags.length || out.cuisines.length ? out : null;
}

/** 0–1: how well-known a place is, from review volume. null when the source has no review counts. */
function popularity(place) {
  return place.ratingCount ? Math.min(1, Math.log10(place.ratingCount + 1) / 3.5) : null;
}

/**
 * How today's mood shifts a place's score.
 * Returns { delta, cuisineFloor, miss, reasons }:
 *   delta        — added to the 0–1 score
 *   cuisineFloor — a craving makes a matching cuisine count as at least this good, even over a stored dislike
 *   miss         — multiplier when a craving is set and the place doesn't match it
 */
function moodAdjust(mood, place) {
  const adj = { delta: 0, cuisineFloor: 0, miss: 1, reasons: [] };
  if (!mood) return adj;
  const tags = new Set(mood.tags);
  const cuisines = place.cuisines || [];
  const t = place.tags || {};
  const pop = popularity(place);
  const strong = place.rating >= 4.2;

  if (mood.cuisines.length) {
    const hit = cuisines.find((c) => mood.cuisines.includes(c));
    if (hit) {
      adj.cuisineFloor = 0.95;
      adj.delta += 0.12;
      adj.reasons.push(`Hits the ${CUISINE_BY_ID[hit].label} craving`);
    } else adj.miss = 0.55;
  }

  if (tags.has('trendy') && pop != null) {
    adj.delta += 0.14 * pop + (place.rating >= 4.4 ? 0.04 : 0);
    if (pop >= 0.7 && strong) adj.reasons.push('Buzzy right now');
  }
  if (tags.has('hidden') && pop != null) {
    if (strong && pop < 0.75) {
      adj.delta += 0.16 * (1 - pop);
      adj.reasons.push('Hidden gem');
    } else adj.delta -= 0.08 * pop;
  }
  if (tags.has('cheap')) {
    if (place.price && place.price <= 2) {
      adj.delta += 0.12;
      adj.reasons.push('Easy on the wallet');
    } else if (place.price >= 3) adj.delta -= 0.12;
  }
  if (tags.has('treat')) {
    if (place.price >= 3) {
      adj.delta += 0.12;
      adj.reasons.push('A proper treat');
    } else if (place.price === 1) adj.delta -= 0.1;
  }
  if (tags.has('quick')) {
    if (cuisines.some((c) => QUICK.has(c))) adj.delta += 0.06;
    if (place.price && place.price <= 2) adj.delta += 0.03;
    if ((place.distance ?? 0) < 600) {
      adj.delta += 0.06;
      adj.reasons.push('Close and quick');
    }
  }
  if (tags.has('comfort') && cuisines.some((c) => COMFORT.has(c))) {
    adj.delta += 0.1;
    adj.reasons.push('Comfort food');
  }
  if (tags.has('light')) {
    if (cuisines.some((c) => LIGHT.has(c))) {
      adj.delta += 0.1;
      adj.reasons.push('Light and fresh');
    } else if (cuisines.some((c) => MEAT_HEAVY.has(c))) adj.delta -= 0.08;
  }
  if (tags.has('spicy') && cuisines.some((c) => SPICY.has(c))) {
    adj.delta += 0.12;
    adj.reasons.push('Spicy tonight');
  }
  if (tags.has('lateNight') && t.lateNight) {
    adj.delta += 0.12;
    adj.reasons.push('Open late');
  }
  if (tags.has('outdoor') && t.outdoor) {
    adj.delta += 0.12;
    adj.reasons.push('Outdoor seating');
  }
  return adj;
}

module.exports = { MOODS, parseMood, moodAdjust };
