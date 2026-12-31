// Estate orchestrator: wires storage / geo / draw / certificate together and
// owns the panel UI. Register every scene (globe + flat) with registerMap().

import * as storage from './storage.js';
import * as api from './api.js';
import {
  MAX_PLOT_AREA_KM2, bboxOf, centroidOf, coverRegion, gateOf, isSunlit,
  msToSunrise, pricePlot, ringsIntersect, ringAreaKm2, sunlightShare
} from './geo.js';
import { setupEstate, PALETTE } from './draw.js';
import { showCertificate } from './certificate.js';

const state = {
  maps: new Map(),   // map -> { draw, showPlots, flashConflict }
  plots: [],
  pending: null,     // drawn feature awaiting purchase confirmation
  owner: localStorage.getItem('moon-estate-owner') ||
    (() => {
      const id = 'local-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('moon-estate-owner', id);
      return id;
    })()
};

function renderAuth() {
  const user = storage.currentUser();
  const authBox = $('estateAuth');
  const userBox = $('estateUser');
  if (user) {
    authBox.hidden = true;
    userBox.hidden = false;
    $('estateAvatar').src = user.avatar_url || '';
    $('estateUserName').textContent = user.login;
  } else {
    authBox.hidden = false;
    userBox.hidden = true;
  }
}

// ---------- helpers ----------

function $(id) { return document.getElementById(id); }

function toast(msg, kind) {
  const el = $('estateToast');
  el.textContent = msg;
  el.className = kind === 'err' ? 'err' : '';
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.hidden = true; }, 2600);
}

function newPlotId() {
  return 'MOON-' + new Date().getFullYear() + '-' +
    String(Math.floor(1000 + Math.random() * 9000));
}

function renderPlots() {
  state.maps.forEach((h) => h.showPlots(state.plots));
}

function fmtCountdown(ms) {
  const d = Math.ceil(ms / 86400000);
  return d + 'd to sunrise';
}

// ---------- plot list ----------

function renderList() {
  const list = $('estateList');
  list.replaceChildren();
  if (!state.plots.length) {
    const empty = document.createElement('p');
    empty.className = 'estate-empty';
    empty.textContent = 'No plots yet. Click "Buy the Moon" to draw one on the surface.';
    list.appendChild(empty);
    return;
  }
  const now = Date.now();
  state.plots.forEach((p) => {
    const center = [p.center_lng, p.center_lat];
    const lit = isSunlit(center, now);
    const row = document.createElement('div');
    row.className = 'estate-plot';

    const head = document.createElement('div');
    head.className = 'estate-plot-head';
    const name = document.createElement('span');
    name.className = 'estate-plot-name';
    name.textContent = p.name;
    const badge = document.createElement('span');
    badge.className = 'estate-badge' + (lit ? ' lit' : '');
    badge.textContent = lit ? '☀ Sunlit' : '🌙 Night · ' + fmtCountdown(msToSunrise(center, now));
    head.append(name, badge);

    const meta = document.createElement('div');
    meta.className = 'estate-plot-meta';
    meta.textContent = p.id + ' · ' + p.gate + ' · ' +
      Math.round(p.area_km2).toLocaleString() + ' km²';

    const actions = document.createElement('div');
    actions.className = 'estate-plot-actions';
    const certBtn = document.createElement('button');
    certBtn.className = 'sun-btn';
    certBtn.textContent = 'Deed';
    certBtn.addEventListener('click', () => issueCertificate(p));
    const delBtn = document.createElement('button');
    delBtn.className = 'sun-btn';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', () => removePlot(p.id));
    actions.append(certBtn, delBtn);

    row.append(head, meta, actions);
    list.appendChild(row);
  });
}

async function refresh() {
  state.plots = await storage.getAll();
  renderPlots();
  renderList();
  renderAuth();
}

// ---------- purchase flow ----------

function showPurchaseForm(feature) {
  const ring = feature.geometry.coordinates[0];
  const area = ringAreaKm2(ring);
  const center = centroidOf(ring);
  const sunlight = sunlightShare(center);
  const price = pricePlot(area, center, sunlight);
  state.pending = { feature, ring, area, center, sunlight, price };

  $('estateForm').hidden = false;
  $('estateArea').textContent = Math.round(area).toLocaleString() + ' km²';
  $('estateSunlight').textContent = Math.round(sunlight * 100) + '%';
  $('estatePrice').textContent = '¥ ' + price.toLocaleString();
  $('estateName').value = '';
  openPanel(true);
}

function cancelPending() {
  if (!state.pending) return;
  state.maps.forEach((h) => h.draw.delete(state.pending.feature.id));
  state.pending = null;
  $('estateForm').hidden = true;
}

async function confirmPurchase() {
  const p = state.pending;
  if (!p) return;
  const plot = {
    id: newPlotId(),
    name: $('estateName').value.trim() || 'My Lunar Plot',
    gate: gateOf(p.center),
    center_lat: p.center[1],
    center_lng: p.center[0],
    ...bboxOf(p.ring),
    polygon: JSON.stringify(p.ring),
    area_km2: p.area,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    created_at: Date.now(),
    owner_id: state.owner
  };
  await storage.add(plot, coverRegion(p.ring));
  await storage.addCertificate({
    id: 'CERT-' + plot.id.slice(5) + '-' + Math.floor(100 + Math.random() * 900),
    plot_id: plot.id,
    sunlight: p.sunlight,
    price_total: p.price,
    issued_at: Date.now()
  });
  cancelPending();
  setDrawMode(false);
  await refresh();
  openPanel(true); // keep the panel open so the new plot is visible
  toast('Purchased: ' + plot.name);
}

// ---------- validation on draw create ----------

async function onDrawCreate(mapKey, event) {
  const h = state.maps.get(mapKey);
  const feature = event.feature;
  const ring = feature.geometry.coordinates[0];
  if (state.pending) cancelPending(); // only one purchase at a time
  h.draw.setMode('polygon'); // leave auto-edit so the next click starts a fresh draft

  if (ringAreaKm2(ring) > MAX_PLOT_AREA_KM2) {
    rejectDraw(mapKey, feature, null, 'Plot too large: capped at 1% of the Moon');
    return;
  }

  // dedup: S2 cell intersection (coarse) → exact polygon intersect (final)
  const cells = coverRegion(ring);
  const candidates = (await storage.getCellPlots(cells))
    .map((id) => state.plots.find((p) => p.id === id))
    .filter(Boolean);
  for (const other of candidates) {
    if (ringsIntersect(ring, JSON.parse(other.polygon))) {
      rejectDraw(mapKey, feature, other.id, 'This plot overlaps "' + other.name + '"');
      return;
    }
  }
  showPurchaseForm(feature);
}

function rejectDraw(mapKey, feature, conflictId, msg) {
  const h = state.maps.get(mapKey);
  h.draw.delete(feature.id);
  if (conflictId) h.flashConflict(conflictId, state.plots);
  toast(msg, 'err');
}

// ---------- certificate / remove ----------

async function issueCertificate(plot) {
  const certs = await storage.getCertificates(plot.id);
  if (!certs.length) return;
  const latest = certs.sort((a, b) => b.issued_at - a.issued_at)[0];
  showCertificate(plot, latest);
}

async function removePlot(id) {
  await storage.remove(id);
  await refresh();
  toast('Plot removed');
}

// ---------- draw mode ----------

function setDrawMode(on) {
  state.maps.forEach((h) => h.draw.setMode(on ? 'polygon' : 'static'));
  $('estateDrawBtn').textContent = on ? 'Finish drawing' : 'Buy the Moon';
  $('estateDrawBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
  if (!on) $('estateForm').hidden = true;
}

function openPanel(open) {
  const pop = $('popEstate');
  const btn = $('btnEstate');
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// ---------- registration ----------

export async function registerMap(map) {
  const h = await setupEstate(map);
  state.maps.set(map, h);
  h.draw.on('create', (e) => onDrawCreate(map, e));
  if (state.plots.length) h.showPlots(state.plots);
}

export function initEstate() {
  // Detect the cloud session first (may import local plots on first sign-in),
  // then paint the panel. Local mode keeps working when signed out.
  storage.init()
    .then((user) => {
      if (user) state.owner = 'user-' + user.id;
      return refresh();
    })
    .catch(() => {});
  $('estateLoginBtn').href = api.loginUrl();
  $('estateLogoutBtn').href = api.logoutUrl();
  $('estateDrawBtn').addEventListener('click', () => {
    setDrawMode($('estateDrawBtn').getAttribute('aria-pressed') !== 'true');
  });
  $('estateBuy').addEventListener('click', () => confirmPurchase().catch((e) => toast('Purchase failed: ' + e.message, 'err')));
  $('estateCancel').addEventListener('click', cancelPending);
  $('btnEstate').addEventListener('click', (e) => {
    e.stopPropagation();
    ['popBasemap', 'popLayers', 'popSun', 'popInfo', 'popEstateRules'].forEach((id) => {
      $(id).hidden = true;
    });
    $('btnEstateRules').setAttribute('aria-expanded', 'false');
    openPanel($('popEstate').hidden);
    refresh().catch(() => {});
  });
  $('btnEstateRules').addEventListener('click', (e) => {
    e.stopPropagation();
    const open = $('popEstateRules').hidden;
    openPanel(false);
    $('popEstateRules').hidden = !open;
    $('btnEstateRules').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  $('popEstate').addEventListener('click', (e) => e.stopPropagation());
  $('popEstateRules').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => {
    openPanel(false);
    $('popEstateRules').hidden = true;
    $('btnEstateRules').setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      cancelPending();
      openPanel(false);
      $('popEstateRules').hidden = true;
      $('btnEstateRules').setAttribute('aria-expanded', 'false');
    }
  });
}
