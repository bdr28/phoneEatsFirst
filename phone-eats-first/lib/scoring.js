// Personal match scores and the group "Set the table" composite index.

const { CUISINE_BY_ID, SPICY, MEAT_HEAVY, PRICE_LABELS } = require('./taste');
const { moodAdjust } = require('./mood');

const METERS_PER_MILE = 1609.34;

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/\b(the|restaurant|nyc|bar|kitchen)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function beliMatch(user, place) {
  if (!user.beli || !user.beli.length) return null;
  const n = normName(place.name);
  if (!n) return null;
  return user.beli.find((e) => {
    const m = normName(e.name);
    return m && (m === n || (m.length > 5 && (n.startsWith(m) || m.startsWith(n))));
  }) || null;
}

/**
 * 0–1 distance fit. The search radius is the diner's stated range, so inside it distance barely matters:
 * a sliver of slope up to 80% (to break exact ties toward closer), a gentle drop to 0.85 at the edge,
 * then a fall to 0 at twice the limit.
 */
function distanceFit(d, limit) {
  const x = d / limit;
  if (x <= 0.8) return 1 - 0.05 * (x / 0.8);
  if (x <= 1) return 0.95 - 0.1 * ((x - 0.8) / 0.2);
  return Math.max(0, 0.85 * (2 - x));
}

const RATING_PRIOR = 4.3; // fallback area average when the pool has no ratings
const PRIOR_WEIGHT = 30; // reviews' worth of pull toward the area average

/**
 * 0–1 crowd quality. The rating is shrunk toward the area average by review count, so a 4.9 from
 * 8 reviews doesn't outrank a 4.6 from 2,000. 3.8 maps to 0 and 4.8 to 1.
 */
function qualityFit(place, prior = RATING_PRIOR) {
  if (!place.rating) return 0.5;
  const n = place.ratingCount || 0;
  const adjusted = (PRIOR_WEIGHT * prior + n * place.rating) / (PRIOR_WEIGHT + n);
  return Math.max(0, Math.min(1, (adjusted - 3.8) / 1.0));
}

/** Review-weighted average rating of the pool, the prior for qualityFit. */
function ratingPrior(places) {
  let sum = 0;
  let n = 0;
  for (const p of places) {
    if (!p.rating) continue;
    const w = Math.min(p.ratingCount || 1, 500);
    sum += p.rating * w;
    n += w;
  }
  return n ? sum / n : RATING_PRIOR;
}

/**
 * ctx (optional, filled in by the rankers):
 *   radius      — the search radius in meters; the distance limit for this search
 *   ratingPrior — the area's average rating
 *   table       — true when ranking for a group: diners who said they travel less than the radius get a mild penalty
 */
function personalScore(user, place, mood, ctx = {}) {
  const reasons = [];
  const m = moodAdjust(mood, place);
  const adventure = user.adventure ?? 0.5;
  const dislikes = new Set(user.dislikes || []);
  const affinities = user.cuisines || {};

  // Cuisine fit
  let cuisine = 0.4;
  let bestCuisine = null;
  if (place.cuisines && place.cuisines.length) {
    cuisine = 0;
    for (const c of place.cuisines) {
      const v = dislikes.has(c) ? 0.05 : affinities[c] ?? 0.22 + 0.4 * adventure;
      if (v > cuisine) {
        cuisine = v;
        bestCuisine = c;
      }
    }
  }
  const craved = m.cuisineFloor > cuisine; // today's craving beats a stored taste
  if (craved) cuisine = m.cuisineFloor;
  if (craved) { /* the craving reason says it all */ } else if (bestCuisine && affinities[bestCuisine] >= 0.7) reasons.push(`Loves ${CUISINE_BY_ID[bestCuisine].label}`);
  else if (bestCuisine && dislikes.has(bestCuisine)) reasons.push(`Not a ${CUISINE_BY_ID[bestCuisine].label} fan`);
  else if (bestCuisine && affinities[bestCuisine] == null && adventure >= 0.7) reasons.push('Up for something new');

  // Price fit
  const [lo, hi] = user.priceRange || [1, 3];
  let price = 0.65;
  if (place.price) {
    const off = place.price < lo ? lo - place.price : place.price > hi ? place.price - hi : 0;
    price = off === 0 ? 1 : off === 1 ? 0.45 : 0.1;
    if (off === 0 && (place.price === 1 || place.price === 4)) reasons.push(PRICE_LABELS[place.price]);
    if (place.price > hi && off >= 1) reasons.push('Over their budget');
  }

  // Distance: the search radius wins over the profile, since it's what they asked for right now.
  const profileMeters = (user.maxDistance || 2) * METERS_PER_MILE;
  const limit = ctx.radius || profileMeters;
  const d = place.distance ?? 0;
  const distance = distanceFit(d, limit);
  let farPenalty = 0;
  if (d > limit) reasons.push('Farther than they like');
  else if (ctx.table && d > profileMeters) {
    // Someone else set the radius; this diner said they don't usually go this far.
    farPenalty = 0.06 * Math.min(1, (d - profileMeters) / profileMeters);
    reasons.push('Farther than they like');
  }

  // Crowd quality, if the source has ratings
  const quality = qualityFit(place, ctx.ratingPrior);

  let score = 0.45 * cuisine + 0.2 * price + 0.08 * distance + 0.2 * quality - farPenalty;

  // Spice
  const spicy = place.cuisines?.some((c) => SPICY.has(c));
  if (spicy && (user.spice ?? 3) >= 4) {
    score += 0.06;
    reasons.push('Brings the heat');
  } else if (spicy && (user.spice ?? 3) <= 1) score -= 0.08;

  // Vibes
  const vibes = new Set(user.vibes || []);
  const t = place.tags || {};
  if (vibes.has('hole') && place.price === 1) score += 0.05;
  if (vibes.has('date') && place.price >= 3) score += 0.05;
  if (vibes.has('outdoor') && t.outdoor) {
    score += 0.04;
    reasons.push('Outdoor seating');
  }
  if (vibes.has('lateNight') && t.lateNight) {
    score += 0.04;
    reasons.push('Open late');
  }
  if (vibes.has('lively') && place.cuisines?.some((c) => ['bar', 'korean', 'mexican', 'spanish'].includes(c))) score += 0.03;
  if (vibes.has('cozy') && place.cuisines?.some((c) => ['cafe', 'french', 'italian'].includes(c))) score += 0.03;

  score += m.delta;

  // Beli history
  const hit = beliMatch(user, place);
  if (hit) {
    if (hit.score != null && hit.score >= 8.5) {
      score += 0.15;
      reasons.unshift(`Rated it ${hit.score} on Beli`);
    } else if (hit.score != null && hit.score < 6) {
      score -= 0.3;
      reasons.unshift(`Gave it ${hit.score} on Beli`);
    } else if (hit.score != null) {
      score += 0.04;
      reasons.unshift(`Been here (${hit.score})`);
    } else {
      reasons.unshift('On their Beli list');
    }
  }

  // Dietary needs act as a multiplier, not a bonus
  const diet = new Set(user.dietary || []);
  let dietOk = true;
  if ((diet.has('vegetarian') || diet.has('vegan')) && !t.vegetarian && place.cuisines?.some((c) => MEAT_HEAVY.has(c))) {
    score *= 0.35;
    dietOk = false;
    reasons.unshift('Few veggie options likely');
  } else if (diet.has('vegetarian') || diet.has('vegan')) {
    if (t.vegetarian) {
      score += 0.05;
      reasons.push('Veggie-friendly');
    }
  }
  if (diet.has('halal') && t.halal) {
    score += 0.05;
    reasons.push('Halal');
  }
  if (diet.has('kosher') && t.kosher) {
    score += 0.05;
    reasons.push('Kosher');
  }
  if (diet.has('glutenFree') && t.glutenFree) {
    score += 0.03;
    reasons.push('Gluten-free options');
  }

  score = Math.max(0, Math.min(1, score * m.miss));
  reasons.unshift(...m.reasons);
  return {
    score: Math.round(score * 100),
    reasons: [...new Set(reasons)].slice(0, 3),
    dietOk,
    parts: {
      cuisine: Math.round(cuisine * 100),
      price: Math.round(price * 100),
      distance: Math.round(distance * 100),
      quality: Math.round(quality * 100),
    },
  };
}

function rankForUser(user, places, { priceFilter, mood, radius } = {}) {
  const ctx = { radius, ratingPrior: ratingPrior(places) };
  return places
    .filter((p) => !priceFilter || !priceFilter.length || !p.price || priceFilter.includes(p.price))
    .map((p) => ({ place: p, ...personalScore(user, p, mood, ctx) }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Group composite index (0–100):
 *   60% average enthusiasm  — how much the table likes it overall
 *   30% least-happy diner   — nobody gets dragged somewhere they'd hate
 *   10% consensus           — rewards places everyone rates similarly
 */
function rankForTable(users, places, { priceFilter, limit = 20, mood, radius } = {}) {
  const ctx = { radius, ratingPrior: ratingPrior(places), table: true };
  const rows = places
    .filter((p) => !priceFilter || !priceFilter.length || !p.price || priceFilter.includes(p.price))
    .map((place) => {
      const diners = users.map((u) => ({ userId: u.id, name: u.name, color: u.color, ...personalScore(u, place, mood, ctx) }));
      const scores = diners.map((d) => d.score);
      const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
      const min = Math.min(...scores);
      const std = Math.sqrt(scores.reduce((a, s) => a + (s - mean) ** 2, 0) / scores.length);
      const consensus = Math.max(0, 100 - std * 2.5);
      const composite = 0.6 * mean + 0.3 * min + 0.1 * consensus;

      let headline;
      const low = diners.filter((d) => d.score < 50);
      if (!diners.every((d) => d.dietOk)) headline = `Tough for ${diners.filter((d) => !d.dietOk).map((d) => d.name).join(' & ')}'s diet`;
      else if (min >= 72) headline = 'Everyone at the table is in';
      else if (low.length === 1 && users.length > 2) headline = `Strong pick, though ${low[0].name} is lukewarm`;
      else if (std < 8) headline = 'The table agrees on this one';
      else {
        const fan = diners.reduce((a, b) => (b.score > a.score ? b : a));
        headline = min >= 62 ? `Works for everyone, and ${fan.name} will love it` : `${fan.name}'s pick, and the rest will manage`;
      }

      return {
        place,
        composite: Math.round(composite * 10) / 10,
        mean: Math.round(mean),
        min,
        consensus: Math.round(consensus),
        headline,
        diners,
      };
    })
    .sort((a, b) => b.composite - a.composite);
  return rows.slice(0, limit);
}

module.exports = { personalScore, rankForUser, rankForTable, distanceFit, qualityFit, METERS_PER_MILE };
