# Phone Eats First

Find food spots near you that fit your taste, from hole-in-the-wall to fine dining, then "set the table" with friends and get places ranked for the whole group.

## Run it

Needs Node 18 or newer. There are no dependencies to install.

```bash
cd phone-eats-first
npm start            # or: node server.js
```

Then open http://localhost:3000.

| Command | What it does |
| --- | --- |
| `npm start` | Live restaurant data from OpenStreetMap (free, no key) |
| `GOOGLE_PLACES_API_KEY=your_key npm start` | Uses Google Places for real price levels and ratings |
| `GOOGLE_MAPS_API_KEY=your_key npm start` | Shows the spots on Google Maps |
| `npm run demo` | Offline demo neighborhood, no network needed |
| `PORT=4000 npm start` | Different port |
| `npm run reset` | Wipe all accounts and profiles. The four demo friends come back on the next start |
| `COOKIE_SECURE=1` | Always mark the session cookie `Secure`. By default it's set automatically on HTTPS, or behind a proxy that sends `X-Forwarded-Proto: https` |
| `TRUST_PROXY=1` | Use `X-Forwarded-For` for rate limiting. Only set this behind a proxy you control |

If live data can't be reached, the app falls back to the demo neighborhood and tells you so.

You can also put these variables in a `.env` file. Copy `.env.example` to `.env` and fill it in. `.env` is gitignored.

## Google Maps setup

1. In Google Cloud Console, enable the **Maps JavaScript API** for your project. Billing must be on, though Google's monthly free usage covers local development.
2. Create an API key and restrict it. Under *Application restrictions*, pick **Websites** and add `http://localhost:3000/*` plus your real domain later. Under *API restrictions*, allow only Maps JavaScript API.
3. Optional: create a **Map ID** (Map Management, JavaScript, Vector) and set `GOOGLE_MAPS_MAP_ID`. Without one, the app uses Google's `DEMO_MAP_ID`, which is fine while developing.
4. Put the key in `.env` as `GOOGLE_MAPS_API_KEY` and restart the server.

The Maps key is sent to the browser, which is how the Maps JavaScript API works, so the referrer restriction is what protects it. Keep `GOOGLE_PLACES_API_KEY` as a separate server-only key.

Without a Maps key, or if Google rejects or can't load it, the app shows a built-in map: pins placed around you on rings, with a note saying why.

## How it works

**Accounts.** People sign up with a first name, email and password. Each account owns one taste profile. You can seat anyone with a profile at your table, but you can only edit your own. Four demo friends (Maya, Dev, Luca, Rosa) are seeded without accounts so you can try Set the Table right away. Profiles made before accounts existed stay seatable the same way.

- Passwords are hashed with scrypt and a per-account salt. Sign-in uses the same response and timing for unknown emails as for wrong passwords.
- Sessions use a random token in an `HttpOnly`, `SameSite=Lax` cookie, valid for 30 days. Only the token's SHA-256 hash is stored.
- Every write must be sent as JSON from the same origin, which blocks cross-site form attacks.
- Sign-in, sign-up and account deletion are rate-limited per network: 10 attempts per 15 minutes, kept in memory.
- **My taste → Delete account** removes the account, its profile, its Beli list and its sessions after you confirm your password. The App Store requires in-app deletion.
- There is no password reset yet, because that needs an email provider.

**Learning your taste**
- *Beli import*: Beli has no public API, so you paste your list or drop in a CSV, JSON or text file. Plain text works one place per line, in formats like `Lucali — Pizza · Carroll Gardens · $$ · 9.4`. CSVs just need a `name` column. `score`, `cuisine`, `price` and `city` are picked up if present. Ratings become cuisine affinities, low scores become skips, and your highly rated spots get a boost (or a penalty if you rated them low) when they show up nearby.
- *Taste quiz*: 8 questions covering cuisines you love and skip, price tiers ($ hole in the wall to $$$$ fine dining), spice, how adventurous you order, dietary needs, the kind of room you like, and how far you'll travel.

**Discover.** Uses your browser location (or a searched address) and scores every spot nearby from 0 to 100. The score is 47% cuisine fit, 20% price fit, 15% distance and 10% crowd rating, plus bonuses for spice, room, Beli history and dietary fit. Meat-heavy spots without veggie tags are scaled down for vegetarians.

**Today's mood.** Discover and Set the Table have an "In the mood for…" panel. Tap quick chips (Trendy, Hidden gem, Cheap eats, Treat myself, Quick bite, Comfort food, Light & fresh, Spicy, Open late, Outdoor seating) and/or type a craving like "sushi" or "tacos or pho". The mood is applied on top of the stored taste profile for that search only and is never saved. A craving overrides a stored dislike and sinks places that don't match it. Trendy and Hidden gem use review volume and rating, so they only work with Google Places data (OpenStreetMap has no review counts). Opposite chips (Trendy + Hidden gem, Cheap + Treat, Comfort + Light) cancel out. At Set the Table the one mood applies to every diner.

**Map.** Discover shows your matches on a map beside the list, with each pin labeled by its match score. Hovering a row highlights its pin. **Map** on a row opens that pin, and tapping a pin highlights its row. Set the Table maps the ranked spots with numbered pins, and the top pick is the large orange one.

**Set the table.** Seat two or more people and hit Serve. Each place gets a table index:

```
index = 0.6 × average match + 0.3 × least-happy diner + 0.1 × agreement
```

The least-happy term keeps the group from being dragged somewhere one person would hate.

## Files

```
server.js          HTTP server + JSON API (no framework)
lib/taste.js       Cuisine vocabulary and price parsing
lib/beli.js        Beli list parser and taste inference
lib/places.js      Google Places / OpenStreetMap / demo data
lib/scoring.js     Personal score and group table index
lib/mood.js        Today's-mood chips and score adjustments
lib/auth.js        Password hashing, sessions, cookies, rate limiting
lib/db.js          JSON file store (data/db.json): profiles, accounts, sessions
public/            Frontend: index.html, styles.css, app.js
public/maps.js     Google Maps view, with a built-in fallback map
```

## API

| Method | Path | Body or query |
| --- | --- | --- |
| GET | `/api/meta` | Public |
| POST | `/api/auth/signup` | `{ name, email, password }`, sets the session cookie |
| POST | `/api/auth/login` | `{ email, password }`, sets the session cookie |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | 401 when signed out |
| DELETE | `/api/auth/account` | `{ password }` |
| GET | `/api/users` | Profiles you can seat |
| GET / PUT | `/api/users/:id` | PUT only works on your own profile |
| POST | `/api/users/:id/beli` | `{ text, preview? }`, your own profile only |
| GET | `/api/discover` | `lat, lng, radius (mi), price=1,2, mood=trendy,cheap, craving=sushi`, scored for the signed-in user |
| POST | `/api/table` | `{ userIds, lat, lng, radius, price, mood?: { tags, craving } }` |
| GET | `/api/geocode` | `q` |

## Notes

- Browsers allow geolocation on `localhost`. To use it from a phone on your network, you'll need HTTPS (for example, a tunnel like ngrok), or search for your location instead.
- OpenStreetMap rarely lists prices, so price tiers there are estimated from the type of place and cuisine. Google Places gives real ones.
- Everything is stored in `data/db.json`, which is fine for a prototype on one server. Move to SQLite or Postgres before real launch.
- All `/api` routes except `/api/meta` and `/api/auth/*` need a signed-in user.
