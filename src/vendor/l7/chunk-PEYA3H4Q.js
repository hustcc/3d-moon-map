// src/utils/gcj02.ts
var AXIS = 6378245;
var ECCENTRICITY = 0.006693421622965943;
function gcj02Offset(longitude, latitude) {
  const x = longitude - 105;
  const y = latitude - 35;
  const wave = (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
  const latOffset = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x)) + wave + (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y * Math.PI / 3)) * 2 / 3 + (160 * Math.sin(y * Math.PI / 12) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
  const lonOffset = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x)) + wave + (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x * Math.PI / 3)) * 2 / 3 + (150 * Math.sin(x * Math.PI / 12) + 300 * Math.sin(x * Math.PI / 30)) * 2 / 3;
  const rad = latitude * Math.PI / 180;
  const m = 1 - ECCENTRICITY * Math.sin(rad) ** 2;
  const k = 180 * Math.sqrt(m) / (AXIS * Math.PI);
  return [lonOffset * k / Math.cos(rad), latOffset * k * m / (1 - ECCENTRICITY)];
}
function wgs84ToGcj02(longitude, latitude) {
  const [dLng, dLat] = gcj02Offset(longitude, latitude);
  return [longitude + dLng, latitude + dLat];
}
function gcj02ToWgs84(longitude, latitude) {
  const [dLng, dLat] = gcj02Offset(longitude, latitude);
  return [longitude - dLng, latitude - dLat];
}

// src/utils/assert.ts
function assert(condition, message, ErrorType = Error) {
  if (!condition) throw new ErrorType(`[l7] ${message}`);
}

// src/utils/color.ts
function parseColor(color) {
  if (Array.isArray(color)) {
    assert(
      color.length === 4 && color.every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
      "Color must be an RGBA tuple with values from 0 to 1"
    );
    return [...color];
  }
  assert(color.startsWith("#"), `Expected a hex color, got: ${color}`);
  let hex = color.slice(1);
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  assert((hex.length === 6 || hex.length === 8) && /^[0-9a-f]+$/i.test(hex), `Invalid hex color: ${color}`);
  return [
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
    hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
  ];
}

// src/utils/dom.ts
function resolveContainer(container) {
  const el = typeof container === "string" ? document.getElementById(container) ?? document.querySelector(container) : container;
  assert(el instanceof HTMLElement, "container must reference an existing HTML element");
  return el;
}
function eventPixel(e, canvas) {
  const rect = canvas.getBoundingClientRect();
  return [
    (e.clientX - rect.left) * (canvas.width / rect.width),
    (e.clientY - rect.top) * (canvas.height / rect.height)
  ];
}
function isMapControlTarget(target, container) {
  const control = target instanceof Element && target.closest(".l7-ui, [data-l7-no-gesture], button, input, select, textarea, a[href], [contenteditable]");
  return Boolean(control && control !== container && container.contains(control));
}

// src/utils/data.ts
import { Struct } from "apache-arrow";
var propertiesCache = /* @__PURE__ */ new WeakMap();
function getProperties(data, index) {
  let rows = propertiesCache.get(data);
  if (!rows) {
    rows = new Array(data.length);
    propertiesCache.set(data, rows);
  }
  if (index in rows) return rows[index];
  const geometry = data.geometryColumn ?? "geometry";
  const out = {};
  for (const field of data.arrow.schema.fields) {
    if (field.name === geometry) continue;
    const value = data.arrow.getChild(field.name)?.get(index);
    if (value === null || value === void 0) continue;
    if (field.type instanceof Struct && field.name === "properties") {
      for (const [k, v] of Object.entries(value)) {
        if (k !== "__proto__" && v !== null && v !== "") out[k] = v;
      }
    } else if (field.name !== "__proto__") {
      out[field.name] = value;
    }
  }
  const properties = Object.keys(out).length > 0 ? out : null;
  rows[index] = properties;
  return properties;
}

// src/utils/layer.ts
function isLayer(value) {
  return typeof value.build === "function" && typeof value.draw === "function" && typeof value.pick === "function" && typeof value.destroy === "function";
}

// src/utils/camera.ts
import { WebMercatorViewport as MathViewport, lngLatToWorld, worldToLngLat } from "@math.gl/geospatial/web-mercator";

// src/engine/globe-viewport.ts
import { Matrix4 } from "@math.gl/core/matrix";

// src/utils/viewport.ts
function globePosition([longitude, latitude]) {
  const lon = longitude * Math.PI / 180;
  const lat = latitude * Math.PI / 180;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}
function projectToPixels(matrix, position, width, height) {
  const [x, y] = matrix.transformAsPoint(position);
  return [(x + 1) * width / 2, (1 - y) * height / 2];
}
function unprojectFromPixels(inverse, [x, y], depth, width, height) {
  return Array.from(inverse.transformAsPoint([2 * x / width - 1, 1 - 2 * y / height, depth]));
}
function invertProjection([x, y], seed, project, zoom) {
  let [lon, lat] = seed;
  const step = Math.max(1e-8, 0.01 / 2 ** zoom);
  for (let iteration = 0; iteration < 8; iteration++) {
    const [px, py] = project([lon, lat]);
    const dx = x - px;
    const dy = y - py;
    if (Math.hypot(dx, dy) < 0.01) return [lon, lat];
    const [ex, ey] = project([lon + step, lat]);
    const [nx, ny] = project([lon, lat + step]);
    const determinant = (ex - px) * (ny - py) - (nx - px) * (ey - py);
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) break;
    lon += step * ((ny - py) * dx - (nx - px) * dy) / determinant;
    lat += step * ((ex - px) * dy - (ey - py) * dx) / determinant;
  }
  return [NaN, NaN];
}

// src/engine/globe-viewport.ts
var GLOBE_RADIUS_FACTOR = 0.45;
var GlobeViewport = class {
  constructor(camera, width, height, dpr = 1, mercator, mercatorWeight = 0, isFlying = false) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.mercator = mercator;
    this.mercatorWeight = mercatorWeight;
    this.isFlying = isFlying;
    this.projection = "globe";
    this.unitsPerMeter = 1 / 63710088e-1;
    this.zoom = camera.zoom;
    this.radius = Math.min(width, height) * GLOBE_RADIUS_FACTOR * 2 ** camera.zoom;
    const lon = camera.longitude * Math.PI / 180;
    const lat = camera.latitude * Math.PI / 180;
    const x = Math.cos(lon);
    const y = Math.sin(lon);
    const horizontal = Math.cos(lat);
    const vertical = Math.sin(lat);
    const view = new Matrix4().rotateX(-camera.pitch * Math.PI / 180).rotateZ(camera.bearing * Math.PI / 180).multiplyRight([
      -y,
      -x * vertical,
      x * horizontal,
      0,
      x,
      -y * vertical,
      y * horizontal,
      0,
      0,
      horizontal,
      vertical,
      0,
      0,
      0,
      -1,
      1
    ]);
    this.normal = [view[2], view[6], view[10]];
    view[14] = 0;
    this.viewRotation = view.clone();
    const [offsetX, offsetY] = camera.globeOffset ?? [0, 0];
    const offsetScale = dpr * (1 - mercatorWeight);
    this.viewProjectionMatrix = new Matrix4().translate([2 * offsetX * offsetScale / width, -2 * offsetY * offsetScale / height, 1]).scale([2 * this.radius / width, 2 * this.radius / height, -1]).multiplyRight(view);
    this.inverse = this.viewProjectionMatrix.clone().invert();
    this.centerWorld = globePosition([camera.longitude, camera.latitude]);
  }
  /** Transforms world-unit direction vectors into view space (rotation only, for screen-space effects such as lighting). */
  worldDirectionToView(direction) {
    const m = this.viewRotation;
    const [x, y, z] = direction;
    return [
      m[0] * x + m[4] * y + m[8] * z,
      m[1] * x + m[5] * y + m[9] * z,
      m[2] * x + m[6] * y + m[10] * z
    ];
  }
  get centerPixel() {
    return projectToPixels(this.viewProjectionMatrix, [0, 0, 0], this.width, this.height);
  }
  project(lngLat, elevation = 0) {
    const [x, y] = this.projectGlobe(lngLat, elevation);
    if (!this.mercator) return [x, y];
    const [mx, my] = this.mercator.project(lngLat, elevation);
    return [x + (mx - x) * this.mercatorWeight, y + (my - y) * this.mercatorWeight];
  }
  projectGlobe(lngLat, elevation = 0) {
    const [x, y, z] = globePosition(lngLat);
    const radius = 1 + elevation * this.unitsPerMeter;
    return projectToPixels(this.viewProjectionMatrix, [x * radius, y * radius, z * radius], this.width, this.height);
  }
  projectDepth(lngLat, elevation = 0) {
    const [x, y, z] = globePosition(lngLat);
    return 1 - (1 + elevation * this.unitsPerMeter) * (x * this.normal[0] + y * this.normal[1] + z * this.normal[2]);
  }
  unproject(pixel) {
    const globe = this.unprojectGlobe(pixel);
    if (!this.mercator) return globe;
    const seed = this.mercatorWeight >= 0.5 || !globe.every(Number.isFinite) ? this.mercator.unproject(pixel) : globe;
    if (!seed.every(Number.isFinite)) return [NaN, NaN];
    const result = invertProjection(pixel, seed, (coordinates) => this.project(coordinates), this.zoom);
    return this.projectDepth(result) <= 1 ? result : [NaN, NaN];
  }
  unprojectGlobe(pixel) {
    const [x, y, z] = unprojectFromPixels(this.inverse, pixel, 1, this.width, this.height);
    const distanceSquared = 1 - (x * x + y * y + z * z);
    if (distanceSquared < -1e-12) return [NaN, NaN];
    const distance = Math.sqrt(Math.max(0, distanceSquared));
    const lon = Math.atan2(y + distance * this.normal[1], x + distance * this.normal[0]);
    const lat = Math.asin(Math.max(-1, Math.min(1, z + distance * this.normal[2])));
    return [lon * 180 / Math.PI, lat * 180 / Math.PI];
  }
};

// src/utils/camera.ts
function centerForAnchor(current, next, from, to, { longitude, latitude }) {
  const anchor = current.unproject(from);
  const destination = next.unproject(to);
  if (![...anchor, ...destination].every(Number.isFinite)) return {};
  if (!current.projection) {
    const [x, y] = lngLatToWorld(anchor);
    const [nextX, nextY] = lngLatToWorld(destination);
    if (!isGroundAnchor(current, x, y) || !isGroundAnchor(next, nextX, nextY)) return {};
    const [centerX, centerY] = lngLatToWorld([longitude, latitude]);
    [longitude, latitude] = worldToLngLat([centerX + x - nextX, centerY + y - nextY]);
    return { longitude, latitude };
  }
  let dx = anchor[0] - destination[0];
  if (current.projection === "globe") dx -= 360 * Math.round(dx / 360);
  return { longitude: longitude + dx, latitude: latitude + anchor[1] - destination[1] };
}
function isGroundAnchor(viewport, x, y) {
  const matrix = viewport.viewProjectionMatrix;
  return y >= 0 && y <= 512 && matrix[3] * x + matrix[7] * y + matrix[15] > 0;
}
function cameraForBounds([[west, south], [east, north]], viewport, [top, right, bottom, left]) {
  const width = viewport.width / viewport.dpr;
  const height = viewport.height / viewport.dpr;
  if (viewport.projection !== "cartesian" && east < west) east += 360;
  if (!viewport.projection) {
    const result = new MathViewport({ width, height }).fitBounds([[west, south], [east, north]], { padding: { top, right, bottom, left } });
    return { longitude: result.longitude, latitude: result.latitude, zoom: result.zoom, bearing: 0, pitch: 0 };
  }
  const camera = { longitude: (west + east) / 2, latitude: (south + north) / 2, zoom: 0, bearing: 0, pitch: 0 };
  let availableWidth = width - left - right;
  let availableHeight = height - top - bottom;
  let spanX = east - west;
  let spanY = north - south;
  if (viewport.projection === "globe") {
    const [x, y] = viewport instanceof GlobeViewport ? viewport.centerPixel.map((pixel) => pixel / viewport.dpr) : [width / 2, height / 2];
    availableWidth = 2 * Math.min(x - left, width - right - x);
    availableHeight = 2 * Math.min(y - top, height - bottom - y);
    const globe = new GlobeViewport(camera, width, height, 1);
    if (east - west > 180 || north - south >= 180) {
      spanX = spanY = 2 * globe.radius;
    } else {
      spanX = spanY = 0;
      for (const lng of [west, camera.longitude, east]) {
        for (const lat of [south, camera.latitude, north]) {
          const [x2, y2] = globe.project([lng, lat]);
          spanX = Math.max(spanX, 2 * Math.abs(x2 - width / 2));
          spanY = Math.max(spanY, 2 * Math.abs(y2 - height / 2));
        }
      }
    }
  }
  camera.zoom = Math.min(24, Math.log2(Math.min(
    Math.max(1, availableWidth) / spanX,
    Math.max(1, availableHeight) / spanY
  )));
  if (viewport.projection === "cartesian") {
    const scale = 2 ** camera.zoom;
    camera.longitude -= (left - right) / (2 * scale);
    camera.latitude += (top - bottom) / (2 * scale);
  }
  return camera;
}
function shortestAngle(from, to) {
  const delta = to - from;
  return delta - 360 * Math.round(delta / 360);
}
function flightCamera(start, target, from, to, progress, width, height, dpr, wrapLongitude = true) {
  const ease = (t) => t * t * (3 - 2 * t);
  const time = ease(progress);
  const mix = (a, b) => a + (b - a) * time;
  const scale = (latitude2) => Math.log2(2 * Math.PI * Math.min(width, height) * GLOBE_RADIUS_FACTOR * Math.max(0.087, Math.cos(latitude2 * Math.PI / 180)) / (512 * dpr));
  const latitude = mix(start.latitude, target.latitude);
  const [startX, startY] = start.globeOffset ?? [0, 0];
  const [targetX, targetY] = target.globeOffset ?? [0, 0];
  const mercatorZoom = mix(
    start.zoom + (from === "globe" ? scale(start.latitude) : 0),
    target.zoom + (to === "globe" ? scale(target.latitude) : 0)
  );
  const phase = to === "mercator" ? (progress - 0.5) * 2 : (0.5 - progress) * 2;
  const mercatorWeight = from === to ? Number(to === "mercator") : ease(Math.max(0, Math.min(1, phase)));
  return {
    camera: {
      longitude: wrapLongitude ? start.longitude + shortestAngle(start.longitude, target.longitude) * time : mix(start.longitude, target.longitude),
      latitude,
      zoom: from === to ? mix(start.zoom, target.zoom) : mercatorZoom - scale(latitude),
      bearing: start.bearing + shortestAngle(start.bearing, target.bearing) * time,
      pitch: mix(start.pitch, target.pitch),
      ...(start.globeOffset || target.globeOffset) && {
        globeOffset: [mix(startX, targetX), mix(startY, targetY)]
      }
    },
    mercatorZoom,
    mercatorWeight
  };
}

// src/utils/padding.ts
function parseCSSPadding(padding = 0) {
  const [top = 0, right = top, bottom = top, left = right] = typeof padding === "number" ? [padding] : padding;
  return [top, right, bottom, left];
}

// src/utils/basemap.ts
var MAPLIBRE_METHODS = [
  "getCenter",
  "getZoom",
  "getBearing",
  "getPitch",
  "getContainer",
  "on",
  "off"
];
var GAODE_METHODS = [
  "getCenter",
  "getZoom",
  "getRotation",
  "getPitch",
  "getContainer",
  "on",
  "off"
];
function hasMethods(value, methods) {
  if (typeof value !== "object" || value === null) return false;
  const v = value;
  return methods.every((m) => typeof v[m] === "function");
}
function isMapLibreInstance(value) {
  return hasMethods(value, MAPLIBRE_METHODS);
}
function isGaodeInstance(value) {
  return hasMethods(value, GAODE_METHODS);
}
function isBaiduInstance(value) {
  return hasMethods(value, [
    "getContainer",
    "getCenter",
    "getZoom",
    "getHeading",
    "getTilt",
    "setCenter",
    "setZoom",
    "setHeading",
    "setTilt",
    "addEventListener",
    "removeEventListener"
  ]);
}
function isTencentInstance(value) {
  return isGaodeInstance(value) && hasMethods(value, [
    "projectToContainer",
    "setCenter",
    "setZoom",
    "setRotation",
    "setPitch"
  ]);
}
function isGoogleInstance(value) {
  return hasMethods(value, [
    "getDiv",
    "getCenter",
    "getZoom",
    "getHeading",
    "getTilt",
    "moveCamera",
    "addListener"
  ]);
}
function isBasemapInstance(value) {
  return isTencentInstance(value) || isMapLibreInstance(value) || isGaodeInstance(value) || isBaiduInstance(value) || isGoogleInstance(value);
}
function getBasemapContainer(instance) {
  return isGoogleInstance(instance) ? instance.getDiv() : instance.getContainer();
}

export {
  assert,
  isMapLibreInstance,
  isBaiduInstance,
  isTencentInstance,
  isGoogleInstance,
  isBasemapInstance,
  getBasemapContainer,
  globePosition,
  projectToPixels,
  unprojectFromPixels,
  GlobeViewport,
  parseColor,
  centerForAnchor,
  cameraForBounds,
  flightCamera,
  wgs84ToGcj02,
  gcj02ToWgs84,
  resolveContainer,
  eventPixel,
  isMapControlTarget,
  getProperties,
  isLayer,
  parseCSSPadding
};
