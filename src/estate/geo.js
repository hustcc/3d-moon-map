// Estate geometry: spherical area, bbox/centroid, S2 covering, exact overlap
// test, sunlight share and pricing. Moon radius 1737.4 km (IAU).

import { S2 } from 's2-geometry';
import { subSolar } from '../sun.js';

export const MOON_RADIUS_KM = 1737.4;
export const MOON_AREA_KM2 = 4 * Math.PI * MOON_RADIUS_KM * MOON_RADIUS_KM;
export const MAX_PLOT_AREA_KM2 = MOON_AREA_KM2 / 100; // single plot cap: 1% of the surface

const D2R = Math.PI / 180;

/** Spherical polygon area in km² (Chamberlain & Duquette), ring = [[lng, lat], ...]. */
export function ringAreaKm2(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [l1, p1] = ring[i];
    const [l2, p2] = ring[i + 1];
    sum += (l2 - l1) * D2R * (2 + Math.sin(p1 * D2R) + Math.sin(p2 * D2R));
  }
  return Math.abs(sum) * MOON_RADIUS_KM * MOON_RADIUS_KM / 2;
}

export function bboxOf(ring) {
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  for (const [lng, lat] of ring) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return { minLat, maxLat, minLng, maxLng };
}

export function centroidOf(ring) {
  let x = 0, y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / (ring.length - 1), y / (ring.length - 1)];
}

/** Gate number from centroid, e.g. "N12.5° E30.3°". */
export function gateOf([lng, lat]) {
  const f = (v, pos, neg) => Math.abs(v).toFixed(1) + '° ' + (v >= 0 ? pos : neg);
  return f(lat, 'N', 'S') + ' ' + f(lng, 'E', 'W');
}

/**
 * S2 covering of a ring: sample the bbox on a grid finer than the chosen cell
 * size and collect unique cell keys. The result is a superset of the polygon,
 * so two overlapping plots always share at least one cell id.
 */
export function coverRegion(ring, maxCells = 64) {
  const { minLat, maxLat, minLng, maxLng } = bboxOf(ring);
  const span = Math.max(maxLng - minLng, maxLat - minLat);
  // cell edge ≈ 204° / 2^level (equator); pick the finest level with ≤ maxCells
  let level = 0;
  while (level < 30 && 204 / (1 << level) > span / 4) level++;
  let keys;
  do {
    const step = 204 / (1 << level) / 8;
    keys = new Set();
    for (let lat = minLat; lat <= maxLat + step; lat += step) {
      for (let lng = minLng; lng <= maxLng + step; lng += step) {
        keys.add(S2.latLngToKey(Math.min(lat, 88), ((lng + 540) % 360) - 180, level));
      }
    }
  } while (keys.size > maxCells && --level >= 0);
  return [...keys];
}

// --- exact overlap test (planar approximation, fine for user-scale plots) ---

function orient(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsCross(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True if two closed rings (GeoJSON coords) overlap in any way. */
export function ringsIntersect(a, b) {
  for (const pt of a) if (pointInRing(pt, b)) return true;
  for (const pt of b) if (pointInRing(pt, a)) return true;
  for (let i = 0; i < a.length - 1; i++)
    for (let j = 0; j < b.length - 1; j++)
      if (segmentsCross(a[i], a[i + 1], b[j], b[j + 1])) return true;
  return false;
}

// --- sunlight ---

function distDeg([lng1, lat1], [lng2, lat2]) {
  const p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lng2 - lng1) * D2R;
  return Math.acos(Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))) / D2R;
}

/** Fraction of a synodic month the center point is sunlit (0–1). */
export function sunlightShare(center, now = Date.now()) {
  const step = 2 * 3600 * 1000; // 2 h
  const month = Math.round(29.53 * 86400 * 1000);
  let lit = 0, total = 0;
  for (let t = now - month / 2; t < now + month / 2; t += step) {
    if (distDeg(center, subSolar(new Date(t))) < 90) lit++;
    total++;
  }
  return lit / total;
}

/** Is the center point sunlit right now? */
export function isSunlit(center, now = Date.now()) {
  return distDeg(center, subSolar(new Date(now))) < 90;
}

/** ms until the next sunrise at the center point (null if sunlit now). */
export function msToSunrise(center, now = Date.now()) {
  if (isSunlit(center, now)) return null;
  for (let t = now + 1800 * 1000; t < now + 30 * 86400 * 1000; t += 1800 * 1000) {
    if (isSunlit(center, t)) return t - now;
  }
  return null;
}

// --- pricing (snapshot at certificate time) ---

const HERITAGE_SITES = [[23.47295, 0.6737], [-23.42156, -3.01184]]; // Apollo 11 / 12 area anchors

function haversineKm([lng1, lat1], [lng2, lat2]) {
  const p1 = lat1 * D2R, p2 = lat2 * D2R, dp = (lat2 - lat1) * D2R, dl = (lng2 - lng1) * D2R;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * MOON_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * Price in CNY: area × unit price, weighted by sunlight share (core factor),
 * near-side facing (visible from Earth) and heritage (distance to landing sites).
 */
export function pricePlot(areaKm2, center, sunlight) {
  const nearSide = Math.abs(center[0]) < 90 ? 1.5 : 1;
  const d = Math.min(...HERITAGE_SITES.map((s) => haversineKm(center, s)));
  const heritage = 1 + Math.max(0, 1 - d / 2000);
  return Math.round(areaKm2 * 100 * (0.5 + sunlight) * nearSide * heritage);
}
