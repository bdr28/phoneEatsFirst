// Spot map for Phone Eats First.
// Uses Google Maps (Maps JavaScript API + Advanced Markers) when GOOGLE_MAPS_API_KEY is set,
// and a built-in plate-style map otherwise, so the page never has an empty hole.
//
//   const map = await createSpotMap(el, { key, mapId, center, onSelect });
//   map.setSpots([{ id, lat, lng, name, label, top, info }]);
//   map.highlight(id) / map.select(id) / map.destroy()

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let googleLoad = null;
let authFailed = false;
const authListeners = new Set();

function loadGoogleMaps(key) {
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  if (googleLoad) return googleLoad;
  googleLoad = new Promise((resolve, reject) => {
    window.__pefMapsReady = () => resolve();
    // Google calls this when the key is rejected (wrong key, API not enabled, referrer not allowed).
    window.gm_authFailure = () => {
      authFailed = true;
      authListeners.forEach((fn) => fn());
    };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__pefMapsReady`;
    s.async = true;
    s.onerror = () => {
      googleLoad = null;
      reject(new Error('Google Maps could not load. Check your connection.'));
    };
    document.head.appendChild(s);
  });
  return googleLoad;
}

function pinEl(spot) {
  const el = document.createElement('div');
  el.className = `pin${spot.top ? ' pin-top' : ''}`;
  el.innerHTML = `<span class="pin-head">${esc(spot.label)}</span><span class="pin-tail"></span>`;
  el.title = spot.name;
  return el;
}

function infoEl(spot) {
  const el = document.createElement('div');
  el.className = 'map-info';
  el.innerHTML = spot.info; // built by the caller from escaped values
  return el;
}

// ---------------- Google Maps ----------------
async function googleMap(container, { key, mapId, center, onSelect }) {
  await loadGoogleMaps(key);
  if (authFailed) throw new Error('auth');
  const { Map: GoogleMap, InfoWindow } = await google.maps.importLibrary('maps');
  const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');

  container.innerHTML = '<div class="map-canvas"></div>';
  const canvas = container.firstElementChild;
  const map = new GoogleMap(canvas, {
    center,
    zoom: 15,
    mapId: mapId || 'DEMO_MAP_ID',
    disableDefaultUI: true,
    zoomControl: true,
    fullscreenControl: true,
    gestureHandling: 'cooperative',
    clickableIcons: false,
  });
  const info = new InfoWindow({ headerDisabled: true, maxWidth: 280 });
  const markers = new Map();

  const youEl = document.createElement('div');
  youEl.className = 'you-dot';
  youEl.title = 'You are here';
  const you = new AdvancedMarkerElement({ map, position: center, content: youEl, zIndex: 1, title: 'You are here' });

  const onAuth = () => showMapError(container, 'Google rejected the Maps API key. Check that the Maps JavaScript API is enabled and localhost is an allowed referrer.');
  authListeners.add(onAuth);

  function open(id) {
    const m = markers.get(id);
    if (!m) return;
    info.setContent(infoEl(m.spot));
    info.open({ map, anchor: m.marker });
  }

  const api = {
    kind: 'google',
    setSpots(spots) {
      markers.forEach(({ marker }) => (marker.map = null));
      markers.clear();
      info.close();
      const bounds = new google.maps.LatLngBounds(center);
      spots.forEach((spot, i) => {
        const content = pinEl(spot);
        const marker = new AdvancedMarkerElement({
          map,
          position: { lat: spot.lat, lng: spot.lng },
          content,
          title: spot.name,
          zIndex: spot.top ? 1000 : 500 - i,
          gmpClickable: true,
        });
        marker.addListener('click', () => {
          api.highlight(spot.id);
          open(spot.id);
          onSelect?.(spot.id);
        });
        content.style.animationDelay = `${Math.min(i, 20) * 30}ms`;
        markers.set(spot.id, { marker, content, spot, z: marker.zIndex });
        bounds.extend({ lat: spot.lat, lng: spot.lng });
      });
      if (spots.length) map.fitBounds(bounds, 48);
      else map.setCenter(center);
    },
    highlight(id) {
      markers.forEach((m, mid) => {
        const on = mid === id;
        m.content.classList.toggle('pin-active', on);
        m.marker.zIndex = on ? 2000 : m.z;
      });
    },
    select(id) {
      const m = markers.get(id);
      if (!m) return;
      api.highlight(id);
      map.panTo(m.marker.position);
      open(id);
    },
    destroy() {
      authListeners.delete(onAuth);
      markers.forEach(({ marker }) => (marker.map = null));
      you.map = null;
      container.innerHTML = '';
    },
  };
  return api;
}

// ---------------- Built-in map (no key) ----------------
function plateMap(container, { center, onSelect, note }) {
  container.innerHTML = `
    <div class="plate-map" role="group" aria-label="Map of spots around you">
      <div class="plate-stage">
        <div class="plate-rings" aria-hidden="true"><span></span><span></span><span></span></div>
        <span class="you-dot plate-you" title="You are here"></span>
        <div class="plate-pins"></div>
      </div>
      <p class="plate-scale" aria-hidden="true"></p>
    </div>
    ${note ? `<p class="map-note">${note}</p>` : ''}`;
  const pinsBox = container.querySelector('.plate-pins');
  const scale = container.querySelector('.plate-scale');
  const byId = new Map();
  let popup = null;

  const kmPerLat = 111.32;
  const kmPerLng = 111.32 * Math.cos((center.lat * Math.PI) / 180);

  const api = {
    kind: 'built-in',
    setSpots(spots) {
      pinsBox.innerHTML = '';
      byId.clear();
      popup?.remove();
      const pts = spots.map((s) => ({ s, x: (s.lng - center.lng) * kmPerLng, y: (s.lat - center.lat) * kmPerLat }));
      const reach = Math.max(0.2, ...pts.map((p) => Math.hypot(p.x, p.y))) * 1.12;
      scale.textContent = `Outer ring ≈ ${(reach / 1.609).toFixed(1)} mi`;
      pts.forEach(({ s, x, y }, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `pin plate-pin${s.top ? ' pin-top' : ''}`;
        b.style.left = `${50 + (x / reach) * 46}%`;
        b.style.top = `${50 - (y / reach) * 46}%`;
        b.style.zIndex = s.top ? 1000 : 500 - i;
        b.style.animationDelay = `${Math.min(i, 20) * 30}ms`;
        b.innerHTML = `<span class="pin-head">${esc(s.label)}</span><span class="pin-tail"></span>`;
        b.setAttribute('aria-label', s.name);
        b.title = s.name;
        b.addEventListener('click', () => {
          api.select(s.id);
          onSelect?.(s.id);
        });
        pinsBox.appendChild(b);
        byId.set(s.id, { el: b, spot: s, z: b.style.zIndex });
      });
    },
    highlight(id) {
      byId.forEach((m, mid) => {
        m.el.classList.toggle('pin-active', mid === id);
        m.el.style.zIndex = mid === id ? 2000 : m.z;
      });
    },
    select(id) {
      const m = byId.get(id);
      if (!m) return;
      api.highlight(id);
      popup?.remove();
      popup = infoEl(m.spot);
      popup.classList.add('plate-popup');
      const left = parseFloat(m.el.style.left);
      popup.style.left = `${Math.min(78, Math.max(22, left))}%`;
      popup.style.top = m.el.style.top;
      if (parseFloat(m.el.style.top) < 38) popup.classList.add('below');
      container.querySelector('.plate-stage').appendChild(popup);
    },
    destroy() {
      container.innerHTML = '';
    },
  };
  return api;
}

function showMapError(container, message) {
  const box = container.querySelector('.map-note') || document.createElement('p');
  box.className = 'map-note map-error';
  box.textContent = message;
  container.appendChild(box);
}

export async function createSpotMap(container, opts) {
  container.classList.add('spot-map');
  if (opts.key) {
    try {
      return await googleMap(container, opts);
    } catch (err) {
      const why = err.message === 'auth'
        ? 'Google rejected the Maps API key, so this is the built-in map.'
        : `${esc(err.message)} Showing the built-in map.`;
      return plateMap(container, { ...opts, note: why });
    }
  }
  return plateMap(container, {
    ...opts,
    note: opts.hideNote ? '' : 'Set <code>GOOGLE_MAPS_API_KEY</code> to see these spots on Google Maps.',
  });
}
