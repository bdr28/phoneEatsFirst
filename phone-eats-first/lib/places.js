// Finding food spots near a location.
// Source order:
//   1. Google Places API (New) if GOOGLE_PLACES_API_KEY is set — real price levels + ratings
//   2. OpenStreetMap via Overpass — free, no key; price is estimated
//   3. A generated demo neighborhood, so the app still works offline

const { toCuisineIds, guessCuisineFromName, parsePrice, CUISINES } = require('./taste');

const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function fetchJson(url, options = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Google Places (New) ----------

/**
 * Google returns at most 20 places per search, so one search over the whole radius only ever sees the
 * 20 most famous spots. Instead, cover the radius with 7 smaller circles (a center plus a ring of 6)
 * and take the top 20 of each: every part of the radius contributes candidates.
 * Ring at 0.7R with sub-radius 0.55R leaves no gaps inside R.
 */
function searchCircles(lat, lng, radius) {
  const sub = radius * 0.55;
  const ring = radius * 0.7;
  const circles = [{ lat, lng, radius: sub }];
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    circles.push({
      lat: lat + (ring * Math.cos(angle)) / 111320,
      lng: lng + (ring * Math.sin(angle)) / (111320 * Math.cos((lat * Math.PI) / 180)),
      radius: sub,
    });
  }
  return circles;
}

async function fromGoogle(lat, lng, radius) {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return null;
  const fieldMask = [
    'places.id',
    'places.displayName',
    'places.priceLevel',
    'places.rating',
    'places.userRatingCount',
    'places.types',
    'places.primaryType',
    'places.location',
    'places.formattedAddress',
    'places.googleMapsUri',
  ].join(',');
  // No DISTANCE-ranked search: it filled a third of the pool with whatever sat on the nearest block.
  // 8 calls per uncached search (7 restaurant tiles + 1 cafe/bar), cached for CACHE_MS.
  const searches = [
    ...searchCircles(lat, lng, radius).map((c) => ({ types: ['restaurant'], ...c })),
    { types: ['cafe', 'bakery', 'bar'], lat, lng, radius },
  ];
  const results = await Promise.allSettled(
    searches.map((s) =>
      fetchJson('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fieldMask },
        body: JSON.stringify({
          includedTypes: s.types,
          rankPreference: 'POPULARITY',
          maxResultCount: 20,
          locationRestriction: { circle: { center: { latitude: s.lat, longitude: s.lng }, radius: Math.min(s.radius, 50000) } },
        }),
      })
    )
  );
  const seen = new Map();
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const p of r.value.places || []) {
      if (seen.has(p.id)) continue;
      const name = p.displayName?.text;
      if (!name) continue;
      let cuisines = toCuisineIds([p.primaryType, ...(p.types || [])].filter(Boolean).join(','));
      if (!cuisines.length) cuisines = guessCuisineFromName(name);
      const types = p.types || [];
      seen.set(p.id, {
        id: `g:${p.id}`,
        name,
        lat: p.location.latitude,
        lng: p.location.longitude,
        cuisines,
        price: parsePrice(p.priceLevel) || (types.includes('fine_dining_restaurant') ? 4 : null),
        priceEstimated: !p.priceLevel,
        rating: p.rating || null,
        ratingCount: p.userRatingCount || 0,
        address: p.formattedAddress || '',
        tags: {
          vegetarian: types.includes('vegetarian_restaurant') || types.includes('vegan_restaurant'),
          vegan: types.includes('vegan_restaurant'),
        },
        mapsUrl: p.googleMapsUri,
      });
    }
  }
  if (!seen.size) {
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return [...seen.values()];
}

// ---------- OpenStreetMap / Overpass ----------
function estimateOsmPrice(tags, cuisines) {
  const explicit = parsePrice(tags['price:range'] || tags.price_range);
  if (explicit) return explicit;
  const a = tags.amenity;
  if (['fast_food', 'food_court', 'ice_cream'].includes(a)) return 1;
  if (a === 'cafe') return 1;
  if (a === 'bar' || a === 'pub') return 2;
  if (cuisines.includes('steak') || /fine.?dining|omakase|tasting/i.test(tags.cuisine || '')) return 4;
  if (cuisines.some((c) => ['french', 'seafood', 'japanese'].includes(c))) return 3;
  if (cuisines.some((c) => ['pizza', 'sandwich', 'mexican', 'burger', 'dessert', 'cafe'].includes(c))) return 1;
  return 2;
}

async function fromOverpass(lat, lng, radius) {
  const r = Math.min(Math.round(radius), 8000);
  const query = `[out:json][timeout:20];
(
  nwr["amenity"~"^(restaurant|fast_food|cafe|bar|pub|food_court|ice_cream)$"]["name"](around:${r},${lat},${lng});
);
out center tags 300;`;
  const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  let lastErr;
  for (const url of endpoints) {
    try {
      const data = await fetchJson(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'PhoneEatsFirst/1.0 (localhost)' },
          body: 'data=' + encodeURIComponent(query),
        },
        20000
      );
      return (data.elements || [])
        .map((el) => {
          const t = el.tags || {};
          const pLat = el.lat ?? el.center?.lat;
          const pLng = el.lon ?? el.center?.lon;
          if (pLat == null || !t.name) return null;
          let cuisines = toCuisineIds(t.cuisine);
          if (!cuisines.length) cuisines = guessCuisineFromName(t.name);
          if (!cuisines.length && t.amenity === 'cafe') cuisines = ['cafe'];
          if (!cuisines.length && (t.amenity === 'bar' || t.amenity === 'pub')) cuisines = ['bar'];
          if (!cuisines.length && t.amenity === 'ice_cream') cuisines = ['dessert'];
          const addr = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
          return {
            id: `osm:${el.type}/${el.id}`,
            name: t.name,
            lat: pLat,
            lng: pLng,
            cuisines,
            price: estimateOsmPrice(t, cuisines),
            priceEstimated: !(t['price:range'] || t.price_range),
            rating: null,
            ratingCount: 0,
            address: addr,
            tags: {
              vegetarian: ['yes', 'only'].includes(t['diet:vegetarian']) || ['yes', 'only'].includes(t['diet:vegan']),
              vegan: ['yes', 'only'].includes(t['diet:vegan']),
              halal: ['yes', 'only'].includes(t['diet:halal']),
              kosher: ['yes', 'only'].includes(t['diet:kosher']),
              glutenFree: ['yes', 'only'].includes(t['diet:gluten_free']),
              outdoor: t.outdoor_seating === 'yes',
              lateNight: /24\/7|0[0-3]:\d\d|2[3-4]:\d\d/.test(t.opening_hours || ''),
            },
            mapsUrl: null,
          };
        })
        .filter(Boolean);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Overpass unavailable');
}

// ---------- Demo neighborhood ----------
const DEMO_SPOTS = [
  ['Ember & Ash Smokehouse', 'bbq', 2], ['Nonna Pia Trattoria', 'italian', 3], ['Slice Theory', 'pizza', 1],
  ['Tsuki Omakase Counter', 'japanese', 4], ['Ramen Lantern', 'japanese', 2], ['Golden Steam Dumpling House', 'chinese', 1],
  ['Mapo Social', 'chinese', 2], ['Seoul Pocha 24', 'korean', 2], ['Baekjeong Table', 'korean', 3],
  ['Lemongrass Alley', 'thai', 2], ['Pho Corner Stool', 'vietnamese', 1], ['Saffron Thali House', 'indian', 2],
  ['Dosa Window', 'indian', 1], ['Taqueria Los Ocho', 'mexican', 1], ['Mezcalería Azul', 'mexican', 3],
  ['Arepa Lady Cart', 'latin', 1], ['Ceviche Club', 'latin', 3], ['Irie Jerk Kitchen', 'caribbean', 1],
  ['Cedar & Za\'atar', 'middle_eastern', 2], ['Falafel Express', 'middle_eastern', 1], ['Blue Olive Taverna', 'greek', 2],
  ['Maison Rouge Bistro', 'french', 3], ['Le Grand Comptoir', 'french', 4], ['Tapas & Tinto', 'spanish', 3],
  ['Addis Injera House', 'ethiopian', 2], ['Corner Booth Diner', 'american', 1], ['Hearth (New American)', 'american', 4],
  ['Double Smash Burgers', 'burger', 1], ['Half Shell Oyster Bar', 'seafood', 3], ['Iron Range Steakhouse', 'steak', 4],
  ['Green Fork Kitchen', 'vegetarian', 2], ['Pickle Barrel Deli', 'sandwich', 1], ['Crumb Bakery', 'cafe', 1],
  ['Orange Peel Gelato', 'dessert', 1], ['The Copper Still', 'bar', 2], ['Szechuan Fire Pot', 'chinese', 2],
  ['Kebab King Grill', 'middle_eastern', 1], ['Sushi Nori Bar', 'japanese', 3], ['Pasta Fresca Lab', 'italian', 2],
  ['Midnight Tacos', 'mexican', 1], ['Bánh Mì Brothers', 'vietnamese', 1], ['Bangkok Night Market', 'thai', 1],
  ['Coal Oven Pizzeria', 'pizza', 2], ['Garden Mezze', 'mediterranean', 2], ['Lobster Shack', 'seafood', 2],
  ['Chef\'s Table No. 9', 'american', 4], ['Wild Leaf Vegan', 'vegetarian', 2], ['Fried Chicken Social', 'american', 1],
];

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fromDemo(lat, lng, radius) {
  const rand = seededRandom(Math.round(lat * 1000) * 31 + Math.round(lng * 1000));
  return DEMO_SPOTS.map(([name, cuisine, price], i) => {
    const dist = radius * Math.sqrt(rand()) * 0.95;
    const angle = rand() * Math.PI * 2;
    const dLat = (dist * Math.cos(angle)) / 111320;
    const dLng = (dist * Math.sin(angle)) / (111320 * Math.cos((lat * Math.PI) / 180));
    return {
      id: `demo:${i}`,
      name,
      lat: lat + dLat,
      lng: lng + dLng,
      cuisines: [cuisine],
      price,
      priceEstimated: false,
      rating: +(3.8 + rand() * 1.1).toFixed(1),
      ratingCount: Math.round(40 + rand() * 900),
      address: '',
      tags: {
        vegetarian: cuisine === 'vegetarian' || ['indian', 'ethiopian', 'middle_eastern'].includes(cuisine),
        vegan: cuisine === 'vegetarian',
        halal: ['middle_eastern'].includes(cuisine) && rand() > 0.4,
        kosher: name.includes('Deli') && rand() > 0.5,
        glutenFree: rand() > 0.7,
        outdoor: rand() > 0.6,
        lateNight: /Midnight|24|Pocha|Diner|Slice/.test(name),
      },
      mapsUrl: null,
      demo: true,
    };
  });
}

/** Returns { source, places, note } where each place has a distance in meters. */
async function findNearby(lat, lng, radius = 2400) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)},${Math.round(radius / 200)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let source = 'demo';
  let places = null;
  let note = null;

  if (process.env.PEF_DEMO !== '1') {
    try {
      places = await fromGoogle(lat, lng, radius);
      if (places && places.length) source = 'google';
    } catch (err) {
      note = `Google Places failed (${err.message}); trying OpenStreetMap.`;
      places = null;
    }
    if (!places || !places.length) {
      try {
        places = await fromOverpass(lat, lng, radius);
        if (places.length) source = 'openstreetmap';
      } catch (err) {
        note = `Live map data unavailable (${err.message}). Showing a demo neighborhood.`;
        places = null;
      }
    }
  }
  if (!places || !places.length) {
    places = fromDemo(lat, lng, radius);
    source = 'demo';
    note = note || (process.env.PEF_DEMO === '1' ? 'Demo mode is on.' : 'No live results here. Showing a demo neighborhood.');
  }

  const origin = { lat, lng };
  for (const p of places) p.distance = Math.round(haversineMeters(origin, p));
  places = places.filter((p) => p.distance <= radius * 1.05);

  const value = { source, places, note };
  // Don't cache a fallback caused by a network blip; retry live data next time.
  if (source !== 'demo' || process.env.PEF_DEMO === '1') cache.set(key, { at: Date.now(), value });
  return value;
}

async function geocode(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
  const data = await fetchJson(url, { headers: { 'User-Agent': 'PhoneEatsFirst/1.0 (localhost)' } }, 8000);
  if (!data.length) return null;
  return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), label: data[0].display_name };
}

module.exports = { findNearby, geocode, haversineMeters, searchCircles, CUISINES };
