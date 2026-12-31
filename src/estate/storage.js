// Estate storage: cloud-first (Workers + D1, see worker/), with the original
// IndexedDB as the signed-out fallback. Same public interface as before:
// add / remove / getById / queryByBBox / getAll / getCellPlots / certificates.
// init() detects the session and, when signed in, imports local plots once.

import * as local from './local-storage.js';
import * as api from './api.js';

let user = null; // signed-in GitHub user, or null for local mode

export function currentUser() { return user; }

/** Detect session; on first sign-in, import local IndexedDB plots to the cloud. */
export async function init() {
  try { user = await api.me(); } catch (e) { user = null; return null; }
  if (user) await importLocalPlots();
  return user;
}

async function importLocalPlots() {
  const plots = await local.getAll();
  for (const plot of plots) {
    try {
      await api.createPlot(plot, []);
      await local.remove(plot.id); // migrated; keep IndexedDB clean
    } catch (e) {
      if (String(e.message || '').indexOf('overlaps') === -1) throw e;
      // someone else owns the spot now — keep the local copy untouched
    }
  }
}

export function add(plot, cellIds) {
  return user ? api.createPlot(plot, cellIds) : local.add(plot, cellIds);
}

export function remove(id) {
  return user ? api.deletePlot(id) : local.remove(id);
}

export function getById(id) {
  return user ? Promise.resolve(null) : local.getById(id);
}

export function queryByBBox(bbox) {
  return user ? listAll() : local.queryByBBox(bbox);
}

export function getAll() {
  return user ? listAll() : local.getAll();
}

async function listAll() {
  const plots = await api.listPlots();
  return plots.map((p) => ({
    id: p.id, name: p.name, gate: p.gate,
    center_lat: p.center_lat, center_lng: p.center_lng,
    min_lat: p.min_lat, max_lat: p.max_lat, min_lng: p.min_lng, max_lng: p.max_lng,
    polygon: p.polygon, area_km2: p.area_km2, color: p.color,
    created_at: p.created_at,
    owner_id: 'user-' + p.user_id,
    owner_login: p.owner_login
  }));
}

/** Cloud mode: every plot is a candidate (the API returns them all). */
export function getCellPlots(cellIds) {
  if (user) return listAll().then((plots) => plots.map((p) => p.id));
  return local.getCellPlots(cellIds);
}

export function addCertificate(cert) {
  return user ? api.createCertificate(cert) : local.addCertificate(cert);
}

export function getCertificates(plotId) {
  return user ? api.listCertificates(plotId) : local.getCertificates(plotId);
}
