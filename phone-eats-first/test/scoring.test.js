const test = require('node:test');
const assert = require('node:assert/strict');
const { personalScore, rankForUser, rankForTable } = require('../lib/scoring');
const { parseMood } = require('../lib/mood');
const { parseBeli, inferProfile } = require('../lib/beli');

const pasta = { id: 1, name: 'Pasta Place', cuisines: ['italian'], price: 2, rating: 4.5, ratingCount: 2500, distance: 300 };
const sushi = { id: 2, name: 'Tiny Sushi', cuisines: ['japanese'], price: 2, rating: 4.7, ratingCount: 60, distance: 500 };
const taco = { id: 3, name: 'Taco Cart', cuisines: ['mexican'], price: 1, rating: 4.3, ratingCount: 90, distance: 200 };
const places = [pasta, sushi, taco];
const user = { id: 'u', name: 'T', cuisines: { italian: 0.9 }, dislikes: ['japanese'], priceRange: [1, 3], adventure: 0.5 };

test('personal score favors loved cuisines and stays within 0-100', () => {
  const ranked = rankForUser(user, places);
  assert.equal(ranked[0].place.name, 'Pasta Place');
  for (const r of ranked) assert.ok(r.score >= 0 && r.score <= 100);
});

test('price filter removes other tiers', () => {
  const ranked = rankForUser(user, places, { priceFilter: [1] });
  assert.deepEqual(ranked.map((r) => r.place.name), ['Taco Cart']);
});

test('vegetarians are steered away from meat-heavy places', () => {
  const steak = { ...pasta, cuisines: ['steak'], tags: {} };
  const veg = { ...user, dietary: ['vegetarian'] };
  assert.ok(personalScore(veg, steak).score < personalScore(user, steak).score);
  assert.equal(personalScore(veg, steak).dietOk, false);
});

test('table index is bounded by the least-happy diner', () => {
  const fussy = { id: 'f', name: 'F', cuisines: { japanese: 1 }, dislikes: ['italian'], priceRange: [1, 3] };
  const [top] = rankForTable([user, fussy], places);
  assert.ok(top.composite >= 0 && top.composite <= 100);
  assert.equal(top.diners.length, 2);
  assert.equal(top.min, Math.min(...top.diners.map((d) => d.score)));
});

test('parseMood keeps known chips, reads cravings, cancels opposites', () => {
  assert.equal(parseMood(['bogus'], ''), null);
  assert.deepEqual(parseMood(['trendy', 'hidden', 'spicy'], '').tags, ['spicy']);
  assert.deepEqual(parseMood([], 'sushi').cuisines, ['japanese']);
  assert.deepEqual(parseMood('cheap', 'tacos or pho').cuisines.sort(), ['mexican', 'vietnamese']);
});

test('a craving beats a stored dislike and sinks other places', () => {
  const mood = parseMood([], 'sushi');
  const ranked = rankForUser(user, places, { mood });
  assert.equal(ranked[0].place.name, 'Tiny Sushi');
  assert.deepEqual(ranked[0].reasons, ['Hits the Japanese craving']);
});

test('hidden gem lifts a small well-rated spot; trendy lifts the busy one', () => {
  const score = (tags, p) => personalScore(user, p, parseMood(tags, '')).score;
  assert.ok(score(['hidden'], taco) > personalScore(user, taco).score);
  assert.ok(score(['trendy'], pasta) >= personalScore(user, pasta).score);
});

test('parseBeli reads CSV and text, inferProfile derives affinities', () => {
  const csv = parseBeli('name,score,cuisine,price\nLucali,9.4,Pizza,$$\nBad Diner,3,American,$');
  assert.equal(csv.length, 2);
  const profile = inferProfile(csv);
  assert.ok(profile.cuisines.pizza > 0.5);
  assert.ok(profile.dislikes.includes('american'));
  const text = parseBeli('1. Lucali — Pizza · $$ · 9.4');
  assert.equal(text[0].name, 'Lucali');
  assert.equal(text[0].score, 9.4);
});
