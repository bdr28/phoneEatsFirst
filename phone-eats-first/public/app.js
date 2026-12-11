// Phone Eats First — client
import { createSpotMap } from './maps.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
const avatar = (u, cls = '') => `<span class="avatar ${cls}" style="--c:${esc(u.color)}" aria-hidden="true">${initial(u.name)}</span>`;
const miles = (m) => { const mi = m / 1609.34; return mi < 0.1 ? 'Around the corner' : `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`; };

// ---------- API ----------
// Every write is sent as JSON; the server rejects anything else (part of its CSRF protection).
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/${path}`, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('auth/')) {
    // The session ended (expired, signed out elsewhere, or account deleted).
    signedOut();
    toast('Sign in to keep going');
    go('welcome');
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

// ---------- State ----------
const state = {
  meta: null,
  users: [],
  account: null, // { id, email } while signed in
  meId: null, // the signed-in account's taste profile id
  get me() { return this.users.find((u) => u.id === this.meId) || null; },
  get location() { try { return JSON.parse(localStorage.getItem('pef.loc')); } catch { return null; } },
  set location(v) { localStorage.setItem('pef.loc', JSON.stringify(v)); },
  radius: parseFloat(localStorage.getItem('pef.radius')) || 1.5,
  prices: [],
  mood: { tags: [], craving: '' }, // today's mood: per visit, never saved
  seated: new Set(),
  map: null, // the spot map on the current view
};

async function refreshUsers() {
  if (!state.account) return;
  state.users = await api('users');
  const me = state.me;
  const a = $('#me-avatar');
  if (me) { a.textContent = me.name.charAt(0).toUpperCase(); a.style.setProperty('--c', me.color); }
}

async function signedIn({ account, user }) {
  state.account = account;
  state.meId = user.id;
  await refreshUsers();
}

function signedOut() {
  state.account = null;
  state.meId = null;
  state.users = [];
  state.seated.clear();
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}

function countUp(el, to, { duration = 900, decimals = 0 } = {}) {
  if (reduceMotion) { el.textContent = to.toFixed(decimals); return; }
  const start = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = (to * eased).toFixed(decimals);
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Fill score plates and bars after they're in the DOM, so the CSS transition plays.
function animateFills(root = app) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.score-plate[data-v]', root).forEach((el) => el.style.setProperty('--v', el.dataset.v));
    $$('.bar-fill[data-w]', root).forEach((el) => (el.style.width = `${el.dataset.w}%`));
  }));
}

// ---------- Router ----------
const routes = { welcome, start, quiz, beli, discover, table, me };

async function render() {
  const name = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'discover');
  let view = routes[name] ? name : 'discover';
  if (!state.me && view !== 'welcome') view = 'welcome';
  if (state.me && view === 'welcome') view = 'discover';
  if (state.me && !state.me.source && !['start', 'quiz', 'beli', 'welcome'].includes(view)) view = 'start';

  state.map?.destroy();
  state.map = null;
  $('#topbar').hidden = view === 'welcome';
  $$('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === view));
  app.innerHTML = '';
  app.className = '';
  void app.offsetWidth;
  app.classList.add('view-enter');
  await routes[view]();
  app.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
const go = (view) => { if (location.hash === `#/${view}`) render(); else location.hash = `#/${view}`; };
addEventListener('hashchange', render);

// ---------- Welcome ----------
function welcome() {
  app.innerHTML = `
    <section class="welcome">
      <div class="stack" style="--gap:1.5rem">
        <h1><span class="line"><span>Let the phone</span></span><span class="line"><span>eat first.</span></span><span class="line"><span>Then you do.</span></span></h1>
        <p class="lede">Find spots near you that fit your taste, from hole-in-the-wall to fine dining, then rank them for your whole table.</p>
        <form class="auth-card stack" id="auth-form" novalidate style="--gap:.85rem">
          <div class="seg auth-tabs" role="tablist" aria-label="Account">
            <button type="button" role="tab" data-mode="signup" aria-pressed="true" aria-selected="true">Create account</button>
            <button type="button" role="tab" data-mode="login" aria-pressed="false" aria-selected="false">Sign in</button>
          </div>
          <div class="field" data-only="signup">
            <label for="auth-name">First name</label>
            <input class="input" id="auth-name" name="name" autocomplete="given-name" maxlength="40" />
          </div>
          <div class="field">
            <label for="auth-email">Email</label>
            <input class="input" id="auth-email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" />
          </div>
          <div class="field">
            <label for="auth-password">Password</label>
            <input class="input" id="auth-password" name="password" type="password" autocomplete="new-password" />
            <small class="muted" data-only="signup">At least 8 characters.</small>
          </div>
          <p class="form-error" id="auth-error" role="alert" hidden></p>
          <button class="btn btn-primary btn-lg" type="submit" id="auth-submit">Create account</button>
        </form>
      </div>
      <div class="hero-plate" id="hero" aria-hidden="true">
        <div class="table-bg"></div>
        <div class="plate"></div>
        <div class="phone"></div>
        <div class="flash"></div>
      </div>
    </section>`;

  // The bite: right after the shutter flashes, the plate loses a bite and crumbs fly.
  const hero = $('#hero');
  const bite = () => {
    hero.classList.add('bitten');
    for (let i = 0; i < 7; i++) {
      const c = document.createElement('span');
      c.className = 'crumb';
      c.style.left = `${86 + Math.random() * 6}%`;
      c.style.top = `${12 + Math.random() * 8}%`;
      c.style.setProperty('--dx', `${20 + Math.random() * 60}px`);
      c.style.setProperty('--dy', `${-50 + Math.random() * 40}px`);
      c.style.animationDelay = `${Math.random() * 80}ms`;
      hero.appendChild(c);
    }
  };
  reduceMotion ? hero.classList.add('bitten') : setTimeout(bite, 1560);

  const form = $('#auth-form');
  const err = $('#auth-error');
  const submit = $('#auth-submit');
  let mode = 'signup';
  const setMode = (m) => {
    mode = m;
    $$('[data-mode]', form).forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.mode === m);
      b.setAttribute('aria-selected', b.dataset.mode === m);
    });
    $$('[data-only="signup"]', form).forEach((el) => (el.hidden = m !== 'signup'));
    $('#auth-password').autocomplete = m === 'signup' ? 'new-password' : 'current-password';
    submit.textContent = m === 'signup' ? 'Create account' : 'Sign in';
    err.hidden = true;
  };
  $$('[data-mode]', form).forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const body = { email: String(fd.get('email') || '').trim(), password: String(fd.get('password') || '') };
    if (mode === 'signup') body.name = String(fd.get('name') || '').trim();
    err.hidden = true;
    submit.disabled = true;
    try {
      const data = await api(`auth/${mode}`, { method: 'POST', body });
      await signedIn(data);
      go(mode === 'signup' || !state.me?.source ? 'start' : 'discover');
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      if (ex.status === 409) setTimeout(() => { setMode('login'); err.textContent = ex.message; err.hidden = false; }, 0);
      if (!reduceMotion) form.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 260 });
    } finally {
      submit.disabled = false;
    }
  });
}

// ---------- Start: Beli or quiz ----------
function start() {
  const me = state.me;
  app.innerHTML = `
    <section class="narrow stack" style="--gap:1.5rem">
      <div class="me-head">${avatar(me, 'avatar-lg')}<div><h2>Hi ${esc(me.name)}. How should we learn your taste?</h2></div></div>
      <div class="paths">
        <button class="path featured" data-go="beli">
          <span class="big-emoji">📋</span>
          <h3>Import my Beli list</h3>
          <p class="muted">Paste or upload your list. Your ratings tell us what you love and what you'd skip.</p>
        </button>
        <button class="path" data-go="quiz">
          <span class="big-emoji">🍽️</span>
          <h3>Answer 8 quick questions</h3>
          <p class="muted">No list yet? Tell us what you crave, your budget and how adventurous you are.</p>
        </button>
      </div>
      <p class="muted small">You can do both. Importing after the quiz adds your ratings on top.</p>
    </section>`;
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
}

// ---------- Quiz ----------
const VIBES = [
  { id: 'hole', glyph: '🪑', title: 'Counter seats and cash only', sub: 'The no-frills spot locals guard' },
  { id: 'lively', glyph: '🎶', title: 'Loud and lively', sub: 'Shared plates, music up' },
  { id: 'cozy', glyph: '🕯️', title: 'Quiet and cozy', sub: 'You can hear each other talk' },
  { id: 'date', glyph: '🥂', title: 'Date night', sub: 'Worth dressing up for' },
  { id: 'outdoor', glyph: '🌤️', title: 'Outdoor seating', sub: 'Sidewalk tables, backyard gardens' },
  { id: 'lateNight', glyph: '🌙', title: 'Late night', sub: 'Still serving after 11' },
];
const PRICE_OPTS = [
  { v: 1, glyph: '🥡', title: 'Hole in the wall', sub: 'Under $15 a person' },
  { v: 2, glyph: '🍜', title: 'Casual sit-down', sub: '$15–35' },
  { v: 3, glyph: '🍷', title: 'Nice night out', sub: '$35–75' },
  { v: 4, glyph: '🦪', title: 'Fine dining', sub: '$75 and up' },
];
const HEAT = ['No spice, please', 'A little warmth', 'Medium is fine', 'Make it hot', 'Bring the hottest thing'];
const ADVENTURE = [
  { v: 0.2, glyph: '🔁', title: 'Get my usual', sub: 'I know what I like' },
  { v: 0.55, glyph: '🎲', title: 'Try one new thing', sub: 'Usual plus a wildcard' },
  { v: 0.9, glyph: '🧭', title: "Order the thing I can't pronounce", sub: 'Surprise me' },
];
const DIETS = [
  { id: 'vegetarian', label: 'Vegetarian', emoji: '🥕' },
  { id: 'vegan', label: 'Vegan', emoji: '🌱' },
  { id: 'halal', label: 'Halal', emoji: '☪️' },
  { id: 'kosher', label: 'Kosher', emoji: '✡️' },
  { id: 'glutenFree', label: 'Gluten-free', emoji: '🌾' },
];
const DISTANCES = [
  { v: 0.5, glyph: '🚶', title: 'Half a mile', sub: 'A short walk' },
  { v: 1, glyph: '👟', title: 'About a mile', sub: '15–20 minutes on foot' },
  { v: 2, glyph: '🚲', title: 'Two miles', sub: 'A bike ride or quick train' },
  { v: 5, glyph: '🚇', title: 'Five miles or more', sub: "I'll cross town for it" },
];

function quiz() {
  const me = state.me;
  const loved = Object.entries(me.cuisines || {}).filter(([, v]) => v >= 0.7).map(([k]) => k);
  const a = {
    loves: new Set(loved),
    dislikes: new Set(me.dislikes || []),
    prices: new Set(me.source ? range(me.priceRange[0], me.priceRange[1]) : [1, 2]),
    spice: me.spice ?? 3,
    adventure: me.adventure ?? 0.55,
    dietary: new Set(me.dietary || []),
    vibes: new Set(me.vibes || []),
    maxDistance: me.maxDistance ?? 2,
  };
  const cuisines = state.meta.cuisines;

  const steps = [
    {
      title: 'What do you love eating?', sub: 'Pick as many as you like.',
      ok: () => a.loves.size > 0,
      html: () => `<div class="chips">${cuisines.map((c) => `<button class="chip" data-set="loves" data-v="${c.id}" aria-pressed="${a.loves.has(c.id)}">${c.emoji} ${esc(c.label)}</button>`).join('')}</div>`,
    },
    {
      title: "Anything you'd rather skip?", sub: 'Optional. We will push these down your list.',
      ok: () => true,
      html: () => `<div class="chips">${cuisines.map((c) => `<button class="chip skip" data-set="dislikes" data-v="${c.id}" aria-pressed="${a.dislikes.has(c.id)}" ${a.loves.has(c.id) ? 'disabled' : ''}>${c.emoji} ${esc(c.label)}</button>`).join('')}</div>`,
    },
    {
      title: 'Where do you like to eat?', sub: "Pick every kind of place you'd happily go.",
      ok: () => a.prices.size > 0,
      html: () => `<div class="options">${PRICE_OPTS.map((p) => `<button class="option" data-set="prices" data-v="${p.v}" aria-pressed="${a.prices.has(p.v)}"><span class="glyph">${p.glyph}</span><span><strong>${p.title}</strong><span class="muted small">${p.sub}</span></span><span class="dollars">${'$'.repeat(p.v)}</span></button>`).join('')}</div>`,
    },
    {
      title: 'How much heat can you handle?', sub: '',
      ok: () => true,
      html: () => `<div class="heat" role="radiogroup" aria-label="Spice level">${HEAT.map((h, i) => `<button role="radio" aria-checked="${a.spice === i + 1}" aria-label="${h}" data-heat="${i + 1}" class="${i + 1 <= a.spice ? 'on' : ''}">🌶️</button>`).join('')}</div><p class="heat-label" id="heat-label">${HEAT[a.spice - 1]}</p>`,
    },
    {
      title: 'When you order, you…', sub: '',
      ok: () => true,
      html: () => `<div class="options">${ADVENTURE.map((o) => `<button class="option" data-one="adventure" data-v="${o.v}" aria-pressed="${a.adventure === o.v}"><span class="glyph">${o.glyph}</span><span><strong>${o.title}</strong><span class="muted small">${o.sub}</span></span></button>`).join('')}</div>`,
    },
    {
      title: 'Any dietary needs?', sub: 'Skip this if none apply.',
      ok: () => true,
      html: () => `<div class="chips">${DIETS.map((d) => `<button class="chip" data-set="dietary" data-v="${d.id}" aria-pressed="${a.dietary.has(d.id)}">${d.emoji} ${d.label}</button>`).join('')}</div>`,
    },
    {
      title: "What's your kind of room?", sub: 'Pick any that sound good.',
      ok: () => true,
      html: () => `<div class="options two">${VIBES.map((v) => `<button class="option" data-set="vibes" data-v="${v.id}" aria-pressed="${a.vibes.has(v.id)}"><span class="glyph">${v.glyph}</span><span><strong>${v.title}</strong><span class="muted small">${v.sub}</span></span></button>`).join('')}</div>`,
    },
    {
      title: 'How far will you go for a great meal?', sub: '',
      ok: () => true,
      html: () => `<div class="options">${DISTANCES.map((d) => `<button class="option" data-one="maxDistance" data-v="${d.v}" aria-pressed="${a.maxDistance === d.v}"><span class="glyph">${d.glyph}</span><span><strong>${d.title}</strong><span class="muted small">${d.sub}</span></span></button>`).join('')}</div>`,
    },
  ];

  let i = 0;
  app.innerHTML = `
    <section class="narrow">
      <div class="quiz-head">
        <div class="progress-plate" id="prog" data-label="1/${steps.length}"></div>
        <p class="muted">Building ${esc(me.name)}'s taste profile</p>
      </div>
      <div class="quiz-step" id="step"></div>
      <div class="quiz-nav">
        <button class="btn btn-quiet" id="back">Back</button>
        <button class="btn btn-primary btn-lg" id="next">Next</button>
      </div>
    </section>`;

  const stepEl = $('#step');
  const next = $('#next');
  const back = $('#back');

  function paint(dir = 1) {
    const s = steps[i];
    stepEl.innerHTML = `<h2>${s.title}</h2>${s.sub ? `<p class="muted" style="margin-top:.5rem">${s.sub}</p>` : ''}${s.html()}`;
    stepEl.classList.remove('out', 'in', 'back');
    void stepEl.offsetWidth;
    stepEl.classList.add('in');
    if (dir < 0) stepEl.classList.add('back');
    const prog = $('#prog');
    prog.style.setProperty('--p', ((i + 1) / steps.length) * 100);
    prog.dataset.label = `${i + 1}/${steps.length}`;
    back.style.visibility = i === 0 ? 'hidden' : 'visible';
    next.textContent = i === steps.length - 1 ? 'Save my taste' : 'Next';
    next.disabled = !s.ok();
    bind();
  }

  function bind() {
    $$('[data-set]', stepEl).forEach((b) => b.addEventListener('click', () => {
      const set = a[b.dataset.set];
      const v = isNaN(b.dataset.v) ? b.dataset.v : Number(b.dataset.v);
      set.has(v) ? set.delete(v) : set.add(v);
      if (b.dataset.set === 'loves') a.dislikes.delete(v);
      b.setAttribute('aria-pressed', set.has(v));
      next.disabled = !steps[i].ok();
    }));
    $$('[data-one]', stepEl).forEach((b) => b.addEventListener('click', () => {
      a[b.dataset.one] = Number(b.dataset.v);
      $$('[data-one]', stepEl).forEach((x) => x.setAttribute('aria-pressed', x === b));
    }));
    $$('[data-heat]', stepEl).forEach((b) => b.addEventListener('click', () => {
      a.spice = Number(b.dataset.heat);
      $$('[data-heat]', stepEl).forEach((x) => {
        const on = Number(x.dataset.heat) <= a.spice;
        x.classList.toggle('on', on);
        x.setAttribute('aria-checked', Number(x.dataset.heat) === a.spice);
        if (Number(x.dataset.heat) === a.spice && !reduceMotion) x.animate([{ transform: 'scale(1.25) rotate(-8deg)' }, { transform: 'scale(1.06)' }], { duration: 350, easing: 'cubic-bezier(.34,1.56,.64,1)' });
      });
      $('#heat-label').textContent = HEAT[a.spice - 1];
    }));
  }

  async function move(dir) {
    if (dir > 0 && i === steps.length - 1) return save();
    stepEl.classList.add('out');
    await new Promise((r) => setTimeout(r, reduceMotion ? 0 : 200));
    i = Math.max(0, Math.min(steps.length - 1, i + dir));
    paint(dir);
  }

  async function save() {
    next.disabled = true;
    const cuisinesMap = {};
    for (const c of a.loves) cuisinesMap[c] = 1;
    // Keep any Beli-learned affinities for cuisines not picked here.
    for (const [k, v] of Object.entries(me.cuisines || {})) if (!(k in cuisinesMap) && !a.dislikes.has(k) && v < 0.7) cuisinesMap[k] = v;
    const ps = [...a.prices].sort();
    await api(`users/${me.id}`, {
      method: 'PUT',
      body: {
        cuisines: cuisinesMap,
        dislikes: [...a.dislikes],
        priceRange: [ps[0], ps[ps.length - 1]],
        spice: a.spice,
        adventure: a.adventure,
        dietary: [...a.dietary],
        vibes: [...a.vibes],
        maxDistance: a.maxDistance,
        source: me.beliCount ? 'both' : 'quiz',
      },
    });
    await refreshUsers();
    toast('Taste profile saved');
    go('discover');
  }

  next.addEventListener('click', () => move(1));
  back.addEventListener('click', () => move(-1));
  paint();
}
function range(a, b) { const r = []; for (let x = a; x <= b; x++) r.push(x); return r; }

// ---------- Beli import ----------
function beli() {
  const me = state.me;
  app.innerHTML = `
    <section class="narrow stack" style="--gap:1.25rem">
      <h2>Bring your Beli list</h2>
      <p class="muted">Beli doesn't offer a public API, so copy your list out of the app (or an export file) and drop it here. One place per line works. Name first, then cuisine, neighborhood, price and your score in any order.</p>
      <div class="drop" id="drop">
        <p><strong>Drop a CSV, JSON or text file</strong></p>
        <p class="muted small">or <label style="color:var(--rind);cursor:pointer;text-decoration:underline">choose a file<input type="file" id="file" accept=".csv,.json,.txt,.tsv,text/*,application/json" hidden></label></p>
      </div>
      <textarea class="input" id="beli-text" aria-label="Paste your Beli list" placeholder="1. Lucali — Pizza · Carroll Gardens · $$ · 9.4
2. Via Carota | Italian | West Village | $$$ | 9.1
3. Xi'an Famous Foods - Chinese - 7.8
4. Superiority Burger 8.6"></textarea>
      <div class="row spread">
        <span class="count-pill" id="count">0 <small>places found</small></span>
        <div class="row">
          <button class="btn btn-quiet" id="skip">${me.source ? 'Cancel' : 'Take the quiz instead'}</button>
          <button class="btn btn-primary" id="import" disabled>Import list</button>
        </div>
      </div>
      <div class="preview-bar" id="preview"></div>
    </section>`;

  const ta = $('#beli-text');
  let timer;
  const preview = async () => {
    const text = ta.value.trim();
    if (!text) { $('#count').innerHTML = '0 <small>places found</small>'; $('#preview').innerHTML = ''; $('#import').disabled = true; return; }
    try {
      const r = await api(`users/${me.id}/beli`, { method: 'POST', body: { text, preview: true } });
      $('#count').innerHTML = `${r.entries.length} <small>place${r.entries.length === 1 ? '' : 's'} found</small>`;
      const top = Object.entries(r.profile.cuisines).sort((x, y) => y[1] - x[1]).slice(0, 8);
      const byId = Object.fromEntries(state.meta.cuisines.map((c) => [c.id, c]));
      $('#preview').innerHTML = top.map(([id]) => `<span class="mini-chip">${byId[id].emoji} ${esc(byId[id].label)}</span>`).join('');
      $('#import').disabled = false;
      $('#import').textContent = `Import ${r.entries.length} place${r.entries.length === 1 ? '' : 's'}`;
    } catch {
      $('#count').innerHTML = '0 <small>places found</small>';
      $('#preview').innerHTML = '';
      $('#import').disabled = true;
    }
  };
  ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(preview, 300); });

  const readFile = (f) => f && f.text().then((t) => { ta.value = t; preview(); });
  $('#file').addEventListener('change', (e) => readFile(e.target.files[0]));
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => readFile(e.dataTransfer.files[0]));

  $('#skip').addEventListener('click', () => go(me.source ? 'me' : 'quiz'));
  $('#import').addEventListener('click', async () => {
    $('#import').disabled = true;
    try {
      const r = await api(`users/${me.id}/beli`, { method: 'POST', body: { text: ta.value } });
      await refreshUsers();
      toast(`Imported ${r.entries} places from Beli`);
      go('me');
    } catch (err) {
      toast(err.message);
      $('#import').disabled = false;
    }
  });
}

// ---------- Location ----------
function locationSheet() {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-backdrop';
    wrap.innerHTML = `
      <div class="sheet stack" role="dialog" aria-modal="true" aria-labelledby="loc-title" style="--gap:1rem">
        <h2 id="loc-title">Where are you eating?</h2>
        <p class="muted">We use your location only to find spots nearby. It stays in this browser.</p>
        <button class="btn btn-primary btn-lg" id="geo" style="width:100%">Use my current location</button>
        <form class="inline-form" id="geo-search">
          <input class="input" name="q" placeholder="Or type a neighborhood or address" aria-label="Neighborhood or address" />
          <button class="btn btn-ghost" type="submit">Search</button>
        </form>
        <p class="small muted" id="geo-msg"></p>
        <div class="row spread">
          <button class="btn btn-quiet" id="demo-city">Use Union Square, NYC</button>
          <button class="btn btn-quiet" id="close">Cancel</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const done = (loc) => { if (loc) state.location = loc; wrap.remove(); resolve(loc); };
    const msg = (t) => ($('#geo-msg', wrap).textContent = t);

    $('#geo', wrap).addEventListener('click', () => {
      if (!navigator.geolocation) return msg('This browser cannot share location. Search for a place instead.');
      msg('Finding you…');
      navigator.geolocation.getCurrentPosition(
        (p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, label: 'Your current location' }),
        (err) => msg(err.code === 1 ? 'Location access is blocked. Allow it in your browser, or search for a place.' : 'Could not get your location. Search for a place instead.'),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 }
      );
    });
    $('#geo-search', wrap).addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = new FormData(e.target).get('q').trim();
      if (!q) return;
      msg('Searching…');
      try {
        const r = await api(`geocode?q=${encodeURIComponent(q)}`);
        done({ lat: r.lat, lng: r.lng, label: r.label.split(',').slice(0, 2).join(',') });
      } catch (err) { msg(err.message); }
    });
    $('#demo-city', wrap).addEventListener('click', () => done({ lat: 40.7359, lng: -73.9911, label: 'Union Square, NYC' }));
    $('#close', wrap).addEventListener('click', () => done(null));
    wrap.addEventListener('click', (e) => { if (e.target === wrap) done(null); });
    $('#geo', wrap).focus();
  });
}

function toolbarHtml() {
  const loc = state.location;
  return `
    <div class="toolbar">
      <button class="loc-pill" id="loc"><span class="dot"></span><span>${loc ? esc(loc.label) : 'Set your location'}</span></button>
      <select class="select-sm" id="radius" aria-label="Search radius">
        ${[0.5, 1, 1.5, 3, 5].map((r) => `<option value="${r}" ${state.radius === r ? 'selected' : ''}>Within ${r} mi</option>`).join('')}
      </select>
      <div class="seg" role="group" aria-label="Price">
        ${[1, 2, 3, 4].map((p) => `<button data-price="${p}" aria-pressed="${state.prices.includes(p)}" title="${esc(state.meta.prices[p])}">${'$'.repeat(p)}</button>`).join('')}
      </div>
    </div>`;
}
function bindToolbar(onChange) {
  $('#loc').addEventListener('click', async () => { if (await locationSheet()) onChange(); });
  $('#radius').addEventListener('change', (e) => { state.radius = parseFloat(e.target.value); localStorage.setItem('pef.radius', state.radius); onChange(); });
  $$('[data-price]').forEach((b) => b.addEventListener('click', () => {
    const p = Number(b.dataset.price);
    state.prices = state.prices.includes(p) ? state.prices.filter((x) => x !== p) : [...state.prices, p];
    b.setAttribute('aria-pressed', state.prices.includes(p));
    onChange();
  }));
}

function moodHtml() {
  const m = state.mood;
  return `
    <div class="mood" role="group" aria-label="What are you in the mood for today?">
      <div class="mood-head"><strong>In the mood for…</strong>${m.tags.length || m.craving ? '<button class="link-btn" id="mood-clear" type="button">Clear</button>' : ''}</div>
      <div class="chips mood-chips">
        ${state.meta.moods.map((x) => `<button class="chip" type="button" data-mood="${esc(x.id)}" aria-pressed="${m.tags.includes(x.id)}">${x.emoji} ${esc(x.label)}</button>`).join('')}
      </div>
      <input class="mood-input" id="craving" type="text" maxlength="80" placeholder="Craving something? Sushi, tacos, ramen…" value="${esc(m.craving)}" aria-label="What are you craving?">
    </div>`;
}
function bindMood(onChange) {
  $$('[data-mood]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.mood;
    state.mood.tags = state.mood.tags.includes(id) ? state.mood.tags.filter((x) => x !== id) : [...state.mood.tags, id];
    onChange();
  }));
  const input = $('#craving');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.mood.craving = input.value.trim(); onChange(); } });
  input.addEventListener('change', () => { state.mood.craving = input.value.trim(); onChange(); });
  $('#mood-clear')?.addEventListener('click', () => { state.mood = { tags: [], craving: '' }; onChange(); });
}

function priceHtml(p) {
  if (!p.price) return '<span class="price">$?</span>';
  return `<span class="price" title="${p.priceEstimated ? 'Estimated price' : ''}">${'$'.repeat(p.price)}<span class="off">${'$'.repeat(4 - p.price)}</span></span>`;
}
function cuisineLabel(p) {
  const byId = Object.fromEntries(state.meta.cuisines.map((c) => [c.id, c]));
  const c = (p.cuisines || []).map((id) => byId[id]).filter(Boolean);
  return c.length ? c.slice(0, 2).map((x) => `${x.emoji} ${esc(x.label)}`).join(', ') : '🍽️ Restaurant';
}
function mapsLink(p, cls = 'go') {
  if (p.demo) return '';
  const q = p.address ? `${p.name}, ${p.address}` : `${p.lat},${p.lng}`;
  const href = p.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  return `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">Directions</a>`;
}
function sourceNote(r) {
  const parts = [];
  if (r.note) parts.push(esc(r.note));
  else if (r.source === 'openstreetmap') parts.push(`Found ${r.count} spots on OpenStreetMap. Prices there are estimates; add a Google Places key for exact price levels and ratings.`);
  else if (r.source === 'google') parts.push(`Found ${r.count} spots with Google Places.`);
  return parts.length ? `<p class="notice">${parts.join(' ')}</p>` : '';
}

// ---------- Map ----------
function spotInfo(place, scoreLine) {
  return `<h4>${esc(place.name)}</h4>
    <p class="map-info-meta">${cuisineLabel(place)}, ${place.price ? '$'.repeat(place.price) : 'price unknown'}, ${miles(place.distance)}</p>
    <p class="map-info-score">${esc(scoreLine)}</p>
    ${place.address ? `<p class="map-info-meta">${esc(place.address)}</p>` : ''}
    ${mapsLink(place, 'map-info-link')}`;
}

async function mountMap(el, spots, onSelect) {
  state.map?.destroy();
  mapSelected = null;
  const { key, mapId } = state.meta.maps || {};
  const map = await createSpotMap(el, { key, mapId, center: { lat: state.location.lat, lng: state.location.lng }, onSelect });
  if (!el.isConnected) { map.destroy(); return null; } // user navigated away while it loaded
  map.setSpots(spots);
  state.map = map;
  return map;
}

// Wire a list row and its pin together: hover/focus highlights, the Map button opens the pin.
function linkRowsToMap(root, rowSel) {
  $$(rowSel, root).forEach((row) => {
    const id = row.dataset.id;
    // Ignore hover while a pin click is scrolling the list, or rows sliding under the pointer steal the highlight.
    const hover = (on) => { if (performance.now() > mapHoverLock) state.map?.highlight(on ? id : mapSelected); };
    row.addEventListener('mouseenter', () => hover(true));
    row.addEventListener('mouseleave', () => hover(false));
    row.addEventListener('focusin', () => state.map?.highlight(id));
    $('.map-btn', row)?.addEventListener('click', () => {
      mapSelected = id;
      state.map?.select(id);
      const mapEl = $('.spot-map', app);
      if (mapEl && mapEl.getBoundingClientRect().top < 0) mapEl.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    });
  });
}

let mapSelected = null;
let mapHoverLock = 0;

function flashRow(root, rowSel, id) {
  mapSelected = id;
  mapHoverLock = performance.now() + 900;
  const row = $$(rowSel, root).find((r) => r.dataset.id === id);
  if (!row) return;
  if (row.hidden) $('#more')?.click();
  $$(rowSel, root).forEach((r) => r.classList.toggle('row-active', r === row));
  row.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
}

// ---------- Discover ----------
async function discover() {
  const me = state.me;
  app.innerHTML = `
    <section class="wrap">
      <h2>Picked for ${esc(me.name)}</h2>
      ${toolbarHtml()}
      ${moodHtml()}
      <div class="discover-layout">
        <div id="results"></div>
        <aside class="map-col" id="map-col" hidden><div id="spot-map" aria-label="Map of your matches"></div></aside>
      </div>
    </section>`;
  bindToolbar(() => discover());
  bindMood(() => discover());

  const box = $('#results');
  if (!state.location) {
    box.innerHTML = `<div class="empty"><div class="big-emoji">📍</div><h3>Set your location to see spots nearby</h3><p class="muted" style="margin:.5rem 0 1.25rem">We match places around you to your taste.</p><button class="btn btn-primary" id="set-loc">Set location</button></div>`;
    $('#set-loc').addEventListener('click', async () => { if (await locationSheet()) discover(); });
    return;
  }
  box.innerHTML = '<div class="skeleton"></div>'.repeat(5);
  const { lat, lng } = state.location;
  try {
    const r = await api(`discover?lat=${lat}&lng=${lng}&radius=${state.radius}&price=${state.prices.join(',')}&mood=${state.mood.tags.join(',')}&craving=${encodeURIComponent(state.mood.craving)}`);
    if (!r.results.length) {
      box.innerHTML = `<div class="empty"><div class="big-emoji">🍽️</div><h3>Nothing matches yet</h3><p class="muted">Widen the radius or clear the price filter.</p></div>`;
      return;
    }
    box.innerHTML = `${sourceNote(r)}<ul class="results" style="margin-top:1rem">${r.results.map((x, i) => `
      <li class="spot" style="--i:${Math.min(i, 14)}" data-id="${esc(x.place.id)}">
        <div class="score-plate" data-v="${x.score}" aria-label="${x.score}% match"><b>${x.score}</b></div>
        <div>
          <h3>${esc(x.place.name)}</h3>
          <div class="meta"><span>${cuisineLabel(x.place)}</span>${priceHtml(x.place)}<span>${miles(x.place.distance)}</span>${x.place.rating ? `<span>★ ${x.place.rating}</span>` : ''}</div>
          ${x.reasons.length ? `<div class="reasons">${x.reasons.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
        <div class="spot-actions"><button class="map-btn" type="button">Map</button>${mapsLink(x.place)}</div>
      </li>`).join('')}</ul>`;
    animateFills(box);
    linkRowsToMap(box, '.spot');
    $('#map-col').hidden = false;
    await mountMap(
      $('#spot-map'),
      r.results.map((x) => ({ id: x.place.id, lat: x.place.lat, lng: x.place.lng, name: x.place.name, label: x.score, info: spotInfo(x.place, `${x.score}% match for ${me.name}`) })),
      (id) => flashRow(box, '.spot', id)
    );
  } catch (err) {
    box.innerHTML = `<div class="empty"><div class="big-emoji">⚠️</div><h3>${esc(err.message)}</h3><button class="btn btn-ghost" id="retry" style="margin-top:1rem">Try again</button></div>`;
    $('#retry').addEventListener('click', discover);
  }
}

// ---------- Set the table ----------
async function table() {
  await refreshUsers();
  if (!state.seated.size && state.me) state.seated.add(state.me.id);
  for (const id of [...state.seated]) if (!state.users.find((u) => u.id === id)) state.seated.delete(id);

  app.innerHTML = `
    <section class="wrap">
      <h2>Set the table</h2>
      <p class="muted" style="margin-top:.5rem;max-width:56ch">Seat the people you're eating with. We'll rank spots nearby by how well they work for the whole group.</p>
      ${toolbarHtml()}
      ${moodHtml()}
      <div class="table-layout">
        <div>
          <h3>Who's coming?</h3>
          <ul class="guest-list">${state.users.map((u) => `
            <li><button class="guest" data-id="${esc(u.id)}" aria-pressed="${state.seated.has(u.id)}">
              ${avatar(u)}
              <span class="who"><strong>${esc(u.name)}${u.id === state.meId ? ' (you)' : ''}</strong><small>${esc(tasteLine(u))}</small></span>
              <span class="seat-tick" aria-hidden="true">✓</span>
            </button></li>`).join('')}
          </ul>
          <p class="small muted" style="margin-top:1rem">Friends show up here once they create an account on this server.</p>
        </div>
        <div>
          <div class="table-stage">
            <div class="round-table" id="round">
              <div class="lazy-susan" id="susan"></div>
            </div>
          </div>
          <div id="table-results"></div>
        </div>
      </div>
    </section>`;

  bindToolbar(() => { if ($('#table-results').children.length) serve(); });
  bindMood(() => { if ($('#table-results').children.length) serve(); else table(); });
  $$('.guest').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    state.seated.has(id) ? state.seated.delete(id) : state.seated.add(id);
    b.setAttribute('aria-pressed', state.seated.has(id));
    layoutSeats(id);
    $('#table-results').innerHTML = '';
  }));
  layoutSeats();
}

function tasteLine(u) {
  const byId = Object.fromEntries(state.meta.cuisines.map((c) => [c.id, c]));
  const top = Object.entries(u.cuisines || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => byId[k]?.label).filter(Boolean);
  const price = u.priceRange ? `${'$'.repeat(u.priceRange[0])}–${'$'.repeat(u.priceRange[1])}` : '';
  return [top.join(', '), price].filter(Boolean).join(', ') || 'No taste profile yet';
}

function layoutSeats(changedId) {
  const round = $('#round');
  const seated = state.users.filter((u) => state.seated.has(u.id));
  const existing = new Map($$('.seat', round).map((el) => [el.dataset.id, el]));

  // Remove diners who left
  for (const [id, el] of existing) {
    if (!state.seated.has(id)) {
      existing.delete(id);
      if (reduceMotion) el.remove();
      else el.querySelector('.dish').animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.2)', opacity: 0 }], { duration: 260, easing: 'ease-in' }).onfinish = () => el.remove();
    }
  }

  const n = seated.length;
  seated.forEach((u, i) => {
    const angle = -90 + (360 / Math.max(n, 1)) * i;
    let el = existing.get(u.id);
    const isNew = !el;
    if (isNew) {
      el = document.createElement('div');
      el.className = 'seat';
      el.dataset.id = u.id;
      el.innerHTML = `<div class="dish"><span class="fork"></span><span class="knife"></span>${avatar(u)}</div><span class="name-tag">${esc(u.name)}</span>`;
      el.style.transform = `rotate(${angle}deg) translate(150%) rotate(${-angle}deg)`;
      round.appendChild(el);
    }
    el.style.transform = `rotate(${angle}deg) translate(150%) rotate(${-angle}deg)`;
    if (isNew && !reduceMotion) {
      el.querySelector('.dish').animate(
        [{ transform: 'translateY(-60px) scale(1.4)', opacity: 0 }, { transform: 'translateY(4px) scale(0.96)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }],
        { duration: 550, easing: 'cubic-bezier(.2,.9,.25,1)', delay: changedId ? 0 : i * 90, fill: 'backwards' }
      );
    }
  });

  if (n >= 2) {
    if (!$('.serve-btn', round)) {
      $('.table-hint', round)?.remove();
      const btn = document.createElement('button');
      btn.className = 'btn btn-lg serve-btn';
      btn.textContent = `Serve ${n}`;
      round.appendChild(btn);
      btn.addEventListener('click', serve);
      if (!reduceMotion) btn.animate([{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    } else $('.serve-btn', round).textContent = `Serve ${n}`;
  } else {
    $('.serve-btn', round)?.remove();
    if (!$('.table-hint', round)) {
      const hint = document.createElement('p');
      hint.className = 'table-hint';
      hint.textContent = n === 0 ? 'Seat at least two people' : 'Seat one more person';
      round.appendChild(hint);
    } else $('.table-hint', round).textContent = n === 0 ? 'Seat at least two people' : 'Seat one more person';
  }
}

async function serve() {
  if (!state.location) { if (!(await locationSheet())) return; app.querySelector('#loc span:last-child').textContent = state.location.label; }
  const round = $('#round');
  const out = $('#table-results');
  const btn = $('.serve-btn', round);
  if (btn) btn.disabled = true;
  round.classList.remove('spinning');
  void round.offsetWidth;
  round.classList.add('spinning');
  out.innerHTML = '<div class="skeleton"></div>'.repeat(4);

  const started = performance.now();
  try {
    const r = await api('table', {
      method: 'POST',
      body: { userIds: [...state.seated], lat: state.location.lat, lng: state.location.lng, radius: state.radius, price: state.prices, mood: state.mood },
    });
    const wait = reduceMotion ? 0 : Math.max(0, 900 - (performance.now() - started));
    await new Promise((res) => setTimeout(res, wait));
    if (!r.results.length) {
      out.innerHTML = `<div class="empty"><div class="big-emoji">🍽️</div><h3>No spots match this table</h3><p class="muted">Widen the radius or clear the price filter.</p></div>`;
      return;
    }
    const [top, ...rest] = r.results;
    const bars = (diners) => `<div class="bars">${diners.map((d) => `
        <div class="bar" title="${esc(d.name)}: ${d.reasons.map(esc).join(', ')}">${avatar(d)}<div class="bar-track"><div class="bar-fill" style="--c:${esc(d.color)}" data-w="${d.score}"></div></div><span class="num">${d.score}</span></div>`).join('')}</div>`;

    out.innerHTML = `
      ${sourceNote(r)}
      <article class="top-pick" style="margin-top:1rem" data-id="${esc(top.place.id)}">
        <div class="index"><span id="top-ci">0</span><small>Table index</small></div>
        <div>
          <h2>${esc(top.place.name)}</h2>
          <div class="meta"><span>${cuisineLabel(top.place)}</span><span>${top.place.price ? '$'.repeat(top.place.price) : ''}</span><span>${miles(top.place.distance)}</span>${top.place.rating ? `<span>★ ${top.place.rating}</span>` : ''}</div>
          <p class="headline">${esc(top.headline)}</p>
          ${bars(top.diners)}
          <div style="margin-top:.75rem">${mapsLink(top.place)}</div>
        </div>
      </article>
      <div class="table-map" id="table-map" aria-label="Map of the table's ranked spots"></div>
      <ol class="ranked">${rest.map((x, i) => `
        <li style="--i:${Math.min(i, 9)}" ${i >= 9 ? 'hidden' : ''} data-id="${esc(x.place.id)}">
          <div>
            <h3>${esc(x.place.name)}</h3>
            <div class="meta small muted" style="display:flex;gap:.25rem .9rem;flex-wrap:wrap;margin-top:.2rem"><span>${cuisineLabel(x.place)}</span>${priceHtml(x.place)}<span>${miles(x.place.distance)}</span></div>
            <p class="headline">${esc(x.headline)}</p>
            <div class="diner-scores">${x.diners.map((d) => `<span title="${esc(d.name)}: ${d.reasons.map(esc).join(', ')}">${avatar(d, 'avatar-xs')}${d.score}</span>`).join('')}</div>
          </div>
          <div class="ci">${x.composite.toFixed(1)}<small>index</small><div class="spot-actions"><button class="map-btn" type="button">Map</button>${mapsLink(x.place, 'go small')}</div></div>
        </li>`).join('')}
      </ol>
      ${rest.length > 9 ? `<button class="btn btn-ghost" id="more" style="margin-top:1rem">Show ${rest.length - 9} more</button>` : ''}
      <p class="formula">The table index blends 60% of the group's average match, 30% of the least-happy diner's match, so nobody gets dragged somewhere they'd hate, and 10% for how closely everyone agrees.</p>`;
    $('#more')?.addEventListener('click', (e) => {
      $$('.ranked > li[hidden]', out).forEach((li, k) => { li.hidden = false; li.style.setProperty('--i', k); li.style.animationDelay = `${k * 50}ms`; });
      e.target.remove();
    });
    countUp($('#top-ci'), top.composite, { decimals: 1, duration: 1100 });
    animateFills(out);
    if (!reduceMotion) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
    linkRowsToMap(out, '.ranked > li');
    await mountMap(
      $('#table-map'),
      r.results.map((x, i) => ({
        id: x.place.id, lat: x.place.lat, lng: x.place.lng, name: x.place.name, label: i + 1, top: i === 0,
        info: spotInfo(x.place, `#${i + 1} for the table, index ${x.composite.toFixed(1)}`),
      })),
      (id) => (id === top.place.id ? out.querySelector('.top-pick').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' }) : flashRow(out, '.ranked > li', id))
    );
  } catch (err) {
    out.innerHTML = `<p class="notice">${esc(err.message)}</p>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- My taste ----------
async function me() {
  const user = await api(`users/${state.meId}`);
  const byId = Object.fromEntries(state.meta.cuisines.map((c) => [c.id, c]));
  const top = Object.entries(user.cuisines || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const [lo, hi] = user.priceRange || [1, 3];
  const vibes = VIBES.filter((v) => (user.vibes || []).includes(v.id));
  const diets = DIETS.filter((d) => (user.dietary || []).includes(d.id));
  const adv = ADVENTURE.reduce((a, b) => (Math.abs(b.v - user.adventure) < Math.abs(a.v - user.adventure) ? b : a));
  app.innerHTML = `
    <section class="wrap">
      <div class="me-head">${avatar(user, 'avatar-lg')}<div><h2>${esc(user.name)}'s taste</h2><p class="muted">${user.source === 'beli' ? 'Learned from a Beli list' : user.source === 'both' ? 'From the quiz and a Beli list' : 'From the taste quiz'}</p></div></div>
      <div class="taste-grid">
        <div class="panel">
          <h3>Loves</h3>
          ${top.length ? top.map(([id, v]) => `<div class="taste-bar"><span>${byId[id]?.emoji || '🍽️'}</span><span class="label">${esc(byId[id]?.label || id)}</span><div class="bar-track"><div class="bar-fill" data-w="${Math.round(v * 100)}"></div></div></div>`).join('') : '<p class="muted">Nothing yet</p>'}
        </div>
        <div class="panel stack">
          <h3>Budget</h3>
          <div class="price-scale">${[1, 2, 3, 4].map((p) => `<span class="${p >= lo && p <= hi ? 'in' : ''}">${'$'.repeat(p)}</span>`).join('')}</div>
          <p class="small muted">${esc(state.meta.prices[lo])} to ${esc(state.meta.prices[hi]).toLowerCase()}</p>
          <h3 style="margin-top:1.25rem">Heat</h3>
          <p>${'🌶️'.repeat(user.spice || 1)} <span class="muted small">${HEAT[(user.spice || 1) - 1]}</span></p>
          <h3 style="margin-top:1.25rem">Ordering style</h3>
          <p>${adv.glyph} ${adv.title}</p>
        </div>
        <div class="panel stack">
          <h3>Skips</h3>
          <p>${(user.dislikes || []).length ? user.dislikes.map((d) => `${byId[d]?.emoji || ''} ${esc(byId[d]?.label || d)}`).join(', ') : '<span class="muted">Nothing</span>'}</p>
          <h3 style="margin-top:1.25rem">Dietary needs</h3>
          <p>${diets.length ? diets.map((d) => `${d.emoji} ${d.label}`).join(', ') : '<span class="muted">None</span>'}</p>
          <h3 style="margin-top:1.25rem">Rooms</h3>
          <p>${vibes.length ? vibes.map((v) => `${v.glyph} ${v.title}`).join(', ') : '<span class="muted">Anywhere</span>'}</p>
          <h3 style="margin-top:1.25rem">Travels up to</h3>
          <p>${user.maxDistance} mi</p>
        </div>
        <div class="panel stack">
          <h3>Beli list</h3>
          <p>${user.beli?.length ? `${user.beli.length} places imported` : '<span class="muted">Not imported yet</span>'}</p>
          ${user.beli?.length ? `<p class="small muted">${user.beli.slice(0, 5).map((b) => esc(b.name) + (b.score != null ? ` (${b.score})` : '')).join(', ')}${user.beli.length > 5 ? ', and more' : ''}</p>` : ''}
        </div>
      </div>
      <div class="row" style="margin-top:2rem">
        <button class="btn btn-primary" id="retake">Retake the quiz</button>
        <button class="btn btn-ghost" id="reimport">${user.beli?.length ? 'Replace Beli list' : 'Import Beli list'}</button>
        <button class="btn btn-quiet" id="signout">Sign out</button>
      </div>
      <div class="panel account-panel">
        <h3>Account</h3>
        <p class="muted">Signed in as ${esc(state.account.email)}</p>
        <button class="btn btn-quiet danger" id="delete" aria-expanded="false" aria-controls="delete-form">Delete account</button>
        <form class="stack delete-form" id="delete-form" hidden novalidate style="--gap:.6rem">
          <p>This permanently deletes your account, your taste profile and your Beli list. You'll be removed from everyone's tables. This can't be undone.</p>
          <div class="field">
            <label for="delete-password">Enter your password to confirm</label>
            <input class="input" id="delete-password" type="password" autocomplete="current-password" />
          </div>
          <p class="form-error" id="delete-error" role="alert" hidden></p>
          <div class="row">
            <button class="btn btn-danger" type="submit">Delete my account</button>
            <button class="btn btn-quiet" type="button" id="delete-cancel">Cancel</button>
          </div>
        </form>
      </div>
    </section>`;
  animateFills();
  $('#retake').addEventListener('click', () => go('quiz'));
  $('#reimport').addEventListener('click', () => go('beli'));
  $('#signout').addEventListener('click', async () => {
    await api('auth/logout', { method: 'POST' }).catch(() => {});
    signedOut();
    toast('Signed out');
    go('welcome');
  });

  const delForm = $('#delete-form');
  const toggleDelete = (open) => {
    delForm.hidden = !open;
    $('#delete').hidden = open;
    $('#delete').setAttribute('aria-expanded', open);
    if (open) $('#delete-password').focus();
  };
  $('#delete').addEventListener('click', () => toggleDelete(true));
  $('#delete-cancel').addEventListener('click', () => toggleDelete(false));
  delForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#delete-error');
    err.hidden = true;
    try {
      await api('auth/account', { method: 'DELETE', body: { password: $('#delete-password').value } });
      signedOut();
      toast('Account deleted');
      go('welcome');
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}

// ---------- Boot ----------
(async function boot() {
  try {
    state.meta = await api('meta');
    localStorage.removeItem('pef.me'); // old "who's eating" picker, replaced by accounts
    try {
      await signedIn(await api('auth/me'));
    } catch (err) {
      if (err.status !== 401) throw err; // 401 just means nobody is signed in yet
    }
  } catch (err) {
    app.innerHTML = `<div class="empty"><h3>Can't reach the Phone Eats First server</h3><p class="muted">${esc(err.message)}. Start it with <code>node server.js</code>.</p></div>`;
    return;
  }
  render();
})();
