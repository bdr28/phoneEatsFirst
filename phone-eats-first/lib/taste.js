// Shared vocabulary: canonical cuisines, aliases, and helpers.

const CUISINES = [
  { id: 'pizza', label: 'Pizza', emoji: '🍕', aliases: ['pizza', 'pizzeria', 'slice'] },
  { id: 'italian', label: 'Italian', emoji: '🍝', aliases: ['italian', 'pasta', 'trattoria', 'osteria', 'enoteca'] },
  { id: 'japanese', label: 'Japanese', emoji: '🍣', aliases: ['japanese', 'sushi', 'ramen', 'izakaya', 'omakase', 'udon', 'soba', 'yakitori', 'katsu'] },
  { id: 'chinese', label: 'Chinese', emoji: '🥟', aliases: ['chinese', 'dim sum', 'dim_sum', 'dumpling', 'szechuan', 'sichuan', 'cantonese', 'hot pot', 'hotpot', 'noodle'] },
  { id: 'korean', label: 'Korean', emoji: '🥘', aliases: ['korean', 'kbbq', 'korean bbq', 'bibimbap', 'pocha'] },
  { id: 'thai', label: 'Thai', emoji: '🍜', aliases: ['thai'] },
  { id: 'vietnamese', label: 'Vietnamese', emoji: '🍲', aliases: ['vietnamese', 'pho', 'banh mi', 'banh_mi'] },
  { id: 'indian', label: 'Indian', emoji: '🍛', aliases: ['indian', 'curry', 'tandoor', 'biryani', 'dosa', 'pakistani', 'nepalese', 'bangladeshi'] },
  { id: 'mexican', label: 'Mexican', emoji: '🌮', aliases: ['mexican', 'taco', 'tacos', 'taqueria', 'burrito', 'tex-mex', 'tex_mex'] },
  { id: 'latin', label: 'Latin American', emoji: '🫓', aliases: ['latin', 'latin_american', 'peruvian', 'colombian', 'venezuelan', 'arepa', 'brazilian', 'argentinian', 'salvadoran', 'cuban', 'dominican'] },
  { id: 'caribbean', label: 'Caribbean', emoji: '🥥', aliases: ['caribbean', 'jamaican', 'haitian', 'trinidadian', 'jerk'] },
  { id: 'middle_eastern', label: 'Middle Eastern', emoji: '🧆', aliases: ['middle_eastern', 'middle eastern', 'lebanese', 'falafel', 'shawarma', 'kebab', 'turkish', 'persian', 'israeli', 'yemeni'] },
  { id: 'mediterranean', label: 'Mediterranean', emoji: '🫒', aliases: ['mediterranean'] },
  { id: 'greek', label: 'Greek', emoji: '🥙', aliases: ['greek', 'gyro', 'souvlaki', 'taverna'] },
  { id: 'french', label: 'French', emoji: '🥐', aliases: ['french', 'bistro', 'brasserie'] },
  { id: 'spanish', label: 'Spanish', emoji: '🥘', aliases: ['spanish', 'tapas', 'paella'] },
  { id: 'ethiopian', label: 'Ethiopian', emoji: '🫓', aliases: ['ethiopian', 'eritrean', 'african', 'west african', 'nigerian', 'senegalese'] },
  { id: 'american', label: 'American', emoji: '🥞', aliases: ['american', 'diner', 'new american', 'southern', 'soul food', 'brunch', 'breakfast', 'chicken', 'fried chicken'] },
  { id: 'burger', label: 'Burgers', emoji: '🍔', aliases: ['burger', 'burgers', 'hamburger'] },
  { id: 'bbq', label: 'BBQ', emoji: '🍖', aliases: ['bbq', 'barbecue', 'smokehouse'] },
  { id: 'seafood', label: 'Seafood', emoji: '🦪', aliases: ['seafood', 'oyster', 'fish', 'fish_and_chips', 'lobster', 'crab', 'raw bar'] },
  { id: 'steak', label: 'Steakhouse', emoji: '🥩', aliases: ['steak', 'steak_house', 'steakhouse', 'chophouse'] },
  { id: 'vegetarian', label: 'Vegetarian & Vegan', emoji: '🥗', aliases: ['vegetarian', 'vegan', 'plant-based', 'plant based', 'salad'] },
  { id: 'sandwich', label: 'Sandwiches & Deli', emoji: '🥪', aliases: ['sandwich', 'deli', 'bagel', 'sub', 'hero'] },
  { id: 'cafe', label: 'Café & Bakery', emoji: '☕', aliases: ['cafe', 'café', 'coffee', 'coffee_shop', 'bakery', 'pastry', 'patisserie', 'donut'] },
  { id: 'dessert', label: 'Dessert', emoji: '🍦', aliases: ['dessert', 'ice_cream', 'ice cream', 'gelato', 'frozen_yogurt', 'cake'] },
  { id: 'bar', label: 'Bars & Pubs', emoji: '🍸', aliases: ['bar', 'pub', 'wine bar', 'wine_bar', 'cocktail', 'brewery', 'gastropub', 'beer'] },
];

const CUISINE_BY_ID = Object.fromEntries(CUISINES.map((c) => [c.id, c]));

// Longest aliases first, so "korean bbq" wins over "bbq".
const ALIAS_LIST = CUISINES.flatMap((c) => c.aliases.map((a) => [a, c.id])).sort((a, b) => b[0].length - a[0].length);

// Cuisines that tend to run spicy (used for the spice preference).
const SPICY = new Set(['thai', 'indian', 'korean', 'mexican', 'ethiopian', 'caribbean', 'chinese', 'vietnamese']);
// Cuisines that are hard to make work for vegetarians without explicit tags.
const MEAT_HEAVY = new Set(['steak', 'bbq', 'burger', 'seafood']);

const PRICE_LABELS = {
  1: 'Hole in the wall',
  2: 'Casual sit-down',
  3: 'Nice night out',
  4: 'Fine dining',
};

function wordMatch(text, alias) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z])${escaped}($|[^a-z])`, 'i').test(text);
}

/** Map any free-text cuisine / OSM tag / Google type to canonical cuisine ids. */
function toCuisineIds(raw) {
  if (!raw) return [];
  const parts = String(raw)
    .toLowerCase()
    .replace(/_restaurant\b/g, '')
    .split(/[;,/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = new Set();
  for (const part of parts) {
    for (const [alias, id] of ALIAS_LIST) {
      if (part === alias || wordMatch(part, alias)) {
        out.add(id);
        break;
      }
    }
  }
  return [...out];
}

/** Guess cuisines from a restaurant name ("Joe's Taqueria" -> mexican). */
function guessCuisineFromName(name) {
  if (!name) return [];
  const text = name.toLowerCase();
  for (const [alias, id] of ALIAS_LIST) {
    if (alias.length >= 4 && wordMatch(text, alias)) return [id];
  }
  return [];
}

function parsePrice(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return raw >= 1 && raw <= 4 ? Math.round(raw) : null;
  const s = String(raw).trim();
  const dollars = s.match(/^\$+/);
  if (dollars) return Math.min(4, dollars[0].length);
  const n = parseInt(s, 10);
  if (n >= 1 && n <= 4) return n;
  const map = {
    PRICE_LEVEL_FREE: 1,
    PRICE_LEVEL_INEXPENSIVE: 1,
    PRICE_LEVEL_MODERATE: 2,
    PRICE_LEVEL_EXPENSIVE: 3,
    PRICE_LEVEL_VERY_EXPENSIVE: 4,
  };
  return map[s] || null;
}

module.exports = {
  CUISINES,
  CUISINE_BY_ID,
  SPICY,
  MEAT_HEAVY,
  PRICE_LABELS,
  toCuisineIds,
  guessCuisineFromName,
  parsePrice,
};
