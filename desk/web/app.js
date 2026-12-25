// Sextant — a live map of the Urbit network. Talks to the %sextant agent's JSON API.
//
// One continuous chart. Ships are placed by who sponsors them *now*:
//   the 256 galaxies sit on one Archimedean spiral;
//   each galaxy owns a disc, and the stars it currently sponsors sit on a
//   spiral inside that disc, joined to it by spokes;
//   each star owns a smaller disc holding the planets it currently sponsors.
// Zooming reveals each level. Galaxies and stars come from /api/tree at load;
// a star's planets load from /api/residents only once you zoom in close.
const API = '/apps/sextant/api';
const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const RENDER_CAP = 600;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let me = null;
let myChain = new Set();

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function get(path) {
  if (path === '/tree') return getTree();
  if (path === '/peers') { // in pages, so the ship never stops for long
    const all = [];
    for (let i = 0; ; i++) { const ps = await get('/peers/' + i); if (!ps.length) return all; all.push(...ps); }
  }
  const r = await fetch(API + path, { credentials: 'include' });
  if (r.status === 403) { location.href = '/~/login?redirect=' + encodeURIComponent(location.pathname + location.hash); throw new Error('login'); }
  if (!r.ok) throw new Error(r.status + ' ' + path);
  return r.json();
}
// the chart, with what we know now (p: ship -> [status, pals]) laid over it.
// just after installing, the ship is still drawing it: wait, and say so
async function getTree() {
  for (;;) {
    const r = await fetch(API + '/tree', { credentials: 'include' });
    if (r.status === 503) {
      const j = await r.json().catch(() => ({}));
      if (!T) overlay(`charting the network, ${Math.round((j.charted || 0) / 2.56)}%…`);
      await new Promise((ok) => setTimeout(ok, 1500));
      continue;
    }
    if (r.status === 403) { location.href = '/~/login?redirect=' + encodeURIComponent(location.pathname + location.hash); throw new Error('login'); }
    if (!r.ok) throw new Error(r.status + ' /tree');
    const raw = await r.json();
    for (const x of raw.g) { const v = raw.p[x[0]]; if (v) { x[1] = v[0]; x[3] = v[1]; } }
    for (const x of raw.s) { const v = raw.p[x[0]]; if (v) { x[3] = v[0]; x[5] = v[1]; } }
    return raw;
  }
}
const cache = new Map();
async function cget(path, ttl = 60000) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await get(path);
  cache.set(path, { t: Date.now(), v });
  return v;
}

function ago(ms) {
  if (!ms) return '—';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return Math.round(s) + 's ago';
  if (s < 5400) return Math.round(s / 60) + 'm ago';
  if (s < 129600) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}
const dot = (st) => `<i class="dot ${st || 'none'}" title="${esc(st || 'never contacted')}"></i>`;
const statusText = (st) => ({ live: 'online', dead: 'offline', unborn: 'pending', stale: 'not heard from lately', null: 'never contacted' }[st] ?? 'never contacted');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- classes

function cls(s) {
  if (s.status === 'live') return 'live';
  if (s.status === 'dead') return 'dead';
  if (s.status === 'unborn') return 'unborn';
  if (s.status === 'stale') return 'stale';
  if (s.life === 0) return 'cold';
  return 'keyed';
}
const isPal = (s) => !!(s.target || s.leech);
// what the colours mean, in the layers panel
const CLASSES = [
  ['live', 'Online'], ['dead', 'Offline'], ['stale', 'Not heard lately'], ['unborn', 'Pending'], ['keyed', 'Not checked yet'],
];
const FOCI = [[null, 'All'], ['live', 'Online'], ['pal', 'Pals'], ['peer', 'Peers']];
const SIZE = { cold: 0.6, keyed: 0.7, stale: 0.9, unborn: 0.9, dead: 0.75, live: 1 };

let P = {};
// the stylesheet's colours as plain rgba(), whatever they were written as
const inkpot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function readPalette() {
  const probe = document.createElement('i'); probe.style.display = 'none'; document.body.append(probe);
  const v = (k) => {
    probe.style.color = `var(--${k})`;
    inkpot.clearRect(0, 0, 1, 1); inkpot.fillStyle = getComputedStyle(probe).color; inkpot.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = inkpot.getImageData(0, 0, 1, 1).data; return `rgba(${r},${g},${b},${+(a / 255).toFixed(3)})`;
  };
  P = {
    bg: v('sky'), ring: v('sky-line'), slot: v('sky-line'), dust: v('faint'),
    keyed: v('off'), cold: v('faint'), live: v('ok'), dead: v('off'), bad: v('bad'),
    unborn: v('violet'), stale: v('stale'), accent: v('acc'), ink: v('text'), muted: v('dim'),
  };
  probe.remove();
}

// ---------------------------------------------------------------- vantage
//
// In a Vantage window we wear its colours and corners, move when it asks, and
// open apps in windows of their own. Anywhere else none of this does anything.
const VAN = { can: [] };
const tell = (m) => { if (parent !== window) parent.postMessage(m, location.origin); };
addEventListener('message', (e) => {
  if (parent === window || e.source !== parent || e.origin !== location.origin || !e.data || !e.data.vantage) return;
  const m = e.data, root = document.documentElement;
  if (m.vantage === 'app') VAN.can = m.can || [];
  else if (m.vantage === 'go' && typeof m.path === 'string') { const [at, h] = m.path.split('#'); wantInfo = asksInfo(at); goTo('#' + (h || '/')); }
  else if (m.vantage === 'theme' && m.vars) {
    root.classList.toggle('light', !!m.light);
    for (const k in m.vars) if (/^--[a-z0-9-]+$/.test(k)) root.style.setProperty(k, m.vars[k]);
    try { localStorage.setItem('sextant-look', JSON.stringify({ light: !!m.light, vars: m.vars })); } catch {}
    readPalette(); sigilImgs.clear(); sky.dirty = true; kick();
  }
});

// a star's parent galaxy is its last syllable: ~lorfus → ~fus
const GALAXY_BY_SUFFIX = new Map();
function hash8(star) {
  if (!GALAXY_BY_SUFFIX.size && T0) T0.forEach((r, i) => GALAXY_BY_SUFFIX.set(r[0].slice(1), i));
  return GALAXY_BY_SUFFIX.get(star.slice(-3));
}
let T0 = null;

function hash(n) {
  n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15;
  return (n >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- geometry

// Every level uses the same Archimedean spiral, r = b·θ, with points at equal
// arc length. The gap between turns (g) is a fixed multiple (q) of the gap
// between neighbours along the curve (d = g/q), so each point is the same
// distance from the ones beside it and from the turns inside and outside.
// g is solved so N points exactly fill the annulus from r0 to 1:
//   N·d·g = π(1 − r0²)  ⇒  g = √(q·π·(1 − r0²) / N)
const spirals = new Map();
function spiral(N, q, r0) {
  N = Math.max(1, N);
  const key = N + '|' + q + '|' + r0;
  if (spirals.has(key)) return spirals.get(key);
  const g = Math.min(0.7, Math.sqrt((q * Math.PI * (1 - r0 * r0)) / N));
  const b = g / TAU, d = g / q;
  const s0 = (r0 * r0) / (2 * b); // arc length (≈ bθ²/2) at r = r0
  const pos = new Float64Array(N * 2);
  for (let k = 0; k < N; k++) {
    const th = Math.sqrt((2 * (s0 + k * d)) / b), r = b * th, a = th - Math.PI / 2;
    pos[2 * k] = r * Math.cos(a); pos[2 * k + 1] = r * Math.sin(a);
  }
  const sp = { pos, d };
  spirals.set(key, sp);
  return sp;
}
// a child disc's radius is just under half the spacing, so discs never touch
const DISC = 0.46;
const SP = { galaxy: [1.7, 0.16], inGalaxy: [3, 0.22], inStar: [3, 0.22] };

// Children wind into their host on several arms: two, three or four
// Archimedean arms offset by 2π/m, each point at equal arc length along its
// arm. Each arm's pitch is m·g so neighbouring arms are still g apart, and
// the same area rule fills the disc exactly. Fewer than seven children are
// spread evenly on one circle around the host instead.
const arms = (N) => (N < 30 ? 2 : N < 100 ? 3 : 4);
const layouts = new Map();
function armLayout(N, q, r0) {
  N = Math.max(1, N);
  const key = N + '|' + q + '|' + r0;
  if (layouts.has(key)) return layouts.get(key);
  const pos = new Float64Array(N * 2);
  let out;
  if (N < 12) {
    const R = 0.62;
    for (let i = 0; i < N; i++) { const a = -Math.PI / 2 + (i * TAU) / N; pos[2 * i] = R * Math.cos(a); pos[2 * i + 1] = R * Math.sin(a); }
    out = { pos, d: N === 1 ? 0.5 : Math.min(0.5, 2 * R * Math.sin(Math.PI / N)), m: 0, ring: R };
  } else {
    const m = arms(N);
    const g = Math.min(0.7, Math.sqrt((q * Math.PI * (1 - r0 * r0)) / N));
    const b = (m * g) / TAU, d = g / q, s0 = (r0 * r0) / (2 * b);
    for (let i = 0; i < N; i++) {
      const j = i % m, k = Math.floor(i / m);
      const th = Math.sqrt((2 * (s0 + k * d)) / b), r = b * th, a = th + (j * TAU) / m - Math.PI / 2;
      pos[2 * i] = r * Math.cos(a); pos[2 * i + 1] = r * Math.sin(a);
    }
    out = { pos, d, m };
  }
  layouts.set(key, out);
  return out;
}

// ---------------------------------------------------------------- the tree

const ST = [null, 'live', 'dead', 'unborn', 'stale'];
let T = null; // { gals, byName, guide }

function buildTree(raw, at = Date.now()) {
  T0 = raw.g; GALAXY_BY_SUFFIX.clear();
  const byName = new Map();
  const gals = raw.g.map((r, i) => ({
    ship: r[0], kind: 'galaxy', idx: i, status: ST[r[1]], life: r[2] < 0 ? null : r[2],
    target: !!(r[3] & 1), leech: !!(r[3] & 2), ns: r[4], np: r[5], kids: [], allStars: [], allPlanets: [], parentNode: null,
  }));
  for (const r of raw.s) {
    const g = gals[r[1]];
    g.allStars.push({ ship: r[0], kind: 'star', idx: r[2], status: ST[r[3]], life: r[4] < 0 ? null : r[4],
      target: !!(r[5] & 1), leech: !!(r[5] & 2), n: r[6], escape: r[7] || null, kids: [], allPlanets: [], parentNode: g,
      origin: gals[hash8(r[0])]?.ship });
  }
  const G = spiral(256, ...SP.galaxy);
  for (const g of gals) {
    g.x = G.pos[2 * g.idx]; g.y = G.pos[2 * g.idx + 1]; g.R = G.d * DISC;
    g.n = g.ns + g.np;
    byName.set(g.ship, g);
    for (const s of g.allStars) byName.set(s.ship, s);
  }
  for (const n of byName.values()) { remember(n, at); prep(n); }
  for (const g of gals) layoutNode(g);
  return { gals, byName, guide: G.pos };
}

// Never-booted ships (life 0: spawned on Azimuth but no keys ever set) are
// hidden unless the legend toggle shows them. Re-lay a host's visible
// children, and their children in turn, since those hang off their position.
let showCold = false;
try { showCold = localStorage.getItem('sextant-show-cold') === '1'; } catch {}
let showAdopted = false;
try { showAdopted = localStorage.getItem('sextant-adopted') === '1'; } catch {}
let showEsc = false; // all of them at once is a lot: a ship's own show when you pick it
try { showEsc = localStorage.getItem('sextant-esc') === '1'; } catch {}
function layoutNode(node) {
  const all = [...(node.allStars || []), ...(node.allPlanets || []), ...(node.allMoons || [])];
  const vis = showCold ? all : all.filter((k) => k.life !== 0);
  for (const k of all) k.hidden = true;
  for (const k of vis) k.hidden = false;
  node.kids = vis; node.slotKids = [];
  placeKids(node, vis, 0, Math.max(vis.length, 1), node.kind === 'galaxy' ? SP.inGalaxy : SP.inStar);
  for (const k of vis) if (k.loaded) layoutNode(k);
}
// can this host open to show children (loaded or not yet)?
function openable(n) {
  if (!n) return false;
  if (n.kind === 'galaxy') return n.kids.length > 0 || (n.np > 0 && !n.loaded) || !!n.allMoons?.length;
  if (n.kind === 'star') return n.loaded ? n.kids.length > 0 : n.n > 0;
  if (n.kind === 'planet') return n.kids.length > 0;
  return false;
}

// put kids on their container's spiral, starting at slot `from` of `total`
function placeKids(node, kids, from, total, [q, r0]) {
  const S = armLayout(total, q, r0);
  node.layout = S; node.slotKids = node.slotKids || [];
  kids.forEach((k, j) => { node.slotKids[from + j] = k; });
  kids.forEach((k, j) => {
    const i = from + j;
    k.x = node.x + S.pos[2 * i] * node.R;
    k.y = node.y + S.pos[2 * i + 1] * node.R;
    k.R = S.d * node.R * DISC;
  });
}
// ships our ship has talked to (ames peers), and the hosts they live under
let PEERS = new Map(), PEER_HOSTS = new Set();
// moons aren't on azimuth: we chart the ones our ship has talked to (which
// includes our own, since moons ping their planet), around their planet
let MOONS = new Map(); // planet -> [moon json]
function attachMoons(p) {
  const ms = MOONS.get(p.ship);
  if (!ms || p.allMoons?.length) return false;
  p.allMoons = ms.slice().sort((a, b) => a.idx - b.idx).map((m) => {
    const n = { ...m, parentNode: p, kids: [], allStars: [], allPlanets: [] };
    remember(n, 0); prep(n); T.byName.set(n.ship, n);
    return n;
  });
  // a planet has nothing else to load; stars and galaxies still load planets
  if (p.kind === 'planet') p.loaded = true;
  return true;
}
async function loadPeers() {
  try {
    const ps = await cget('/peers', 60000);
    PEERS = new Map(ps.map((p) => [p.ship, p]));
    MOONS = new Map();
    for (const p of ps) if (p.kind === 'moon' && p.parent) MOONS.set(p.parent, [...(MOONS.get(p.parent) || []), p]);
    let moved = false;
    for (const planet of MOONS.keys()) { const n = T?.byName.get(planet); if (n && attachMoons(n)) { layoutNode(n); moved = true; } }
    if (moved) { sky.dirty = true; kick(); }
    PEER_HOSTS = new Set();
    for (const p of ps) {
      for (let h = p.sponsor; h && h !== p.ship; ) {
        if (PEER_HOSTS.has(h)) break;
        PEER_HOSTS.add(h);
        const n = T?.byName.get(h);
        h = n?.parentNode?.ship;
      }
    }
    if (T) for (const n of T.byName.values()) prep(n);
    legend(); if (sky.focus === 'peer') { listedFor = undefined; listFor(sky.ctx); } sky.dirty = true; kick();
  } catch {}
}

// statuses this page has read from /api/status, so rebuilding the tree or
// reloading a star's planets never blanks a ship we already know about
const seen = new Map(); // ship -> { status, last, t }
function remember(n, since) {
  const k = seen.get(n.ship);
  if (k && k.t > since) { n.status = k.status; n.last = k.last; }
}
function prep(n) {
  n.c = cls(n); n.pal = isPal(n); n.mine = myChain.has(n.ship);
  n.peer = PEERS.has(n.ship); n.peerHost = PEER_HOSTS.has(n.ship);
  // adopted: sponsored by someone other than the ship that spawned it
  if (n.kind === 'planet') n.origin = n.parent;
  n.adopted = !!(n.parentNode && n.origin && n.origin !== n.parentNode.ship);
}

// lazily load the planets a star (or galaxy) sponsors
const loading = new Set();
async function ensureKids(node) {
  if (node.loaded || loading.has(node.ship) || loading.size >= 4) return;
  const want = node.kind === 'galaxy' ? node.np : node.n;
  if (!want) { node.loaded = true; return; }
  loading.add(node.ship);
  try {
    const r = await cget('/residents/' + node.ship, 300000);
    const ps = r.residents.filter((s) => s.kind === 'planet').sort((a, b) => a.idx - b.idx);
    const at = cache.get('/residents/' + node.ship)?.t ?? Date.now();
    for (const p of ps) { p.parentNode = node; p.kids = []; p.allStars = []; p.allPlanets = []; remember(p, at); prep(p); T.byName.set(p.ship, p); attachMoons(p); }
    node.allPlanets = ps;
    node.loaded = true;
    layoutNode(node);
    if (sky.ctx === node) { listedFor = undefined; renderContext(); }
  } catch (e) { node.loadError = e.message; node.loaded = true; }
  loading.delete(node.ship);
  sky.dirty = true; kick();
}

// ---------------------------------------------------------------- the sky

const sky = {
  canvas: $('sky'), base: document.createElement('canvas'), stage: $('stage'),
  w: 0, h: 0, dpr: 1, cam: { x: 0, y: 0, z: 1 }, fly: null,
  hover: null, sel: null, focus: null, dirty: true, raf: 0, drawn: [], ctx: null,
};
const DUST = Array.from({ length: 130 }, (_, i) => [hash(i * 3 + 1), hash(i * 3 + 2), 0.1 + hash(i * 3 + 3) * 0.4, hash(i + 77) > 0.93 ? 1.6 : 1]);

const unit = () => (Math.min(sky.w, sky.h) / 2) * 0.9;
const pxScale = () => unit() * sky.cam.z;
const toScreen = (x, y) => { const k = pxScale(); return [sky.w / 2 + (x - sky.cam.x) * k, sky.h / 2 + (y - sky.cam.y) * k]; };
const onScreen = (sx, sy, r) => sx + r > -10 && sy + r > -10 && sx - r < sky.w + 10 && sy - r < sky.h + 10;
const ZMAX = 40000;

// drawn size of a ship from the size of its disc on screen: a fixed-size dot
// while its disc is small, then a hub that grows with it once it opens
function dotPx(n, discPx) {
  // open hubs stay small so the ships they sponsor show through
  if (n.kind === 'galaxy') return Math.min(24, Math.max(Math.min(discPx * 0.42, 2.6 + 3.4 * Math.sqrt(Math.min(1, n.ns / 256))), discPx * 0.08)); // the more stars, the bigger
  if (n.kind === 'star') return Math.min(18, Math.max(1.1, Math.min(discPx * 0.4, 4.5), discPx * 0.09));
  if (n.kind === 'moon') return Math.min(12, Math.max(1.6, discPx * 0.5));
  // a planet with moons is a hub: keep it smaller so its moons show
  if (n.kids?.length) return Math.min(22, Math.max(1.8, Math.min(discPx * 0.5, 7), discPx * 0.22));
  return Math.min(18, Math.max(1.2, discPx * 0.4));
}
const OPEN = 18; // a disc opens once it is this many px in radius

function resize() {
  const r = sky.stage.getBoundingClientRect();
  sky.dpr = Math.min(2, window.devicePixelRatio || 1);
  sky.w = Math.max(1, r.width); sky.h = Math.max(1, r.height);
  for (const c of [sky.canvas, sky.base]) { c.width = Math.round(sky.w * sky.dpr); c.height = Math.round(sky.h * sky.dpr); }
  sky.canvas.style.width = sky.w + 'px'; sky.canvas.style.height = sky.h + 'px';
  sky.dirty = true; kick();
}

// owner view: the points an address controls, and the hosts they sit in
let OWNED = null, OWNED_HOSTS = new Set(), OWNER = null;
function matches(n) {
  if (OWNED) return OWNED.has(n.ship) || OWNED_HOSTS.has(n.ship);
  if (!sky.focus) return true;
  if (sky.focus === 'peer') return n.peer || n.peerHost;
  return sky.focus === 'pal' ? n.pal : n.c === sky.focus;
}

function drawBase() {
  const c = sky.base.getContext('2d'), { w, h, dpr } = sky;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = P.bg; c.fillRect(0, 0, w, h);
  c.fillStyle = P.dust;
  const u = unit();
  for (const d of DUST) {
    const x = (((d[0] * w - sky.cam.x * u * 0.08) % w) + w) % w, y = (((d[1] * h - sky.cam.y * u * 0.08) % h) + h) % h;
    c.globalAlpha = d[2]; c.fillRect(x, y, d[3], d[3]);
  }
  c.globalAlpha = 1;
  sky.drawn = [];
  if (!T) return;
  const k = pxScale();
  const [ox, oy] = toScreen(0, 0);

  // the galaxy spiral
  drawGuide(c, T.guide, 256, 0, 0, 1, 1);

  const later = [];
  for (const g of T.gals) {
    const [sx, sy] = toScreen(g.x, g.y), Rpx = g.R * k;
    if (!onScreen(sx, sy, Rpx)) continue;
    if (Rpx > OPEN && openable(g)) drawContainer(c, g, sx, sy, Rpx, later);
    if (Rpx > OPEN * 2 && g.np && !g.loaded) ensureKids(g);
    later.push([g, sx, sy, dotPx(g, Rpx), 1]);
  }
  // kids first, hubs on top
  for (const [n, sx, sy, r, a] of later) drawNode(c, n, sx, sy, r, a);
  updateContext();
  viewMoved();
}

function drawGuide(c, pos, N, cx, cy, scale, alpha) {
  if (!pos || N < 2) return;
  const k = pxScale();
  c.strokeStyle = P.ring; c.lineWidth = 1; c.globalAlpha = alpha;
  c.beginPath();
  for (let i = 0; i < N; i++) {
    const [x, y] = toScreen(cx + pos[2 * i] * scale, cy + pos[2 * i + 1] * scale);
    i ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.stroke(); c.globalAlpha = 1;
  void k;
}

function drawContainer(c, node, sx, sy, Rpx, later) {
  const a = clamp((Rpx - OPEN) / 24, 0, 1);
  const k = pxScale();
  const L = node.layout;
  if (L && node.slotKids) {
    c.strokeStyle = P.slot; c.lineWidth = 1; c.globalAlpha = a * 0.7;
    c.beginPath();
    if (!L.m) {
      // a handful of children: a spoke to each
      for (const s of node.slotKids) if (s) { const [x, y] = toScreen(s.x, s.y); c.moveTo(sx, sy); c.lineTo(x, y); }
    } else {
      // each arm: from the host out through its children in order
      for (let j = 0; j < L.m; j++) {
        c.moveTo(sx, sy);
        for (let i = j; i < node.slotKids.length; i += L.m) {
          const s = node.slotKids[i];
          if (!s) continue;
          const [x, y] = toScreen(s.x, s.y);
          c.lineTo(x, y);
        }
      }
    }
    c.stroke();
  }
  c.globalAlpha = 1;
  if (node.kind === 'star' && !node.loaded) {
    ensureKids(node);
  }
  for (const kid of node.kids) {
    const [x, y] = toScreen(kid.x, kid.y), kr = kid.R * k;
    if (!onScreen(x, y, kr)) continue;
    if (kid.kind !== 'galaxy' && kr > OPEN && openable(kid)) drawContainer(c, kid, x, y, kr, later);
    later.push([kid, x, y, dotPx(kid, kr), a]);
  }
}

function drawNode(c, n, sx, sy, r, alpha) {
  r *= SIZE[n.c] ?? 1;
  const a = (matches(n) ? 1 : 0.12) * alpha, col = P[n.c], here = n.c === 'live';
  if (a <= 0.01) return;
  if (here) { // who's here is what you should see first
    c.globalAlpha = 0.16 * a; c.fillStyle = col;
    c.beginPath(); c.arc(sx, sy, r + Math.min(r * 0.75, 5), 0, TAU); c.fill();
  }
  c.globalAlpha = a; c.lineWidth = 1.2;
  if (r >= 10 && sigilOK(n.ship)) { // a hub: its sigil in a ring
    c.fillStyle = P.bg; c.strokeStyle = col;
    c.beginPath(); c.arc(sx, sy, r, 0, TAU); c.fill(); c.stroke();
    const img = sigilImage(n.ship, here ? P.live : P.ink);
    if (img) { const s = r * 1.15; c.drawImage(img, sx - s / 2, sy - s / 2, s, s); }
  } else {
    c.fillStyle = col; c.beginPath(); c.arc(sx, sy, r, 0, TAU);
    if (n.c === 'keyed' && r > 2) { c.strokeStyle = col; c.stroke(); } else c.fill();
  }
  if (n.pal) { c.strokeStyle = P.accent; c.beginPath(); c.arc(sx, sy, r + 3, 0, TAU); c.stroke(); }
  // sponsored by someone other than its parent
  if (showAdopted && n.adopted && r > 2) { c.strokeStyle = P.accent; c.globalAlpha = a * 0.6; c.setLineDash([2, 3]); c.beginPath(); c.arc(sx, sy, r + (n.pal ? 6 : 3), 0, TAU); c.stroke(); c.setLineDash([]); }
  if (n.mine) {
    c.globalAlpha = a; c.strokeStyle = P.accent; c.beginPath();
    for (let q = 0; q < 4; q++) {
      const ang = (q * TAU) / 4;
      c.moveTo(sx + Math.cos(ang) * (r + 4), sy + Math.sin(ang) * (r + 4));
      c.lineTo(sx + Math.cos(ang) * (r + 8), sy + Math.sin(ang) * (r + 8));
    }
    c.stroke();
  }
  c.globalAlpha = 1; c.lineWidth = 1;
  n.sx = sx; n.sy = sy; n.sr = r;
  if (alpha > 0.3) sky.drawn.push(n);
}

// names stay off the map except for the ship under the pointer and the
// selected one, drawn on the overlay so hovering never redraws the sky
function nameTag(c, n, col) {
  if (!n || !sky.drawn.includes(n)) return;
  const big = n.sr > 10;
  c.font = (big ? '600 12px' : '11px') + ' "JetBrains Mono", ui-monospace, Menlo, monospace';
  let x, y;
  if (big) { c.textAlign = 'center'; x = n.sx; y = n.sy + n.sr + 18; }
  else { c.textAlign = 'left'; x = n.sx + n.sr + 9; y = n.sy + 4; }
  c.globalAlpha = 1; c.lineWidth = 3.5; c.strokeStyle = P.bg; c.lineJoin = 'round';
  c.strokeText(n.ship, x, y); c.fillStyle = col; c.fillText(n.ship, x, y);
  c.textAlign = 'left';
}

// ---------------------------------------------------------------- radar

const blips = [];
const rgba = (col, a) => { const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(col || ''); return m ? `rgba(${m[1]},${m[2]},${m[3]},${a})` : `rgba(127,127,127,${a})`; };
// results wait here until the sweep line passes over their ship, so the
// map changes colour in the line's wake
const held = new Map(); // node -> { st, last, t }
let sweepPrev = null, listAt = 0;
const scanning = () => auto.on && (auto.checking > 0 || held.size > 0);

// the sweep turns around the galaxy or star in view (the whole network
// when zoomed out)
function sweepGeom(now) {
  const k = pxScale(), n = sky.ctx;
  let cx, cy, R;
  if (n && sky.drawn.includes(n)) { cx = n.sx; cy = n.sy; R = n.R * k; }
  else { [cx, cy] = toScreen(0, 0); R = 1.05 * k; }
  return { cx, cy, R: Math.min(R, Math.hypot(sky.w, sky.h)), a: ((now / 4000) * TAU) % TAU };
}

function applyResult(n, r) {
  const was = n.status;
  n.status = r.st; n.last = r.last; prep(n);
  if (!reduceMotion && (r.st === 'live' || was === 'live')) blips.push({ n, t: performance.now() });
  const d = panelData;
  if (d && d.ship === n.ship && (d.status !== n.status || d.last !== n.last)) {
    d.status = n.status; d.last = n.last;
    const pd = $('pdot'), ps = $('psub');
    if (pd) pd.innerHTML = dot(d.status);
    if (ps) ps.innerHTML = panelSub(d);
  }
}
// after a batch lands: redraw the sky now, the legend and list at most
// once a second (they're heavier and don't need every frame)
function afterApply(force) {
  sky.dirty = true; kick();
  const t = performance.now();
  if (force || t - listAt > 1000) { listAt = t; legend(); listedFor = undefined; listFor(sky.ctx); }
}

// reveal every held result whose ship the line crossed since last frame
function reveal(g, now) {
  const from = sweepPrev ?? g.a;
  sweepPrev = g.a;
  if (!held.size) return;
  const swept = (g.a - from + TAU) % TAU;
  let any = false;
  for (const [n, r] of held) {
    const dx = n.sx - g.cx, dy = n.sy - g.cy;
    let hit = now - r.t > 4200 || !sky.drawn.includes(n) || Math.hypot(dx, dy) > g.R + 4;
    if (!hit) hit = (g.a - Math.atan2(dy, dx) + 2 * TAU) % TAU <= swept;
    if (hit) { held.delete(n); applyResult(n, r); any = true; }
  }
  if (any) afterApply(!held.size);
}

function drawSweep(c, now) {
  const g = sweepGeom(now), { cx, cy, R, a } = g, span = 0.9, col = P.accent;
  if (c.createConicGradient) {
    const g = c.createConicGradient(a - span, cx, cy);
    g.addColorStop(0, rgba(col, 0));
    g.addColorStop(span / TAU, rgba(col, 0.07));
    g.addColorStop(Math.min(1, span / TAU + 0.001), rgba(col, 0));
    c.fillStyle = g;
  } else c.fillStyle = rgba(col, 0.04);
  c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, a - span, a); c.closePath(); c.fill();
  c.strokeStyle = rgba(col, 0.25); c.lineWidth = 1;
  c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); c.stroke();
  reveal(g, now);
}

// a ring that flares out from a ship when its answer (or silence) comes in
function drawBlips(c, now) {
  for (let i = blips.length - 1; i >= 0; i--) {
    const b = blips[i], p = (now - b.t) / 900;
    if (p >= 1 || !sky.drawn.includes(b.n)) { blips.splice(i, 1); continue; }
    c.strokeStyle = P[b.n.c] || P.ink; c.lineWidth = 1.5; c.globalAlpha = 1 - p;
    c.beginPath(); c.arc(b.n.sx, b.n.sy, b.n.sr + 2 + p * Math.min(b.n.sr * 2 + 8, 18), 0, TAU); c.stroke();
  }
  c.globalAlpha = 1;
}

// which galaxy / star the view is centred inside, for crumbs and the title
function updateContext() {
  const k = pxScale(), { x, y } = sky.cam;
  const inside = (n) => n && Math.hypot(n.x - x, n.y - y) < n.R && n.R * k > 120;
  let g = null, s = null;
  for (const gg of T.gals) if (inside(gg)) { g = gg; break; }
  if (g) for (const ss of g.kids) if (ss.kind === 'star' && inside(ss)) { s = ss; break; }
  const ctx = s || g || null;
  if (ctx === sky.ctx) return;
  sky.ctx = ctx;
  renderContext();
}

// one line under the name of the place: what's here, and how much of it is up
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
function subtitle() {
  if (!T) return;
  const ctx = sky.ctx, all = ctx ? ctx.kids : T.gals, live = all.filter((n) => n.c === 'live').length;
  const kind = !ctx || !all.length ? '' : all.every((n) => n.kind === all[0].kind) ? all[0].kind : 'ship';
  const what = !ctx ? `256 galaxies · ${T.gals.reduce((a, g) => a + g.ns, 0).toLocaleString()} stars` : kind ? plural(all.length, kind) : ctx.kind === 'star' && !ctx.loaded ? plural(ctx.n || 0, 'planet') : 'no ships';
  const busy = !auto.on ? 'live checks off' : auto.checking ? `checking ${auto.checking}` : '';
  const html = `${what} · <b class="on">${live.toLocaleString()} online</b>${busy ? ` · <span class="chk">${busy}</span>` : ''}`;
  if ($('title').innerHTML !== html) $('title').innerHTML = html;
}

function renderContext() {
  if ($('explore').hidden) return;
  const ctx = sky.ctx;
  const chain = [];
  for (let n = ctx; n; n = n.parentNode) chain.unshift(n);
  crumbs.innerHTML = [ctx ? '<a href="#/">Network</a>' : '<b>Network</b>', ...chain.map((n, i) => (i === chain.length - 1 ? `<b>${esc(n.ship)}</b>` : `<a href="#/${esc(n.ship)}">${esc(n.ship)}</a>`))].join('<span class="sep">/</span>');
  subtitle();
  if (!sky.sel) renderPanel(null);
  listFor(ctx);
}

function frame(now) {
  sky.raf = 0;
  try { draw(now); } catch (e) { console.error('sextant draw', e); sky.fly = null; }
}
function draw(now) {
  if (sky.fly) stepFly(now);
  if (sky.dirty) { drawBase(); sky.dirty = false; }
  const c = sky.canvas.getContext('2d'), { dpr } = sky;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(sky.base, 0, 0);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  let loop = !!sky.fly || sky.dirty;
  if (!reduceMotion && scanning()) { drawSweep(c, now); loop = true; } else sweepPrev = null;
  if (blips.length) { drawBlips(c, now); loop = true; }
  if (trace && T) { drawTrace(c, now); loop = true; }
  if (T) drawEscapes(c);
  if (T && !sky.fly) drawWatched(c);
  if (glides.length) { drawGlides(c, now); loop = true; }
  if (!sky.fly) {
    for (const [n, col, extra] of [[sky.hover, P.ink, 4], [sky.sel, P.accent, 5]]) {
      if (!n || !sky.drawn.includes(n)) continue;
      c.strokeStyle = col; c.lineWidth = 1.5;
      c.beginPath(); c.arc(n.sx, n.sy, n.sr + extra, 0, TAU); c.stroke();
    }
    if (sky.hover !== sky.sel) nameTag(c, sky.hover, P.ink);
    nameTag(c, sky.sel, P.accent);
  }
  if (loop) kick();
}
function kick() { if (!sky.raf) sky.raf = requestAnimationFrame(frame); }

// ---------------------------------------------------------------- camera

// fly: zoom on a log scale and move so the target slides in smoothly
function flyTo(x, y, z, instant = false) {
  tip(null); sky.hover = null;
  z = clamp(z, 0.6, ZMAX);
  if (instant || reduceMotion) { sky.cam = { x, y, z }; sky.fly = null; sky.dirty = true; kick(); return; }
  sky.fly = { from: { ...sky.cam }, to: { x, y, z }, t0: performance.now(), dur: 1100 };
  kick();
}
function stepFly(now) {
  const f = sky.fly, t = Math.min(1, (now - f.t0) / f.dur), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const lz0 = Math.log(f.from.z), lz1 = Math.log(f.to.z), z = Math.exp(lz0 + (lz1 - lz0) * e);
  // weight the move by 1/z so the target tracks naturally while zooming
  const i0 = 1 / f.from.z, i1 = 1 / f.to.z, u = Math.abs(i1 - i0) < 1e-12 ? e : (1 / z - i0) / (i1 - i0);
  sky.cam = { x: f.from.x + (f.to.x - f.from.x) * u, y: f.from.y + (f.to.y - f.from.y) * u, z };
  sky.dirty = true;
  if (t >= 1) sky.fly = null;
}
const fitZ = (R) => (Math.min(sky.w, sky.h) * 0.42) / (R * unit());
function flyToNode(n, instant) {
  if (!n) return flyTo(0, 0, 1, instant);
  if (n.kind === 'planet' || n.kind === 'moon') return flyTo(n.x, n.y, fitZ(n.R * 7), instant);
  flyTo(n.x, n.y, fitZ(n.R), instant);
}

function zoomAt(sx, sy, f) {
  sky.fly = null;
  const k0 = pxScale(), z = clamp(sky.cam.z * f, 0.6, ZMAX), k1 = unit() * z;
  const wx = sky.cam.x + (sx - sky.w / 2) / k0, wy = sky.cam.y + (sy - sky.h / 2) / k0;
  sky.cam = { x: wx - (sx - sky.w / 2) / k1, y: wy - (sy - sky.h / 2) / k1, z };
  sky.dirty = true; kick();
}

function pick(sx, sy) {
  let best = null, bd = Infinity;
  for (const n of sky.drawn) {
    const dx = n.sx - sx, dy = n.sy - sy, d = dx * dx + dy * dy, lim = Math.max(8, n.sr + 4);
    if (d < lim * lim && d < bd) { bd = d; best = n; }
  }
  return best;
}

const ptrs = new Map();
let dragged = false, pinch = null;
const local = (e) => { const r = sky.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
sky.canvas.addEventListener('pointerdown', (e) => {
  sky.canvas.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, local(e)); dragged = false; sky.fly = null;
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) }; }
});
sky.canvas.addEventListener('pointermove', (e) => {
  const pt = local(e), prev = ptrs.get(e.pointerId);
  if (!prev) {
    const n = pick(...pt);
    if (n !== sky.hover) { sky.hover = n; kick(); }
    tip(n, pt);
    sky.canvas.style.cursor = n ? 'pointer' : 'grab';
    return;
  }
  ptrs.set(e.pointerId, pt);
  if (ptrs.size === 2 && pinch) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch.d); pinch.d = d; dragged = true;
  } else if (ptrs.size === 1) {
    const dx = pt[0] - prev[0], dy = pt[1] - prev[1];
    if (dragged || Math.abs(dx) + Math.abs(dy) > 3) {
      dragged = true;
      const k = pxScale();
      sky.cam.x -= dx / k; sky.cam.y -= dy / k; sky.dirty = true;
      sky.canvas.style.cursor = 'grabbing'; tip(null); kick();
    } else ptrs.set(e.pointerId, prev);
  }
});
const endPtr = (e) => {
  const was = ptrs.has(e.pointerId);
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch = null;
  if (was && !dragged && ptrs.size === 0 && e.type === 'pointerup') {
    const n = pick(...local(e));
    if (n && n === sky.sel) dive(n);
    else select(n);
  }
  if (ptrs.size === 0) sky.canvas.style.cursor = 'grab';
};
sky.canvas.addEventListener('pointerup', endPtr);
sky.canvas.addEventListener('pointercancel', endPtr);
sky.canvas.addEventListener('pointerleave', () => { if (sky.hover) { sky.hover = null; kick(); } tip(null); });
sky.canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(...local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
sky.canvas.addEventListener('dblclick', (e) => { const n = pick(...local(e)); if (n) dive(n); else zoomAt(...local(e), 2.5); });
document.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => {
  const z = b.dataset.z;
  if (z === 'reset') { location.hash = '#/'; flyTo(0, 0, 1); }
  else zoomAt(sky.w / 2, sky.h / 2, z === 'in' ? 1.8 : 1 / 1.8);
}));
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input')) return;
  if (e.key === 'Escape') { if (layersOpen()) showLayers(false); else if (sky.sel) select(null); else up(); }
  else if (e.key === '+' || e.key === '=') zoomAt(sky.w / 2, sky.h / 2, 1.5);
  else if (e.key === '-') zoomAt(sky.w / 2, sky.h / 2, 1 / 1.5);
  else if (e.key === '0') { location.hash = '#/'; flyTo(0, 0, 1); }
});

function tip(n, pt) {
  const el = $('tip');
  if (!n) { el.hidden = true; return; }
  const rel = n.target && n.leech ? 'mutual pal' : n.target ? 'you added them' : n.leech ? 'they added you' : '';
  const has = n.kind === 'galaxy' ? plural(n.ns, 'star') : n.kind === 'star' ? plural(n.n, 'planet') : '';
  const state = n.probing ? 'checking' : n.life === 0 ? 'never booted' : statusText(n.status);
  el.innerHTML = `<b>${esc(n.ship)}</b><span>${[esc(n.kind), has, `<i class="${n.c === 'live' ? 'on' : ''}">${esc(state)}</i>`].filter(Boolean).join(' · ')}</span>${rel || n.adopted ? `<span class="pal">${[rel, n.adopted ? 'adopted from ' + esc(n.origin) : ''].filter(Boolean).join(' · ')}</span>` : ''}`;
  el.hidden = false;
  const x = Math.min(pt[0] + 14, sky.w - el.offsetWidth - 8), y = pt[1] + 16 + el.offsetHeight > sky.h ? pt[1] - el.offsetHeight - 10 : pt[1] + 16;
  el.style.transform = `translate(${x}px, ${y}px)`;
}

// what's lit on the map, and listed beside it
function setFocus(f) {
  sky.focus = sky.focus === f ? null : f;
  sky.dirty = true; listedFor = undefined; listFor(sky.ctx); legend(); kick();
}
const layersOpen = () => !$('layers').hidden;
function showLayers(yes) { $('layers').hidden = !yes; $('layerbtn').setAttribute('aria-expanded', yes); $('layerbtn').classList.toggle('on', yes); if (yes) drawLayers(); }
function legend() {
  if (!T) return;
  $('focus').innerHTML = (OWNED ? `<button data-owner class="on" title="Stop showing only this address's ships">${esc(OWNER.slice(0, 6) + '…' + OWNER.slice(-4))} · ${OWNED.size} ✕</button>` : '')
    + FOCI.map(([k, label]) => `<button data-focus="${k || ''}" class="${(sky.focus || null) === k && !OWNED ? 'on' : ''}" aria-pressed="${(sky.focus || null) === k}">${label}</button>`).join('');
  subtitle();
  if (layersOpen()) drawLayers();
}
$('focus').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  OWNED = null; OWNER = null; OWNED_HOSTS = new Set();
  if (b.dataset.owner != null) { sky.dirty = true; legend(); kick(); return; }
  const f = b.dataset.focus || null; sky.focus = null; f ? setFocus(f) : setFocus(null);
};
function drawLayers() {
  const all = [...T.gals, ...T.gals.flatMap((g) => g.allStars)], n = {};
  for (const x of all) n[x.c] = (n[x.c] || 0) + 1;
  const sw = (id, label, on, note) => `<button class="lsw" role="switch" aria-checked="${on}" data-sw="${id}"><span>${label}</span><small>${note}</small><i></i></button>`;
  $('layers').innerHTML = `<div class="lbl">Galaxies and stars</div>
    ${CLASSES.filter(([k]) => n[k]).map(([k, label]) => `<button class="lkey${sky.focus === k ? ' on' : ''}" data-key="${k}"><i class="dot ${k}"></i><span>${label}</span><small>${n[k].toLocaleString()}</small></button>`).join('')}
    <div class="lkey mark"><i class="dot pal"></i><span>Your pals</span><small>${T.gals.concat(...T.gals.map((g) => g.allStars)).filter((x) => x.pal).length}</small></div>
    <div class="lbl">Layers</div>
    ${sw('esc', 'Escape requests', showEsc, escaping().length)}
    ${sw('adopted', 'Adopted ships', showAdopted, T.gals.reduce((a, g) => a + g.allStars.filter((x) => x.adopted).length, 0))}
    ${sw('cold', 'Never booted', showCold, (n.cold || 0).toLocaleString())}
    ${sw('auto', 'Live checks', auto.on, '')}`;
}
$('layers').onclick = (e) => {
  const k = e.target.closest('[data-key]'), w = e.target.closest('[data-sw]')?.dataset.sw;
  if (k) return setFocus(k.dataset.key);
  if (w === 'esc') { showEsc = !showEsc; try { localStorage.setItem('sextant-esc', showEsc ? '1' : '0'); } catch {} }
  if (w === 'adopted') { showAdopted = !showAdopted; try { localStorage.setItem('sextant-adopted', showAdopted ? '1' : '0'); } catch {} }
  if (w === 'cold') {
    showCold = !showCold;
    try { localStorage.setItem('sextant-show-cold', showCold ? '1' : '0'); } catch {}
    for (const g of T.gals) layoutNode(g);
    sky.ctx = undefined; listedFor = undefined;
  }
  if (w === 'auto') toggleAuto();
  if (w) { sky.dirty = true; legend(); kick(); }
};
$('layerbtn').onclick = () => T && showLayers(!layersOpen());
addEventListener('pointerdown', (e) => { if (layersOpen() && !e.target.closest('#layers, #layerbtn')) showLayers(false); });
const ICO = {
  layers: '<svg viewBox="0 0 24 24"><path d="M12 4 3.5 8.5 12 13l8.5-4.5zM4.5 13 12 17l7.5-4M4.5 16.8 12 20.8l7.5-4"/></svg>',
  side: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M14.5 5v14"/></svg>',
};
$('layerbtn').innerHTML = ICO.layers; $('sidebtn').innerHTML = ICO.side;

// the panel beside the map can be put away
let sideOn = true;
try { sideOn = localStorage.getItem('sextant-side') !== '0'; } catch {}
function sideState() { $('explore').classList.toggle('wide', !sideOn); $('sidebtn').title = sideOn ? 'Hide the side panel' : 'Show the side panel'; $('sidebtn').classList.toggle('on', sideOn); }
$('sidebtn').onclick = () => { sideOn = !sideOn; try { localStorage.setItem('sextant-side', sideOn ? '1' : '0'); } catch {} sideState(); };
sideState();

// ---------------------------------------------------------------- sigils

const sigilOK = (p) => typeof window.urbitSigil === 'function' && [1, 2, 4].includes(p.replace(/[~-]/g, '').length / 3);
function sigilSvg(p, size, fg, bg) {
  if (!sigilOK(p)) return null;
  try { return window.urbitSigil({ point: p, size, foreground: fg, background: bg, space: 'default' }); } catch { return null; }
}
const sigilImgs = new Map();
function sigilImage(p, fg) {
  const key = p + fg;
  if (sigilImgs.has(key)) { const im = sigilImgs.get(key); return im.complete && im.naturalWidth ? im : null; }
  const svg = sigilSvg(p, 128, fg, 'transparent');
  const im = new Image();
  if (svg) { im.onload = () => { sky.dirty = true; kick(); }; im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('viewbox', 'viewBox')); }
  sigilImgs.set(key, im);
  return null;
}
function sigilBox(n, size = 48) {
  const svg = sigilSvg(n.ship, size, 'currentColor', 'transparent');
  return svg ? `<div class="sigil ${cls(n)}" aria-hidden="true">${svg}</div>` : '';
}

// ---------------------------------------------------------------- panel

const fact = (k, v) => `<div><dt>${k}</dt><dd title="${esc(v)}">${v == null || v === '' ? '<span class="muted">—</span>' : esc(v)}</dd></div>`;
const link = (p) => (p ? `<a href="#/${esc(p)}">${esc(p)}</a>` : '<span class="muted">—</span>');
const lfact = (k, p) => `<div><dt>${k}</dt><dd>${link(p)}</dd></div>`;
const opens = openable;

let panelFor = null;
async function select(n) {
  if (trace && (!n || n.ship !== trace.ship)) stopTrace();
  sky.sel = n; kick();
  renderContext();
  if (!n) { panelFor = null; renderPanel(null); return; }
  panelFor = n.ship; panelOpen(true); if (!sideOn) $('sidebtn').onclick();
  $('panel').innerHTML = `<div class="phead">${sigilBox(n)}<div class="ptitle"><h2 class="pname">${esc(n.ship)}</h2><div class="sub">${esc(n.kind)}</div></div>${closeBtn}</div>`;
  try {
    const d = await cget('/ship/' + n.ship);
    if (panelFor === n.ship) { renderPanel(d, n); askNow(n, d); }
  } catch (e) { $('panel').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}

// opening a ship that reads offline asks it again right away, however long the
// agent would have waited; refreshStatus picks up the answer
async function askNow(n, d) {
  if (!auto.on || d.status !== 'dead' || Date.now() - (d.checked || 0) < 60e3) return;
  try {
    const r = await fetch(API + '/recheck', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify([n.ship]) });
    if (r.ok) { cache.delete('/ship/' + n.ship); refreshStatus(); }
  } catch {}
}

let panelData = null;
function panelOpen(yes) { $('panel').hidden = !yes; $('browse').hidden = yes; }
const closeBtn = '<button class="ib pclose" id="pclose" title="Back to the list" aria-label="Back to the list">✕</button>';
$('panel').addEventListener('click', (e) => { if (e.target.closest('#pclose')) select(null); });
// above the list: where you are
function browseHead() {
  const ctx = sky.ctx;
  if (ctx) {
    $('bhd').innerHTML = `<button class="bship" title="About ${esc(ctx.ship)}">${sigilBox(ctx, 40)}<span class="grow"><b>${esc(ctx.ship)}</b><small>${esc(ctx.kind)} · ${ctx.life === 0 ? 'never booted' : statusText(ctx.status)}</small></span><i>›</i></button>`;
    $('bhd').firstChild.onclick = () => select(ctx);
  } else $('bhd').innerHTML = '';
}
const panelSub = (d) => `${esc(d.kind)} · ${d.life === 0 ? 'never booted' : statusText(d.status)}${d.status && d.last ? (d.status === 'dead' ? ' ' : ' · ') + shortAgo(d.last) : ''}`;
function renderPanel(d, node = null) {
  const el = $('panel'), top = el.scrollTop, again = panelData && d && panelData.ship === d.ship;
  panelData = d;
  panelOpen(!!d);
  if (!d) { el.innerHTML = ''; browseHead(); return; }
  const sponsorNote = d.sponsor && d.sponsor !== d.parent && d.kind !== 'galaxy' ? ' (adopted)' : '';
  const badges = [
    d.layer && `<span class="badge">${esc(d.layer.replace(/^l(\d)$/, 'layer $1'))}</span>`,
    d.life === 0 && `<span class="badge">never booted</span>`,
    d.target && d.leech && `<span class="badge pal">mutual pal</span>`,
    d.target && !d.leech && `<span class="badge pal">you added them</span>`,
    d.leech && !d.target && `<span class="badge pal">they added you</span>`,
    myChain.has(d.ship) && `<span class="badge pal">your ${d.ship === me?.ship ? 'ship' : 'lineage'}</span>`,
    d.escape && `<span class="badge">escaping to ${esc(d.escape)}</span>`,
    !node && d.kind !== 'galaxy' && `<span class="badge">not on the chart</span>`,
  ].filter(Boolean).join('');
  const pal = palParts(d);
  el.innerHTML = `
    <div class="phead">${sigilBox(d)}<div class="ptitle"><h2 class="pname">${esc(d.ship)}</h2>
    <div class="sub"><span id="pdot">${dot(d.status)}</span><span id="psub">${panelSub(d)}</span></div></div>${closeBtn}</div>
    ${opens(node) && node !== sky.ctx ? `<button class="dive" id="dive">Go to its ${node.kind === 'galaxy' ? 'stars' : node.kind === 'planet' ? 'moons' : 'planets'}<span>›</span></button>` : ''}
    <div class="seg ptabs" role="tablist">
      <button role="tab" data-ptab="overview">Overview</button>
      <button role="tab" data-ptab="apps">Apps <span id="appcount"></span></button>
    </div>
    <div class="ptab" data-pane="overview">
      <div class="actrow">${me?.groups && d.ship !== me.ship ? `<button id="msgbtn"${pal.button ? ' class="wide"' : ''}>Message</button>` : ''}${pal.button}<button id="watchbtn" class="${d.watched ? 'on' : ''}" title="${d.watched ? 'Stop watching' : 'Get a notification when it goes quiet, comes back, or changes on Azimuth'}">${d.watched ? '★ Watching' : '☆ Watch'}</button><button id="tracebtn" title="Check every ship a packet passes through between you and ${esc(d.ship)}">Trace route</button><button id="ping" ${me?.vitals ? '' : 'disabled title="Needs %vitals, from Landscape"'}>Check</button></div>
      <div class="actnote">${pal.state}<span id="pingres"></span></div>
      <div class="trace" id="trace"></div>
      <dl class="facts">
        ${d.sponsor && d.sponsor !== d.ship ? `<div><dt>sponsor</dt><dd>${link(d.sponsor)}${esc(sponsorNote)}</dd></div>` : ''}
        ${d.parent && d.parent !== d.sponsor && d.parent !== d.ship ? lfact('parent', d.parent) : ''}
        ${d.life == null ? '' : fact('life / rift', `${d.life} / ${d.rift}`)}
        ${d.residents ? fact('sponsors', plural(d.residents, 'ship')) : ''}
        ${d.requests ? fact('escape requests', d.requests) : ''}
        ${afact('owner', d.owner)}
        ${afact('manager', d.managementProxy)}
        ${afact('spawner', d.spawnProxy)}
      </dl>
      <div class="badges">${badges}</div>
    </div>
    <div class="ptab" data-pane="apps"><div class="apps" id="apps"></div></div>`;
  showTab(panelTab);
  el.querySelectorAll('[data-ptab]').forEach((b) => (b.onclick = () => showTab((panelTab = b.dataset.ptab))));
  $('ping').onclick = () => ping(d.ship);
  $('tracebtn').onclick = () => startTrace(d.ship);
  $('watchbtn').onclick = () => toggleWatch(d, node);
  const mb = $('msgbtn'); if (mb) mb.onclick = () => message(d.ship);
  if (trace && trace.ship === d.ship) renderTrace();
  const dv = $('dive'); if (dv) dv.onclick = () => dive(node);
  const pb = $('palbtn'); if (pb) pb.onclick = () => palAction(d, node, pb.dataset.act === 'add');
  el.scrollTop = again ? top : 0;
  loadApps(d.ship);
}

// ---------------------------------------------------------------- apps
//
// What a ship publishes for install comes from %treaty. A ship we haven't
// looked up yet has to be asked first (an "ally", exactly what Landscape's
// app search does); its desks then arrive one docket at a time.

const okUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
const okHex = (c) => (/^[0-9a-f]{6}$/i.test(c || '') ? '#' + c : 'var(--line)');
let appsPoll = null;
async function loadApps(ship, until = 0) {
  clearTimeout(appsPoll);
  const el = $('apps');
  if (!el || panelFor !== ship) return;
  let r;
  try { r = await get('/apps/' + ship); } catch { el.innerHTML = ''; return; }
  if (panelFor !== ship || $('apps') !== el) return;
  if (!r.treaty) { el.innerHTML = ''; return; }
  const waiting = until && Date.now() < until;
  const head = () => '';
  const ac = $('appcount'); if (ac) ac.textContent = r.allied && r.desks.length ? r.desks.length : '';
  if (!r.allied) {
    el.innerHTML = head() + `<div class="appsnote"><button id="allybtn">Look up apps ${esc(ship)} publishes</button>
      <span class="muted">Asks the ship for its app list through %treaty, the same as searching it in Landscape. It needs to be online.</span></div>`;
    $('allybtn').onclick = async () => {
      $('allybtn').disabled = true; $('allybtn').textContent = 'asking…';
      const p = await fetch(`${API}/apps/${ship}`, { method: 'POST', credentials: 'include' }).catch(() => null);
      if (!p || !p.ok) { $('allybtn').textContent = p && p.status === 403 ? 'log in to look up apps' : 'lookup failed'; return; }
      loadApps(ship, Date.now() + 60000);
    };
    return;
  }
  const got = new Set(r.apps.map((a) => a.desk));
  const pending = r.desks.filter((d) => !got.has(d));
  for (const a of r.apps) APPS_BY.set(a.ship + '/' + a.desk, a);
  const cards = r.apps.sort((a, b) => a.title.localeCompare(b.title)).map((a) => appCard(a)).join('');
  const status = pending.length && (waiting || r.apps.length)
    ? `<div class="muted appsnote">${waiting ? 'loading' : 'waiting on'} ${pending.length} more: ${pending.map((d) => '%' + esc(d)).join(' ')}</div>`
    : !r.desks.length ? `<div class="muted appsnote">${waiting ? `asking ${esc(ship)}…` : 'Publishes no apps, or hasn\'t answered yet.'}</div>` : '';
  el.innerHTML = cards + status;
  wireApps(el, ship);
  if (waiting && (pending.length || !r.desks.length)) appsPoll = setTimeout(() => loadApps(ship, until), 3000);
}

// one app card; .withShip adds the publisher (for the network-wide list)
function appCard(a, withShip = false, rank = 0) {
  const icon = okUrl(a.image)
    ? `<img src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="background:${okHex(a.color)}">`
    : `<span class="appicon" style="background:${okHex(a.color)}">${esc((a.title || a.desk).slice(0, 1).toUpperCase())}</span>`;
  const by = withShip ? ` · <a href="#/${esc(a.ship)}" title="show ${esc(a.ship)} on the map">${esc(a.ship)}</a>` : '';
  const pop = a.n ? `<span class="pop" title="${a.n} install${a.n === 1 ? '' : 's'} heard of from pals and their pals${a.mine ? ', including yours' : ''}${a.t >= 0.05 ? ` · trending ${a.t.toFixed(1)}` : ''}">${a.n} nearby</span>` : '';
  const via = a.heard ? '<span class="muted" title="known only through pals, not through a publisher you follow"> · via pals</span>' : '';
  const key = esc((a.ship || '') + '/' + a.desk);
  return `<div class="app" data-key="${key}">${rank ? `<span class="rank">${rank}</span>` : ''}${icon}<div class="appbody"><div class="apptitle"><b class="appmore" role="button" tabindex="0" title="details">${esc(a.title || a.desk)}</b><span class="muted">%${esc(a.desk)} · ${esc(a.version)}${by}${via}</span></div>
    ${a.info ? `<div class="appinfo">${esc(a.info)}</div>` : ''}</div>
    <div class="appside">${pop}${a.installed ? installedBtns(a) : `<button class="appinstall" data-ship="${esc(a.ship || '')}" data-desk="${esc(a.desk)}" data-title="${esc(a.title || a.desk)}">Install</button>`}</div></div>`;
}
// an installed app: launch it inside sextant, or uninstall it
const SELF = 'sextant';
function installedBtns(a) {
  const t = esc(a.title || a.desk), d = esc(a.desk);
  if (a.desk === SELF) return '<span class="badge">this app</span>';
  const launch = a.launch && /^\/[^/]/.test(a.launch)
    ? `<button class="applaunch" data-desk="${d}" data-url="${esc(a.launch)}" data-title="${t}">Launch</button>` : '<span class="badge">installed</span>';
  const un = a.desk === 'base' ? '' : `<button class="appuninstall" data-desk="${d}" data-title="${t}" title="uninstall %${d}">Uninstall</button>`;
  return `<div class="appbtns">${launch}${un}</div>`;
}
// app details, under the card: what the catalog says, and for an installed
// desk what our own ship says about it (kiln, clay, gall). Opening one
// asks the agent each time; a big desk takes a second or two to size up.
const APPS_BY = new Map();
const OPEN_APPS = new Set();
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B');
const shortHash = (h) => (h ? h.replace(/^0v/, '').split('.').slice(-1)[0] : '');
async function appDetails(card) {
  const key = card.dataset.key, a = APPS_BY.get(key);
  const parent = card.parentElement;
  let box = [...parent.querySelectorAll(':scope > .appdetail')].find((b) => b.dataset.key === key);
  // one open at a time per list; clicking the open one closes it
  parent.querySelectorAll(':scope > .appdetail').forEach((b) => { b.remove(); OPEN_APPS.delete(b.dataset.key); });
  parent.querySelectorAll(':scope > .app.open').forEach((c) => c.classList.remove('open'));
  if (box || !a) return;
  OPEN_APPS.add(key); card.classList.add('open');
  box = document.createElement('div'); box.className = 'appdetail'; box.dataset.key = key;
  // in a grid, open below the whole row so the row keeps its cards
  let end = card;
  for (let n = card.nextElementSibling; n && n.classList.contains('app') && n.offsetTop === card.offsetTop; n = n.nextElementSibling) end = n;
  end.after(box);
  const last = a.at?.length ? Math.max(...a.at) : 0, first = a.at?.length ? Math.min(...a.at) : 0;
  const pub = a.ship ? `<a href="#/${esc(a.ship)}">${esc(a.ship)}</a>` : '<span class="muted">—</span>';
  const head = `<div><dt>publisher</dt><dd>${pub}</dd></div>${fact('version', a.version)}${fact('license', a.license)}
    <div><dt>website</dt><dd>${okUrl(a.website) ? `<a href="${esc(a.website)}" target="_blank" rel="noopener noreferrer">${esc(a.website.replace(/^https?:\/\//, ''))}</a>` : '<span class="muted">—</span>'}</dd></div>
    ${fact('app', (a.title || a.desk) + ' %' + a.desk)}${fact('nearby installs', a.n ? `${a.n}${a.mine ? ' (incl. yours)' : ''}` : '0')}${a.n ? fact('latest install', ago(last)) + fact('first heard', ago(first)) : ''}
    ${a.hash && !a.installed ? fact('published hash', shortHash(a.hash)) : ''}`;
  box.innerHTML = `<dl class="facts">${head}</dl>${a.installed ? '<div class="muted">reading the desk…</div>' : ''}`;
  if (!a.installed) return;
  let d;
  try { d = await get('/desk/' + encodeURIComponent(a.desk)); } catch { d = null; }
  if (!box.isConnected) return;
  if (!d || !d.here) { box.querySelector('div.muted').textContent = 'not on this ship'; return; }
  const same = a.hash && d.hash === a.hash;
  const ags = d.agents.length ? d.agents.map((g) => `<span class="ag${g.live ? '' : ' off'}" title="${g.live ? 'running' : 'not running'}">%${esc(g.name)}</span>`).join('') : '<span class="muted">none</span>';
  box.innerHTML = `<dl class="facts">${head}
    <div><dt>syncs from</dt><dd>${d.sync ? `<a href="#/${esc(d.sync.ship)}">${esc(d.sync.ship)}</a> %${esc(d.sync.desk)}` : '<span class="muted">local (not synced)</span>'}</dd></div>
    ${fact('state', d.zest === 'live' ? 'running' : d.zest === 'held' ? 'held (kernel mismatch)' : 'suspended')}
    ${fact('revision', d.rev)}${fact('updated', d.updated ? ago(d.updated) : null)}
    <div><dt>hash</dt><dd title="${esc(d.hash)}">${esc(shortHash(d.hash))}${a.hash ? (same ? ' <span class="on">= published</span>' : ' <span class="warn">≠ published</span>') : ''}</dd></div>
    ${fact('files', d.files.toLocaleString())}${fact('size', kb(d.bytes))}
    ${fact('kernel', d.kelvins.join(', ') || null)}${d.blocked.length ? fact('blocked on', d.blocked.join(', ')) : ''}
    </dl><div class="ags"><span class="muted">agents</span>${ags}</div>`;
}
// install buttons, and icons that fail to load fall back to a lettered tile
function wireApps(el, ship) {
  el.querySelectorAll('.appmore').forEach((t) => {
    t.onclick = () => appDetails(t.closest('.app'));
    t.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t.click(); } };
  });
  for (const k of OPEN_APPS) { const c = [...el.querySelectorAll('.app')].find((x) => x.dataset.key === k); if (c) appDetails(c); else OPEN_APPS.delete(k); }
  el.querySelectorAll('.appinstall').forEach((b) => (b.onclick = () => installApp(ship || b.dataset.ship, b)));
  el.querySelectorAll('.applaunch').forEach((b) => (b.onclick = () => launchApp(b.dataset.url, b.dataset.title, b.dataset.desk)));
  el.querySelectorAll('.appuninstall').forEach((b) => (b.onclick = () => uninstallApp(b)));
  el.querySelectorAll('.app img').forEach((im) => (im.onerror = () => {
    const t = document.createElement('span');
    t.className = 'appicon'; t.style.background = im.style.background;
    t.textContent = (im.closest('.app').querySelector('.apptitle b')?.textContent || '?').slice(0, 1).toUpperCase();
    im.replaceWith(t);
  }));
}
async function installApp(ship, b) {
  const desk = b.dataset.desk;
  if (!confirm(`Install "${b.dataset.title}" (%${desk}) from ${ship}?\n\nApps run on your ship with full access to it. Only install from publishers you trust.`)) return;
  b.disabled = true; b.textContent = 'installing…';
  const r = await fetch(`${API}/install/${ship}/${encodeURIComponent(desk)}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  b.textContent = r && r.ok ? 'Installing' : r && r.status === 403 ? 'log in first' : 'failed';
}
async function uninstallApp(b) {
  const desk = b.dataset.desk;
  if (!confirm(`Uninstall "${b.dataset.title}" (%${desk})?\n\nIts agents stop and it stops syncing from its publisher. Its data stays on your ship, so reinstalling brings it back.`)) return;
  b.disabled = true; b.textContent = 'uninstalling…';
  const r = await fetch(`${API}/uninstall/${encodeURIComponent(desk)}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  if (!r || !r.ok) { b.textContent = r && r.status === 403 ? 'log in first' : 'failed'; return; }
  b.textContent = 'uninstalled';
  b.parentElement.querySelector('.applaunch')?.remove();
  // the catalog reflects it once kiln has suspended the desk
  setTimeout(() => { if (location.hash === '#/apps') appsView(); else if (panelFor) loadApps(panelFor); }, 2500);
}

// installed apps open in frames under sextant's top bar, each with a tab in
// the strip beside Network/Pals/Apps. Several can be open at once; they stay
// loaded while hidden. The strip fills up, tabs shrink, then it scrolls.
// Closing the one in view goes back to where it was opened from.
const LAUNCHED = new Map();   // url -> { title, frame, tab, back }
const appHash = (url) => '#/app/' + encodeURIComponent(url);
function launchApp(url, title, desk) {
  if (desk && VAN.can.includes('open')) return tell({ vantage: 'open', desk, path: url });
  if (!LAUNCHED.has(url)) {
    const back = location.hash && !location.hash.startsWith('#/app/') ? location.hash : '#/apps';
    const w = document.createElement('div');
    w.className = 'appframe'; w.hidden = true; w.setAttribute('role', 'region'); w.setAttribute('aria-label', title);
    w.innerHTML = `<div class="afbar"><b>${esc(title)}</b><span class="muted">${esc(url)}</span>
      <a href="${esc(url)}" target="_blank" rel="noopener" title="open in a new tab">new tab ↗</a>
      <button class="afclose" title="close (Esc)">✕ close</button></div>
      <iframe src="${esc(url)}" title="${esc(title)}"></iframe>`;
    document.body.appendChild(w);
    const t = document.createElement('a');
    t.href = appHash(url); t.className = 'apptab'; t.title = title;
    t.innerHTML = `<span>${esc(title)}</span><button class="afx" aria-label="close ${esc(title)}" title="close">✕</button>`;
    $('apptabs').appendChild(t);
    const x = (e) => { e.preventDefault(); e.stopPropagation(); closeApp(url); };
    w.querySelector('.afclose').onclick = x; t.querySelector('.afx').onclick = x;
    LAUNCHED.set(url, { title, frame: w, tab: t, back });
  }
  const h = appHash(url);
  if (location.hash === h) route(); else location.hash = h;
}
// a DM: in Vantage's own Messages if it has them, or else in Tlon. Tlon has no
// address that starts a DM (one it doesn't have yet is a blank page), so for
// somebody new we open its front page with their name ready to paste
async function message(ship) {
  if (VAN.can.includes('message')) return tell({ vantage: 'message', ship });
  const has = await fetch('/~/scry/chat/dm.json', { credentials: 'include' }).then((r) => r.json()).then((l) => l.includes(ship)).catch(() => true);
  if (has) return launchApp('/apps/groups/dm/' + ship, 'Tlon ' + ship, 'groups');
  const note = await copyText(ship) ? `${ship} copied: press + in Tlon and paste it` : `Press + in Tlon and enter ${ship}`;
  if ($('pingres')) $('pingres').textContent = note;
  launchApp('/apps/groups/', 'Tlon', 'groups');
  const a = LAUNCHED.get('/apps/groups/'); if (a) a.frame.querySelector('.afbar .muted').textContent = note;
}
function closeApp(url) {
  const a = LAUNCHED.get(url);
  if (!a) return;
  a.frame.remove(); a.tab.remove(); LAUNCHED.delete(url);
  if (location.hash === appHash(url)) location.hash = a.back;
}
// show one app (or none) and light its tab
function showApp(url) {
  for (const [u, a] of LAUNCHED) { a.frame.hidden = u !== url; a.tab.classList.toggle('on', u === url); }
  if (url) { placeFrame(); LAUNCHED.get(url)?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
// frames start below the top bar, whatever height it wraps to
function placeFrame() { const top = document.querySelector('.top').getBoundingClientRect().bottom + 'px'; for (const a of LAUNCHED.values()) a.frame.style.top = top; }
addEventListener('resize', placeFrame);
// a plain mouse wheel scrolls the tab strip sideways
$('apptabs').addEventListener('wheel', (e) => {
  const el = e.currentTarget;
  if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault(); el.scrollLeft += e.deltaY;
}, { passive: false });
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !location.hash.startsWith('#/app/')) return;
  e.stopPropagation(); closeApp(decodeURIComponent(location.hash.slice(6)));
}, true);

// ---------------------------------------------------------------- %pals

// panel tabs: remembered across selections
let panelTab = 'overview';
function showTab(t) {
  document.querySelectorAll('#panel [data-ptab]').forEach((b) => { b.classList.toggle('on', b.dataset.ptab === t); b.setAttribute('aria-selected', b.dataset.ptab === t); });
  document.querySelectorAll('#panel [data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t));
}

// eth addresses: short, click to copy, with an Etherscan link
const isAddr = (a) => /^0x[0-9a-f]{40}$/i.test(a || '');
function afact(k, a) {
  if (!isAddr(a)) return '';
  return `<div><dt>${k}</dt><dd class="addr"><button class="copy" data-copy="${esc(a)}" title="copy ${esc(a)}">${esc(a.slice(0, 6) + '…' + a.slice(-4))}</button><a href="#/owner/${esc(a.toLowerCase())}" title="every point this address controls" aria-label="every point this address controls">◎</a><a href="https://etherscan.io/address/${esc(a)}" target="_blank" rel="noopener noreferrer" title="open on Etherscan" aria-label="open on Etherscan">↗</a></dd></div>`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {}
  const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  ta.remove(); return ok;
}
$('panel').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const was = b.textContent, ok = await copyText(b.dataset.copy);
  b.textContent = ok ? 'copied' : 'copy failed'; b.classList.add('done');
  setTimeout(() => { b.textContent = was; b.classList.remove('done'); }, 1200);
});

function palParts(d) {
  if (!me?.pals || d.ship === me.ship) return { button: '', state: '' };
  let state;
  if (d.target && d.leech) state = '★ mutual pals';
  else if (d.target) state = 'you added them · ' + (d.palAck === true ? 'they got your request; waiting for them to add you back' : d.palAck === false ? 'they rejected the request' : "your request hasn't reached them yet");
  else if (d.leech) state = 'they added you · add them back to become mutuals';
  else state = '';
  const btn = d.target
    ? '<button id="palbtn" data-act="del">Remove pal</button>'
    : `<button id="palbtn" class="primary" data-act="add">${d.leech ? 'Add back' : 'Add pal'}</button>`;
  return { button: btn, state: `<span class="${d.target || d.leech ? 'pal' : 'muted'}">${esc(state)}</span>` };
}

async function palAction(d, node, add) {
  const pb = $('palbtn'); if (pb) { pb.disabled = true; pb.textContent = add ? 'adding…' : 'removing…'; }
  try {
    const r = await fetch(`${API}/pal/${d.ship}`, { method: add ? 'POST' : 'DELETE', credentials: 'include' });
    if (!r.ok) throw new Error(r.status === 403 ? 'log in to manage pals' : 'failed (' + r.status + ')');
    cache.delete('/ship/' + d.ship); cache.delete('/pals');
    const n = node || T?.byName.get(d.ship);
    if (n) { n.target = add; prep(n); }
    legend(); sky.dirty = true; kick();
    await new Promise((res) => setTimeout(res, 800));
    const fresh = await cget('/ship/' + d.ship);
    if (panelFor === d.ship) renderPanel(fresh, n || null);
  } catch (e) { if (pb) { pb.disabled = false; pb.textContent = e.message; } }
}

// ---------------------------------------------------------------- live status
//
// Ames only knows what it last heard, so on its own a ship's status goes
// stale (a ship last heard two weeks ago reads "dead" forever). While the
// map is open we keep sending the booted ships on screen, plus the selected
// one, to /api/status. For the owner the agent probes any it hasn't heard
// from in five minutes (a remote scry it cancels after 20s; silent ships
// back off up to a day, or 15 minutes if they answered this week, and at most 50 are out at once) and the next
// reads pick up the answers. While answers are pending a radar sweep turns
// over the galaxy or star in view, and each result lands with a blip.

const AUTO_MAX = 400, AUTO_EVERY = 10000, AUTO_BUSY = 3000;
const auto = { on: true, n: 0, live: 0, dead: 0, checking: 0, busy: false, sig: '', k: 0 };
try { auto.on = localStorage.getItem('sextant-auto') !== '0'; } catch {}
const inView = () => sky.drawn.filter((n) => n.life !== 0 && n.ship !== me?.ship).slice(0, AUTO_MAX);

const scanHud = subtitle;
function toggleAuto() {
  auto.on = !auto.on;
  try { localStorage.setItem('sextant-auto', auto.on ? '1' : '0'); } catch {}
  if (!auto.on) { auto.checking = 0; if (held.size) { for (const [n, r] of held) applyResult(n, r); held.clear(); afterApply(true); } }
  if (auto.on) refreshStatus();
}

// called after every frame: when the set of ships on screen settles, re-check
function viewMoved() {
  if (!auto.on) return;
  const d = sky.drawn, sig = d.length + ':' + (d[0]?.ship || '') + ':' + (d[d.length - 1]?.ship || '') + ':' + (sky.sel?.ship || '');
  if (sig === auto.sig) return;
  auto.sig = sig;
  clearTimeout(auto.k);
  auto.k = setTimeout(refreshStatus, 800);
}

async function refreshStatus() {
  if (!auto.on || auto.busy || document.hidden || !T || $('explore').hidden) return;
  const ships = inView();
  if (sky.sel && !ships.includes(sky.sel)) ships.push(sky.sel);
  if (!ships.length) { auto.n = auto.checking = 0; scanHud(); return; }
  auto.busy = true;
  try {
    const r = await fetch(API + '/status', {
      method: 'POST', credentials: 'include',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(ships.map((n) => n.ship)),
    });
    if (!r.ok) return;
    const res = await r.json();
    let live = 0, dead = 0, checking = 0, now = false;
    const t = performance.now();
    for (const n of ships) {
      const v = res[n.ship];
      if (!v) continue;
      const [st, last, probing] = v;
      const h = held.get(n), was = h ? h.st : n.status, wasLast = h ? h.last : n.last;
      const moved = was !== st || wasLast !== last, answered = n.probing && !probing;
      seen.set(n.ship, { status: st, last, t: Date.now() });
      n.probing = probing;
      if (st === 'live') live++; else if (st === 'dead') dead++;
      if (probing) checking++;
      if (!moved && !answered) continue;
      // hand it to the sweep, unless there's no sweep to wait for
      if (reduceMotion) { applyResult(n, { st, last }); now = true; }
      else held.set(n, { st, last, t: h ? h.t : t });
    }
    Object.assign(auto, { n: ships.length, live, dead, checking });
    if (now) afterApply(true);
    if (held.size || checking) kick();
  } catch {} finally { auto.busy = false; scanHud(); }
}
// poll quickly while answers are pending, slowly otherwise
(function tick() {
  refreshStatus().finally(() => setTimeout(tick, auto.checking ? AUTO_BUSY : AUTO_EVERY));
})();

// the map can be moved without the address changing, so going to the address we're already at still has to go there
const goTo = (h) => { if (location.hash === h) route(); else location.hash = h; };
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/"]');
  if (a && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.shiftKey && a.getAttribute('href') === location.hash) route();
});
function dive(n) { if (opens(n)) goTo('#/' + n.ship); }
function up() {
  const p = sky.ctx?.parentNode;
  goTo(p ? '#/' + p.ship : '#/');
}

async function ping(p) {
  const btn = $('ping'), out = $('pingres');
  btn.disabled = true; out.textContent = 'checking…';
  const labels = { yes: '✓ reachable', 'no-data': 'no data yet', 'no-dns': 'your ship has no DNS', 'no-our-galaxy': 'your galaxy is unreachable',
    'no-our-planet': 'your planet is unreachable', 'no-sponsor-hit': 'their sponsor sees them, but you can\'t', 'no-sponsor-miss': 'offline (their sponsor can\'t reach them either)',
    'no-their-galaxy': 'their galaxy is unreachable', crash: 'check crashed', 'setting-up': 'setting up…', 'trying-dns': 'checking DNS…', 'trying-local': 'checking your sponsor…',
    'trying-target': 'contacting ' + p + '…', 'trying-sponsor': 'asking their sponsor…' };
  try {
    const r0 = await fetch(`${API}/ping/${p}`, { method: 'POST', credentials: 'include' });
    if (r0.status === 403) { out.textContent = 'log in to run checks'; btn.disabled = false; return; }
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const r = await get('/ping/' + p);
      out.textContent = labels[r.result] || r.result;
      if ((r.state === 'complete' && r.at >= t0 - 2000) || Date.now() - t0 > 60000) break;
    }
  } catch (e) { out.textContent = 'error: ' + e.message; }
  btn.disabled = false;
}

// ---------------------------------------------------------------- route tracer
//
// The hops a packet climbs from us to a ship: up our sponsor chain to where
// it meets theirs (or galaxy to galaxy), then down. Tracing probes every hop
// at once; the map draws the route and the panel says where it breaks.

let trace = null; // { ship, hops, t0, poll }
const LANE = { direct: 'direct', relayed: 'via relay', none: 'no address', mesa: 'mesa', unknown: '', self: '' };

function hopRole(h, i, hops) {
  if (h.lane === 'self') return 'you';
  if (i === hops.length - 1) return 'target';
  const g = h.kind === 'galaxy';
  if (h.side === 'us') return g ? 'your galaxy' : 'your sponsor';
  if (h.side === 'both') return g ? 'shared galaxy' : 'shared sponsor';
  return g ? 'their galaxy' : 'their sponsor';
}
// the first hop that has finished without answering, or -1
const breakAt = (hops) => hops.findIndex((h, i) => i > 0 && h.lane !== 'self' && !h.waiting && h.status !== 'live');

async function startTrace(ship) {
  stopTrace();
  const el = $('trace');
  if (el) el.innerHTML = '<div class="muted">tracing…</div>';
  const r = await fetch(`${API}/trace/${ship}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  if (!r || !r.ok) { if (el) el.textContent = r && r.status === 403 ? 'log in to trace routes' : 'trace failed'; return; }
  trace = { ship, hops: await r.json(), t0: performance.now() };
  fitTrace(); renderTrace(); kick(); pollTrace();
}
function pollTrace() {
  const t = trace;
  if (!t) return;
  if (!t.hops.some((h) => h.waiting) || performance.now() - t.t0 > 30000) return;
  t.poll = setTimeout(async () => {
    try {
      const hops = await get('/trace/' + t.ship);
      if (trace !== t) return;
      t.hops = hops; landTrace(hops); renderTrace(); kick();
    } catch {}
    pollTrace();
  }, 1000);
}
function stopTrace() { if (trace) clearTimeout(trace.poll); trace = null; kick(); }

// what a trace learns about each hop is a real status: show it on the map
function landTrace(hops) {
  let any = false;
  for (const h of hops) {
    const n = T?.byName.get(h.ship);
    if (!n || h.waiting || (n.status === h.status && n.last === h.last)) continue;
    seen.set(h.ship, { status: h.status, last: h.last, t: Date.now() });
    applyResult(n, { st: h.status, last: h.last }); any = true;
  }
  if (any) afterApply(true);
}

// zoom out (or in) so every hop on the chart fits
function fitTrace() {
  const ns = trace.hops.map((h) => T?.byName.get(h.ship)).filter((n) => n && n.x != null);
  if (ns.length < 2) return;
  const xs = ns.map((n) => n.x), ys = ns.map((n) => n.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  flyTo((x0 + x1) / 2, (y0 + y1) / 2, fitZ(Math.max(x1 - x0, y1 - y0, 0.004) * 0.62));
}

function renderTrace() {
  const el = $('trace');
  if (!el || !trace || panelFor !== trace.ship) return;
  const hops = trace.hops, b = breakAt(hops), waiting = hops.filter((h) => h.waiting).length;
  const rows = hops.map((h, i) => {
    const bad = i === b, meta = h.waiting ? 'asking…' : [h.rtt != null ? h.rtt + 'ms' : h.status === 'live' ? '' : 'no answer', LANE[h.lane]].filter(Boolean).join(' · ');
    return `<div class="hop${bad ? ' bad' : ''}${h.waiting ? ' wait' : ''}">${h.lane === 'self' ? '<i class="dot live"></i>' : dot(h.waiting ? null : h.status)}<span class="role">${esc(hopRole(h, i, hops))}</span><a href="#/${esc(h.ship)}" title="${esc(h.ship)}">${esc(h.ship)}</a><span class="meta">${esc(meta)}</span></div>`;
  }).join('');
  let verdict = '', hi = null;
  const tgt = hops[hops.length - 1];
  if (waiting) verdict = `tracing… ${hops.length - 1 - waiting} of ${hops.length - 1} hops have answered`;
  else if (b < 0) verdict = `<b class="on">Route OK.</b> ${esc(tgt.ship)} answers${tgt.rtt != null ? ` in ${tgt.rtt}ms` : ''}.`;
  else {
    const h = hops[b], later = hops.slice(b + 1).find((x) => x.status === 'live');
    if (later) { verdict = `${esc(h.ship)} didn't answer, but ${esc(later.ship)} behind it did, so it's up. It has probably just never heard of your ship.`; hi = h.ship; }
    else if (h.lane === 'none' && h.kind === 'galaxy') verdict = `<b class="off">Breaks at ${esc(h.ship)}.</b> Your ship has no address for this galaxy (it has no DNS entry), so nothing under it can be reached from here.`;
    else if (b === hops.length - 1) verdict = `<b class="off">${esc(h.ship)} didn't answer.</b> Everything up to it is fine, so it's probably offline.`;
    else verdict = `<b class="off">Breaks at ${esc(h.ship)}</b> (${esc(hopRole(h, b, hops))}): no answer in 20s.`;
  }
  el.innerHTML = `<div class="hops">${rows}</div><p class="verdict">${verdict}</p>${hi ? `<button id="hibtn" title="Send ${esc(hi)} one hello, like |hi, so it learns of your ship">Say hi to ${esc(hi)}</button>` : ''}`;
  const hb = $('hibtn');
  if (hb) hb.onclick = async () => {
    hb.disabled = true; hb.textContent = 'saying hi…';
    const r = await fetch(`${API}/hi/${hi}`, { method: 'POST', credentials: 'include' }).catch(() => null);
    if (!r || !r.ok) { hb.textContent = r && r.status === 403 ? 'log in first' : 'failed'; return; }
    setTimeout(() => { if (trace && panelFor === trace.ship) startTrace(trace.ship); }, 2500);
  };
}

// the route on the map: solid up to the break, dashed after, a pulse
// running along the part that works, and a ring on every hop
function drawTrace(c, now) {
  const hops = trace.hops, b = breakAt(hops);
  const pts = [];
  hops.forEach((h, i) => {
    const n = T.byName.get(h.ship);
    if (!n || n.x == null) return;
    const [x, y] = toScreen(n.x, n.y);
    pts.push({ x, y, h, i, r: Math.max(n.sr || 0, 3) });
  });
  if (!pts.length) return;
  c.lineWidth = 2;
  for (let k = 1; k < pts.length; k++) {
    const p0 = pts[k - 1], p1 = pts[k], into = p1.i;
    const ok = b < 0 ? !p1.h.waiting : into < b;
    c.strokeStyle = ok ? P.live : into === b ? P.bad : P.muted;
    c.globalAlpha = ok ? 0.85 : 0.6;
    c.setLineDash(ok ? [] : [5, 5]);
    c.lineDashOffset = p1.h.waiting ? -now / 40 : 0;
    c.beginPath(); c.moveTo(p0.x, p0.y); c.lineTo(p1.x, p1.y); c.stroke();
  }
  c.setLineDash([]); c.lineDashOffset = 0;
  // pulse along the working stretch
  const good = pts.filter((p) => (b < 0 ? !p.h.waiting : p.i < b));
  if (good.length > 1 && !reduceMotion) {
    const seg = [];
    let L = 0;
    for (let k = 1; k < good.length; k++) { const d = Math.hypot(good[k].x - good[k - 1].x, good[k].y - good[k - 1].y); seg.push(d); L += d; }
    let at = ((now / 1800) % 1) * L, k = 0;
    while (k < seg.length - 1 && at > seg[k]) { at -= seg[k]; k++; }
    const f = seg[k] ? at / seg[k] : 0, a0 = good[k], a1 = good[k + 1];
    const x = a0.x + (a1.x - a0.x) * f, y = a0.y + (a1.y - a0.y) * f;
    c.globalAlpha = 1; c.fillStyle = P.live;
    c.beginPath(); c.arc(x, y, 3.5, 0, TAU); c.fill();
    c.globalAlpha = 0.25; c.beginPath(); c.arc(x, y, 8, 0, TAU); c.fill();
  }
  // hop rings and names
  c.font = '11px "JetBrains Mono", ui-monospace, Menlo, monospace'; c.textAlign = 'left';
  const placed = [];
  for (const p of pts) {
    const w = p.h.waiting, col = w ? P.ink : p.h.status === 'live' ? P.live : P.bad;
    c.globalAlpha = w ? 0.4 + 0.4 * Math.sin(now / 200) : 0.9;
    c.strokeStyle = col; c.lineWidth = 1.5;
    c.beginPath(); c.arc(p.x, p.y, p.r + 5, 0, TAU); c.stroke();
    // name only the galaxies and the target, and never on top of another
    if (!(p.h.kind === 'galaxy' || p.i === hops.length - 1)) continue;
    if (placed.some(([x, y]) => Math.abs(x - p.x) < 90 && Math.abs(y - p.y) < 14)) continue;
    placed.push([p.x, p.y]);
    c.globalAlpha = 1; c.lineWidth = 3.5; c.strokeStyle = P.bg; c.lineJoin = 'round';
    const label = p.h.ship.length > 16 ? p.h.ship.slice(0, 14) + '…' : p.h.ship;
    c.strokeText(label, p.x + p.r + 9, p.y + 4); c.fillStyle = col; c.fillText(label, p.x + p.r + 9, p.y + 4);
  }
  c.globalAlpha = 1; c.lineWidth = 1;
}

// ---------------------------------------------------------------- feed
//
// Azimuth events as %azimuth reports them (breaches, first boots, key
// changes, escapes, transfers), and the ships the owner watches. New
// events pop up on the map; a finished escape glides the ship to its new
// sponsor. Pending escape requests are drawn as dashed arcs.

let WATCHED = null;      // ships we watch
let EVENTS = [], evNewest = 0;
const glides = [];
const EVICO = { breach: '⟲', keys: '⚿', sponsor: '⇢', escape: '↝', owner: '⇄', layer2: '②' };
const EVNAME = { breach: 'breaches', keys: 'keys & boots', escape: 'escape requests', sponsor: 'escapes done', owner: 'transfers', layer2: 'layer 2' };

async function toggleWatch(d, node) {
  const b = $('watchbtn'), add = !d.watched;
  b.disabled = true;
  const r = await fetch(`${API}/watch/${d.ship}`, { method: add ? 'POST' : 'DELETE', credentials: 'include' }).catch(() => null);
  b.disabled = false;
  if (!r || !r.ok) { b.textContent = r && r.status === 403 ? 'log in first' : 'failed'; return; }
  d.watched = add; cache.delete('/ship/' + d.ship);
  if (!WATCHED) WATCHED = new Set();
  add ? WATCHED.add(d.ship) : WATCHED.delete(d.ship);
  b.classList.toggle('on', add); b.textContent = add ? '★ Watching' : '☆ Watch';
  drawFeed();
  kick();
}

async function pollEvents() {
  try {
    const ev = await get('/events');
    const newest = ev[0]?.at || 0;
    if (evNewest && newest > evNewest) {
      for (const e of ev.filter((x) => x.at > evNewest).slice(0, 4).reverse()) { toast(e); glideFor(e); }
    }
    evNewest = Math.max(evNewest, newest) || newest;
    EVENTS = ev;
    drawFeed();
  } catch {}
}
setInterval(() => { if (!document.hidden && me) pollEvents(); }, 60000);

function evLine(e) {
  return `<b>${esc(e.ship)}</b> ${esc(e.text)}`;
}
function toast(e) {
  const box = $('toasts');
  if (!box || $('explore').hidden) return;
  const a = document.createElement('a');
  a.className = 'toast'; a.href = '#/' + e.ship;
  a.innerHTML = `<span class="evico">${EVICO[e.what] || '•'}</span><span>${evLine(e)}</span>`;
  box.prepend(a);
  while (box.children.length > 4) box.lastChild.remove();
  setTimeout(() => { a.classList.add('out'); setTimeout(() => a.remove(), 700); }, 9000);
}
// a finished escape: the ship flies from where it sat to its new sponsor
function glideFor(e) {
  if (e.what !== 'sponsor' || !e.to || reduceMotion || !T) return;
  const n = T.byName.get(e.ship), h = T.byName.get(e.to);
  if (!n || !h || n.x == null || h.x == null) return;
  glides.push({ x0: n.x, y0: n.y, x1: h.x, y1: h.y, t0: performance.now(), n });
  kick();
}
function drawGlides(c, now) {
  for (let i = glides.length - 1; i >= 0; i--) {
    const g = glides[i], p = (now - g.t0) / 2600;
    if (p >= 1) { glides.splice(i, 1); continue; }
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const [a0, b0] = toScreen(g.x0, g.y0), [a1, b1] = toScreen(g.x1, g.y1);
    const mx = (a0 + a1) / 2 - (b1 - b0) * 0.25, my = (b0 + b1) / 2 + (a1 - a0) * 0.25;
    const q = (t) => [(1 - t) * (1 - t) * a0 + 2 * (1 - t) * t * mx + t * t * a1, (1 - t) * (1 - t) * b0 + 2 * (1 - t) * t * my + t * t * b1];
    c.strokeStyle = P.accent; c.lineWidth = 1.5; c.globalAlpha = 0.5 * (1 - p);
    c.beginPath();
    for (let t = Math.max(0, e - 0.25); t <= e; t += 0.02) { const [x, y] = q(t); t === Math.max(0, e - 0.25) ? c.moveTo(x, y) : c.lineTo(x, y); }
    c.stroke();
    const [x, y] = q(e);
    c.globalAlpha = 1; c.fillStyle = P.accent;
    c.beginPath(); c.arc(x, y, 4, 0, TAU); c.fill();
  }
  c.globalAlpha = 1;
}
// pending escape requests: a dashed arc from the ship to where it asked to go.
// Both ends come from map positions, not from what happens to be drawn this
// frame, so an arc doesn't blink as discs open, fade, or slide off screen.
// An end that isn't laid out (a hidden never-booted ship, a planet whose star
// hasn't loaded) stands in at its host. Short arcs fade out instead of popping.
let escCache = { size: -1, list: [] };
function escaping() {
  if (escCache.size !== T.byName.size) {
    escCache = { size: T.byName.size, list: [...T.byName.values()].filter((n) => n.escape) };
  }
  return escCache.list;
}
function anchor(n) {
  while (n && (n.x == null || n.hidden)) n = n.parentNode;
  return n;
}
function drawEscapes(c) {
  const one = new Set([sky.sel?.ship, sky.hover?.ship].filter(Boolean)); // both ways: leaving it, or asking to join it
  const list = showEsc ? escaping() : one.size ? escaping().filter((n) => one.has(n.ship) || one.has(n.escape)) : [];
  if (!list.length) return;
  c.save();
  c.lineWidth = 1; c.strokeStyle = P.accent; c.fillStyle = P.accent;
  for (const n of list) {
    const from = anchor(n), to = anchor(T.byName.get(n.escape));
    if (!from || !to || from === to) continue;
    const [a0, b0] = toScreen(from.x, from.y), [a1, b1] = toScreen(to.x, to.y);
    const len = Math.hypot(a1 - a0, b1 - b0);
    const fade = clamp((len - 6) / 40, 0, 1);
    if (fade <= 0) continue;
    const mx = (a0 + a1) / 2 - (b1 - b0) * 0.2, my = (b0 + b1) / 2 + (a1 - a0) * 0.2;
    // skip arcs whose box misses the view entirely
    const x0 = Math.min(a0, a1, mx), x1 = Math.max(a0, a1, mx), y0 = Math.min(b0, b1, my), y1 = Math.max(b0, b1, my);
    if (x1 < -10 || y1 < -10 || x0 > sky.w + 10 || y0 > sky.h + 10) continue;
    c.globalAlpha = (matches(n) ? 0.5 : 0.1) * fade;
    c.setLineDash([4, 4]); c.lineDashOffset = 0;
    c.beginPath(); c.moveTo(a0, b0); c.quadraticCurveTo(mx, my, a1, b1); c.stroke();
    c.setLineDash([]);
    c.beginPath(); c.arc(a1, b1, 2.5, 0, TAU); c.fill();
  }
  c.restore();
}
// watched ships wear a small four-point marker
function drawWatched(c) {
  if (!WATCHED?.size) return;
  c.strokeStyle = P.accent; c.lineWidth = 1.3; c.globalAlpha = 0.9;
  for (const n of sky.drawn) {
    if (!WATCHED.has(n.ship)) continue;
    const r = n.sr + 7;
    c.beginPath();
    for (let q = 0; q < 4; q++) {
      const a = Math.PI / 4 + (q * TAU) / 4;
      c.moveTo(n.sx + Math.cos(a) * r, n.sy + Math.sin(a) * r);
      c.lineTo(n.sx + Math.cos(a) * (r + 4), n.sy + Math.sin(a) * (r + 4));
    }
    c.stroke();
  }
  c.globalAlpha = 1;
}

// the feed: a card under the ship list on the Network page. Azimuth
// events (filtered by kind), with the ships we watch along the top.
const feedUi = { kind: '' };
function drawFeed() {
  const el = $('feed');
  if (!el) return;
  if (!$('evr')) {
    el.innerHTML = `<div class="evhd"><select id="evk" aria-label="Event kind"></select></div>
      <div class="evrows" id="evr"></div>`;
    $('evk').onchange = (e) => { feedUi.kind = e.target.value; drawFeed(); };
  }
  const counts = {};
  for (const e of EVENTS) counts[e.what] = (counts[e.what] || 0) + 1;
  $('evk').innerHTML = [`<option value="">Everything (${EVENTS.length})</option>`,
    ...Object.keys(EVNAME).filter((k) => counts[k]).map((k) => `<option value="${k}">${EVICO[k]} ${EVNAME[k]} (${counts[k]})</option>`)].join('');
  if (feedUi.kind && !counts[feedUi.kind]) feedUi.kind = '';
  $('evk').value = feedUi.kind;
  const rows = EVENTS.filter((e) => !feedUi.kind || e.what === feedUi.kind);
  $('evr').innerHTML = rows.length ? rows.slice(0, 300).map((e) => `<a class="evrow${WATCHED?.has(e.ship) ? ' watched' : ''}" href="#/${esc(e.ship)}"><span class="t" title="${esc(new Date(e.at).toLocaleString())}">${esc(shortAgo(e.at))}</span><span class="evico">${EVICO[e.what] || '•'}</span><span>${evLine(e)}</span></a>`).join('')
    : '<div class="evnote muted">Nothing yet. Azimuth events show up here as they happen.</div>';
}

async function ownerView(addr) {
  setTab(''); mapMode(false);
  if (!/^0x[0-9a-f]{40}$/.test(addr)) { $('view').innerHTML = '<section class="card err">That isn\'t an Ethereum address.</section>'; return; }
  $('view').innerHTML = '<section class="card"><div class="muted evnote">scanning azimuth…</div></section>';
  const pts = await get('/owner/' + addr);
  if (location.hash !== '#/owner/' + addr) return;
  const by = (k) => pts.filter((p) => p.kind === k).length;
  const owns = pts.filter((p) => p.roles.includes('owner')).length;
  $('view').innerHTML = `<section class="card"><div class="ownhead">
      <code>${esc(addr)}</code>
      <span class="stats">${owns} owned · ${pts.length - owns} as proxy only · ${['galaxy', 'star', 'planet'].map((k) => `${by(k)} ${k}${by(k) === 1 ? '' : 's'}`).join(' · ')}</span>
      <button id="ownmap" ${pts.length ? '' : 'disabled'}>Highlight on the map</button>
      <a href="https://etherscan.io/address/${esc(addr)}" target="_blank" rel="noopener noreferrer">Etherscan ↗</a>
    </div><div id="ol"></div></section>`;
  list($('ol'), 'Points', pts, 'This address controls no points.');
  $('ownmap').onclick = () => {
    OWNER = addr; OWNED = new Set(pts.map((p) => p.ship)); OWNED_HOSTS = new Set();
    for (const p of pts) for (let h = p.sponsor || p.parent; h; ) { if (OWNED_HOSTS.has(h)) break; OWNED_HOSTS.add(h); const n = T?.byName.get(h); h = n?.parentNode?.ship; }
    sky.dirty = true;
    location.hash = '#/';
    setTimeout(legend, 300);
  };
}

// ---------------------------------------------------------------- list view

const shortAgo = (ms) => (ms ? ago(ms).replace(' ago', '') : '');
function row(s) {
  const cold = s.life === 0 || (s.life == null && !s.status);
  const pal = s.target && s.leech ? '<span class="pals" title="mutual pal">★</span>' : s.target || s.leech ? '<span class="pals" title="pal">☆</span>' : '';
  const meta = s.life === 0 ? 'no keys' : (s.status === 'live' || s.status === 'stale') && s.last ? shortAgo(s.last) : (s.kind === 'star' && s.n ? s.n.toLocaleString() + 'p' : '');
  return `<a class="row${cold ? ' cold' : ''}${s.adopted ? ' adopted' : ''}" href="#/${esc(s.ship)}" data-ship="${esc(s.ship)}" title="${esc(s.ship)}${s.adopted ? ' · adopted from ' + esc(s.origin) : ''}">${dot(s.status)}<span class="nm">${esc(s.ship)}</span>${pal}<span class="meta">${esc(meta)}</span></a>`;
}

// .extra: optional controls for the header ({ html, wire(el) }), kept across redraws
function list(el, title, ships, emptyMsg, extra = null) {
  const filters = { all: () => true, live: (s) => s.status === 'live', booted: (s) => s.life > 0, pals: (s) => s.target || s.leech };
  let mode = 'all', cap = RENDER_CAP;
  const draw = () => {
    const rows = ships.filter(filters[mode]);
    const live = ships.filter(filters.live).length;
    el.innerHTML = `
      <div class="lhead">
        <div class="${extra ? 'lrow' : ''}"><div class="ltitle"><h2>${esc(title)}</h2><span class="count">${rows.length.toLocaleString()}${live ? ` · <b class="on">${live} live</b>` : ''}</span></div>
        ${extra ? extra.html : ''}</div>
        ${ships.length > 12 ? '<div class="seg" role="tablist">' : ''}${(ships.length > 12 ? Object.keys(filters) : []).map((f) => `<button role="tab" data-f="${f}" class="${f === mode ? 'on' : ''}" aria-selected="${f === mode}">${f}</button>`).join('')}${ships.length > 12 ? '</div>' : ''}
      </div>
      <div class="rows">${rows.length ? rows.slice(0, cap).map(row).join('') : `<div class="empty">${esc(emptyMsg)}</div>`}
      ${rows.length > cap ? `<button class="more">show ${Math.min(RENDER_CAP, rows.length - cap)} more of ${(rows.length - cap).toLocaleString()}</button>` : ''}</div>`;
    el.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { mode = b.dataset.f; cap = RENDER_CAP; draw(); }));
    const more = el.querySelector('.more');
    if (more) more.onclick = () => { cap += RENDER_CAP; draw(); };
    if (extra?.wire) extra.wire(el);
  };
  draw();
  hoverRows(el);
}
// hovering a row lights the ship up on the map
function hoverRows(el) {
  el.onmouseover = (e) => {
    const r = e.target.closest('.row'); const n = r && T?.byName.get(r.dataset.ship);
    if (n !== sky.hover) { sky.hover = n && !n.hidden ? n : null; kick(); }
  };
  el.onmouseleave = () => { if (sky.hover) { sky.hover = null; kick(); } };
}

// the list beside the map: what's in view, filtered the same way as the map
let listedFor, listCap = 300;
const rowMeta = (n) => (n.life === 0 ? 'never booted' : n.kind === 'galaxy' ? n.ns.toLocaleString() : n.kind === 'star' ? (n.n ? n.n.toLocaleString() : '') : n.status === 'live' && n.last ? shortAgo(n.last) : '');
function listFor(ctx) {
  if (!T || (listedFor === ctx && (!ctx || ctx.loaded || ctx.kind === 'galaxy'))) return;
  const el = $('list'), same = el._ctx === ctx, top = same ? el.scrollTop : 0;
  if (!same) listCap = 300;
  listedFor = ctx; el._ctx = ctx; browseHead();
  const kids = ctx ? ctx.kids : T.gals, rows = kids.filter(matches), what = !ctx ? 'stars' : ctx.kind === 'galaxy' ? 'planets' : '';
  el.innerHTML = `${rows.length && what ? `<div class="shd"><span>${rows.length === kids.length ? plural(rows.length, 'ship') : `${rows.length.toLocaleString()} of ${kids.length.toLocaleString()}`}</span><span>${what}</span></div>` : ''}
    ${rows.slice(0, listCap).map((n) => `<a class="srw${n.c === 'live' ? ' live' : ''}" href="#/${esc(n.ship)}" data-ship="${esc(n.ship)}">${dot(n.status)}<span class="nm">${esc(n.ship)}</span>${n.pal ? '<span class="pals" title="pal">★</span>' : ''}<span class="meta">${esc(rowMeta(n))}</span></a>`).join('')}
    ${rows.length > listCap ? `<button class="more">Show more of ${rows.length.toLocaleString()}</button>` : ''}
    ${rows.length ? '' : `<div class="empty">${kids.length ? 'None here' : ctx.loaded || !ctx.n ? 'Sponsors no ships' : 'Reading its planets'}</div>`}`;
  const more = el.querySelector('.more'); if (more) more.onclick = () => { listCap += 600; listedFor = undefined; listFor(ctx); };
  el.scrollTop = top;
}
$('list').onclick = (e) => { // a second click on where you are, or on a ship with nothing under it, still tells you about it
  const a = e.target.closest('.srw'), n = a && T.byName.get(a.dataset.ship);
  if (n && !openable(n)) { e.preventDefault(); location.hash === '#/' + n.ship ? select(n) : (location.hash = '#/' + n.ship); }
};
let bTab = 'ships';
function browseTab(t) {
  bTab = t; $('list').hidden = t !== 'ships'; $('feed').hidden = t !== 'feed';
  document.querySelectorAll('.btabs button').forEach((b) => { b.classList.toggle('on', b.dataset.b === t); b.setAttribute('aria-selected', b.dataset.b === t); });
}
document.querySelector('.btabs').onclick = (e) => { const b = e.target.closest('button'); if (b) browseTab(b.dataset.b); };
browseTab('ships');

// ---------------------------------------------------------------- routing

function setTab(t) { document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === t)); }
function mapMode(on) { $('explore').hidden = !on; $('view').hidden = on; if (on) resize(); }
const overlay = (msg) => { $('loading').hidden = !msg; if (msg) $('loading').textContent = msg; };

// how to get around, the first time only
function hint() {
  try { if (localStorage.getItem('sextant-hinted')) return; } catch { return; }
  const el = document.createElement('div'); el.className = 'hintpop';
  el.innerHTML = `<span>${matchMedia('(pointer: coarse)').matches ? 'Pinch to zoom. Tap a ship to see it, and again to go in.' : 'Scroll to zoom, drag to move. Click a ship to see it, and again to go in. Esc goes back out.'}</span><button class="btn">Got it</button>`;
  el.lastChild.onclick = () => { el.remove(); try { localStorage.setItem('sextant-hinted', '1'); } catch {} };
  $('stage').append(el);
}

async function ensureTree() {
  if (T) return;
  overlay('reading the sponsorship tree from azimuth…');
  T = buildTree(await get('/tree'));
  overlay(null);
  legend(); hint(); listFor(null);
  loadPeers();
  sky.dirty = true; kick();
}

// find a ship on the chart, loading its sponsor's planets if needed
async function locate(name) {
  if (T.byName.has(name)) return T.byName.get(name);
  const d = await cget('/ship/' + name);
  if (d.kind === 'planet' && d.sponsor && T.byName.has(d.sponsor)) {
    const sp = T.byName.get(d.sponsor);
    if (!sp.loaded) { loading.clear(); await ensureKids(sp); }
    return T.byName.get(name) || null;
  }
  if ((d.kind === 'moon' || d.kind === 'comet') && d.parent) return locate(d.parent);
  return null;
}

// a link with ?info before the # (Messages in Vantage uses it) is about the ship
// itself: open its details even if it has ships to go into. Good for one trip
const asksInfo = (at) => /[?&]info\b/.test(at);
let firstRoute = true, wantInfo = asksInfo(location.search);
if (wantInfo) history.replaceState(history.state, '', location.pathname + location.hash);
async function route() {
  const info = wantInfo; wantInfo = false;
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  try {
    if (!me) {
      me = await get('/me');
      try { const mine = await get('/ship/' + me.ship); myChain = new Set(mine.chain); } catch {}
    }
    if (h.startsWith('app/')) {
      const url = h.slice(4);
      if (!LAUNCHED.has(url)) { location.replace('#/apps'); return; }
      showApp(url); setTab(''); return;
    }
    showApp(null);
    if (h === 'pals') return await pals();
    if (h === 'peers') { location.replace('#/pals'); return; }
    if (h === 'apps') return await appsView();
    if (h === 'feed') { location.replace('#/'); return; }
    if (h.startsWith('owner/')) return await ownerView(h.slice(6).toLowerCase());
    if (!WATCHED) { try { WATCHED = new Set((await get('/watch')).map((x) => x.ship)); } catch { WATCHED = new Set(); } }
    if (!evNewest) pollEvents(); else drawFeed();
    setTab('net'); mapMode(true);
    await ensureTree();
    const instant = firstRoute; firstRoute = false;
    if (!h.startsWith('~')) { select(null); flyToNode(null, instant); return; }
    const n = await locate(h);
    if (n && n.hidden) {
      flyToNode(n.parentNode, instant);
      sky.sel = null; panelFor = h;
      renderPanel(await cget('/ship/' + h), null);
    } else if (n) {
      flyToNode(n, instant);
      if (n.ship === h && (info || !opens(n))) select(n); else if (sky.sel) select(null); // going in: its ships, not its details
    } else {
      sky.sel = null; panelFor = h;
      renderPanel(await cget('/ship/' + h));
    }
  } catch (e) {
    overlay(null);
    if (e.message !== 'login') { mapMode(false); $('view').innerHTML = `<section class="card err">Couldn't load: ${esc(e.message)}</section>`; }
  }
}

// pals and peers on one page: %pals on the left, every ship we know on the right
async function pals() {
  setTab('pals'); mapMode(false);
  if (!$('wl')) $('view').innerHTML = '<div class="empty">Reading your pals and peers</div>';
  const [ps, pe, w] = await Promise.all([me?.pals ? cget('/pals', 15000) : null, cget('/peers', 15000).catch(() => []), get('/watch').catch(() => [])]);
  if (location.hash !== '#/pals') return;
  WATCHED = new Set(w.map((x) => x.ship));
  pe.sort((a, b) => (b.status === 'live') - (a.status === 'live') || (b.last || 0) - (a.last || 0));
  $('view').innerHTML = `<div class="palsgrid"><div class="palcol"><section class="card watchcard" id="wl"></section>${ps
    ? '<section class="card" id="m"></section><section class="card" id="o"></section><section class="card" id="i"></section>'
    : `<section class="card empty">%pals isn't running on ${esc(me?.ship)}. Install it with <code>|install ~paldev %pals</code>.</section>`}</div>
    <div class="palcol"><section class="card peerscard" id="p"></section></div></div>`;
  if (ps) {
    list($('m'), 'Mutuals', ps.filter((s) => s.target && s.leech), 'No mutual pals yet.');
    list($('o'), 'You added', ps.filter((s) => s.target && !s.leech), 'Nobody waiting', {
      html: `<form class="allyform palform" autocomplete="off"><input placeholder="Add a pal" spellcheck="false" aria-label="Ship to add as a pal"><button>Add</button><span class="muted palnote"></span></form>`,
      wire: (el) => (el.querySelector('.palform').onsubmit = (e) => { e.preventDefault(); addPal(e.target); }),
    });
    const pend = ps.filter((s) => s.leech && !s.target); $('i').hidden = !pend.length;
    list($('i'), 'Added you', pend, 'none');
  }
  peerTree($('p'), pe);
  drawWatch(w);
}

// peers, densely: every galaxy is a band (open by default) holding a grid
// of tiles for the stars it sponsors. A star's tile carries a field of
// pips, one per peer under it, live first; opening it spreads its planets
// out as chips across the band. Moons follow their planet. Ships in between
// that aren't peers themselves are dimmed. Sorted most-live first by default.
const ptUi = { mode: 'tree', show: 'all', sort: 'live', open: new Set(), shut: new Set() };
try { const v = JSON.parse(localStorage.getItem('sextant-peers') || '{}'); for (const k of ['mode', 'show', 'sort']) if (v[k]) ptUi[k] = v[k]; } catch {}
const PIPS = 120;
const stKey = (st) => (st === 'live' || st === 'stale' || st === 'dead' ? st : 'none');
function peerTree(el, peers) {
  const by = new Map(peers.map((p) => [p.ship, { ...p, peer: true }]));
  const up = (p) => (p.kind === 'galaxy' ? null : p.sponsor && p.sponsor !== p.ship ? p.sponsor : p.parent || null);
  for (const p of [...by.values()]) {
    let u = up(p);
    while (u && !by.has(u)) { const q = { ship: u, kind: u.length <= 4 ? 'galaxy' : u.length <= 7 ? 'star' : 'planet', peer: false }; by.set(u, q); u = up(q); }
  }
  for (const p of by.values()) p.kids = [];
  const roots = [];
  for (const p of by.values()) { const u = up(p); (u && by.has(u) ? by.get(u).kids : roots).push(p); }
  const keep = (p) => p.peer && (ptUi.show === 'all' || (ptUi.show === 'live' ? p.status === 'live' : p.target || p.leech));
  // subtree totals: peers, live, last answer, and how many of each status below
  const tot = (p) => {
    const k = keep(p);
    p.n = k ? 1 : 0; p.lv = k && p.status === 'live' ? 1 : 0; p.rec = k ? p.last || 0 : 0; p.pl = k && (p.target || p.leech) ? 1 : 0;
    p.st = { live: 0, stale: 0, dead: 0, none: 0 };
    p.old = k ? p.checked || 0 : Infinity; p.ns = k && isStale(p) ? 1 : 0;
    for (const c of p.kids) { tot(c); p.old = Math.min(p.old, c.old); p.ns += c.ns; p.n += c.n; p.lv += c.lv; p.pl += c.pl; p.rec = Math.max(p.rec, c.rec); for (const s in p.st) p.st[s] += c.st[s]; if (keep(c)) p.st[stKey(c.status)]++; }
  };
  roots.forEach(tot);
  const ord = {
    name: (a, b) => (a.idx ?? 0) - (b.idx ?? 0) || a.ship.localeCompare(b.ship),
    live: (a, b) => b.lv - a.lv || (b.status === 'live') - (a.status === 'live') || b.n - a.n || (b.rec || 0) - (a.rec || 0) || a.ship.localeCompare(b.ship),
    peers: (a, b) => b.n - a.n || b.lv - a.lv || a.ship.localeCompare(b.ship),
    recent: (a, b) => b.rec - a.rec || a.ship.localeCompare(b.ship),
  }[ptUi.sort] || ((a, b) => b.lv - a.lv);
  const sorted = (list) => list.filter((x) => x.n).sort(ord);
  const save = () => { try { localStorage.setItem('sextant-peers', JSON.stringify({ mode: ptUi.mode, show: ptUi.show, sort: ptUi.sort })); } catch {} };
  // %pals: ★ mutual, ☆ we added them (waiting), ⇠ they added us (pending)
  const pk = (p) => (p.target && p.leech ? 'm' : p.target ? 'o' : p.leech ? 'i' : '');
  const PALS = { m: ['★', 'mutual pal'], o: ['☆', 'you added them; waiting on them'], i: ['⇠', 'added you; add them back to be mutuals'] };
  const pal = (p) => { const k = pk(p); return k ? `<span class="pals p${k}" title="${PALS[k][1]}">${PALS[k][0]}</span>` : ''; };
  const pcls = (p) => (pk(p) ? ' pal p' + pk(p) : '');
  const nm = (p) => `<a class="nm" href="#/${esc(p.ship)}" title="${esc(p.ship)}${p.peer ? '' : ' · not a peer itself'}">${esc(p.ship)}</a>`;
  const cnt = (p) => `${p.pl - (pk(p) ? 1 : 0) > 0 ? `<span class="palct" title="${p.pl - (pk(p) ? 1 : 0)} pal${p.pl - (pk(p) ? 1 : 0) === 1 ? '' : 's'} under ${esc(p.ship)}">★${p.pl - (pk(p) ? 1 : 0)}</span>` : ''}<span class="meta" title="${p.lv} live of ${p.n} peer${p.n === 1 ? '' : 's'} here">${p.lv ? `<b class="on">${p.lv.toLocaleString()}</b>` : '0'}/${p.n.toLocaleString()}</span>`;
  const ago_ = (p) => `<span class="meta">${esc(p.status === 'live' && p.last ? shortAgo(p.last) : '')}</span>`;
  // one pip per peer; past PIPS, each pip stands for several, keeping the
  // mix of live and offline in proportion (largest remainder) so a big
  // branch never shows only its first colour
  const pips = (st) => {
    const ks = ['live', 'stale', 'dead', 'none'], all = ks.reduce((t, k) => t + st[k], 0);
    if (!all) return '';
    const per = Math.ceil(all / PIPS), slots = Math.ceil(all / per);
    const raw = ks.map((k) => (st[k] / all) * slots), n = raw.map(Math.floor);
    let left = slots - n.reduce((a, b) => a + b, 0);
    raw.map((r, i) => [r - n[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0 && st[ks[i]]) { n[i]++; left--; } });
    // a status that's there at all gets at least one pip
    ks.forEach((k, i) => { if (st[k] && !n[i]) { const j = n.indexOf(Math.max(...n)); n[j]--; n[i] = 1; } });
    const tip = `${st.live} live · ${st.dead} offline${st.stale ? ` · ${st.stale} quiet` : ''}${st.none ? ` · ${st.none} not checked` : ''}${per > 1 ? ` · each pip is ~${per} ships` : ''}`;
    return `<div class="pips" title="${tip}">${ks.map((k, i) => `<i class="pip ${k}"></i>`.repeat(n[i])).join('')}${per > 1 ? `<span class="more">×${per}</span>` : ''}</div>`;
  };
  // one ship as a chip; a planet's moons ride along behind it
  const chip = (p) => [`<div class="chip${keep(p) ? '' : ' via'}${pcls(p)}" data-ship="${esc(p.ship)}">${dot(p.peer ? p.status : null)}${nm(p)}${pal(p)}${ago_(p)}</div>`,
    ...sorted(p.kids).map((m) => `<div class="chip moon${pcls(m)}" data-ship="${esc(m.ship)}"><span class="mk">↳</span>${dot(m.status)}${nm(m)}${pal(m)}${ago_(m)}</div>`)].join('');
  // a star (or anything with ships under it) as a tile; open, it spans the band
  const tile = (p) => {
    const kids = sorted(p.kids);
    if (!kids.length) return chip(p);
    const open = ptUi.open.has(p.ship);
    return `<div class="tile${open ? ' open' : ''}${p.peer ? '' : ' via'}${pcls(p)}" data-ship="${esc(p.ship)}">
      <div class="thead"><button class="caret" data-t="${esc(p.ship)}" aria-expanded="${open}" aria-label="${open ? 'close' : 'open'} ${esc(p.ship)}">${open ? '▾' : '▸'}</button>${dot(p.peer ? p.status : null)}${nm(p)}${pal(p)}${cnt(p)}</div>
      ${open ? `<div class="chips">${kids.map(chip).join('')}</div>` : pips(p.st)}</div>`;
  };
  const band = (g) => {
    const shut = ptUi.shut.has(g.ship), kids = sorted(g.kids);
    const share = g.n ? Math.round((100 * g.lv) / g.n) : 0;
    return `<section class="band${shut ? ' shut' : ''}${pcls(g)}" data-ship="${esc(g.ship)}" style="--share:${share}%">
      <div class="bhead">${kids.length ? `<button class="caret" data-g="${esc(g.ship)}" aria-expanded="${!shut}" aria-label="${shut ? 'open' : 'close'} ${esc(g.ship)}">${shut ? '▸' : '▾'}</button>` : '<span class="caret"></span>'}
        ${dot(g.peer ? g.status : null)}${nm(g)}${pal(g)}<span class="bar" title="${share}% of the peers under ${esc(g.ship)} are live"><i></i></span>${age(g)}${cnt(g)}
        <button class="rb" data-rg="${esc(g.ship)}" title="recheck every peer under ${esc(g.ship)} now">↻</button></div>
      ${!shut && kids.length ? `<div class="tiles">${kids.map(tile).join('')}</div>` : ''}
      ${shut && kids.length ? pips(g.st) : ''}</section>`;
  };
  // how long since the stalest peer in a branch was checked
  const age = (p) => {
    if (!p.n) return '';
    const t = p.old, cls = !t ? 'stale' : ageClass(t), txt = !t ? 'never' : shortAgo(t);
    const sw = SWEEP.running && SWEEP.scope.has(p.ship) ? ' sweeping' : '';
    return `<span class="age ${cls}${sw}" title="${p.ns ? `${p.ns} of ${p.n} not checked in the last hour; ` : 'all checked within the hour; '}oldest check ${!t ? 'never' : ago(t)}">⟳ ${esc(txt)}</span>`;
  };
  let cap = RENDER_CAP;
  const draw = () => {
    const all = [...by.values()].filter(keep);
    const live = all.filter((p) => p.status === 'live').length;
    const npal = all.filter((p) => p.target || p.leech).length;
    let body;
    if (ptUi.mode === 'tree') body = sorted(roots).map(band).join('');
    else {
      const fl = all.map((p) => ({ ...p, kids: [], n: 1, lv: p.status === 'live' ? 1 : 0, rec: p.last || 0 })).sort(ord);
      body = `<div class="chips flat">${fl.slice(0, cap).map(chip).join('')}</div>${fl.length > cap ? `<button class="more">show more of ${(fl.length - cap).toLocaleString()}</button>` : ''}`;
    }
    const anyOpen = sorted(roots).some((g) => !ptUi.shut.has(g.ship));
    el.innerHTML = `<div class="lhead">
        <div class="ltitle"><h2>Peers</h2><span class="count">${all.length.toLocaleString()}${live ? ` · <b class="on">${live} live</b>` : ''}${npal ? ` · <b class="palc">★ ${npal} pal${npal === 1 ? '' : 's'}</b>` : ''}</span></div>
        <div class="ptctl">
          <div class="seg">${['tree', 'flat'].map((m) => `<button data-m="${m}" class="${ptUi.mode === m ? 'on' : ''}">${m}</button>`).join('')}</div>
          <div class="seg">${['all', 'live', 'pals'].map((m) => `<button data-s="${m}" class="${ptUi.show === m ? 'on' : ''}">${m}</button>`).join('')}</div>
          <select class="ptsort" aria-label="Sort peers">${[['live', 'most live'], ['peers', 'most peers'], ['recent', 'last answered'], ['name', 'by name']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
          ${ptUi.mode === 'tree' ? `<button class="ptall">${anyOpen ? 'Fold' : 'Unfold'}</button>` : ''}
        </div>
        <div class="fresh">${freshLine(all)}</div></div>
      <div class="ptree">${body || '<div class="empty">No peers match.</div>'}</div>`;
    el.querySelector('.ptsort').value = ptUi.sort;
    el.querySelector('.ptsort').onchange = (e) => { ptUi.sort = e.target.value; save(); peerTree(el, peers); };
    el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { ptUi.mode = b.dataset.m; save(); cap = RENDER_CAP; draw(); }));
    el.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { ptUi.show = b.dataset.s; save(); peerTree(el, peers); }));
    const pa = el.querySelector('.ptall');
    if (pa) pa.onclick = () => { if (anyOpen) roots.forEach((g) => ptUi.shut.add(g.ship)); else ptUi.shut.clear(); draw(); };
    const more = el.querySelector('.ptree > .more');
    if (more) more.onclick = () => { cap += RENDER_CAP; draw(); };
    const as = el.querySelector('.autosel');
    if (as) as.onchange = () => setAutoSweep(as);
    const sb = el.querySelector('.sweepbtn');
    if (sb) sb.onclick = () => (SWEEP.running ? stopSweep() : startSweep(all.filter(isStale), null));
  };
  el.onclick = (e) => {
    const rg = e.target.closest('[data-rg]');
    if (rg) {
      const g = by.get(rg.dataset.rg), list = [];
      const walk = (p) => { if (keep(p)) list.push(p); p.kids.forEach(walk); };
      if (g) walk(g);
      startSweep(list, g.ship);
      return;
    }
    const c = e.target.closest('[data-t],[data-g]');
    if (!c) return;
    const sc = el.querySelector('.ptree').scrollTop;
    if (c.dataset.g) { const g = c.dataset.g; ptUi.shut.has(g) ? ptUi.shut.delete(g) : ptUi.shut.add(g); }
    else { const t = c.dataset.t; ptUi.open.has(t) ? ptUi.open.delete(t) : ptUi.open.add(t); }
    draw(); el.querySelector('.ptree').scrollTop = sc;
  };
  el.onmouseover = (e) => {
    const r = e.target.closest('[data-ship]'); const n = r && T?.byName.get(r.dataset.ship);
    if (n !== sky.hover) { sky.hover = n && !n.hidden ? n : null; kick(); }
  };
  SWEEP.redraw = () => { if (!el.isConnected) return; const sc = el.querySelector('.ptree')?.scrollTop || 0; peerTree(el, peers); el.querySelector('.ptree').scrollTop = sc; };
  SWEEP.peers = peers;
  draw();
}

// freshness: when each peer was last asked (a probe sent), not when it last
// answered. Fresh within 15 minutes, aging within the hour, stale after.
const FRESH = 15 * 60e3, STALE = 60 * 60e3;
const isStale = (p) => !p.checked || Date.now() - p.checked > STALE;
const ageClass = (t) => (Date.now() - t < FRESH ? 'fresh' : Date.now() - t < STALE ? 'aging' : 'stale');
function freshLine(all) {
  const now = Date.now();
  const f = all.filter((p) => p.checked && now - p.checked < FRESH).length;
  const a = all.filter((p) => p.checked && now - p.checked >= FRESH && now - p.checked < STALE).length;
  const st = all.length - f - a;
  const pct = (x) => (all.length ? Math.round((100 * x) / all.length) : 0);
  const bar = `<span class="fbar" title="${f} checked in the last 15 min · ${a} in the last hour · ${st} longer ago or never"><i class="fresh" style="width:${pct(f)}%"></i><i class="aging" style="width:${pct(a)}%"></i></span>`;
  const btn = SWEEP.running
    ? `<span class="muted">rechecking${SWEEP.label ? ' ' + esc(SWEEP.label) : ''} · ${SWEEP.done.toLocaleString()} of ${SWEEP.total.toLocaleString()} · ${SWEEP.out.size} out</span><button class="sweepbtn">stop</button>`
    : st ? `<button class="sweepbtn" title="ask every peer not checked in the last hour, stalest first, at most 50 at a time">recheck ${st.toLocaleString()} stale</button>` : '<span class="muted">all checked within the hour</span>';
  return `${bar}<span class="muted">${pct(f + a)}% checked within the hour</span>${btn}${autoSel()}`;
}
// the agent's own background sweep: every peer re-asked at least this often,
// whether or not the page is open
const AUTO_SWEEP = [[0, 'off'], [10800, '3h'], [21600, '6h'], [86400, '1d']];
const autoSel = () => `<label class="autosweep muted" title="sextant rechecks peers in the background, a few at a time, so none goes longer than this unchecked">auto <select class="autosel" aria-label="Background recheck">${AUTO_SWEEP.map(([v, t]) => `<option value="${v}"${(me?.sweep || 0) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
async function setAutoSweep(sel) {
  const v = +sel.value, was = me?.sweep || 0;
  const r = await fetch(`${API}/sweep/${v ? '~s' + v : 'off'}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  if (r && r.ok) { if (me) me.sweep = v || null; } else sel.value = String(was);
}

// a recheck sweep: keep up to ~45 probes out (the agent caps at 50, shared
// with the map's own checks), stalest first; as answers land or time out,
// send more. Counts and colours on the page update as it goes.
const SWEEP = { running: false, queue: [], out: new Set(), done: 0, total: 0, label: '', scope: new Set(), redraw: null, peers: null, t: 0, drawn: 0 };
function startSweep(list, galaxy) {
  const byShip = new Map((SWEEP.peers || []).map((p) => [p.ship, p]));
  const fresh = list.map((p) => byShip.get(p.ship) || p).filter((p) => p.ship !== me?.ship && !SWEEP.out.has(p.ship))
    .sort((a, b) => (a.checked || 0) - (b.checked || 0));
  const have = new Set(SWEEP.queue.map((p) => p.ship));
  const add = fresh.filter((p) => !have.has(p.ship));
  // a galaxy asked for by hand jumps the queue
  SWEEP.queue = galaxy ? [...add, ...SWEEP.queue.filter((p) => !add.includes(p))] : [...SWEEP.queue, ...add];
  SWEEP.total += add.length;
  if (galaxy) SWEEP.scope.add(galaxy);
  SWEEP.label = galaxy && !SWEEP.running ? galaxy : SWEEP.running ? SWEEP.label : '';
  if (!SWEEP.running) { SWEEP.running = true; sweepTick(); }
  SWEEP.redraw?.();
}
function stopSweep() {
  Object.assign(SWEEP, { running: false, queue: [], done: 0, total: 0, label: '' }); SWEEP.scope.clear();
  clearTimeout(SWEEP.t); SWEEP.redraw?.();
}
async function sweepTick() {
  if (!SWEEP.running) return;
  const post = (path, body) => fetch(API + path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const byShip = new Map((SWEEP.peers || []).map((p) => [p.ship, p]));
  try {
    // answers for the ones out
    if (SWEEP.out.size) {
      const res = await post('/status', [...SWEEP.out]);
      if (res) for (const sh of [...SWEEP.out]) {
        const v = res[sh]; if (!v) continue;
        const [st, last, waiting] = v, p = byShip.get(sh);
        if (p) { p.status = st; p.last = last; }
        const n = T?.byName.get(sh); if (n) { n.status = st; n.last = last; prep(n); }
        if (!waiting) { SWEEP.out.delete(sh); SWEEP.done++; }
      }
    }
    // top up
    const room = 45 - SWEEP.out.size;
    if (room > 0 && SWEEP.queue.length) {
      const batch = SWEEP.queue.splice(0, room);
      const sent = await post('/recheck', batch.map((p) => p.ship));
      if (sent === null) { SWEEP.running = false; SWEEP.label = 'failed (log in?)'; }
      else {
        const got = new Set(sent), now = Date.now();
        for (const p of batch) if (got.has(p.ship)) { SWEEP.out.add(p.ship); p.checked = now; }
        // the agent was busy: put the rest back at the front
        SWEEP.queue.unshift(...batch.filter((p) => !got.has(p.ship)));
      }
    }
  } catch {}
  if (!SWEEP.queue.length && !SWEEP.out.size) { SWEEP.running = false; SWEEP.scope.clear(); SWEEP.done = SWEEP.total = 0; SWEEP.label = ''; cache.delete('/peers'); }
  // redraw at most every 4s while it runs
  if (!SWEEP.running || Date.now() - SWEEP.drawn > 4000) { SWEEP.drawn = Date.now(); SWEEP.redraw?.(); sky.dirty = true; }
  if (SWEEP.running) SWEEP.t = setTimeout(sweepTick, 2500);
}

// send a %pals request; it shows here until they add us back, then moves to Mutuals
async function addPal(form) {
  const note = form.querySelector('.palnote'), ship = normalize(form.querySelector('input').value);
  if (!ship) { note.textContent = 'enter a ship name'; return; }
  if (ship === me?.ship) { note.textContent = "that's you"; return; }
  form.querySelector('button').disabled = true; note.textContent = 'adding…';
  const r = await fetch(`${API}/pal/${ship}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  form.querySelector('button').disabled = false;
  if (!r || !r.ok) { note.textContent = r && r.status === 403 ? 'log in first' : r && r.status === 400 ? 'not a ship name' : 'failed'; return; }
  cache.delete('/pals'); cache.delete('/ship/' + ship);
  pals();
}

// ship monitoring: watched ships are probed every 5 minutes, and a flip
// (stops answering, comes back, or changes on Azimuth) is a Landscape notification
function drawWatch(w) {
  const el = $('wl');
  if (!el) return;
  w.sort((a, b) => (a.status === 'live') - (b.status === 'live') || a.ship.localeCompare(b.ship));
  const live = w.filter((s) => s.status === 'live').length;
  el.innerHTML = `<div class="lhead"><div class="ltitle"><h2>Watching</h2><span class="count">${w.length}${live ? ` · <b class="on">${live} live</b>` : ''}</span></div>
      <form id="watchform" class="allyform" autocomplete="off">
        <input id="watchq" placeholder="Watch a ship" spellcheck="false" aria-label="Ship to watch">
        <button>Watch</button><span class="muted" id="watchnote"></span>
      </form></div>
    <div class="watchgrid">${w.length ? w.map((s) => `<div class="wship">${dot(s.status)}<a href="#/${esc(s.ship)}" class="nm">${esc(s.ship)}</a><span class="meta">${esc(s.status === 'live' && s.last ? shortAgo(s.last) : s.status || '')}</span><button class="unwatch" data-ship="${esc(s.ship)}" title="stop watching ${esc(s.ship)}" aria-label="stop watching ${esc(s.ship)}">✕</button></div>`).join('')
      : '<div class="empty">Not watching any ships.</div>'}</div>
    <div class="muted watchhelp">A notification when one goes quiet, comes back, or changes on Azimuth.
      ${me?.hark ? '<button class="watchtest" title="send yourself a sample alert now">Test</button><span id="watchtestnote"></span>' : ''}</div>`;
  const send = async (ship, add) => {
    const r = await fetch(`${API}/watch/${ship}`, { method: add ? 'POST' : 'DELETE', credentials: 'include' }).catch(() => null);
    if (!r || !r.ok) { $('watchnote').textContent = r && r.status === 403 ? 'log in first' : r && r.status === 400 ? 'not a ship name' : 'failed'; return; }
    cache.delete('/ship/' + ship);
    const w2 = await get('/watch').catch(() => []);
    WATCHED = new Set(w2.map((x) => x.ship));
    drawWatch(w2);
    kick(); drawFeed();
  };
  $('watchform').onsubmit = (e) => { e.preventDefault(); const sh = normalize($('watchq').value); if (sh) send(sh, true); else $('watchnote').textContent = 'enter a ship name'; };
  el.querySelectorAll('.unwatch').forEach((b) => (b.onclick = () => send(b.dataset.ship, false)));
  const wt = el.querySelector('.watchtest');
  if (wt) wt.onclick = async () => {
    wt.disabled = true;
    const r = await fetch(`${API}/watch-test`, { method: 'POST', credentials: 'include' }).catch(() => null);
    $('watchtestnote').textContent = r && r.ok ? ' sent' : r && r.status === 403 ? ' log in first' : ' failed';
    setTimeout(() => { wt.disabled = false; }, 3000);
  };
}

// ---------------------------------------------------------------- apps
//
// Every app our ship knows is published anywhere, via %treaty: from the
// publishers it follows (allies), including any added here.

const appsUi = { q: '', by: null, hideHave: false, hideNot: false, poll: 0, sort: 'popular' };
try { appsUi.sort = localStorage.getItem('sextant-appsort') || 'popular'; } catch {}
// trending: every install counts 1 now, halving each day after
const trend = (ats) => ats.reduce((t, at) => t + Math.pow(0.5, Math.max(0, Date.now() - at) / 86400000), 0);
// treaty apps and gossiped hits, merged by publisher/desk
function mergeApps(c) {
  const by = new Map();
  for (const a of c.apps) by.set(a.ship + '/' + a.desk, { ...a, n: 0, at: [], mine: false });
  for (const h of c.hits || []) {
    const k = h.ship + '/' + h.desk, a = by.get(k);
    if (a) Object.assign(a, { n: h.n, at: h.at, mine: h.mine });
    else by.set(k, { ...h, heard: true });
  }
  for (const a of by.values()) a.t = trend(a.at);
  return [...by.values()];
}
async function appsView() {
  setTab('apps'); mapMode(false);
  clearTimeout(appsUi.poll);
  let c;
  try { c = await get('/catalog'); } catch (e) { $('view').innerHTML = `<section class="card err">${esc(e.message)}</section>`; return; }
  if (location.hash !== '#/apps') return;
  if (!c.treaty) { $('view').innerHTML = '<section class="card empty">%treaty isn\'t running on this ship (it comes with %landscape).</section>'; return; }
  const fresh = !$('appq');
  if (fresh) {
    $('view').innerHTML = `<section class="card appdir">
      <div class="lhead">
        <div class="ltitle"><h2>Apps</h2><span class="count" id="appn"></span></div>
        <form id="allyform" class="allyform" autocomplete="off">
          <input id="allyq" placeholder="Add a publisher" spellcheck="false" aria-label="Publisher to add">
          <button>Add</button>
        </form>
      </div>
      <div class="appfilters">
        <input id="appq" type="search" placeholder="Search apps" spellcheck="false" aria-label="Search apps">
        <div class="seg" role="tablist" id="appsort">
          <button data-s="popular">popular</button><button data-s="trending">trending</button><button data-s="az">a–z</button>
        </div>
        <select id="appby" aria-label="Publisher"></select>
        <div class="apphide"><label class="muted"><input type="checkbox" id="apphave"> hide installed</label>
          <label class="muted"><input type="checkbox" id="appnot"> hide uninstalled</label>
          <label class="muted" title="Counts come from mutual pals running Sextant, and their pals. Each install is anonymous."><input type="checkbox" id="appshare"> share my installs</label></div>
      </div>
            <div class="appnote muted" id="appnote"></div>
      <div class="appgrid" id="appgrid"></div>
    </section>`;
    $('appq').oninput = (e) => { appsUi.q = e.target.value.toLowerCase(); drawApps(appsUi.cat); };
    $('appby').onchange = (e) => { appsUi.by = e.target.value || null; drawApps(appsUi.cat); };
    // the two hides are exclusive: both on would show nothing
    $('apphave').onchange = (e) => { appsUi.hideHave = e.target.checked; if (appsUi.hideHave) appsUi.hideNot = $('appnot').checked = false; drawApps(appsUi.cat); };
    $('appnot').onchange = (e) => { appsUi.hideNot = e.target.checked; if (appsUi.hideNot) appsUi.hideHave = $('apphave').checked = false; drawApps(appsUi.cat); };
    $('appsort').querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => {
      appsUi.sort = b.dataset.s;
      try { localStorage.setItem('sextant-appsort', appsUi.sort); } catch {}
      drawApps(appsUi.cat);
    }));
    $('appshare').onchange = async (e) => {
      const on = e.target.checked;
      const r = await fetch(`${API}/share/${on ? 'on' : 'off'}`, { method: 'POST', credentials: 'include' }).catch(() => null);
      if (!r || !r.ok) { e.target.checked = !on; $('appnote').textContent = r && r.status === 403 ? 'log in to change sharing' : 'failed'; }
    };
    $('allyform').onsubmit = (e) => { e.preventDefault(); addPublisher(normalize($('allyq').value)); };
  }
  $('apphave').checked = appsUi.hideHave; $('appnot').checked = appsUi.hideNot; $('appq').value = appsUi.q; $('appshare').checked = !!c.share;
  appsUi.cat = c;
  drawApps(c);
}
function drawApps(c) {
  const name = (a) => a.title || a.desk;
  const order = {
    popular: (a, b) => b.n - a.n || b.t - a.t || name(a).localeCompare(name(b)),
    trending: (a, b) => b.t - a.t || b.n - a.n || name(a).localeCompare(name(b)),
    az: (a, b) => name(a).localeCompare(name(b)),
  }[appsUi.sort] || ((a, b) => b.n - a.n);
  $('appsort').querySelectorAll('[data-s]').forEach((b) => b.classList.toggle('on', b.dataset.s === appsUi.sort));
  const apps = mergeApps(c).sort(order);
  const pubs = new Map();
  for (const a of apps) pubs.set(a.ship, (pubs.get(a.ship) || 0) + 1);
  for (const al of c.allies) if (!pubs.has(al.ship)) pubs.set(al.ship, 0);
  if (appsUi.by && !pubs.has(appsUi.by)) appsUi.by = null;
  $('appby').innerHTML = [`<option value="">all publishers (${apps.length})</option>`,
    ...[...pubs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s, n]) => `<option value="${esc(s)}">${esc(s)} (${n})</option>`)].join('');
  $('appby').value = appsUi.by || '';
  const q = appsUi.q;
  const shown = apps.filter((a) => (!appsUi.by || a.ship === appsUi.by) && (!appsUi.hideHave || !a.installed) && (!appsUi.hideNot || a.installed)
    && (!q || [a.title, a.desk, a.info, a.ship].some((x) => (x || '').toLowerCase().includes(q))));
  const heard = apps.reduce((t, a) => t + a.n, 0);
  $('appn').textContent = `${shown.length} of ${apps.length} · ${pubs.size} publishers · ${heard} installs heard of`;
  const el = $('appgrid');
  for (const a of apps) APPS_BY.set((a.ship || '') + '/' + a.desk, a);
  el.innerHTML = shown.length ? shown.map((a, i) => appCard(a, true, appsUi.sort === 'az' ? 0 : i + 1)).join('') : `<div class="empty">${apps.length ? 'No apps match.' : 'No apps yet. Add a publisher above to see what it offers.'}</div>`;
  wireApps(el);
}
// follow a publisher through %treaty, then wait for its apps to arrive
async function addPublisher(ship) {
  const note = $('appnote');
  if (!ship) { note.textContent = 'enter a ship name, like ~paldev'; return; }
  note.textContent = `asking ${ship} for its apps…`;
  const r = await fetch(`${API}/apps/${ship}`, { method: 'POST', credentials: 'include' }).catch(() => null);
  if (!r || !r.ok) { note.textContent = r && r.status === 403 ? 'log in to add publishers' : 'failed'; return; }
  $('allyq').value = '';
  const until = Date.now() + 60000;
  const tick = async () => {
    if (location.hash !== '#/apps') return;
    try {
      const c = await get('/catalog');
      appsUi.cat = c;
      const n = c.apps.filter((a) => a.ship === ship).length;
      if (n) { appsUi.by = ship; note.textContent = `${ship} publishes ${n} app${n === 1 ? '' : 's'}`; drawApps(c); return; }
      drawApps(c);
    } catch {}
    if (Date.now() < until) appsUi.poll = setTimeout(tick, 3000);
    else note.textContent = `${ship} hasn't answered. It may be offline, or publish nothing.`;
  };
  tick();
}

function normalize(q) {
  q = q.trim().toLowerCase().replace(/^~?/, '~').replace(/\s+/g, '');
  return /^~[a-z-]+$/.test(q) ? q : null;
}
// ---------------------------------------------------------------- search

// suggestions: galaxies, sponsored stars and loaded planets from the tree,
// plus pals and peers. Prefix matches first, then booted, then live ships.
const sugg = { el: $('sugg'), q: $('q'), items: [], i: -1 };
function suggest() {
  const raw = sugg.q.value.trim().toLowerCase().replace(/^~/, '').replace(/\s+/g, '');
  if (!raw || !/^[a-z-]+$/.test(raw)) return hideSugg();
  const seen = new Set(), out = [];
  const consider = (name, n) => {
    if (seen.has(name)) return;
    const bare = name.slice(1), at = bare.indexOf(raw);
    if (at < 0 || (at > 0 && raw.length < 3)) return;
    seen.add(name);
    out.push({ name, n, score: (at === 0 ? 0 : 10) + (n && n.life > 0 ? 0 : 3) + (n && n.status === 'live' ? -1 : 0) + bare.length / 100 });
  };
  if (T) for (const [name, n] of T.byName) consider(name, n);
  for (const [name, p] of PEERS) consider(name, T?.byName.get(name) || p);
  for (const p of cache.get('/pals')?.v || []) consider(p.ship, T?.byName.get(p.ship) || p);
  out.sort((a, b) => a.score - b.score);
  sugg.items = out.slice(0, 8);
  const typed = normalize(sugg.q.value);
  if (typed && !seen.has(typed)) sugg.items.push({ name: typed, n: null, go: true });
  sugg.i = sugg.items.length ? 0 : -1;
  renderSugg();
}
function renderSugg() {
  if (!sugg.items.length) return hideSugg();
  sugg.el.innerHTML = sugg.items.map((it, i) => {
    const n = it.n, kind = n?.kind || '', where = n?.parentNode?.ship || n?.sponsor || '';
    return `<div class="srow${i === sugg.i ? ' on' : ''}" role="option" aria-selected="${i === sugg.i}" data-i="${i}">${it.go ? '<span class="sgo">go to</span>' : dot(n?.status)}<span class="nm">${esc(it.name)}</span>${n?.pal ? '<span class="pals">☆</span>' : ''}<span class="meta">${esc(kind)}${where && kind !== 'galaxy' ? ' · ' + esc(where) : ''}</span></div>`;
  }).join('');
  sugg.el.hidden = false; sugg.q.setAttribute('aria-expanded', 'true');
}
function hideSugg() { sugg.items = []; sugg.i = -1; sugg.el.hidden = true; sugg.q.setAttribute('aria-expanded', 'false'); }
function pickSugg(i) {
  const it = sugg.items[i];
  if (!it) return;
  hideSugg(); sugg.q.value = ''; sugg.q.blur();
  goTo('#/' + it.name);
}
sugg.q.addEventListener('input', suggest);
sugg.q.addEventListener('focus', suggest);
sugg.q.addEventListener('blur', () => setTimeout(hideSugg, 150));
sugg.q.addEventListener('keydown', (e) => {
  if (sugg.el.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sugg.i = (sugg.i + (e.key === 'ArrowDown' ? 1 : -1) + sugg.items.length) % sugg.items.length;
    renderSugg();
  } else if (e.key === 'Escape') hideSugg();
});
sugg.el.addEventListener('mousedown', (e) => { const r = e.target.closest('.srow'); if (r) { e.preventDefault(); pickSugg(+r.dataset.i); } });
$('search').onsubmit = (e) => {
  e.preventDefault();
  if (sugg.i >= 0 && !sugg.el.hidden) return pickSugg(sugg.i);
  const addr = $('q').value.trim().toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(addr)) { hideSugg(); $('q').value = ''; location.hash = '#/owner/' + addr; return; }
  const p = normalize($('q').value);
  if (p) { hideSugg(); $('q').value = ''; goTo('#/' + p); }
};

// keep it live: re-read the tree every 5 minutes without moving the view
setInterval(async () => {
  if (!T || document.hidden || $('explore').hidden) return;
  try {
    const raw = await get('/tree');
    const selName = sky.sel?.ship, ctxName = sky.ctx?.ship;
    for (const k of [...cache.keys()]) if (k.startsWith('/residents/')) cache.delete(k);
    T = buildTree(raw);
    cache.delete('/peers'); loadPeers();
    sky.ctx = null; sky.hover = null;
    sky.sel = selName ? T.byName.get(selName) || null : null;
    legend(); sky.dirty = true; kick();
    void ctxName;
  } catch {}
}, 5 * 60 * 1000);

const crumbs = $('crumbs');
readPalette();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => { if (parent !== window) return; document.documentElement.classList.toggle('light', e.matches); readPalette(); sigilImgs.clear(); sky.dirty = true; kick(); });
tell({ vantage: 'app', can: ['go', 'theme'] });
new ResizeObserver(resize).observe(sky.stage);
window.addEventListener('hashchange', route);
route();
