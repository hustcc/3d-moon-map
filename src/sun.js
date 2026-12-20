import { Body, GeoVector, MakeTime, MoonPhase, RotationAxis } from 'astronomy-engine';

// IAU/WGCCRE lunar rotation model (via astronomy-engine RotationAxis) to build the
// selenographic frame; sub-solar / sub-Earth points are the Sun / Earth direction
// expressed in that frame. Verified: new moon → lng ≈ 180°, full moon → lng ≈ 0°,
// sub-Earth stays within the optical libration envelope (±8° lng, ±6.8° lat).

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

function norm(v) {
  const r = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / r, y: v.y / r, z: v.z / r };
}
function cross(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

/** Sub-solar point in selenographic [lng, lat] degrees for a given time. */
export function subSolar(date) {
  return subPoint(Body.Sun, date);
}

/** Sub-Earth point in selenographic [lng, lat] degrees (useful for tests). */
export function subEarth(date) {
  return subPoint(Body.Earth, date);
}

function subPoint(body, date) {
  const t = MakeTime(date);
  const target = GeoVector(body, t, true);
  const moon = GeoVector(Body.Moon, t, true);
  const d = norm({ x: target.x - moon.x, y: target.y - moon.y, z: target.z - moon.z });

  const ax = RotationAxis(Body.Moon, t);
  const N = ax.north; // unit north pole vector in EQJ
  const Nx = norm(cross({ x: 0, y: 0, z: 1 }, N)); // ascending node of the lunar equator on the ICRF equator
  const Ny = cross(N, Nx);
  const W = ax.spin * D2R; // prime meridian angle, eastward from the node
  const X = norm({
    x: Nx.x * Math.cos(W) + Ny.x * Math.sin(W),
    y: Nx.y * Math.cos(W) + Ny.y * Math.sin(W),
    z: Nx.z * Math.cos(W) + Ny.z * Math.sin(W)
  });
  const Y = cross(N, X);

  return [Math.atan2(dot(d, Y), dot(d, X)) * R2D, Math.asin(dot(d, N)) * R2D];
}

var PHASE_NAMES = [
  'New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous',
  'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'
];

/** Moon phase: { name, illum (0-1), age (0-1 synodic cycle) } for a given time. */
export function moonPhase(date) {
  const angle = MoonPhase(date); // 0 = new, 180 = full
  const illum = (1 - Math.cos(angle * D2R)) / 2;
  const idx = Math.floor((angle + 22.5) / 45) % 8;
  return { name: PHASE_NAMES[idx], illum: illum, age: angle / 360 };
}
