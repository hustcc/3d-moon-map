import {
  getLoaderRegistry
} from "./chunk-FBK5GQWU.js";
import {
  GlobeViewport,
  assert,
  cameraForBounds,
  centerForAnchor,
  eventPixel,
  flightCamera,
  gcj02ToWgs84,
  getBasemapContainer,
  getProperties,
  globePosition,
  isBaiduInstance,
  isBasemapInstance,
  isGoogleInstance,
  isLayer,
  isMapControlTarget,
  isMapLibreInstance,
  isTencentInstance,
  parseCSSPadding,
  parseColor,
  projectToPixels,
  resolveContainer,
  unprojectFromPixels,
  wgs84ToGcj02
} from "./chunk-PEYA3H4Q.js";

// src/index.ts
import * as lumaCore from "@luma.gl/core/api";
import * as lumaGlsl from "@luma.gl/shaders/glsl";
import * as lumaWgsl from "@luma.gl/shaders/wgsl";

// src/engine/web-mercator.ts
import { WebMercatorViewport as MathViewport } from "@math.gl/geospatial/web-mercator";
var TILE_SIZE = 512;
var MAX_LATITUDE = 85.05112878;
var WebMercatorViewport = class {
  constructor(camera, width, height, dpr = 1, wrapLongitude = true, fovy) {
    this.wrapLongitude = wrapLongitude;
    this.camera = camera;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.viewport = new MathViewport({
      width,
      height,
      longitude: camera.longitude,
      latitude: Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, camera.latitude)),
      zoom: camera.zoom + Math.log2(dpr),
      bearing: camera.bearing,
      pitch: camera.pitch,
      fovy
    });
  }
  /** World pixel width (physical pixels): 512 * 2^zoom × dpr, aligned with the physical canvas */
  get worldSize() {
    return TILE_SIZE * 2 ** this.camera.zoom * this.dpr;
  }
  /** World pixel coordinates of the camera center */
  get centerPixels() {
    const [x, y] = this.viewport.center;
    return [x * 2 ** this.camera.zoom * this.dpr, (TILE_SIZE - y) * 2 ** this.camera.zoom * this.dpr];
  }
  get bearing() {
    return this.camera.bearing;
  }
  get zoom() {
    return this.camera.zoom;
  }
  get pitch() {
    return this.camera.pitch;
  }
  get viewProjectionMatrix() {
    return this.viewport.viewProjectionMatrix;
  }
  /** Keep slopes below the camera's target elevation inside the far plane. */
  terrainViewProjectionMatrix() {
    const { longitude, latitude, zoom, bearing, pitch, fovy } = this.viewport;
    return new MathViewport({
      width: this.width,
      height: this.height,
      longitude,
      latitude,
      zoom,
      bearing,
      pitch,
      fovy,
      farZMultiplier: 10
    }).viewProjectionMatrix;
  }
  get centerWorld() {
    return this.viewport.center;
  }
  get unitsPerMeter() {
    return this.viewport.distanceScales.unitsPerMeter[2];
  }
  project(lngLat, elevation = 0) {
    const longitude = this.wrapLongitude ? lngLat[0] - Math.round((lngLat[0] - this.camera.longitude) / 360) * 360 : lngLat[0];
    const [x, y] = this.viewport.project([
      longitude,
      Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lngLat[1])),
      elevation
    ]);
    return [x, y];
  }
  unproject(pixel) {
    const [longitude, latitude] = this.viewport.unproject(pixel, { targetZ: 0 });
    return [longitude, latitude];
  }
};

// src/engine/cartesian-viewport.ts
import { Matrix4 } from "@math.gl/core/matrix";
var CartesianViewport = class {
  constructor(camera, width, height, dpr, metersPerUnit, depthBounds) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.metersPerUnit = metersPerUnit;
    this.projection = "cartesian";
    this.unitsPerMeter = 1 / (metersPerUnit ?? 1);
    this.zoom = camera.zoom;
    this.centerWorld = [camera.longitude, camera.latitude, 0];
    const scale = 2 ** camera.zoom * dpr;
    const view = new Matrix4().rotateX(-camera.pitch * Math.PI / 180).rotateZ(camera.bearing * Math.PI / 180).translate([-camera.longitude, -camera.latitude, 0]);
    let depthCenter = 0;
    let halfDepth = 1e7;
    if (depthBounds) {
      const [[minX, minY, minZ], [maxX, maxY, maxZ]] = depthBounds;
      const [, , z] = view.transformAsPoint([
        (minX + maxX) / 2,
        (minY + maxY) / 2,
        (minZ + maxZ) / 2 * this.unitsPerMeter
      ]);
      const span = Math.abs(view[2]) * (maxX - minX) + Math.abs(view[6]) * (maxY - minY) + Math.abs(view[10]) * (maxZ - minZ) * this.unitsPerMeter;
      depthCenter = z;
      halfDepth = Math.max(span * 0.525, 0.5 * this.unitsPerMeter);
    }
    this.viewProjectionMatrix = new Matrix4().scale([2 * scale / width, 2 * scale / height, -1 / halfDepth]).translate([0, 0, -depthCenter]).multiplyRight(view);
    this.inverse = this.viewProjectionMatrix.clone().invert();
  }
  project(coordinates, elevation = 0) {
    return projectToPixels(this.viewProjectionMatrix, [...coordinates, elevation * this.unitsPerMeter], this.width, this.height);
  }
  unproject(pixel) {
    const a = unprojectFromPixels(this.inverse, pixel, 0, this.width, this.height);
    const b = unprojectFromPixels(this.inverse, pixel, 1, this.width, this.height);
    const t = -a[2] / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
};

// src/engine/globe-surface.ts
import { Model } from "@luma.gl/engine";

// src/layer/utils/blend.ts
var OVER_BLEND = {
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one-minus-src-alpha",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "one",
  blendAlphaDstFactor: "one-minus-src-alpha",
  stencilReadMask: 255,
  stencilWriteMask: 0,
  stencilCompare: "equal"
};

// src/engine/globe-surface.ts
var VERTEX = `#version 300 es
void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;
var FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 u_center;
uniform float u_radius;
uniform float u_opacity;
uniform vec4 u_atmosphere_color;
uniform float u_atmosphere_thickness;
out vec4 fragColor;
void main() {
  float distance = length(gl_FragCoord.xy - u_center);
  float r = distance / u_radius;
  float limb = distance - u_radius;
  float halfPixel = max(0.5, 0.5 * fwidth(limb));
  float surface = 1.0 - smoothstep(-halfPixel, halfPixel, limb);
  float halo = 0.0;
  if (u_atmosphere_thickness > 0.0) {
    halo = u_atmosphere_color.a * (1.0 - smoothstep(0.0, u_atmosphere_thickness, r - 1.0));
  }
  float light = sqrt(max(0.0, 1.0 - r * r));
  vec3 ocean = vec3(0.075, 0.16, 0.24) + light * vec3(0.08, 0.14, 0.20);
  float outside = halo * (1.0 - surface);
  float alpha = surface + outside;
  vec3 color = (ocean * surface + u_atmosphere_color.rgb * outside) / max(alpha, 1e-6);
  fragColor = vec4(color, alpha * u_opacity);
}`;
var LIGHTING_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 u_center;
uniform float u_radius;
uniform vec3 u_sun_direction;
uniform float u_ambient;
uniform float u_softness;
uniform float u_opacity;
out vec4 fragColor;
void main() {
  vec2 offset = gl_FragCoord.xy - u_center;
  float distance = length(offset);
  float limb = distance - u_radius;
  float halfPixel = max(0.5, 0.5 * fwidth(limb));
  float surface = 1.0 - smoothstep(-halfPixel, halfPixel, limb);
  float r = distance / u_radius;
  vec3 normal = normalize(vec3(offset / u_radius, sqrt(max(0.0, 1.0 - r * r))));
  float d = dot(normal, u_sun_direction);
  float shade = mix(u_ambient, 1.0, smoothstep(-u_softness, u_softness, d));
  fragColor = vec4(0.0, 0.0, 0.0, surface * (1.0 - shade) * u_opacity);
}`;
var GlobeSurface = class {
  constructor(device, atmosphere, lighting) {
    this.lighting = lighting;
    this.lightingModel = null;
    this.device = device;
    this.atmosphereThickness = atmosphere ? Math.max(0, atmosphere.thickness ?? 0.04) : 0;
    this.atmosphereColor = atmosphere ? parseColor(atmosphere.color ?? "#76b8ff") : [0, 0, 0, 0];
    this.atmosphereColor[3] *= Math.max(0, Math.min(1, atmosphere?.opacity ?? 0.65));
    this.model = new Model(device, {
      id: "l7-globe-surface",
      vs: VERTEX,
      fs: FRAGMENT,
      topology: "triangle-list",
      vertexCount: 3,
      parameters: { ...OVER_BLEND, depthWriteEnabled: false }
    });
  }
  draw(renderPass, viewport) {
    const [x, y] = viewport.centerPixel;
    this.model.props.uniforms = {
      u_center: [x, viewport.height - y],
      u_radius: viewport.radius,
      u_atmosphere_color: this.atmosphereColor,
      u_atmosphere_thickness: this.atmosphereThickness,
      u_opacity: 1 - viewport.mercatorWeight
    };
    this.model.draw(renderPass);
  }
  /** Updates the lighting config; pass null to disable lighting. */
  setLighting(lighting) {
    this.lighting = lighting;
  }
  /** Day/night shading overlay: drawn after layers, applies only inside the globe disc. */
  drawLighting(renderPass, viewport) {
    if (!this.lighting) return;
    const [x, y] = viewport.centerPixel;
    const sunWorld = globePosition(this.lighting.sun);
    this.lightingModel ?? (this.lightingModel = new Model(this.device, {
      id: "l7-globe-lighting",
      vs: VERTEX,
      fs: LIGHTING_FRAGMENT,
      topology: "triangle-list",
      vertexCount: 3,
      parameters: { ...OVER_BLEND, depthWriteEnabled: false }
    }));
    this.lightingModel.props.uniforms = {
      u_center: [x, viewport.height - y],
      u_radius: viewport.radius,
      u_sun_direction: viewport.worldDirectionToView(sunWorld),
      u_ambient: Math.max(0, Math.min(1, this.lighting.ambient ?? 0.06)),
      u_softness: Math.max(0.01, this.lighting.softness ?? 0.12),
      u_opacity: 1 - viewport.mercatorWeight
    };
    this.lightingModel.draw(renderPass);
  }
  destroy() {
    this.model.destroy();
    this.lightingModel?.destroy();
  }
};

// src/engine/renderer.ts
import { luma } from "@luma.gl/core";
import { webgl2Adapter } from "@luma.gl/core/webgl";
var WebGLRenderer = class _WebGLRenderer {
  constructor(device, clearColor) {
    this.clearColor = clearColor;
    this.device = device;
  }
  static async create(canvas, backgroundColor = "#00000000") {
    const [r, g, b, a] = parseColor(backgroundColor);
    const device = await luma.createDevice({
      type: "webgl",
      adapters: [webgl2Adapter],
      webgl: { stencil: true, premultipliedAlpha: true },
      // The buffer size is fully owned by the caller (clientWidth × dpr); luma does not resize it automatically
      createCanvasContext: { canvas, useDevicePixels: false, autoResize: false }
    });
    return new _WebGLRenderer(device, [r * a, g * a, b * a, a]);
  }
  render(draw) {
    const renderPass = this.device.beginRenderPass({
      clearColor: this.clearColor,
      clearStencil: 0
    });
    draw(renderPass);
    renderPass.end();
  }
};

// src/basemap/maplibre.ts
var MapLibreCameraProvider = class {
  constructor(map) {
    this.map = map;
    this.listeners = /* @__PURE__ */ new Set();
    this.onMove = () => {
      const state = this.getCameraState();
      for (const listener of this.listeners) listener(state);
    };
    this.map.on("move", this.onMove);
  }
  getCameraState() {
    const center = this.map.getCenter();
    return {
      longitude: center.lng,
      latitude: center.lat,
      zoom: this.map.getZoom(),
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch()
    };
  }
  getCanvas() {
    this.map.redraw?.();
    return this.map.getCanvas?.();
  }
  createViewport(width, height, dpr) {
    return new WebMercatorViewport(
      this.getCameraState(),
      width,
      height,
      dpr,
      this.map.getRenderWorldCopies?.() ?? true
    );
  }
  setCameraState(patch) {
    assert(this.map.jumpTo, "Basemap does not support camera updates");
    const { longitude, latitude, zoom, bearing, pitch } = { ...this.getCameraState(), ...patch };
    this.map.jumpTo({ center: [longitude, latitude], zoom, bearing, pitch });
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
  destroy() {
    this.map.off("move", this.onMove);
    this.listeners.clear();
  }
};

// src/basemap/gaode-viewport.ts
import { Matrix4 as Matrix42 } from "@math.gl/core/matrix";
var TILE_SIZE2 = 512;
var TWO_PI = Math.PI * 2;
var GaodeViewport = class extends WebMercatorViewport {
  constructor(map, camera, width, height, dpr) {
    super(camera, width, height, dpr);
    this.map = map;
    this.customViewProjection = camera.pitch > 0 ? this.buildViewProjection(camera) : null;
  }
  get viewProjectionMatrix() {
    return this.customViewProjection ?? super.viewProjectionMatrix;
  }
  project(lngLat) {
    const pixel = this.map.lngLatToContainer?.(lngLat);
    if (!pixel) return super.project(lngLat);
    const x = pixel.getX?.() ?? pixel.x;
    const y = pixel.getY?.() ?? pixel.y;
    return typeof x === "number" && typeof y === "number" ? [x * this.dpr, y * this.dpr] : super.project(lngLat);
  }
  unproject(pixel) {
    const mercator = super.unproject(pixel);
    const lngLat = this.map.containerToLngLat?.([pixel[0] / this.dpr, pixel[1] / this.dpr]);
    if (!lngLat) return mercator;
    const longitude = lngLat.getLng?.() ?? lngLat.lng;
    const latitude = lngLat.getLat?.() ?? lngLat.lat;
    if (typeof longitude !== "number" || typeof latitude !== "number") return mercator;
    const world = Math.round((mercator[0] - longitude) / 360);
    return [longitude + world * 360, latitude];
  }
  buildViewProjection(camera) {
    const custom = this.map.customCoords;
    if (!custom) return null;
    try {
      const delta = 0.01;
      const originLngLat = [camera.longitude, camera.latitude, 0];
      const eastLngLat = [
        camera.longitude + delta,
        camera.latitude,
        0
      ];
      const northLngLat = [
        camera.longitude,
        camera.latitude + delta,
        0
      ];
      const [origin, east, north] = custom.lngLatsToCoords([
        originLngLat,
        eastLngLat,
        northLngLat
      ]);
      const [mx, my] = this.mercatorWorld(camera.longitude, camera.latitude);
      const [eastX] = this.mercatorWorld(camera.longitude + delta, camera.latitude);
      const [, northY] = this.mercatorWorld(camera.longitude, camera.latitude + delta);
      const axisX = [
        (east[0] - origin[0]) / (eastX - mx),
        (east[1] - origin[1]) / (eastX - mx),
        0
      ];
      const axisY = [
        (north[0] - origin[0]) / (northY - my),
        (north[1] - origin[1]) / (northY - my),
        0
      ];
      const axisZ = [0, 0, 1 / this.unitsPerMeter];
      const translation = [
        origin[0] - axisX[0] * mx - axisY[0] * my,
        origin[1] - axisX[1] * mx - axisY[1] * my,
        0
      ];
      const mercatorToCustom = new Matrix42([
        axisX[0],
        axisX[1],
        axisX[2],
        0,
        axisY[0],
        axisY[1],
        axisY[2],
        0,
        axisZ[0],
        axisZ[1],
        axisZ[2],
        0,
        translation[0],
        translation[1],
        translation[2],
        1
      ]);
      const params = custom.getCameraParams();
      return Array.from(new Matrix42().perspective({
        fovy: params.fov * Math.PI / 180,
        aspect: this.width / this.height,
        near: params.near,
        far: params.far
      }).multiplyRight(new Matrix42().lookAt({
        eye: params.position,
        center: params.lookAt,
        up: params.up
      })).multiplyRight(mercatorToCustom).toArray());
    } catch {
      return null;
    }
  }
  mercatorWorld(longitude, latitude) {
    const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude));
    return [
      (longitude / 360 + 0.5) * TILE_SIZE2,
      (0.5 + Math.asinh(Math.tan(clamped * Math.PI / 180)) / TWO_PI) * TILE_SIZE2
    ];
  }
};

// src/basemap/gaode.ts
var ZOOM_OFFSET = 1;
var GaodeCameraProvider = class {
  constructor(map) {
    this.map = map;
    /** AMap imagery is drawn in GCJ-02; coordinate APIs share the same datum. */
    this.datum = "gcj02";
    this.listeners = /* @__PURE__ */ new Set();
    this.events = [
      "mapmove",
      "dragging",
      "zoomchange",
      "rotatechange",
      "pitchchange"
    ];
    this.onChange = () => {
      const state = this.getCameraState();
      for (const listener of this.listeners) listener(state);
    };
    const custom = this.map.customCoords;
    if (custom) {
      const center = this.map.getCenter();
      custom.setCenter(custom.lngLatsToCoords([[center.lng, center.lat]])[0]);
    }
    for (const event of this.events) this.map.on(event, this.onChange);
  }
  createViewport(width, height, dpr) {
    return new GaodeViewport(this.map, this.getCameraState(), width, height, dpr);
  }
  getCameraState() {
    const center = this.map.getCenter();
    return {
      longitude: center.lng,
      latitude: center.lat,
      zoom: this.map.getZoom() - ZOOM_OFFSET,
      bearing: this.map.getRotation(),
      pitch: this.map.getPitch()
    };
  }
  getCanvas() {
    return this.map.getContainer().querySelector("canvas.amap-layer") ?? void 0;
  }
  setCameraState(patch) {
    const { longitude, latitude, zoom } = { ...this.getCameraState(), ...patch };
    const move = patch.longitude !== void 0 || patch.latitude !== void 0 || patch.zoom !== void 0;
    assert(
      (!move || this.map.setZoomAndCenter) && (patch.bearing === void 0 || this.map.setRotation) && (patch.pitch === void 0 || this.map.setPitch),
      "Basemap does not support camera updates"
    );
    if (move) this.map.setZoomAndCenter?.(zoom + ZOOM_OFFSET, [longitude, latitude], true);
    if (patch.bearing !== void 0) this.map.setRotation?.(patch.bearing, true);
    if (patch.pitch !== void 0) this.map.setPitch?.(patch.pitch, true);
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
  destroy() {
    for (const event of this.events) this.map.off(event, this.onChange);
    this.listeners.clear();
  }
};

// src/basemap/baidu.ts
var ZOOM_OFFSET2 = 1.75;
var BaiduCameraProvider = class {
  constructor(map) {
    this.map = map;
    /** Baidu imagery is drawn in BD-09; the coordinate API shares the same datum. */
    this.datum = "bd09";
    this.listeners = /* @__PURE__ */ new Set();
    this.events = ["update", "moveend", "zoomend"];
    this.onChange = () => {
      const state = this.getCameraState();
      for (const listener of this.listeners) listener(state);
    };
    for (const event of this.events) map.addEventListener(event, this.onChange);
  }
  getCameraState() {
    const { lng, lat } = this.map.getCenter();
    return {
      longitude: lng,
      latitude: lat,
      zoom: this.map.getZoom() - ZOOM_OFFSET2,
      bearing: (360 - this.map.getHeading()) % 360,
      pitch: this.map.getTilt()
    };
  }
  createViewport(width, height, dpr) {
    return new WebMercatorViewport(this.getCameraState(), width, height, dpr, true, 35);
  }
  setCameraState(patch) {
    const options = { noAnimation: true };
    if (patch.longitude !== void 0 || patch.latitude !== void 0) {
      const { lng, lat } = this.map.getCenter();
      const view = this.map.getContainer().ownerDocument.defaultView;
      this.map.setCenter(new view.BMapGL.Point(patch.longitude ?? lng, patch.latitude ?? lat), options);
    }
    if (patch.zoom !== void 0) this.map.setZoom(patch.zoom + ZOOM_OFFSET2, options);
    if (patch.bearing !== void 0) this.map.setHeading((360 - patch.bearing) % 360, options);
    if (patch.pitch !== void 0) this.map.setTilt(patch.pitch, options);
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
  destroy() {
    for (const event of this.events) this.map.removeEventListener(event, this.onChange);
    this.listeners.clear();
  }
};

// src/basemap/tencent.ts
var ZOOM_OFFSET3 = 1;
var TencentCameraProvider = class {
  constructor(map) {
    this.map = map;
    /** Tencent imagery is drawn in GCJ-02; the coordinate API shares the same datum. */
    this.datum = "gcj02";
    this.listeners = /* @__PURE__ */ new Set();
    this.events = ["drag", "pan", "rotate", "pitch", "zoom"];
    this.onChange = () => {
      const state = this.getCameraState();
      for (const listener of this.listeners) listener(state);
    };
    for (const event of this.events) map.on(event, this.onChange);
  }
  getCameraState() {
    const { lng, lat } = this.map.getCenter();
    return {
      longitude: lng,
      latitude: lat,
      zoom: this.map.getZoom() - ZOOM_OFFSET3,
      bearing: (360 - this.map.getRotation()) % 360,
      pitch: this.map.getPitch()
    };
  }
  createViewport(width, height, dpr) {
    return new WebMercatorViewport(this.getCameraState(), width, height, dpr, true, 30);
  }
  setCameraState(patch) {
    if (patch.longitude !== void 0 || patch.latitude !== void 0) {
      const { lng, lat } = this.map.getCenter();
      const view = this.map.getContainer().ownerDocument.defaultView;
      this.map.setCenter(new view.TMap.LatLng(patch.latitude ?? lat, patch.longitude ?? lng));
    }
    if (patch.zoom !== void 0) this.map.setZoom(patch.zoom + ZOOM_OFFSET3);
    if (patch.bearing !== void 0) this.map.setRotation((360 - patch.bearing) % 360);
    if (patch.pitch !== void 0) this.map.setPitch(patch.pitch);
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
  destroy() {
    for (const event of this.events) this.map.off(event, this.onChange);
    this.listeners.clear();
  }
};

// src/basemap/google.ts
var ZOOM_OFFSET4 = 1;
var GoogleCameraProvider = class {
  constructor(map) {
    this.map = map;
    this.listeners = /* @__PURE__ */ new Set();
    this.onChange = () => {
      const state = this.getCameraState();
      for (const listener of this.listeners) listener(state);
    };
    this.getCameraState();
    const view = map.getDiv().ownerDocument.defaultView;
    const { OverlayView, Point } = view.google.maps;
    this.Point = Point;
    this.overlay = new OverlayView();
    this.overlay.onAdd = () => {
    };
    this.overlay.onRemove = () => {
    };
    this.overlay.draw = this.onChange;
    this.overlay.setMap(map);
    this.subscriptions = ["idle", "heading_changed", "tilt_changed"].map((event) => map.addListener(event, this.onChange));
  }
  getCameraState() {
    const center = this.map.getCenter();
    const zoom = this.map.getZoom();
    assert(center && zoom !== void 0, "Google Maps requires center and zoom");
    return {
      longitude: center.lng(),
      latitude: center.lat(),
      zoom: zoom - ZOOM_OFFSET4,
      bearing: this.map.getHeading() ?? 0,
      pitch: this.map.getTilt() ?? 0
    };
  }
  createViewport(width, height, dpr) {
    const camera = this.getCameraState();
    const projection = this.overlay.getProjection();
    if (projection && camera.bearing === 0 && camera.pitch === 0) {
      const x = width / dpr / 2;
      const y = height / dpr / 2;
      const sampleWidth = 64;
      const center = projection.fromContainerPixelToLatLng(new this.Point(x, y), true);
      const east = projection.fromContainerPixelToLatLng(new this.Point(x + sampleWidth, y), true);
      if (center && east) {
        const span = east.lng() - center.lng();
        if (span > 0) {
          camera.longitude = center.lng();
          camera.latitude = center.lat();
          camera.zoom = Math.log2(sampleWidth * 360 / (512 * span));
        }
      }
    }
    return new WebMercatorViewport(camera, width, height, dpr);
  }
  setCameraState(patch) {
    const { longitude, latitude, zoom, bearing, pitch } = patch;
    const camera = {};
    if (longitude !== void 0 || latitude !== void 0) {
      const center = this.getCameraState();
      camera.center = { lng: longitude ?? center.longitude, lat: latitude ?? center.latitude };
    }
    if (zoom !== void 0) camera.zoom = zoom + ZOOM_OFFSET4;
    if (bearing !== void 0) camera.heading = bearing;
    if (pitch !== void 0) camera.tilt = pitch;
    this.map.moveCamera(camera);
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
  destroy() {
    this.overlay.setMap(null);
    for (const subscription of this.subscriptions) subscription.remove();
    this.listeners.clear();
  }
};

// src/basemap/standalone-provider.ts
var StandaloneCameraProvider = class {
  constructor(state, mode, wrapLongitude = true, cartesian, limits = {}) {
    this.state = state;
    this.mode = mode;
    this.wrapLongitude = wrapLongitude;
    this.cartesian = cartesian;
    this.limits = limits;
    this.listeners = /* @__PURE__ */ new Set();
    this.flightFrame = 0;
    const metersPerUnit = cartesian?.metersPerUnit;
    assert((limits.minZoom ?? -Infinity) <= (limits.maxZoom ?? Infinity), "minZoom must not exceed maxZoom");
    assert(
      metersPerUnit === void 0 || metersPerUnit > 0 && Number.isFinite(metersPerUnit) && Number.isFinite(1 / metersPerUnit),
      "metersPerUnit and its reciprocal must be positive and finite"
    );
    this.setCameraState(state);
  }
  setDepthBounds([min, max]) {
    assert(
      min?.length === 3 && max?.length === 3 && [0, 1, 2].every((axis) => Number.isFinite(min[axis]) && Number.isFinite(max[axis]) && min[axis] <= max[axis]),
      "Clipping bounds must contain ordered, finite XYZ coordinates"
    );
    this.depthBounds = [[...min], [...max]];
  }
  getCameraState() {
    const { globeOffset } = this.state;
    return { ...this.state, ...globeOffset && { globeOffset: [...globeOffset] } };
  }
  setProjection(projection) {
    assert(this.mode !== "cartesian", "Cartesian views cannot switch to a geographic projection");
    const mode = projection === "globe" ? "globe" : "none";
    if (mode === this.mode && !this.finishFlight) return;
    this.stopFlight();
    this.mode = mode;
    this.updateCamera({});
  }
  setCameraState(patch) {
    this.stopFlight();
    this.updateCamera(patch);
  }
  constrainGestureZoom(zoom) {
    const { minZoom, maxZoom } = this.limits;
    const gestureZoom = Math.max(minZoom ?? -10, Math.min(maxZoom ?? 24, zoom));
    return Math.min(maxZoom ?? Infinity, gestureZoom);
  }
  flyTo({ projection, duration = 1800, preloadOnly = false, ...patch }, getSize, prepare) {
    assert(this.mode !== "cartesian", "flyTo requires a built-in geographic view");
    if (!preloadOnly) this.stopFlight();
    const from = this.mode === "globe" ? "globe" : "mercator";
    const to = projection ?? from;
    const start = this.state;
    const target = this.constrainCamera({ ...start, ...patch }, to === "globe" ? "globe" : "none");
    const planar = from === "mercator" && to === "mercator";
    const sample = (progress, size) => flightCamera(start, target, from, to, progress, ...size, !this.limits.maxBounds);
    if (prepare && (duration > 0 || preloadOnly)) {
      const size = getSize();
      const steps = duration > 0 ? Math.min(32, Math.max(12, Math.ceil(Math.abs(target.zoom - start.zoom) * 2))) : 0;
      const views = Array.from({ length: steps }, (_, index) => {
        const { camera, mercatorZoom, mercatorWeight } = sample(index / steps, size);
        if (planar) return new WebMercatorViewport(camera, ...size, this.wrapLongitude);
        const mercator = mercatorWeight > 0 ? new WebMercatorViewport({ ...camera, zoom: mercatorZoom }, ...size, this.wrapLongitude) : void 0;
        return new GlobeViewport(camera, ...size, mercator, mercatorWeight, true);
      });
      views.push(to === "globe" ? new GlobeViewport(target, ...size) : new WebMercatorViewport(target, ...size, this.wrapLongitude));
      prepare(views);
    }
    if (preloadOnly) return Promise.resolve(true);
    const startTime = performance.now();
    return new Promise((resolve) => {
      this.finishFlight = resolve;
      const frame = (now) => {
        const progress = duration > 0 ? Math.min(1, (now - startTime) / duration) : 1;
        if (progress === 1) {
          this.stopFlight(true);
          this.mode = to === "globe" ? "globe" : "none";
          this.updateCamera(target);
          return;
        }
        const { camera, mercatorZoom, mercatorWeight } = sample(progress, getSize());
        this.mode = planar ? "none" : "globe";
        this.morph = mercatorWeight > 0 && this.mode === "globe" ? { mercatorZoom, mercatorWeight } : void 0;
        this.flightFrame = requestAnimationFrame(frame);
        this.updateCamera(camera);
      };
      if (duration > 0) this.flightFrame = requestAnimationFrame(frame);
      else frame(startTime);
    });
  }
  destroy() {
    this.stopFlight();
    this.listeners.clear();
  }
  stopFlight(completed = false) {
    if (this.flightFrame) cancelAnimationFrame(this.flightFrame);
    this.flightFrame = 0;
    this.morph = void 0;
    const finish = this.finishFlight;
    this.finishFlight = void 0;
    finish?.(completed);
  }
  constrainCamera(camera, mode) {
    const { minZoom = -Infinity, maxZoom = Infinity, maxBounds = this.cartesian?.maxBounds } = this.limits;
    camera.zoom = Math.max(minZoom, Math.min(maxZoom, camera.zoom));
    if (maxBounds) {
      const [[minX, minY], [maxX, maxY]] = maxBounds;
      camera.longitude = Math.max(minX, Math.min(maxX, camera.longitude));
      camera.latitude = Math.max(minY, Math.min(maxY, camera.latitude));
    }
    if (mode !== "cartesian") {
      const limit = mode === "globe" ? 90 : 85.05112878;
      camera.latitude = Math.max(-limit, Math.min(limit, camera.latitude));
    }
    if (mode === "none" && !this.wrapLongitude) {
      camera.longitude = Math.max(-180, Math.min(180, camera.longitude));
    }
    camera.pitch = Math.max(0, Math.min(85, camera.pitch));
    if (camera.globeOffset) camera.globeOffset = [...camera.globeOffset];
    return camera;
  }
  updateCamera(patch) {
    this.state = this.constrainCamera({ ...this.state, ...patch }, this.mode);
    for (const listener of this.listeners) listener(this.getCameraState());
  }
  createViewport(width, height, dpr, camera = this.state) {
    switch (this.mode) {
      case "cartesian":
        return new CartesianViewport(camera, width, height, dpr, this.cartesian?.metersPerUnit, this.depthBounds);
      case "globe": {
        const morph = this.morph;
        const mercator = morph && new WebMercatorViewport(
          { ...camera, zoom: morph.mercatorZoom },
          width,
          height,
          dpr,
          this.wrapLongitude
        );
        return new GlobeViewport(camera, width, height, dpr, mercator, morph?.mercatorWeight, Boolean(this.finishFlight));
      }
      case "none":
        return new WebMercatorViewport(camera, width, height, dpr, this.wrapLongitude);
    }
  }
  onCameraChange(callback) {
    this.listeners.add(callback);
  }
  offCameraChange(callback) {
    this.listeners.delete(callback);
  }
};

// src/basemap/factory.ts
var DEFAULT_CAMERA = {
  longitude: 0,
  latitude: 0,
  zoom: 3,
  bearing: 0,
  pitch: 0
};
function isCameraProvider(value) {
  const v = value;
  return typeof v?.getCameraState === "function" && typeof v?.onCameraChange === "function";
}
function wrapInstance(instance) {
  let provider;
  if (isGoogleInstance(instance)) provider = new GoogleCameraProvider(instance);
  else if (isBaiduInstance(instance)) provider = new BaiduCameraProvider(instance);
  else if (isTencentInstance(instance)) provider = new TencentCameraProvider(instance);
  else if (isMapLibreInstance(instance)) provider = new MapLibreCameraProvider(instance);
  else provider = new GaodeCameraProvider(instance);
  return { provider, instance, ownsProvider: true };
}
async function resolveBasemap(container, map, limits) {
  if (!map) {
    return {
      provider: new StandaloneCameraProvider(DEFAULT_CAMERA, "none", void 0, void 0, limits),
      instance: null,
      ownsProvider: true,
      navigation: {}
    };
  }
  if (isCameraProvider(map)) {
    return { provider: map, instance: null, ownsProvider: false };
  }
  if (isBasemapInstance(map)) {
    return wrapInstance(map);
  }
  if (typeof map === "function") {
    const instance = await map(container);
    assert(isBasemapInstance(instance), "Basemap factory must return a supported basemap instance");
    return wrapInstance(instance);
  }
  if (map.type === "none" || map.type === "cartesian" || map.type === "globe") {
    return {
      provider: new StandaloneCameraProvider({
        longitude: map.center?.[0] ?? DEFAULT_CAMERA.longitude,
        latitude: map.center?.[1] ?? DEFAULT_CAMERA.latitude,
        zoom: map.zoom ?? (map.type === "none" ? DEFAULT_CAMERA.zoom : 0),
        bearing: map.bearing ?? 0,
        pitch: map.pitch ?? 0,
        ...map.type === "globe" && map.globeOffset && { globeOffset: map.globeOffset }
      }, map.type, map.type === "none" ? map.wrapLongitude : void 0, map.type === "cartesian" ? map : void 0, limits),
      backgroundColor: map.type === "none" ? map.backgroundColor : void 0,
      atmosphere: map.type === "globe" && map.atmosphere ? map.atmosphere === true ? {} : map.atmosphere : void 0,
      lighting: map.type === "globe" ? map.lighting : void 0,
      instance: null,
      ownsProvider: true,
      navigation: map
    };
  }
  assert(false, "Invalid map input: expected a basemap factory, instance, CameraProvider, or none/cartesian/globe config");
}

// src/basemap/tdt.ts
var SUBDOMAINS = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
var STYLE_SERVICES = {
  vector: ["vec_w", "cva_w"],
  image: ["img_w", "cia_w"],
  terrain: ["ter_w", "cta_w"]
};
function tdtTiles(service, tk) {
  return SUBDOMAINS.map(
    (s) => `https://${s}.tianditu.gov.cn/DataServer?T=${service}&x={x}&y={y}&l={z}&tk=${tk}`
  );
}
function tdtStyle(tk, type = "vector") {
  const [baseService, labelService] = STYLE_SERVICES[type];
  const baseId = `tdt-${baseService.replace("_w", "")}`;
  const labelId = `tdt-${labelService.replace("_w", "")}`;
  return {
    version: 8,
    sources: {
      [baseId]: { type: "raster", tiles: tdtTiles(baseService, tk), tileSize: 256 },
      [labelId]: { type: "raster", tiles: tdtTiles(labelService, tk), tileSize: 256 }
    },
    layers: [
      { id: baseId, type: "raster", source: baseId },
      { id: labelId, type: "raster", source: labelId }
    ]
  };
}

// src/component/base.ts
var BaseComponent = class {
  constructor(config) {
    this.host = document.createElement("div");
    this.id = config.id;
    this.type = config.type;
    this.config = { ...config };
  }
  get options() {
    return this.config;
  }
  /** @internal Called by Map after construction. */
  initialize() {
  }
  update(patch) {
    const previous = this.config;
    this.config = { ...previous, ...patch, id: this.id, type: this.type };
    this.onUpdate(previous);
  }
  destroy() {
    this.host.remove();
  }
};

// src/component/utils/styles.ts
var componentStyles = `
.l7-ui { position: absolute; inset: 0; z-index: 1001; overflow: hidden; pointer-events: none; }
.l7-control-host { position: absolute; width: max-content; pointer-events: auto; }
.l7-control-toolbar { display: flex; gap: 6px; }
.l7-control-group, .l7-popup { border: 1px solid #d5dce4; border-radius: 5px; background: #fff; }
.l7-control-group { display: flex; width: max-content; overflow: hidden; }
.l7-control-host[data-direction='vertical'] :is(.l7-control-toolbar, .l7-control-group) { flex-direction: column; }
.l7-control-button { display: grid; place-items: center; box-sizing: border-box; min-width: 30px; height: 30px;
  padding: 0 6px; border: 0; color: #344252; background: #fff; font: 13px/1 system-ui, sans-serif;
  white-space: nowrap; cursor: pointer; }
.l7-control-button + .l7-control-button { border-left: 1px solid #e7ebf0; }
.l7-control-host[data-direction='vertical'] .l7-control-button + .l7-control-button {
  border-left: 0; border-top: 1px solid #e7ebf0; }
.l7-control-button:hover { background: #f1f5f9; }
.l7-control-button:active { background: #e2e8f0; }
.l7-control-button:focus-visible { outline: 2px solid #1764d5; outline-offset: -2px; }
.l7-control-button:disabled { opacity: 0.5; cursor: default; }
.l7-control-reset-icon { box-sizing: border-box; width: 13px; height: 13px; border: 1px solid currentColor;
  border-radius: 50%; background: radial-gradient(circle, currentColor 1.5px, transparent 1.5px); }
.l7-scale { position: absolute; box-sizing: border-box; width: var(--l7-scale-length); border: 1px solid currentColor;
  --l7-scale-background: rgba(255, 255, 255, 0.88);
  background: var(--l7-scale-background); color: #344252; text-align: center;
  font: 11px/14px system-ui, sans-serif; white-space: nowrap; }
.l7-scale[data-side='top'] { border-bottom: 0; }
.l7-scale[data-side='bottom'] { border-top: 0; }
.l7-scale:is([data-side='left'], [data-side='right']):not([hidden]) { display: grid; align-items: center;
  width: max-content; height: var(--l7-scale-length); border: 0; background: transparent; }
.l7-scale:is([data-side='left'], [data-side='right'])::before { content: ''; position: absolute;
  inset-block: 0; box-sizing: border-box; width: 6px; border: 1px solid currentColor; }
.l7-scale[data-side='left'] { padding-left: 8px; }
.l7-scale[data-side='left']::before { left: 0; border-right: 0; }
.l7-scale[data-side='right'] { padding-right: 8px; }
.l7-scale[data-side='right']::before { right: 0; border-left: 0; }
.l7-scale:is([data-side='left'], [data-side='right']) .l7-scale-label {
  writing-mode: vertical-rl; text-orientation: sideways;
  padding: 3px 0; border-radius: 2px; background: var(--l7-scale-background); }
.l7-scale[data-side='left'] .l7-scale-label { transform: rotate(180deg); }
.l7-popup { position: absolute; transform: translate(-50%, calc(-100% - 5px)); pointer-events: auto;
  align-items: flex-start; gap: 6px; padding: 5px 7px; color: #344252;
  font: 13px/24px system-ui, sans-serif; }
.l7-popup:not([hidden]) { display: flex; }
.l7-popup::after { content: ''; position: absolute; bottom: -4px; left: 50%; box-sizing: border-box;
  width: 8px; height: 8px; transform: translateX(-50%) rotate(45deg); pointer-events: none;
  border: solid #d5dce4; border-width: 0 1px 1px 0; background: #fff; }
.l7-popup-close { flex: none; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 3px;
  background: transparent; color: #6b7280; font: 14px/1 system-ui, sans-serif; cursor: pointer; }
.l7-popup-close:hover { background: #f1f5f9; }
.l7-popup-close:focus-visible { outline: 2px solid #1764d5; }
.l7-control-host, .l7-popup, .l7-scale { z-index: 1; }
.l7-attribution { position: absolute; display: flex; align-items: center; gap: 6px; width: max-content;
  max-width: 60%; padding: 4px 8px; border-radius: 6px; background: rgba(255, 255, 255, 0.8);
  color: #333; font-size: 12px; box-shadow: 0 1px 4px rgba(15, 23, 42, 0.2); pointer-events: auto; }
.l7-attribution:not([open]) { padding: 0; border-radius: 50%; gap: 0; }
.l7-attribution-toggle { display: grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0;
  background: none; cursor: pointer; }
.l7-attribution[open] .l7-attribution-toggle { border-radius: 50%; background: rgba(0, 0, 0, 0.05); }
.l7-attribution-toggle:focus-visible { outline: 2px solid #0096ff; outline-offset: 1px; }
.l7-attribution-item { color: inherit; text-decoration: none; }
a.l7-attribution-item:hover { color: #000; text-decoration: underline; }
.l7-attribution-item + .l7-attribution-item::before { content: '|'; margin: 0 4px; color: rgba(0, 0, 0, 0.2); }
.l7-attribution:not([open]) .l7-attribution-item { display: none; }
.l7-marker { position: absolute; width: max-content; pointer-events: auto;
  transform: translate(var(--l7-anchor-x, -50%), var(--l7-anchor-y, -50%)); }
.l7-marker[data-anchor$='left'] { --l7-anchor-x: 0%; }
.l7-marker[data-anchor$='right'] { --l7-anchor-x: -100%; }
.l7-marker[data-anchor^='top'] { --l7-anchor-y: 0%; }
.l7-marker[data-anchor^='bottom'] { --l7-anchor-y: -100%; }
.l7-marker[data-clickable] { cursor: pointer; }
.l7-marker[data-draggable] { cursor: grab; touch-action: none; user-select: none; }
.l7-marker[data-dragging] { cursor: grabbing; }
.l7-marker:focus-visible { outline: 2px solid #1764d5; outline-offset: 2px; }
.l7-marker-pin { display: block; pointer-events: none; }
`;

// src/component/utils/dom.ts
function createControlOverlay(container) {
  const overlay = document.createElement("div");
  overlay.className = "l7-ui";
  const style = document.createElement("style");
  style.textContent = componentStyles;
  overlay.append(style);
  for (const type of ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "touchstart", "wheel"]) {
    overlay.addEventListener(type, (event) => event.stopPropagation());
  }
  container.append(overlay);
  return overlay;
}

// src/component/utils/marker.ts
var GLYPHS = {
  pin: "M12 12h.01",
  flag: "M8 17V7m0 1c3-3 5 3 9 0v6c-4 3-6-3-9 0",
  car: "m6 11 1.5-3.5h9L18 11m-12 0h12v5H6zm1 5v1.5m10-1.5v1.5M9 13.5h.01m5.99 0h.01",
  parking: "M9.5 17.5v-10H13a3 3 0 0 1 0 6H9.5",
  restaurant: "M6.5 7v4a2.5 2.5 0 0 0 5 0V7M9 7v10.5M17 7c-2.5 1-3 4-3 6h3m0-6v10.5"
};
function createMarkerPin(icon = "pin", color = "#1764d5", size = 24) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.classList.add("l7-marker-pin");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 32");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size * 4 / 3));
  const body = document.createElementNS(ns, "path");
  body.setAttribute("d", "M12 32C9 27 0 20 0 12a12 12 0 0 1 24 0c0 8-9 15-12 20Z");
  body.setAttribute("fill", color);
  const glyph = document.createElementNS(ns, "path");
  glyph.setAttribute("d", GLYPHS[icon]);
  glyph.setAttribute("fill", "none");
  glyph.setAttribute("stroke", "white");
  glyph.setAttribute("stroke-width", icon === "pin" ? "7.5" : "1.5");
  glyph.setAttribute("stroke-linecap", "round");
  glyph.setAttribute("stroke-linejoin", "round");
  svg.append(body, glyph);
  return svg;
}

// src/component/utils/position.ts
var POSITION = {
  "top-left": [0, 0],
  top: [50, 0],
  "top-right": [100, 0],
  "left-top": [0, 0],
  left: [0, 50],
  "left-bottom": [0, 100],
  "right-top": [100, 0],
  right: [100, 50],
  "right-bottom": [100, 100],
  "bottom-left": [0, 100],
  bottom: [50, 100],
  "bottom-right": [100, 100]
};

// src/component/utils/scale.ts
function measureScale(viewport, maxLength, unit, vertical = false) {
  const { width, height, dpr, projection } = viewport;
  const sampleLength = Math.min(maxLength / 10, (vertical ? height : width) / dpr / 4);
  if (!(sampleLength > 0) || !Number.isFinite(sampleLength)) return null;
  const center = [width / 2, height / 2];
  const sample = [...center];
  sample[vertical ? 1 : 0] += sampleLength * dpr;
  const a = viewport.unproject(center);
  const b = viewport.unproject(sample);
  if (![...a, ...b].every(Number.isFinite)) return null;
  let meters;
  if (projection === "cartesian") {
    const metersPerUnit = viewport.metersPerUnit;
    if (metersPerUnit === void 0) return null;
    meters = Math.hypot(b[0] - a[0], b[1] - a[1]) * metersPerUnit;
  } else {
    const radians = Math.PI / 180;
    const lat1 = a[1] * radians;
    const lat2 = b[1] * radians;
    const sinLat = Math.sin((lat2 - lat1) / 2);
    const sinLon = Math.sin((b[0] - a[0]) * radians / 2);
    const h = sinLat ** 2 + Math.cos(lat1) * Math.cos(lat2) * sinLon ** 2;
    meters = 2 * 63710088e-1 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
  }
  const maxMeters = meters * maxLength / sampleLength;
  if (!(maxMeters > 0) || !Number.isFinite(maxMeters)) return null;
  const factor = unit === "imperial" ? maxMeters >= 1609.344 ? 1609.344 : 0.3048 : maxMeters >= 1e3 ? 1e3 : 1;
  const suffix = unit === "imperial" ? factor === 1609.344 ? "mi" : "ft" : factor === 1e3 ? "km" : "m";
  const value = maxMeters / factor;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const rounded = (normalized >= 5 ? 5 : normalized >= 2 ? 2 : 1) * magnitude;
  return { length: maxLength * rounded / value, label: `${Number(rounded.toPrecision(10))} ${suffix}` };
}

// src/component/control.ts
var DEFAULT_BUTTONS = ["zoom-in", "zoom-out"];
var Control = class extends BaseComponent {
  constructor(map, overlay, config) {
    super(config);
    this.map = map;
    this.toolbar = document.createElement("div");
    this.cameraButtons = [];
    this.builtInButtons = {
      "zoom-in": {
        id: "zoom-in",
        label: "Zoom in",
        icon: "+",
        onClick: ({ map: map2 }) => map2.setZoom(map2.getZoom() + 1)
      },
      "zoom-out": {
        id: "zoom-out",
        label: "Zoom out",
        icon: "\u2212",
        onClick: ({ map: map2 }) => map2.setZoom(map2.getZoom() - 1)
      },
      "reset-view": {
        id: "reset-view",
        label: "Reset view",
        icon: "",
        iconClass: "l7-control-reset-icon",
        onClick: ({ map: map2 }) => map2.resetView()
      }
    };
    this.host.className = "l7-control-host";
    this.toolbar.className = "l7-control-toolbar";
    this.toolbar.setAttribute("role", "group");
    this.toolbar.setAttribute("aria-label", "Map controls");
    this.setButtons(config.buttons);
    this.place();
    this.host.append(this.toolbar);
    overlay.append(this.host);
  }
  refresh() {
    if (!this.cameraButtons.length) return;
    const disabled = !this.map.canSetCamera();
    for (const button of this.cameraButtons) {
      if (button.disabled !== disabled) button.disabled = disabled;
    }
  }
  destroy() {
    this.buttonEvents?.abort();
    super.destroy();
  }
  onUpdate(previous) {
    if (this.config.buttons !== previous.buttons) this.setButtons(this.config.buttons);
    this.place();
  }
  place() {
    const { position = "top-right", offsetX = 0, offsetY = 0, visible = true } = this.config;
    const [x, y] = POSITION[position];
    this.host.dataset.direction = position.startsWith("left") || position.startsWith("right") ? "vertical" : "horizontal";
    this.host.style.left = `${x}%`;
    this.host.style.top = `${y}%`;
    this.host.style.transform = `translate(${-x}%, ${-y}%) translate(${offsetX}px, ${offsetY}px)`;
    this.host.hidden = !visible || !this.toolbar.childElementCount;
  }
  setButtons(options = DEFAULT_BUTTONS) {
    const groups = options.every((item) => Array.isArray(item)) ? options : [options];
    const events = new AbortController();
    this.cameraButtons = [];
    const elements = groups.filter((buttons) => buttons.length).map((buttons) => {
      const group = document.createElement("div");
      group.className = "l7-control-group";
      group.append(...buttons.map((option) => this.createButton(option, events.signal)));
      return group;
    });
    this.buttonEvents?.abort();
    this.buttonEvents = events;
    this.toolbar.replaceChildren(...elements);
    this.refresh();
  }
  createButton(option, signal) {
    const builtIn = typeof option === "string" ? this.builtInButtons[option] : void 0;
    const definition = builtIn ?? option;
    const { icon, label } = definition;
    const button = document.createElement("button");
    button.className = "l7-control-button";
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.dataset.action = definition.id;
    const symbol = document.createElement("span");
    symbol.setAttribute("aria-hidden", "true");
    if (builtIn?.iconClass) symbol.className = builtIn.iconClass;
    symbol.append(icon);
    button.append(symbol);
    if (builtIn) this.cameraButtons.push(button);
    button.addEventListener("click", (event) => {
      definition.onClick({ map: this.map, event });
    }, { signal });
    return button;
  }
};

// src/component/draw/utils/measurement.ts
var EARTH_RADIUS_METERS = 63710088e-1;
var SQUARE_METERS_PER_SQUARE_KILOMETER = 1e6;
function toRadians(degrees) {
  return degrees * Math.PI / 180;
}
function haversineDistance(start, end) {
  const startLatitude = toRadians(start[1]);
  const endLatitude = toRadians(end[1]);
  const latitudeDelta = endLatitude - startLatitude;
  const longitudeDelta2 = toRadians(end[0] - start[0]);
  const haversine = Math.sin(latitudeDelta / 2) ** 2 + Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta2 / 2) ** 2;
  const clampedHaversine = Math.min(1, Math.max(0, haversine));
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(clampedHaversine), Math.sqrt(1 - clampedHaversine));
}
function normalizeLongitude(degrees) {
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}
function ringArea(ring) {
  if (ring.length < 3) return 0;
  const first = ring[0];
  const last = ring[ring.length - 1];
  const coordinates = first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
  if (coordinates.length < 3) return 0;
  let sphericalExcess = 0;
  for (let index = 0; index < coordinates.length; index++) {
    const start = coordinates[index];
    const end = coordinates[(index + 1) % coordinates.length];
    const longitudeDelta2 = toRadians(normalizeLongitude(end[0] - start[0]));
    sphericalExcess += longitudeDelta2 * (2 + Math.sin(toRadians(start[1])) + Math.sin(toRadians(end[1])));
  }
  return Math.abs(sphericalExcess * EARTH_RADIUS_METERS ** 2 / 2);
}
function lineDistance(coordinates) {
  if (coordinates.length < 2) return { segments: [], total: 0 };
  const segments = [];
  let total = 0;
  for (let index = 1; index < coordinates.length; index++) {
    const distance2 = haversineDistance(coordinates[index - 1], coordinates[index]);
    segments.push(distance2);
    total += distance2;
  }
  return { segments, total };
}
function polygonArea(coordinates) {
  if (coordinates.length === 0) return 0;
  let area = ringArea(coordinates[0]);
  for (let index = 1; index < coordinates.length; index++) {
    area -= ringArea(coordinates[index]);
  }
  return Math.max(0, area);
}
function formatDistance(meters) {
  return meters >= 1e3 ? `${(meters / 1e3).toFixed(2)} km` : `${meters.toFixed(2)} m`;
}
function formatArea(squareMeters) {
  return squareMeters > SQUARE_METERS_PER_SQUARE_KILOMETER ? `${(squareMeters / SQUARE_METERS_PER_SQUARE_KILOMETER).toFixed(2)} km\xB2` : `${squareMeters.toFixed(2)} m\xB2`;
}

// src/component/draw/utils/geometry.ts
var EARTH_RADIUS_METERS2 = 63710088e-1;
function toPosition(position) {
  return [position[0], position[1]];
}
function withXY(position, coordinates) {
  return position.length === 3 ? [coordinates[0], coordinates[1], position[2]] : [coordinates[0], coordinates[1]];
}
function moveXY(position, delta) {
  return withXY(position, [position[0] + delta[0], position[1] + delta[1]]);
}
function samePosition(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}
function pixelDistance(start, end) {
  return Math.hypot(start[0] - end[0], start[1] - end[1]);
}
function segmentDistance(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  if (dx === 0 && dy === 0) return pixelDistance(point, start);
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy)));
  return pixelDistance(point, [start[0] + t * dx, start[1] + t * dy]);
}
function insidePolygon(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function sameGeometry(a, b) {
  if (a.geometry.type !== b.geometry.type) return false;
  const aPaths = geometryPaths(a);
  const bPaths = geometryPaths(b);
  return aPaths.length === bPaths.length && aPaths.every(
    (path, index) => path.length === bPaths[index].length && path.every((position, positionIndex) => samePosition(position, bPaths[index][positionIndex]))
  );
}
function closeRing(coordinates) {
  if (!coordinates.length) return [];
  const ring = coordinates.map((position) => [...position]);
  if (ring.length && !samePosition(ring[0], ring[ring.length - 1])) ring.push([...ring[0]]);
  return ring;
}
function createRectangle(start, end) {
  return [closeRing([
    start,
    [end[0], start[1]],
    end,
    [start[0], end[1]]
  ])];
}
function createCircleWithRadius(center, radius, steps) {
  const count = Math.max(3, Math.floor(steps));
  const angularDistance = radius / EARTH_RADIUS_METERS2;
  const latitude = center[1] * Math.PI / 180;
  const ring = [];
  for (let index = 0; index < count; index++) {
    const bearing = index * 2 * Math.PI / count;
    const nextLatitude = Math.asin(
      Math.sin(latitude) * Math.cos(angularDistance) + Math.cos(latitude) * Math.sin(angularDistance) * Math.cos(bearing)
    );
    const nextLongitude = center[0] * Math.PI / 180 + Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitude),
      Math.cos(angularDistance) - Math.sin(latitude) * Math.sin(nextLatitude)
    );
    ring.push([nextLongitude * 180 / Math.PI, nextLatitude * 180 / Math.PI]);
  }
  return [closeRing(ring)];
}
function createCircle(center, edge, steps = 64) {
  return createCircleWithRadius(center, lineDistance([center, edge]).total, steps);
}
function featureMode(feature) {
  const drawType = feature.properties?.drawType;
  if (drawType === "rectangle" || drawType === "circle") return drawType;
  if (feature.geometry.type === "Point" || feature.geometry.type === "MultiPoint") return "point";
  if (feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString") return "line";
  return "polygon";
}
function createFeature(mode, coordinates, properties = {}) {
  let geometry;
  if (mode === "point") geometry = { type: "Point", coordinates: [...coordinates[0]] };
  else if (mode === "line") geometry = { type: "LineString", coordinates: coordinates.map((p) => [...p]) };
  else if (mode === "rectangle") geometry = { type: "Polygon", coordinates: createRectangle(coordinates[0], coordinates[1]) };
  else if (mode === "circle") geometry = { type: "Polygon", coordinates: createCircle(coordinates[0], coordinates[1]) };
  else geometry = { type: "Polygon", coordinates: [closeRing(coordinates)] };
  const nextProperties = { ...properties, drawType: mode };
  if (mode === "circle") {
    nextProperties.center = [...coordinates[0]];
    nextProperties.radius = lineDistance(coordinates).total;
  }
  return { type: "Feature", geometry, properties: nextProperties };
}
function geometryPaths(feature) {
  const { geometry } = feature;
  if (geometry.type === "Point") return [[toPosition(geometry.coordinates)]];
  if (geometry.type === "MultiPoint") return geometry.coordinates.map((position) => [toPosition(position)]);
  if (geometry.type === "LineString") return [geometry.coordinates.map(toPosition)];
  if (geometry.type === "MultiLineString") return geometry.coordinates.map((line) => line.map(toPosition));
  if (geometry.type === "Polygon") return geometry.coordinates;
  return geometry.coordinates.flatMap((polygon) => polygon);
}
function getHandles(feature, includeMidpoints) {
  const id = feature.id;
  const mode = featureMode(feature);
  if (mode === "circle") {
    const ring = feature.geometry.coordinates[0];
    const center = feature.properties?.center ?? ring[0];
    return [
      { featureId: id, kind: "center", index: 0, coordinates: [...center] },
      { featureId: id, kind: "radius", index: 1, coordinates: [...ring[0]] }
    ];
  }
  if (mode === "point") {
    if (feature.geometry.type === "Point") {
      return [{ featureId: id, kind: "vertex", index: 0, coordPath: [], coordinates: toPosition(feature.geometry.coordinates) }];
    }
    if (feature.geometry.type === "MultiPoint") {
      return feature.geometry.coordinates.map((position, index) => ({
        featureId: id,
        kind: "vertex",
        index,
        coordPath: [index],
        coordinates: toPosition(position)
      }));
    }
  }
  if (mode === "line") {
    const paths = feature.geometry.type === "LineString" ? [feature.geometry.coordinates] : feature.geometry.type === "MultiLineString" ? feature.geometry.coordinates : [];
    const multi2 = feature.geometry.type === "MultiLineString";
    const handles2 = [];
    paths.forEach((coordinates, part) => {
      const path = (index) => multi2 ? [part, index] : [index];
      coordinates.forEach((position, index) => handles2.push({
        featureId: id,
        kind: "vertex",
        index,
        coordPath: path(index),
        coordinates: toPosition(position)
      }));
      if (includeMidpoints) {
        for (let index = 0; index < coordinates.length - 1; index++) {
          handles2.push({
            featureId: id,
            kind: "midpoint",
            index,
            coordPath: path(index),
            coordinates: midpoint(toPosition(coordinates[index]), toPosition(coordinates[index + 1]))
          });
        }
      }
    });
    return handles2;
  }
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [];
  const multi = feature.geometry.type === "MultiPolygon";
  if (mode === "rectangle") {
    const vertices = polygons[0][0].slice(0, -1);
    return [0, 2].map((index) => ({
      featureId: id,
      kind: "vertex",
      index,
      coordPath: [0, index],
      coordinates: [...vertices[index]]
    }));
  }
  const handles = [];
  polygons.forEach((rings, part) => {
    rings.forEach((ring, ringIndex) => {
      const vertices = ring.slice(0, -1);
      const path = (index) => multi ? [part, ringIndex, index] : [ringIndex, index];
      vertices.forEach((position, index) => handles.push({
        featureId: id,
        kind: "vertex",
        index,
        coordPath: path(index),
        coordinates: [...position]
      }));
      if (includeMidpoints) {
        for (let index = 0; index < vertices.length; index++) {
          handles.push({
            featureId: id,
            kind: "midpoint",
            index,
            coordPath: path(index),
            coordinates: midpoint(vertices[index], vertices[(index + 1) % vertices.length])
          });
        }
      }
    });
  });
  return handles;
}
function moveFeature(feature, delta) {
  const next = structuredClone(feature);
  const { geometry } = next;
  const center = feature.properties?.center;
  const radius = feature.properties?.radius;
  if (featureMode(feature) === "circle" && geometry.type === "Polygon" && Array.isArray(center) && center.length >= 2 && typeof radius === "number" && Number.isFinite(radius)) {
    const ring = geometry.coordinates[0] ?? [];
    const closed = ring.length > 1 && samePosition(ring[0], ring[ring.length - 1]);
    const steps = Math.max(3, ring.length - (closed ? 1 : 0));
    const movedCenter = toPosition(moveXY(center, delta));
    geometry.coordinates = createCircleWithRadius(movedCenter, radius, steps);
    next.properties.center = movedCenter;
    return next;
  }
  if (geometry.type === "Point") geometry.coordinates = moveXY(geometry.coordinates, delta);
  else if (geometry.type === "MultiPoint") geometry.coordinates = geometry.coordinates.map((position) => moveXY(position, delta));
  else if (geometry.type === "LineString") geometry.coordinates = geometry.coordinates.map((position) => moveXY(position, delta));
  else if (geometry.type === "MultiLineString") {
    geometry.coordinates = geometry.coordinates.map((line) => line.map((position) => moveXY(position, delta)));
  } else if (geometry.type === "Polygon") {
    geometry.coordinates = geometry.coordinates.map((ring) => ring.map((position) => moveXY(position, delta)));
  } else {
    geometry.coordinates = geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map((position) => moveXY(position, delta))));
  }
  if (Array.isArray(next.properties?.center)) next.properties.center = moveXY(next.properties.center, delta);
  return next;
}
function moveHandle(feature, handle, position, steps = 64) {
  const next = structuredClone(feature);
  const mode = featureMode(next);
  const path = handle.coordPath ?? [handle.index];
  if (mode === "point") {
    if (next.geometry.type === "MultiPoint") {
      next.geometry.coordinates[path[0]] = withXY(next.geometry.coordinates[path[0]], position);
    } else if (next.geometry.type === "Point") next.geometry.coordinates = withXY(next.geometry.coordinates, position);
    return next;
  }
  if (mode === "circle") {
    const center = next.properties?.center;
    if (handle.kind === "center") return moveFeature(next, [position[0] - center[0], position[1] - center[1]]);
    next.geometry = { type: "Polygon", coordinates: createCircle(center, position, steps) };
    next.properties.radius = lineDistance([center, position]).total;
    return next;
  }
  if (mode === "rectangle") {
    const ring = next.geometry.coordinates[0];
    const opposite = ring[handle.index === 0 ? 2 : 0];
    const start = handle.index === 0 ? position : opposite;
    const end = handle.index === 0 ? opposite : position;
    next.geometry = { type: "Polygon", coordinates: createRectangle(start, end) };
    return next;
  }
  if (mode === "line") {
    if (next.geometry.type === "MultiLineString") {
      const line = next.geometry.coordinates[path[0]];
      line[path[1]] = withXY(line[path[1]], position);
    } else if (next.geometry.type === "LineString") {
      next.geometry.coordinates[handle.index] = withXY(next.geometry.coordinates[handle.index], position);
    }
    return next;
  }
  if (next.geometry.type === "MultiPolygon") {
    const ring = next.geometry.coordinates[path[0]][path[1]];
    ring[path[2]] = [...position];
    ring[ring.length - 1] = [...ring[0]];
  } else if (next.geometry.type === "Polygon") {
    const ringIndex = path.length > 1 ? path[0] : 0;
    const vertexIndex = handle.index;
    const ring = next.geometry.coordinates[ringIndex];
    ring[vertexIndex] = [...position];
    ring[ring.length - 1] = [...ring[0]];
  }
  return next;
}
function insertMidpoint(feature, handle) {
  const next = structuredClone(feature);
  const path = handle.coordPath ?? [handle.index];
  if (next.geometry.type === "MultiLineString") {
    next.geometry.coordinates[path[0]].splice(path[1] + 1, 0, [...handle.coordinates]);
  } else if (next.geometry.type === "LineString") {
    next.geometry.coordinates.splice(handle.index + 1, 0, [...handle.coordinates]);
  } else if (next.geometry.type === "MultiPolygon") {
    next.geometry.coordinates[path[0]][path[1]].splice(path[2] + 1, 0, [...handle.coordinates]);
  } else if (next.geometry.type === "Polygon") {
    const ringIndex = path.length > 1 ? path[0] : 0;
    const vertexIndex = handle.index;
    next.geometry.coordinates[ringIndex].splice(vertexIndex + 1, 0, [...handle.coordinates]);
  }
  return next;
}
function removeVertex(feature, handle) {
  const next = structuredClone(feature);
  const path = handle.coordPath ?? [handle.index];
  if (next.geometry.type === "MultiPoint") {
    if (next.geometry.coordinates.length <= 1) return void 0;
    next.geometry.coordinates.splice(path[0], 1);
    return next;
  }
  if (next.geometry.type === "MultiLineString") {
    const line = next.geometry.coordinates[path[0]];
    if (line.length <= 2) return void 0;
    line.splice(path[1], 1);
    return next;
  }
  if (next.geometry.type === "LineString") {
    if (next.geometry.coordinates.length <= 2) return void 0;
    next.geometry.coordinates.splice(handle.index, 1);
    return next;
  }
  if (next.geometry.type === "MultiPolygon" && featureMode(next) === "polygon") {
    const ring = next.geometry.coordinates[path[0]][path[1]];
    if (ring.length <= 4) return void 0;
    ring.splice(path[2], 1);
    ring[ring.length - 1] = [...ring[0]];
    return next;
  }
  if (next.geometry.type === "Polygon" && featureMode(next) === "polygon") {
    const ringIndex = path.length > 1 ? path[0] : 0;
    const vertexIndex = handle.index;
    const ring = next.geometry.coordinates[ringIndex];
    if (ring.length <= 4) return void 0;
    ring.splice(vertexIndex, 1);
    ring[ring.length - 1] = [...ring[0]];
    return next;
  }
  return void 0;
}
function midpoint(start, end) {
  return [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
}
function featureAnchor(feature) {
  if (feature.geometry.type === "Point") return toPosition(feature.geometry.coordinates);
  if (feature.geometry.type === "MultiPoint") {
    const points = feature.geometry.coordinates;
    return points.reduce((sum, position) => [
      sum[0] + position[0] / points.length,
      sum[1] + position[1] / points.length
    ], [0, 0]);
  }
  if (feature.geometry.type === "LineString") {
    return toPosition(feature.geometry.coordinates[feature.geometry.coordinates.length - 1]);
  }
  if (feature.geometry.type === "MultiLineString") {
    const line = feature.geometry.coordinates[feature.geometry.coordinates.length - 1];
    return toPosition(line[line.length - 1]);
  }
  const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  const vertices = polygons.flatMap((polygon) => polygon[0].slice(0, -1));
  return vertices.reduce((sum, position) => [
    sum[0] + position[0] / vertices.length,
    sum[1] + position[1] / vertices.length
  ], [0, 0]);
}
function geometryBounds(feature) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of geometryPaths(feature)) {
    for (const position of path) {
      bounds[0] = Math.min(bounds[0], position[0]);
      bounds[1] = Math.min(bounds[1], position[1]);
      bounds[2] = Math.max(bounds[2], position[0]);
      bounds[3] = Math.max(bounds[3], position[1]);
    }
  }
  return bounds;
}

// src/component/draw/utils/data.ts
function collection(features = []) {
  return { type: "FeatureCollection", features };
}
function sameCollection(a, b) {
  return a.features.length === b.features.length && a.features.every((feature, index) => feature === b.features[index]);
}
function getDraftCoordinates(draft) {
  const coordinates = draft.coordinates.map((position) => [...position]);
  if (draft.pointer && !samePosition(coordinates[coordinates.length - 1], draft.pointer)) coordinates.push([...draft.pointer]);
  return coordinates;
}
function isGeometryMode(mode) {
  return ["point", "line", "polygon", "rectangle", "circle"].includes(mode);
}
function isSelectionMode(mode) {
  return mode === "edit" || mode === "select";
}

// src/component/draw/utils/snapping.ts
function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
function longitudeDelta(start, end) {
  return ((end - start + 180) % 360 + 360) % 360 - 180;
}
function interpolatePosition(start, end, t) {
  return [
    start[0] + t * longitudeDelta(start[0], end[0]),
    start[1] + t * (end[1] - start[1])
  ];
}
function nearestOnSegment(pixel, start, end, startPixel, endPixel, unproject) {
  const dx = endPixel[0] - startPixel[0];
  const dy = endPixel[1] - startPixel[1];
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return void 0;
  const t = Math.max(0, Math.min(1, ((pixel[0] - startPixel[0]) * dx + (pixel[1] - startPixel[1]) * dy) / lengthSquared));
  const projected = [startPixel[0] + t * dx, startPixel[1] + t * dy];
  const position = unproject ? unproject(projected) : interpolatePosition(start, end, t);
  if (!position) return void 0;
  return { position, distance: distance(pixel, projected) };
}
function visitCoordinates(feature, visit) {
  const { geometry } = feature;
  if (geometry.type === "Point") visit([toPosition(geometry.coordinates)], false);
  else if (geometry.type === "MultiPoint") geometry.coordinates.forEach((position) => visit([toPosition(position)], false));
  else if (geometry.type === "LineString") visit(geometry.coordinates.map(toPosition), false);
  else if (geometry.type === "MultiLineString") geometry.coordinates.forEach((line) => visit(line.map(toPosition), false));
  else if (geometry.type === "Polygon") geometry.coordinates.forEach((ring) => visit(ring, true));
  else geometry.coordinates.forEach((polygon) => polygon.forEach((ring) => visit(ring, true)));
}
function findSnapPosition(position, pixel, context) {
  let coordinate;
  let segment;
  const considerPoint = (candidate, midpoint2 = false) => {
    if (!context.toCoordinate && !midpoint2) return;
    const projected = context.project(candidate);
    if (!projected) return;
    const result = { position: candidate, distance: distance(pixel, projected) };
    if (result.distance <= context.coordinateTolerance && (!coordinate || result.distance < coordinate.distance)) coordinate = result;
  };
  const considerSegment = (start, end) => {
    if (!context.toLine && !context.toMidpoint) return;
    const startPixel = context.project(start);
    const endPixel = context.project(end);
    if (context.toMidpoint) {
      const midpoint2 = context.unproject ? startPixel && endPixel ? context.unproject([(startPixel[0] + endPixel[0]) / 2, (startPixel[1] + endPixel[1]) / 2]) : null : interpolatePosition(start, end, 0.5);
      if (midpoint2) considerPoint(midpoint2, true);
    }
    if (!context.toLine || !startPixel || !endPixel) return;
    const result = nearestOnSegment(pixel, start, end, startPixel, endPixel, context.unproject);
    if (result && result.distance <= context.lineTolerance && (!segment || result.distance < segment.distance)) segment = result;
  };
  context.extraCoordinates?.forEach((position2) => considerPoint(position2));
  for (const feature of context.features) {
    if (context.excludeId !== void 0 && feature.id === context.excludeId) continue;
    visitCoordinates(feature, (coordinates) => {
      coordinates.forEach((position2) => considerPoint(position2));
      for (let index = 1; index < coordinates.length; index++) considerSegment(coordinates[index - 1], coordinates[index]);
    });
  }
  return coordinate?.position ?? segment?.position ?? position;
}
function snapAngleInSpace(position, anchor, degree, backTracking, previousAnchor) {
  const dx = position[0] - anchor[0];
  const dy = position[1] - anchor[1];
  const length = Math.hypot(dx, dy);
  if (!length) return position;
  if (!backTracking && previousAnchor) {
    const previousDx = anchor[0] - previousAnchor[0];
    const previousDy = anchor[1] - previousAnchor[1];
    if (Math.hypot(previousDx, previousDy) > 0 && dx * previousDx + dy * previousDy < 0) return position;
  }
  const step = degree * Math.PI / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return [anchor[0] + Math.cos(angle) * length, anchor[1] + Math.sin(angle) * length];
}
function snapAngleToDegree(position, anchor, degree, backTracking = false, previousAnchor, projection) {
  if (degree <= 0) return position;
  if (projection) {
    const projectedPosition = projection.project(position);
    const projectedAnchor = projection.project(anchor);
    const projectedPrevious = previousAnchor ? projection.project(previousAnchor) : void 0;
    if (!projectedPosition || !projectedAnchor || previousAnchor && !projectedPrevious) return position;
    const snapped = snapAngleInSpace(
      projectedPosition,
      projectedAnchor,
      degree,
      backTracking,
      projectedPrevious ?? void 0
    );
    return projection.unproject(snapped) ?? position;
  }
  const unwrappedPosition = [
    anchor[0] + longitudeDelta(anchor[0], position[0]),
    position[1]
  ];
  const unwrappedPrevious = previousAnchor ? [anchor[0] + longitudeDelta(anchor[0], previousAnchor[0]), previousAnchor[1]] : void 0;
  return snapAngleInSpace(unwrappedPosition, anchor, degree, backTracking, unwrappedPrevious);
}

// src/component/draw/utils/constraints.ts
var EPSILON = 1e-10;
function samePoint(a, b) {
  return Math.abs(a[0] - b[0]) < EPSILON && Math.abs(a[1] - b[1]) < EPSILON;
}
function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function onSegment(a, b, point) {
  return point[0] >= Math.min(a[0], b[0]) - EPSILON && point[0] <= Math.max(a[0], b[0]) + EPSILON && point[1] >= Math.min(a[1], b[1]) - EPSILON && point[1] <= Math.max(a[1], b[1]) + EPSILON;
}
function segmentsIntersect(a, b, c, d) {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if ((abC > EPSILON && abD < -EPSILON || abC < -EPSILON && abD > EPSILON) && (cdA > EPSILON && cdB < -EPSILON || cdA < -EPSILON && cdB > EPSILON)) return true;
  return Math.abs(abC) <= EPSILON && onSegment(a, b, c) || Math.abs(abD) <= EPSILON && onSegment(a, b, d) || Math.abs(cdA) <= EPSILON && onSegment(c, d, a) || Math.abs(cdB) <= EPSILON && onSegment(c, d, b);
}
function pointOnSegment(point, start, end) {
  return Math.abs(orientation(start, end, point)) <= EPSILON && onSegment(start, end, point);
}
function forEachRingSegment(ring, visit) {
  for (let index = 1; index < ring.length; index++) visit(ring[index - 1], ring[index]);
  if (ring.length > 1 && !samePoint(ring[0], ring[ring.length - 1])) visit(ring[ring.length - 1], ring[0]);
}
function pointOnRing(point, ring) {
  let onBoundary = false;
  forEachRingSegment(ring, (start, end) => {
    if (!onBoundary && pointOnSegment(point, start, end)) onBoundary = true;
  });
  return onBoundary;
}
function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function polygonsOf(feature) {
  if (feature.geometry.type === "Polygon") return [feature.geometry.coordinates];
  if (feature.geometry.type === "MultiPolygon") return feature.geometry.coordinates;
  return [];
}
function pointLocationInPolygon(point, polygon) {
  if (!polygon.length || !polygon[0].length) return "outside";
  if (pointOnRing(point, polygon[0])) return "boundary";
  if (!pointInRing(point, polygon[0])) return "outside";
  for (const hole of polygon.slice(1)) {
    if (pointOnRing(point, hole)) return "boundary";
    if (pointInRing(point, hole)) return "outside";
  }
  return "inside";
}
function pointLocationInPolygons(point, polygons) {
  let onBoundary = false;
  for (const polygon of polygons) {
    const location = pointLocationInPolygon(point, polygon);
    if (location === "inside") return "inside";
    if (location === "boundary") onBoundary = true;
  }
  return onBoundary ? "boundary" : "outside";
}
function segmentsOf(feature) {
  const segments = [];
  const polygon = feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon";
  geometryPaths(feature).forEach((path, pathIndex) => {
    const add = (start, end, segmentIndex) => {
      segments.push({ start, end, pathIndex, segmentIndex });
    };
    for (let index = 1; index < path.length; index++) add(path[index - 1], path[index], index - 1);
    if (polygon && path.length > 1 && !samePoint(path[0], path[path.length - 1])) {
      add(path[path.length - 1], path[0], path.length - 1);
    }
  });
  return segments;
}
function segmentsOverlap(start, end, otherStart, otherEnd) {
  if (Math.abs(orientation(start, end, otherStart)) > EPSILON || Math.abs(orientation(start, end, otherEnd)) > EPSILON) return false;
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= EPSILON * EPSILON) return false;
  const project = (point) => ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared;
  const first = project(otherStart);
  const second = project(otherEnd);
  const overlap = Math.min(1, Math.max(first, second)) - Math.max(0, Math.min(first, second));
  return overlap * Math.sqrt(lengthSquared) > EPSILON;
}
function sharesEndpoint(start, end, otherStart, otherEnd) {
  return samePoint(start, otherStart) || samePoint(start, otherEnd) || samePoint(end, otherStart) || samePoint(end, otherEnd);
}
function intersectsBeyondSharedEndpoint(first, second) {
  if (!segmentsIntersect(first.start, first.end, second.start, second.end)) return false;
  if (!sharesEndpoint(first.start, first.end, second.start, second.end)) return true;
  return segmentsOverlap(first.start, first.end, second.start, second.end);
}
function hasSelfIntersection(feature) {
  const paths = geometryPaths(feature);
  const segments = segmentsOf(feature);
  const polygon = feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon";
  for (let first = 0; first < segments.length; first++) {
    for (let second = first + 1; second < segments.length; second++) {
      const a = segments[first];
      const b = segments[second];
      if (a.pathIndex !== b.pathIndex) {
        if (intersectsBeyondSharedEndpoint(a, b)) return true;
        continue;
      }
      const path = paths[a.pathIndex];
      const segmentCount = path.length - 1 + (polygon && !samePoint(path[0], path[path.length - 1]) ? 1 : 0);
      const adjacent = b.segmentIndex === a.segmentIndex + 1 || a.segmentIndex === 0 && b.segmentIndex === segmentCount - 1 && (polygon || samePoint(path[0], path[path.length - 1]));
      if (adjacent) {
        if (intersectsBeyondSharedEndpoint(a, b)) return true;
      } else if (segmentsIntersect(a.start, a.end, b.start, b.end)) return true;
    }
  }
  if (feature.geometry.type === "MultiPolygon") {
    const polygons = feature.geometry.coordinates;
    for (let first = 0; first < polygons.length; first++) {
      for (let second = first + 1; second < polygons.length; second++) {
        const contained = polygons[first][0]?.some((point) => pointLocationInPolygon(point, polygons[second]) === "inside") || polygons[second][0]?.some((point) => pointLocationInPolygon(point, polygons[first]) === "inside");
        if (contained) return true;
      }
    }
  }
  return false;
}
function pointIntersectsFeature(point, feature) {
  const polygons = polygonsOf(feature);
  if (polygons.length && pointLocationInPolygons(point, polygons) !== "outside") return true;
  for (const path of geometryPaths(feature)) {
    if (path.some((position) => samePoint(point, position))) return true;
  }
  return segmentsOf(feature).some((segment) => pointOnSegment(point, segment.start, segment.end));
}
function intersectsFeature(feature, other) {
  for (const path of geometryPaths(feature)) {
    if (path.some((position) => pointIntersectsFeature(position, other))) return true;
  }
  for (const path of geometryPaths(other)) {
    if (path.some((position) => pointIntersectsFeature(position, feature))) return true;
  }
  const segments = segmentsOf(feature);
  const otherSegments = segmentsOf(other);
  return segments.some((segment) => otherSegments.some((otherSegment) => segmentsIntersect(segment.start, segment.end, otherSegment.start, otherSegment.end)));
}
function intersectionParameters(start, end, otherStart, otherEnd) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const otherDx = otherEnd[0] - otherStart[0];
  const otherDy = otherEnd[1] - otherStart[1];
  const denominator = dx * otherDy - dy * otherDx;
  if (Math.abs(denominator) > EPSILON) {
    const offsetX = otherStart[0] - start[0];
    const offsetY = otherStart[1] - start[1];
    const t = (offsetX * otherDy - offsetY * otherDx) / denominator;
    const u = (offsetX * dy - offsetY * dx) / denominator;
    if (t >= -EPSILON && t <= 1 + EPSILON && u >= -EPSILON && u <= 1 + EPSILON) {
      return [Math.max(0, Math.min(1, t))];
    }
    return [];
  }
  if (Math.abs(orientation(start, end, otherStart)) > EPSILON || Math.abs(orientation(start, end, otherEnd)) > EPSILON) return [];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= EPSILON * EPSILON) return [];
  const parameters = [];
  for (const point of [otherStart, otherEnd]) {
    if (!pointOnSegment(point, start, end)) continue;
    const t = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared;
    parameters.push(Math.max(0, Math.min(1, t)));
  }
  return parameters;
}
function segmentWithinPolygons(start, end, containerSegments, polygons) {
  if (samePoint(start, end)) return pointLocationInPolygons(start, polygons) !== "outside";
  const parameters = [0, 1];
  for (const segment of containerSegments) {
    parameters.push(...intersectionParameters(start, end, segment.start, segment.end));
  }
  parameters.sort((a, b) => a - b);
  const unique = parameters.filter((value, index) => index === 0 || Math.abs(value - parameters[index - 1]) > EPSILON);
  for (let index = 1; index < unique.length; index++) {
    const middle = (unique[index - 1] + unique[index]) / 2;
    const point = [start[0] + (end[0] - start[0]) * middle, start[1] + (end[1] - start[1]) * middle];
    if (pointLocationInPolygons(point, polygons) === "outside") return false;
  }
  return true;
}
function ringInteriorPoint(ring) {
  const vertices = ring.length > 1 && samePoint(ring[0], ring[ring.length - 1]) ? ring.slice(0, -1) : ring;
  if (!vertices.length) return void 0;
  const center = [
    vertices.reduce((sum, point) => sum + point[0], 0) / vertices.length,
    vertices.reduce((sum, point) => sum + point[1], 0) / vertices.length
  ];
  if (pointInRing(center, ring) && !pointOnRing(center, ring)) return center;
  const latitudes = [...new Set(vertices.map((point) => point[1]))].sort((a, b) => a - b);
  for (let index = 1; index < latitudes.length; index++) {
    const y = (latitudes[index - 1] + latitudes[index]) / 2;
    const intersections = [];
    forEachRingSegment(ring, (start, end) => {
      if (start[1] > y !== end[1] > y) {
        intersections.push(start[0] + (end[0] - start[0]) * (y - start[1]) / (end[1] - start[1]));
      }
    });
    intersections.sort((a, b) => a - b);
    for (let intersection = 1; intersection < intersections.length; intersection += 2) {
      const left = intersections[intersection - 1];
      const right = intersections[intersection];
      if (right - left <= EPSILON) continue;
      const point = [(left + right) / 2, y];
      if (pointInRing(point, ring) && !pointOnRing(point, ring)) return point;
    }
  }
  return void 0;
}
function containedBy(feature, container) {
  const polygons = polygonsOf(container);
  if (!polygons.length) return true;
  for (const path of geometryPaths(feature)) {
    if (path.some((position) => pointLocationInPolygons(position, polygons) === "outside")) return false;
  }
  const containerSegments = segmentsOf(container);
  for (const segment of segmentsOf(feature)) {
    if (!segmentWithinPolygons(segment.start, segment.end, containerSegments, polygons)) return false;
  }
  const featurePolygons = polygonsOf(feature);
  if (featurePolygons.length) {
    for (const polygon of polygons) {
      for (const hole of polygon.slice(1)) {
        const interior = ringInteriorPoint(hole);
        const samples = interior ? [interior] : [];
        for (let index = 0; index < hole.length; index++) {
          samples.push(hole[index]);
          if (index > 0) {
            samples.push([
              (hole[index - 1][0] + hole[index][0]) / 2,
              (hole[index - 1][1] + hole[index][1]) / 2
            ]);
          }
        }
        if (samples.some((point) => pointLocationInPolygons(point, featurePolygons) === "inside")) return false;
      }
    }
  }
  return true;
}
function validateFeatureConstraints(feature, options) {
  if (!options) return void 0;
  if (options.allowSelfIntersection === false && hasSelfIntersection(feature)) return "Shape intersects itself";
  if (feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString") {
    const length = geometryPaths(feature).reduce((sum, path) => sum + lineDistance(path).total, 0);
    if (options.minLength !== void 0 && length < options.minLength) return `Minimum length: ${options.minLength} m`;
    if (options.maxLength !== void 0 && length > options.maxLength) return `Maximum length: ${options.maxLength} m`;
  }
  if (feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon") {
    const area = feature.geometry.type === "Polygon" ? polygonArea(feature.geometry.coordinates) : feature.geometry.coordinates.reduce((sum, polygon) => sum + polygonArea(polygon), 0);
    if (options.minArea !== void 0 && area < options.minArea) return `Minimum area: ${options.minArea} m\xB2`;
    if (options.maxArea !== void 0 && area > options.maxArea) return `Maximum area: ${options.maxArea} m\xB2`;
  }
  if (feature.properties?.drawType === "circle") {
    const radius = typeof feature.properties.radius === "number" ? feature.properties.radius : 0;
    if (options.minRadius !== void 0 && radius < options.minRadius) return `Minimum radius: ${options.minRadius} m`;
    if (options.maxRadius !== void 0 && radius > options.maxRadius) return `Maximum radius: ${options.maxRadius} m`;
  }
  if (options.containWithin && !containedBy(feature, { geometry: options.containWithin })) return "Outside drawing area";
  if (options.preventIntersectionWith?.features.some((other) => intersectsFeature(feature, other))) return "Intersects a restricted feature";
  return void 0;
}

// src/component/draw/utils/icons.ts
var SVG_NS = "http://www.w3.org/2000/svg";
var ICON_CONTENT = {
  edit: '<path d="m4 20 4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20Z"/><path d="m14 7 3 3"/>',
  select: '<path d="m4 3 7.5 17 2.4-6.6L20 11 4 3Z"/><path d="m14 14 5 5"/>',
  point: '<path d="M19 10c0 4.8-7 11-7 11S5 14.8 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2" fill="currentColor" stroke="none"/>',
  line: '<path d="M5 18 19 5"/><circle cx="5" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="19" cy="5" r="2" fill="currentColor" stroke="none"/>',
  polygon: '<path d="m12 3 8 5.5-3 10H7l-3-10L12 3Z"/>',
  rectangle: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  circle: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 6 6"/>',
  redo: '<path d="m15 7 5 5-5 5"/><path d="M20 12h-9a6 6 0 0 0-6 6"/>',
  delete: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  clear: '<path d="m6 6 12 12M18 6 6 18"/>'
};
function createDrawIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("l7-draw-icon");
  svg.innerHTML = ICON_CONTENT[name];
  return svg;
}

// src/component/draw/utils/styles.ts
var drawStyles = `
.l7-draw-button[aria-pressed='true'] { background: #e8f1ff; color: #1764d5; }
.l7-draw-icon { display: block; width: 18px; height: 18px; }
.l7-draw-helper { position: absolute; z-index: 1002; max-width: 240px; box-sizing: border-box;
  padding: 4px 7px; border-radius: 4px; background: #1f2937e6; color: #fff;
  font: 12px/1.5 system-ui, sans-serif; pointer-events: none;
  transform: translate(12px, 12px); }
.l7-draw-cursor-crosshair, .l7-draw-cursor-crosshair canvas { cursor: crosshair !important; }
.l7-draw-cursor-move, .l7-draw-cursor-move canvas { cursor: move !important; }
.l7-draw-cursor-grab, .l7-draw-cursor-grab canvas { cursor: grab !important; }
`;

// src/component/draw/utils/hit-testing.ts
function featureIntersectsBox(feature, bounds, project) {
  const [left, right, top, bottom] = bounds;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const path of geometryPaths(feature)) {
    for (const position of path) {
      const pixel = project(position);
      if (!pixel) continue;
      minX = Math.min(minX, pixel[0]);
      minY = Math.min(minY, pixel[1]);
      maxX = Math.max(maxX, pixel[0]);
      maxY = Math.max(maxY, pixel[1]);
    }
  }
  return maxX >= left && minX <= right && maxY >= top && minY <= bottom;
}
function hitFeature(features, pixel, tolerance, project) {
  for (let index = features.length - 1; index >= 0; index--) {
    const feature = features[index];
    const type = feature.geometry.type;
    if (type === "Point" || type === "MultiPoint") {
      for (const path of geometryPaths(feature)) {
        const point = project(path[0]);
        if (point && pixelDistance(pixel, point) <= tolerance) return feature;
      }
    } else if (type === "LineString" || type === "MultiLineString") {
      for (const coordinates of geometryPaths(feature)) {
        const points = coordinates.map((position) => project(position));
        for (let i = 1; i < points.length; i++) {
          const start = points[i - 1];
          const end = points[i];
          if (start && end && segmentDistance(pixel, start, end) <= tolerance) return feature;
        }
      }
    } else {
      const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [];
      for (const polygon of polygons) {
        const rings = polygon.map((coordinates) => coordinates.map((position) => project(position)).filter((position) => Boolean(position)));
        const [outer, ...holes] = rings;
        if (outer?.length >= 3 && insidePolygon(pixel, outer) && !holes.some((ring) => ring.length >= 3 && insidePolygon(pixel, ring))) return feature;
        for (const ring of rings) {
          for (let i = 1; i < ring.length; i++) {
            if (segmentDistance(pixel, ring[i - 1], ring[i]) <= tolerance) return feature;
          }
        }
      }
    }
  }
  return void 0;
}

// src/component/draw/controls.ts
var DEFAULT_BUTTONS2 = [
  "edit",
  "select",
  "point",
  "line",
  "polygon",
  "rectangle",
  "circle",
  "undo",
  "redo",
  "delete",
  "clear"
];
var CONTROL_LABELS = {
  edit: "Edit",
  select: "Select",
  point: "Point",
  line: "Line",
  polygon: "Polygon",
  rectangle: "Rectangle",
  circle: "Circle",
  undo: "Undo",
  redo: "Redo",
  delete: "Delete",
  clear: "Clear"
};
var MODE_BUTTONS = /* @__PURE__ */ new Set(["edit", "select", "point", "line", "polygon", "rectangle", "circle"]);
var DrawControls = class {
  constructor(host, overlay, container, readConfig, readState, minPoints, onButton) {
    this.host = host;
    this.container = container;
    this.readConfig = readConfig;
    this.readState = readState;
    this.minPoints = minPoints;
    this.onButton = onButton;
    this.toolbar = document.createElement("div");
    this.helperElement = document.createElement("div");
    this.host.className = "l7-control-host l7-draw-host";
    this.toolbar.className = "l7-control-toolbar";
    this.toolbar.setAttribute("role", "group");
    this.toolbar.setAttribute("aria-label", "Drawing tools");
    this.helperElement.className = "l7-draw-helper";
    this.helperElement.hidden = true;
    const style = document.createElement("style");
    style.textContent = drawStyles;
    this.host.append(style, this.toolbar);
    overlay.append(this.host, this.helperElement);
    this.createButtons();
    this.place();
  }
  get config() {
    return this.readConfig();
  }
  setHint(content, pixel) {
    this.helperOverride = content;
    this.updateHelper(pixel);
  }
  detach() {
    this.buttonEvents?.abort();
  }
  removeHelper() {
    this.helperElement.remove();
  }
  updateHelper(pixel) {
    const state = this.readState();
    const options = this.config.hints || {};
    const editing = state.mode === "edit" && state.hasSelection && options.edit;
    if (this.config.hints === false || this.config.visible === false || !pixel || !isGeometryMode(state.mode) && !editing) {
      this.helperElement.hidden = true;
      return;
    }
    let content = this.helperOverride;
    if (!content && editing) content = options.edit;
    if (!content && isGeometryMode(state.mode)) {
      const count = state.draftCount;
      if (!count) content = options.draw ?? "Click to start.";
      else if ((state.mode === "line" || state.mode === "polygon") && count >= this.minPoints(state.mode) || (state.mode === "rectangle" || state.mode === "circle") && count >= 1) {
        content = options.drawFinish ?? "Double-click or Enter to finish. Esc to cancel.";
      } else content = options.drawContinue ?? "Click to add a vertex.";
    }
    if (!content) {
      this.helperElement.hidden = true;
      return;
    }
    if (typeof content === "string") {
      if (this.helperElement.textContent !== content) this.helperElement.textContent = content;
    } else if (!this.helperElement.contains(content)) this.helperElement.replaceChildren(content);
    this.helperElement.hidden = false;
    const container = this.container;
    const margin = 12;
    const left = Math.min(pixel[0], Math.max(margin, container.clientWidth - this.helperElement.offsetWidth - margin * 2));
    const top = Math.min(pixel[1], Math.max(margin, container.clientHeight - this.helperElement.offsetHeight - margin * 2));
    this.helperElement.style.left = `${Math.max(margin, left)}px`;
    this.helperElement.style.top = `${Math.max(margin, top)}px`;
  }
  createButtons() {
    const { mode } = this.readState();
    this.buttonEvents?.abort();
    this.buttonEvents = new AbortController();
    const { buttons = DEFAULT_BUTTONS2 } = this.config;
    const group = document.createElement("div");
    group.className = "l7-control-group";
    for (const control of buttons) {
      const builtIn = typeof control === "string";
      const id = builtIn ? control : control.id;
      const label = builtIn ? CONTROL_LABELS[control] : control.label;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "l7-control-button l7-draw-button";
      button.dataset.action = id;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.append(builtIn ? createDrawIcon(control) : control.icon);
      if (builtIn && MODE_BUTTONS.has(control)) button.setAttribute("aria-pressed", String(control === mode));
      button.addEventListener("click", (event) => {
        if (!button.disabled) this.onButton(control, event);
      }, { signal: this.buttonEvents.signal });
      group.append(button);
    }
    this.toolbar.replaceChildren(group);
    this.updateToolbar();
  }
  updateToolbar() {
    const state = this.readState();
    const { buttons, visible, activeIconColor, iconColor } = this.config;
    this.host.hidden = visible === false || buttons?.length === 0 || state.mode === "static";
    for (const button of this.toolbar.querySelectorAll("button")) {
      const action = button.dataset.action;
      if (!action) continue;
      const active = MODE_BUTTONS.has(action) && action === state.mode;
      if (MODE_BUTTONS.has(action)) button.setAttribute("aria-pressed", String(active));
      button.style.color = (active ? activeIconColor : iconColor) ?? "";
      if (action === "undo") button.disabled = !state.canMutate || !state.canUndo;
      if (action === "redo") button.disabled = !state.canMutate || !state.canRedo;
      if (action === "delete") button.disabled = !state.canMutate || !state.hasSelection;
      if (action === "clear") button.disabled = !state.canMutate || !state.hasFeatures;
    }
  }
  place() {
    const { position = "top-left", offsetX = 0, offsetY = 0 } = this.config;
    const [x, y] = POSITION[position];
    this.host.dataset.direction = position.startsWith("left") || position.startsWith("right") ? "vertical" : "horizontal";
    this.host.style.left = `${x}%`;
    this.host.style.top = `${y}%`;
    this.host.style.transform = `translate(${-x}%, ${-y}%) translate(${offsetX}px, ${offsetY}px)`;
  }
};

// src/component/draw/history.ts
var DrawHistory = class {
  constructor(maxSize = 100) {
    this.maxSize = maxSize;
    this.past = [];
    this.future = [];
  }
  setMaxSize(maxSize = 100) {
    this.maxSize = maxSize;
    const excess = this.past.length - maxSize;
    if (excess > 0) this.past.splice(0, excess);
    if (maxSize === 0) this.future.length = 0;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  record(data) {
    if (this.maxSize === 0) return;
    this.past.push(structuredClone(data));
    if (this.past.length > this.maxSize) this.past.shift();
    this.future.length = 0;
  }
  undo(current) {
    const previous = this.past.pop();
    if (!previous) return void 0;
    this.future.push(structuredClone(current));
    return structuredClone(previous);
  }
  redo(current) {
    const next = this.future.pop();
    if (!next) return void 0;
    this.past.push(structuredClone(current));
    return structuredClone(next);
  }
};

// src/component/draw/store.ts
var nextDrawId = 1;
function clone(value) {
  return structuredClone(value);
}
function isFeatureCollection(value) {
  return "features" in value;
}
function validateFeature(feature) {
  if (!["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
    throw new Error(`[l7] Unsupported geometry: ${feature.geometry.type}`);
  }
}
var DrawStore = class _DrawStore {
  constructor(data) {
    this.features = [];
    if (data) this.set(data);
  }
  add(input) {
    const additions = clone(isFeatureCollection(input) ? input.features : [input]);
    const ids = new Set(this.features.map((feature) => feature.id));
    for (const feature of additions) {
      validateFeature(feature);
      feature.type = "Feature";
      feature.properties ?? (feature.properties = {});
      feature.id ?? (feature.id = this.createId(ids));
      if (ids.has(feature.id)) throw new Error(`[l7] Duplicate feature ID: ${String(feature.id)}`);
      ids.add(feature.id);
    }
    this.features.push(...additions);
    return additions.map((feature) => feature.id);
  }
  get(id) {
    const feature = this.features.find((item) => item.id === id);
    return feature ? clone(feature) : void 0;
  }
  getAll() {
    return { type: "FeatureCollection", features: clone(this.features) };
  }
  set(data) {
    const next = new _DrawStore();
    next.add(data);
    this.features = next.features;
  }
  update(feature) {
    validateFeature(feature);
    const index = this.features.findIndex((item) => item.id === feature.id);
    if (index < 0) throw new Error(`[l7] Feature not found: ${String(feature.id)}`);
    this.features[index] = clone(feature);
  }
  delete(ids) {
    const targets = new Set(Array.isArray(ids) ? ids : [ids]);
    const deleted = this.features.filter((feature) => targets.has(feature.id));
    this.features = this.features.filter((feature) => !targets.has(feature.id));
    return clone(deleted);
  }
  deleteAll() {
    this.features = [];
  }
  setProperty(id, property, value) {
    const index = this.features.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(`[l7] Feature not found: ${String(id)}`);
    const next = clone(this.features[index]);
    next.properties ?? (next.properties = {});
    next.properties[property] = clone(value);
    this.features[index] = next;
    return clone(next);
  }
  /** Internal read-only access. Do not mutate the returned features. */
  getFeatures() {
    return this.features;
  }
  get length() {
    return this.features.length;
  }
  createId(ids) {
    let id = `draw-${nextDrawId++}`;
    while (ids.has(id)) id = `draw-${nextDrawId++}`;
    return id;
  }
};

// src/component/draw/editor.ts
var DrawEditor = class {
  constructor(readConfig, effects) {
    this.readConfig = readConfig;
    this.effects = effects;
    this.listeners = new globalThis.Map();
    this.sessionModeOptions = {};
    this.selectedIds = /* @__PURE__ */ new Set();
    const { data, history, mode = "edit" } = this.config;
    this.store = new DrawStore(data);
    this.history = new DrawHistory(history);
    this.mode = mode;
    this.selectionMode = mode === "select" ? "select" : "edit";
  }
  get config() {
    return this.readConfig();
  }
  get features() {
    return this.store.getFeatures();
  }
  get selection() {
    return this.selectedIds;
  }
  get primaryId() {
    return this.selectedId;
  }
  get primaryFeature() {
    return this.selectedId === void 0 ? void 0 : this.store.get(this.selectedId);
  }
  get currentDraft() {
    return this.draft;
  }
  updateHistoryOptions(previous) {
    if (previous !== this.config.history) this.history.setMaxSize(this.config.history);
  }
  clearListeners() {
    this.listeners.clear();
  }
  getMode() {
    return this.mode;
  }
  get canMutateFromUI() {
    return this.selectionMode === "edit" && this.mode !== "static";
  }
  getModeState() {
    return this.draft && (this.draft.coordinates.length > 0 || this.draft.pointer) ? "drawing" : "ready";
  }
  setMode(mode, options = {}) {
    if (this.effects.isDestroyed()) return;
    if (this.draft) this.abortDrawing();
    this.effects.cancelGesture();
    this.effects.clearHover();
    this.effects.clearSnapFeedback();
    if (isSelectionMode(mode)) this.selectionMode = mode;
    else this.clearSelection();
    this.mode = mode;
    this.sessionModeOptions = options;
    this.emit("modechange");
    this.effects.updateCursor();
    this.effects.updateInput();
    this.effects.updateToolbar();
    this.effects.render();
  }
  finishDrawing() {
    const draft = this.draft;
    if (!draft || this.effects.isDestroyed()) return void 0;
    const coordinates = getDraftCoordinates(draft);
    const max = this.maxPoints(draft.mode);
    if (coordinates.length > max) {
      this.reportError(new Error(`[l7] Maximum vertices for ${draft.mode}: ${max}`), void 0, "finish", draft.mode);
      return void 0;
    }
    const required = this.minPoints(draft.mode);
    if (coordinates.length < required) {
      this.reportError(new Error(`[l7] Minimum vertices for ${draft.mode}: ${required}`), void 0, "finish", draft.mode);
      return void 0;
    }
    if ((draft.mode === "rectangle" || draft.mode === "circle") && samePosition(coordinates[0], coordinates[1])) {
      this.reportError(new Error("[l7] Shape size must be positive"), void 0, "finish", draft.mode);
      return void 0;
    }
    if (!this.canCreate()) {
      this.reportError(new Error("[l7] Drawing limit reached"), void 0, "finish", draft.mode);
      return void 0;
    }
    const options = this.modeOptions(draft.mode);
    const feature = createFeature(draft.mode, coordinates);
    if (draft.mode === "circle") {
      feature.geometry = { type: "Polygon", coordinates: createCircle(coordinates[0], coordinates[1], options.steps) };
    }
    if (!this.validate(feature, "finish", draft.mode)) return void 0;
    const snapshot = this.store.getAll();
    const [id] = this.store.add(feature);
    this.recordHistory(snapshot);
    const created = this.store.get(id);
    this.draft = void 0;
    this.effects.clearDraftGesture();
    this.effects.clearSnapFeedback();
    this.emit("drawend", { feature: created });
    this.emit("create", { feature: created });
    this.emitChange("create", created);
    if ((options.continueDrawing ?? draft.mode === "point") && this.canCreate()) {
      this.clearSelection();
    } else {
      this.mode = this.selectionMode;
      this.sessionModeOptions = {};
      this.effects.updateInput();
      this.emit("modechange");
      if (this.config.autoSelect ?? true) this.selectFeature(id);
    }
    this.effects.updateCursor();
    this.effects.updateToolbar();
    this.effects.render();
    return created;
  }
  abortDrawing() {
    if (!this.draft) return;
    this.draft = void 0;
    this.effects.clearDraftGesture();
    this.effects.clearSnapFeedback();
    this.emit("drawabort");
    this.effects.updateCursor();
    this.effects.render();
  }
  removeLastPoint() {
    if (!this.draft) return;
    this.draft.coordinates.pop();
    if (!this.draft.coordinates.length) this.draft = void 0;
    this.effects.render();
  }
  appendCoordinates(coordinates) {
    if (!isGeometryMode(this.mode)) return;
    for (const position of coordinates) {
      if (this.mode === "point") {
        this.placePoint(position);
        if (this.mode !== "point") break;
        continue;
      }
      if ((this.draft?.coordinates.length ?? 0) >= this.maxPoints(this.mode)) break;
      this.startDraft(this.mode, position);
      const options = this.modeOptions(this.mode);
      if (options.maxPoints !== void 0 && this.draft.coordinates.length >= options.maxPoints) {
        this.finishDrawing();
        break;
      }
    }
    this.effects.render();
  }
  add(input) {
    this.effects.cancelGesture();
    const snapshot = this.store.getAll();
    const ids = this.store.add(input);
    this.recordHistory(snapshot);
    this.emitChange("add");
    this.effects.updateToolbar();
    this.effects.render();
    return ids;
  }
  get(id) {
    return this.store.get(id);
  }
  getAll(bbox = false) {
    const data = this.store.getAll();
    if (bbox) data.features = data.features.map((feature) => ({ ...feature, bbox: geometryBounds(feature) }));
    return data;
  }
  set(data) {
    this.effects.cancelGesture();
    const snapshot = this.store.getAll();
    this.store.set(data);
    this.recordHistory(snapshot);
    this.reconcileSelection();
    this.emitChange("set");
    this.effects.updateToolbar();
    this.effects.render();
  }
  delete(ids) {
    this.commitRemoval(new Set(Array.isArray(ids) ? ids : [ids]));
  }
  deleteAll() {
    this.commitRemoval();
  }
  commitRemoval(targets) {
    if (!this.store.getFeatures().some(({ id }) => !targets || targets.has(id))) return;
    this.effects.cancelGesture();
    const snapshot = this.store.getAll();
    let features = snapshot.features;
    if (targets) {
      const deleted = new globalThis.Map(this.store.delete([...targets]).map((feature) => [feature.id, feature]));
      features = Array.from(targets, (id) => deleted.get(id)).filter((feature) => feature !== void 0);
    } else this.store.deleteAll();
    const needsToolbarUpdate = this.config.history === 0 && !this.selectedIds.size;
    this.recordHistory(snapshot);
    this.reconcileSelection();
    const event = targets ? "delete" : "clear";
    this.emit(event, { features });
    this.emitChange(event);
    if (needsToolbarUpdate) this.effects.updateToolbar();
    this.effects.render();
  }
  setFeatureProperty(id, property, value) {
    this.effects.cancelGesture();
    const snapshot = this.store.getAll();
    const feature = this.store.setProperty(id, property, value);
    this.recordHistory(snapshot);
    this.emitChange("propertychange", feature);
    this.effects.render();
  }
  canUndo() {
    return this.history.canUndo;
  }
  canRedo() {
    return this.history.canRedo;
  }
  undo() {
    if (this.config.history === 0) return false;
    this.effects.cancelGesture();
    return this.restoreHistory(this.history.undo(this.store.getAll()), "undo");
  }
  redo() {
    if (this.config.history === 0) return false;
    this.effects.cancelGesture();
    return this.restoreHistory(this.history.redo(this.store.getAll()), "redo");
  }
  restoreHistory(data, action) {
    if (!data) return false;
    this.abortDrawing();
    this.effects.cancelGesture();
    this.store.set(data);
    this.reconcileSelection();
    this.emitChange(action);
    this.effects.updateToolbar();
    this.effects.render();
    return true;
  }
  recordHistory(snapshot = this.store.getAll()) {
    if (this.config.history === 0) return;
    this.history.record(snapshot);
    this.effects.updateToolbar();
  }
  selectFeature(id) {
    if (!this.store.get(id) || this.mode === "static") return;
    this.setSelection([id], id);
  }
  selectFeatures(ids) {
    if (this.mode === "static") return;
    this.setSelection(ids, ids[ids.length - 1]);
  }
  clearSelection() {
    this.setSelection([]);
  }
  getPrimary() {
    return this.selectedId !== void 0 ? this.get(this.selectedId) : void 0;
  }
  getSelectedIds() {
    return [...this.selectedIds];
  }
  getSelectedFeatures() {
    return this.getSelectedIds().map((id) => this.get(id));
  }
  setSelection(ids, primary, emitLegacy = true) {
    const nextIds = [...new Set(ids)].filter((id) => Boolean(this.store.get(id)));
    const next = new Set(nextIds);
    const previousIds = new Set(this.selectedIds);
    const previousFeatures = [...previousIds].map((id) => this.store.get(id)).filter((feature) => Boolean(feature));
    const previousPrimary = this.selectedId;
    const changed = nextIds.length !== this.selectedIds.size || nextIds.some((id) => !this.selectedIds.has(id)) || primary !== void 0 && primary !== previousPrimary;
    if (!changed) return;
    this.selectedIds.clear();
    for (const id of nextIds) this.selectedIds.add(id);
    this.selectedId = primary !== void 0 && next.has(primary) ? primary : nextIds[nextIds.length - 1];
    if (emitLegacy) {
      for (const feature of previousFeatures) {
        if (feature.id !== void 0 && !next.has(feature.id)) this.emit("deselect", { feature });
      }
      for (const id of nextIds) {
        if (!previousIds.has(id)) this.emit("select", { feature: this.store.get(id) });
      }
    }
    const selected = this.getSelectedFeatures();
    this.emit("selectionchange", { feature: this.getPrimary(), features: selected });
    this.effects.updateToolbar();
    this.effects.render();
  }
  reconcileSelection() {
    const ids = [...this.selectedIds].filter((id) => Boolean(this.store.get(id)));
    this.setSelection(ids, this.selectedId, false);
  }
  on(event, handler) {
    const handlers = this.listeners.get(event) ?? /* @__PURE__ */ new Set();
    handlers.add(handler);
    this.listeners.set(event, handlers);
  }
  off(event, handler) {
    const handlers = this.listeners.get(event);
    handlers?.delete(handler);
    if (!handlers?.size) this.listeners.delete(event);
  }
  modeOptions(mode) {
    return { ...this.config.modeOptions?.[mode], ...mode === this.mode ? this.sessionModeOptions : void 0 };
  }
  minPoints(mode) {
    const defaults = mode === "line" ? 2 : mode === "polygon" ? 3 : mode === "point" ? 1 : 2;
    return Math.max(defaults, this.modeOptions(mode).minPoints ?? defaults);
  }
  maxPoints(mode) {
    if (mode === "point") return 1;
    if (mode === "circle" || mode === "rectangle") return 2;
    return this.modeOptions(mode).maxPoints ?? Infinity;
  }
  validateDraftNode(mode, coordinates) {
    let candidate;
    if (coordinates.length >= this.minPoints(mode)) candidate = createFeature(mode, coordinates);
    else {
      candidate = { type: "Feature", geometry: { type: "Point", coordinates: [...coordinates[coordinates.length - 1]] }, properties: {} };
    }
    return this.validate(candidate, "provisional", mode);
  }
  canCreate() {
    return this.config.maxCount === void 0 || this.store.length < this.config.maxCount;
  }
  startDraft(mode, position) {
    if (!this.draft) {
      this.draft = { mode, coordinates: [[...position]] };
      this.emit("drawstart");
    } else {
      const last = this.draft.coordinates[this.draft.coordinates.length - 1];
      if (samePosition(last, position)) return;
      this.draft.coordinates.push([...position]);
    }
    this.draft.pointer = void 0;
    this.effects.render();
  }
  validate(feature, phase, mode = featureMode(feature)) {
    const constraintError = validateFeatureConstraints(feature, this.config.constraints);
    const result = constraintError ? { valid: false, reason: constraintError } : this.modeOptions(mode).validate?.(feature, { mode, phase });
    const valid = result === void 0 || result === true || typeof result === "object" && result.valid;
    if (!valid) {
      const reason = typeof result === "object" ? result.reason : void 0;
      this.reportError(new Error(reason ?? "[l7] Invalid geometry"), feature, phase, mode);
    }
    return valid;
  }
  reportError(error, feature, phase, mode) {
    if (mode && mode !== this.mode) {
      const previous = this.mode;
      this.mode = mode;
      this.emit("error", { error, feature, phase });
      this.mode = previous;
    } else this.emit("error", { error, feature, phase });
  }
  emitChange(action, feature) {
    this.emit("change", { action, feature });
  }
  emit(event, payload = {}) {
    const full = { mode: this.mode, data: this.getAll(), ...payload };
    for (const handler of this.listeners.get(event) ?? []) handler(full);
  }
  placePoint(position) {
    this.draft = { mode: "point", coordinates: [[...position]] };
    this.emit("drawstart");
    this.finishDrawing();
  }
  addTapVertex(mode, position) {
    const max = this.maxPoints(mode);
    if ((this.draft?.coordinates.length ?? 0) >= max) return;
    if (!this.validateDraftNode(mode, this.draft ? [...this.draft.coordinates, position] : [position])) return;
    this.startDraft(mode, position);
    if (this.draft.coordinates.length >= max) this.finishDrawing();
  }
  startSampledDraft(mode, start, position) {
    this.draft = { mode, coordinates: [[...start]], pointer: position };
    this.emit("drawstart");
  }
  previewDraft(position, append = false) {
    if (!this.draft) return;
    const max = this.maxPoints(this.draft.mode);
    if (append && position && this.draft.coordinates.length < max) this.draft.coordinates.push([...position]);
    this.draft.pointer = this.draft.coordinates.length < max ? position : void 0;
  }
  beginHandleEdit(handle, position) {
    const insertedMidpoint = handle.kind === "midpoint";
    let historySnapshot;
    if (insertedMidpoint) {
      const feature = this.store.get(handle.featureId);
      const inserted = insertMidpoint(feature, handle);
      if (!this.validate(inserted, "commit")) return void 0;
      historySnapshot = this.store.getAll();
      this.store.update(inserted);
      handle = {
        ...handle,
        kind: "vertex",
        index: handle.index + 1,
        coordPath: handle.coordPath?.map((value, index, path) => index === path.length - 1 ? value + 1 : value)
      };
    }
    return this.beginEdit(this.store.get(handle.featureId), position, handle, insertedMidpoint, historySnapshot);
  }
  beginEdit(feature, position, handle, insertedMidpoint = false, historySnapshot) {
    const originals = !handle && this.selectedIds.has(feature.id) ? this.getSelectedIds().map((id) => this.store.get(id)) : [feature];
    this.activeEdit = {
      featureId: feature.id,
      original: feature,
      current: feature,
      originals,
      currents: originals,
      handle,
      start: position,
      moved: false,
      historySnapshot,
      insertedMidpoint
    };
    return { feature, features: originals };
  }
  get editFeatureIds() {
    return this.activeEdit?.originals.map((feature) => feature.id) ?? [];
  }
  previewEdit(position) {
    const drag = this.activeEdit;
    let next;
    if (drag.handle) {
      const mode = featureMode(drag.current);
      next = [moveHandle(drag.current, drag.handle, position, this.modeOptions(mode).steps)];
    } else {
      const delta = [position[0] - drag.start[0], position[1] - drag.start[1]];
      next = drag.originals.map((feature) => moveFeature(feature, delta));
    }
    if (next.every((feature, index) => sameGeometry(feature, drag.currents[index]))) return;
    if (next.some((feature) => !this.validate(feature, "provisional"))) return;
    drag.historySnapshot ?? (drag.historySnapshot = this.store.getAll());
    drag.currents = next;
    drag.current = next.find((feature) => feature.id === drag.featureId);
    drag.moved = true;
    for (const feature of next) this.store.update(feature);
    this.emit("dragging", { feature: drag.current, features: next });
    this.effects.render();
  }
  finishEdit() {
    const drag = this.activeEdit;
    this.activeEdit = void 0;
    let features = drag.currents;
    const valid = !drag.moved || !features.some((feature) => !this.validate(feature, "commit"));
    if (!valid) {
      if (drag.historySnapshot) this.store.set(drag.historySnapshot);
      else for (const feature of drag.originals) this.store.update(feature);
      features = drag.historySnapshot?.features ?? drag.originals;
    }
    const current = features.find((feature) => feature.id === drag.featureId);
    this.emit("dragend", { feature: current, features });
    this.effects.updateCursor();
    if (valid && (drag.moved || drag.insertedMidpoint)) {
      if (drag.historySnapshot) this.recordHistory(drag.historySnapshot);
      if (drag.insertedMidpoint) {
        this.emit("vertexadd", { feature: drag.original, vertex: drag.handle?.coordinates });
        this.emitChange("addVertex", drag.original);
      }
      if (drag.moved) {
        const action = drag.handle ? "changeCoordinates" : "move";
        for (const feature of features) {
          this.emit("update", { feature, action });
          this.emitChange(action, feature);
        }
      }
    }
    this.effects.clearSnapFeedback();
    this.effects.render();
  }
  cancelEdit() {
    const drag = this.activeEdit;
    if (!drag) return;
    if (drag.historySnapshot) this.store.set(drag.historySnapshot);
    else for (const feature of drag.originals) this.store.update(feature);
    this.activeEdit = void 0;
  }
  removeVertexAt(handle) {
    const feature = this.store.get(handle.featureId);
    const next = removeVertex(feature, handle);
    if (!next || !this.validate(next, "commit")) {
      if (!next) this.reportError(new Error("[l7] Minimum vertex count reached"), feature, "commit");
      return;
    }
    const snapshot = this.store.getAll();
    this.store.update(next);
    this.recordHistory(snapshot);
    this.emit("vertexremove", { feature: next, vertex: handle.coordinates });
    this.emitChange("removeVertex", next);
    this.effects.render();
  }
};

// src/component/draw/interaction.ts
var POINTER_TOLERANCE = 10;
var TOUCH_TOLERANCE = 25;
var DrawInteraction = class {
  constructor(map, editor, readConfig, isDestroyed, render, updateHelper, deleteSelected) {
    this.map = map;
    this.editor = editor;
    this.readConfig = readConfig;
    this.isDestroyed = isDestroyed;
    this.render = render;
    this.updateHelper = updateHelper;
    this.deleteSelected = deleteSelected;
    this.events = new AbortController();
    this.pointerType = "mouse";
    this.suppressClick = false;
    this.project = (coordinates) => this.map.project(coordinates);
    this.unproject = (pixel) => this.map.unproject(pixel);
    this.onPointerDown = (event) => {
      if (this.ignored(event) || event.button !== 0) return;
      this.pointerType = event.pointerType || "mouse";
      if (this.pointerType === "touch") {
        if (this.ignoreSecondaryTouch(event)) return;
        this.activeTouchId = event.pointerId;
        this.activeTouchPixel = this.pixel(event);
        this.updateTouchAction();
      }
      this.suppressClick = false;
      this.focusContainer();
      const position = this.coordinates(event);
      if (!position) return;
      if (isGeometryMode(this.mode)) {
        this.stop(event);
        const gesture = this.editor.modeOptions(this.mode).interaction ?? "click";
        if (this.mode !== "point" && gesture !== "click") {
          this.pointerDraft = {
            pointerId: event.pointerId,
            start: this.snappedPosition(position, this.pixel(event)),
            startPixel: this.pixel(event),
            dragging: false,
            lastTime: 0
          };
          this.map.getContainer().setPointerCapture(event.pointerId);
        }
        return;
      }
      if (!isSelectionMode(this.mode)) return;
      const pixel = this.pixel(event);
      const handle = event.shiftKey ? void 0 : this.hitHandle(pixel);
      if (handle) {
        this.stop(event);
        this.suppressClick = true;
        const edit = this.editor.beginHandleEdit(handle, position);
        if (edit) this.captureEdit(event.pointerId, edit);
        return;
      }
      const feature = this.hitFeature(pixel);
      if (feature) {
        this.stop(event);
        this.suppressClick = true;
        const id = feature.id;
        if (event.shiftKey) {
          const ids = new Set(this.editor.selection);
          if (ids.has(id)) ids.delete(id);
          else ids.add(id);
          this.editor.setSelection([...ids], ids.has(id) ? id : [...ids][ids.size - 1]);
          if (!ids.has(id)) return;
        } else if (!this.editor.selection.has(id)) this.editor.selectFeature(id);
        else if (this.editor.primaryId !== id) this.editor.setSelection([...this.editor.selection], id);
        if (this.mode === "edit") {
          this.captureEdit(event.pointerId, this.editor.beginEdit(feature, position));
        }
      } else if (event.shiftKey) {
        this.stop(event);
        this.suppressClick = true;
        this.boxSelect = { pointerId: event.pointerId, startPixel: pixel, currentPixel: pixel };
        this.map.getContainer().setPointerCapture(event.pointerId);
        this.setCursor("crosshair");
        this.render();
      }
    };
    this.onPointerMove = (event) => {
      if (this.ignored(event)) return;
      if (this.ignoreSecondaryTouch(event)) return;
      this.pointerPixel = this.pixel(event);
      this.updateHelper(this.pointerPixel);
      if (this.boxSelect) {
        if (this.boxSelect.pointerId !== event.pointerId) return;
        this.stop(event);
        this.boxSelect.currentPixel = this.pixel(event);
        this.render();
        return;
      }
      if (this.hasOtherPointer(event.pointerId)) return;
      const position = this.coordinates(event);
      if (!position) return;
      if (this.editPointerId !== void 0) {
        this.stop(event);
        const excludeIds = this.editor.editFeatureIds;
        const snapped = this.snappedPosition(position, this.pixel(event), excludeIds);
        this.editor.previewEdit(snapped);
        return;
      }
      if (this.pointerDraft) {
        this.stop(event);
        this.movePointerDraft(this.snappedPosition(position, this.pixel(event)), event.timeStamp);
        return;
      }
      if (isGeometryMode(this.mode)) {
        if (this.editor.currentDraft) {
          this.stop(event);
          this.editor.previewDraft(this.snappedPosition(position, this.pixel(event)));
          this.render();
        }
        return;
      }
      if (isSelectionMode(this.mode)) {
        const handle = this.hitHandle(this.pixel(event));
        const hovered = handle ? void 0 : this.hitFeature(this.pixel(event));
        const hoveredId = hovered?.id;
        if (hoveredId !== this.hoveredId) {
          this.hoveredId = hoveredId;
          this.render();
        }
        const canDrag = hovered && this.mode === "edit";
        this.setCursor(handle ? "move" : canDrag ? "grab" : void 0);
      }
    };
    this.onPointerUp = (event) => {
      if (!this.enabled || this.ignoreSecondaryTouch(event) || this.hasOtherPointer(event.pointerId)) return;
      this.endTouch(event.pointerId);
      if (this.boxSelect) {
        if (this.boxSelect.pointerId !== event.pointerId) return;
        this.stop(event);
        this.finishBoxSelect();
        return;
      }
      if (this.editPointerId !== void 0) {
        this.stop(event);
        this.release(event.pointerId);
        this.editPointerId = void 0;
        this.editor.finishEdit();
        return;
      }
      if (this.pointerDraft) {
        this.stop(event);
        const pointer = this.pointerDraft;
        if (pointer.dragging) {
          this.suppressClick = true;
          this.editor.finishDrawing();
        }
        this.clearDraftGesture();
        return;
      }
      if (this.pointerType === "touch" && event.pointerType === "touch") {
        const downPixel = this.activeTouchPixel;
        const upPixel = this.pixel(event);
        if (downPixel && pixelDistance(downPixel, upPixel) <= TOUCH_TOLERANCE) {
          if (isGeometryMode(this.mode) && (this.editor.modeOptions(this.mode).interaction ?? "click") === "click") {
            const position = this.snappedPosition(this.coordinates(event), upPixel);
            if (position) {
              this.suppressClick = true;
              this.handleGeometryTap(event, position, upPixel);
            }
          } else if (isSelectionMode(this.mode) && !this.hitFeature(upPixel)) {
            this.suppressClick = true;
            this.editor.clearSelection();
          }
        }
      }
    };
    this.onPointerCancel = (event) => {
      if (!this.enabled || this.ignoreSecondaryTouch(event) || this.hasOtherPointer(event.pointerId)) return;
      this.endTouch(event.pointerId);
      if (this.editPointerId !== void 0 || this.boxSelect || this.pointerDraft) {
        this.stop(event);
        this.cancel();
        this.editor.abortDrawing();
      }
    };
    this.onClick = (event) => {
      if (this.ignored(event)) return;
      if (this.suppressClick) {
        this.stop(event);
        this.suppressClick = false;
        return;
      }
      if (isGeometryMode(this.mode)) {
        this.stop(event);
        const position = this.snappedPosition(this.coordinates(event), this.pixel(event));
        if (!position || !this.editor.canCreate()) {
          if (!this.editor.canCreate()) this.editor.reportError(new Error("[l7] Drawing limit reached"));
          return;
        }
        if (this.editor.modeOptions(this.mode).interaction === "drag") return;
        this.handleGeometryTap(event, position, this.pixel(event));
        return;
      }
      if (isSelectionMode(this.mode) && !this.hitFeature(this.pixel(event))) this.editor.clearSelection();
    };
    this.onKeyDown = (event) => {
      if (this.config.keyboard === false || this.ignored(event)) return;
      const key = event.key.toLowerCase();
      const canMutate = this.editor.canMutateFromUI;
      if (canMutate && (event.ctrlKey || event.metaKey) && key === "z") {
        const restored = event.shiftKey ? this.editor.redo() : this.editor.undo();
        if (restored) this.stop(event);
        return;
      }
      if (key === "escape") {
        if (this.editPointerId !== void 0 || this.boxSelect || this.pointerDraft) {
          this.cancel();
          if (this.editor.currentDraft) this.editor.abortDrawing();
        } else if (this.editor.currentDraft) this.editor.abortDrawing();
        else this.editor.clearSelection();
        this.stop(event);
      } else if (key === "enter" && this.editor.currentDraft) {
        this.editor.finishDrawing();
        this.stop(event);
      } else if (canMutate && (key === "delete" || key === "backspace") && this.editor.selection.size) {
        this.deleteSelected();
        this.stop(event);
      }
    };
    this.onDoubleClick = (event) => {
      if (this.ignored(event) || !isGeometryMode(this.mode)) return;
      this.stop(event);
      if (this.editor.currentDraft && (this.mode === "line" || this.mode === "polygon")) {
        this.editor.finishDrawing();
      }
    };
    this.onContextMenu = (event) => {
      if (this.ignored(event)) return;
      if (isGeometryMode(this.mode)) {
        this.stop(event);
        return;
      }
      const handle = this.hitHandle(this.pixel(event), "delete");
      if (!handle) return;
      this.stop(event);
      this.editor.removeVertexAt(handle);
    };
    const container = map.getContainer();
    this.previousTabIndex = container.getAttribute("tabindex");
    this.previousTouchAction = container.style.touchAction;
  }
  get config() {
    return this.readConfig();
  }
  get mode() {
    return this.editor.getMode();
  }
  get enabled() {
    return !this.isDestroyed() && this.config.visible !== false && this.mode !== "static";
  }
  get tolerance() {
    return this.pointerType === "touch" ? TOUCH_TOLERANCE : POINTER_TOLERANCE;
  }
  get helperPixel() {
    return this.pointerPixel;
  }
  get preview() {
    return { hoveredId: this.hoveredId, snapGuide: this.snapGuide, box: this.boxSelect };
  }
  updateInput() {
    if (this.enabled && this.config.keyboard !== false) this.map.getContainer().tabIndex = 0;
    else this.restoreTabIndex();
    this.updateTouchAction();
  }
  clearDraftGesture() {
    if (this.pointerDraft) this.release(this.pointerDraft.pointerId);
    this.pointerDraft = void 0;
  }
  clearHover() {
    this.hoveredId = void 0;
  }
  detach() {
    this.cancel();
    this.setCursor();
    this.events.abort();
  }
  restoreContainer() {
    this.restoreTabIndex();
    this.map.getContainer().style.touchAction = this.previousTouchAction;
  }
  restoreTabIndex() {
    const container = this.map.getContainer();
    if (this.previousTabIndex === null) container.removeAttribute("tabindex");
    else container.setAttribute("tabindex", this.previousTabIndex);
  }
  attachEvents() {
    const container = this.map.getContainer();
    const options = { capture: true, signal: this.events.signal };
    container.addEventListener("pointerdown", this.onPointerDown, options);
    container.addEventListener("pointermove", this.onPointerMove, options);
    container.addEventListener("pointerup", this.onPointerUp, options);
    container.addEventListener("pointercancel", this.onPointerCancel, options);
    container.addEventListener("click", this.onClick, options);
    container.addEventListener("dblclick", this.onDoubleClick, options);
    container.addEventListener("contextmenu", this.onContextMenu, options);
    container.addEventListener("keydown", this.onKeyDown, options);
  }
  ignored(event) {
    return !this.enabled || isMapControlTarget(event.target, this.map.getContainer());
  }
  stop(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  ignoreSecondaryTouch(event) {
    if (event.pointerType !== "touch" || this.activeTouchId === void 0 || this.activeTouchId === event.pointerId) return false;
    this.stop(event);
    return true;
  }
  hasOtherPointer(pointerId) {
    return this.editPointerId !== void 0 && this.editPointerId !== pointerId || this.pointerDraft !== void 0 && this.pointerDraft.pointerId !== pointerId;
  }
  endTouch(pointerId) {
    if (this.activeTouchId !== pointerId) return;
    this.activeTouchId = void 0;
    this.updateTouchAction();
  }
  pixel(event) {
    const rect = this.map.getContainer().getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }
  coordinates(event) {
    return this.unproject(this.pixel(event));
  }
  snappedPosition(position, pixel, excludeIds = []) {
    const options = this.config.snapping;
    if (!position || !options) return position;
    const custom = options.toCustom?.(position);
    if (custom) return this.applySnapFeedback(custom, position);
    const source = typeof options.data === "function" ? options.data(position) : options.data;
    const excluded = new Set(excludeIds);
    const features = (source?.features ?? this.editor.features).filter((feature) => !excluded.has(feature.id) && (options.filter?.(feature) ?? true));
    let snapped = findSnapPosition(position, pixel, {
      features,
      project: this.project,
      unproject: this.unproject,
      toCoordinate: options.toCoordinate ?? true,
      toLine: options.toLine ?? true,
      toMidpoint: options.toMidpoint ?? false,
      coordinateTolerance: options.coordinateTolerance ?? 12,
      lineTolerance: options.lineTolerance ?? 10,
      extraCoordinates: this.editor.currentDraft?.coordinates.slice(0, 1)
    });
    if (options.toDegree && samePosition(snapped, position) && this.editor.currentDraft?.coordinates.length) {
      const coordinates = this.editor.currentDraft.coordinates;
      snapped = snapAngleToDegree(
        position,
        coordinates[coordinates.length - 1],
        options.toDegree.degree,
        options.toDegree.backTracking ?? false,
        coordinates[coordinates.length - 2],
        { project: this.project, unproject: this.unproject }
      );
    }
    return this.applySnapFeedback(snapped, position);
  }
  applySnapFeedback(snapped, original) {
    const active = !samePosition(snapped, original);
    if (active && (!this.snapGuide || !samePosition(this.snapGuide, snapped))) {
      this.snapGuide = [...snapped];
      this.editor.emit("snap", { position: snapped });
    } else if (!active) this.clearSnapFeedback();
    if (active) this.snapGuide = [...snapped];
    return snapped;
  }
  clearSnapFeedback() {
    if (!this.snapGuide) return;
    const position = this.snapGuide;
    this.snapGuide = void 0;
    this.editor.emit("unsnap", { position });
  }
  // Touch can complete a tap without relying on a compatibility click.
  handleGeometryTap(event, position, pixel) {
    if (!isGeometryMode(this.mode)) return;
    if (this.mode === "point") {
      const last = this.lastPointAt;
      if (last && samePosition(last.position, position) && event.timeStamp - last.time < 500) return;
      this.lastPointAt = { position: [...position], time: event.timeStamp };
      this.editor.placePoint(position);
      return;
    }
    const draft = this.editor.currentDraft;
    if (draft && (this.mode === "line" || this.mode === "polygon")) {
      const firstPixel = this.project(draft.coordinates[0]);
      const tolerance = this.tolerance;
      if (this.pointerType === "touch") {
        const lastPixel = this.project(draft.coordinates[draft.coordinates.length - 1]);
        if (lastPixel && pixelDistance(pixel, lastPixel) <= tolerance && draft.coordinates.length >= this.editor.minPoints(this.mode)) {
          this.editor.finishDrawing();
          return;
        }
      }
      if (firstPixel && pixelDistance(pixel, firstPixel) <= tolerance && draft.coordinates.length >= this.editor.minPoints(this.mode)) {
        this.editor.previewDraft(void 0);
        this.editor.finishDrawing();
        return;
      }
    }
    this.editor.addTapVertex(this.mode, position);
  }
  captureEdit(pointerId, payload) {
    this.editPointerId = pointerId;
    this.map.getContainer().setPointerCapture(pointerId);
    this.setCursor("move");
    this.editor.emit("dragstart", payload);
  }
  release(pointerId) {
    const container = this.map.getContainer();
    if (container.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
  }
  cancel() {
    this.editor.cancelEdit();
    if (this.editPointerId !== void 0) this.release(this.editPointerId);
    this.editPointerId = void 0;
    if (this.boxSelect) this.release(this.boxSelect.pointerId);
    this.boxSelect = void 0;
    this.clearDraftGesture();
    if (this.activeTouchId !== void 0) this.endTouch(this.activeTouchId);
    this.activeTouchPixel = void 0;
    this.clearSnapFeedback();
    this.updateCursor();
  }
  finishBoxSelect() {
    const box = this.boxSelect;
    this.release(box.pointerId);
    this.boxSelect = void 0;
    const left = Math.min(box.startPixel[0], box.currentPixel[0]);
    const right = Math.max(box.startPixel[0], box.currentPixel[0]);
    const top = Math.min(box.startPixel[1], box.currentPixel[1]);
    const bottom = Math.max(box.startPixel[1], box.currentPixel[1]);
    const ids = new Set(this.editor.selection);
    let primary = this.editor.primaryId;
    for (const feature of this.editor.features) {
      if (!featureIntersectsBox(feature, [left, right, top, bottom], this.project)) continue;
      ids.add(feature.id);
      primary = feature.id;
    }
    this.editor.setSelection([...ids], primary);
    this.updateCursor();
    this.render();
  }
  movePointerDraft(position, time) {
    const pointer = this.pointerDraft;
    const mode = this.mode;
    const path = mode === "line" || mode === "polygon";
    const sample = this.editor.modeOptions(mode).dragSample;
    if (!pointer.dragging && pixelDistance(pointer.startPixel, this.project(position) ?? pointer.startPixel) < 3) return;
    if (path && pointer.dragging && time - pointer.lastTime < (sample?.interval ?? 40)) return;
    if (!pointer.dragging) {
      pointer.dragging = true;
      this.editor.startSampledDraft(mode, pointer.start, position);
    } else if (this.editor.currentDraft) {
      const previous = this.editor.currentDraft.coordinates[this.editor.currentDraft.coordinates.length - 1];
      const previousPixel = this.project(previous);
      const currentPixel = this.project(position);
      const append = path && !!previousPixel && !!currentPixel && pixelDistance(previousPixel, currentPixel) >= (sample?.distance ?? 12);
      this.editor.previewDraft(position, append);
    }
    pointer.lastTime = time;
    this.render();
  }
  hitHandle(pixel, action = "drag") {
    if (this.mode !== "edit") return void 0;
    const feature = this.editor.primaryFeature;
    if (!feature) return void 0;
    const tolerance = this.tolerance;
    return getHandles(feature, action === "drag").find((handle) => {
      if (action === "delete" && handle.kind !== "vertex") return false;
      const projected = this.project(handle.coordinates);
      return projected && pixelDistance(pixel, projected) <= tolerance;
    });
  }
  hitFeature(pixel) {
    return hitFeature(this.editor.features, pixel, this.tolerance, this.project);
  }
  updateTouchAction() {
    const container = this.map.getContainer();
    container.style.touchAction = this.enabled && (isGeometryMode(this.mode) || this.activeTouchId !== void 0) ? "none" : this.previousTouchAction;
  }
  focusContainer() {
    if (this.enabled && this.config.keyboard !== false) this.map.getContainer().focus({ preventScroll: true });
  }
  updateCursor() {
    this.setCursor(this.enabled && isGeometryMode(this.mode) ? "crosshair" : void 0);
  }
  setCursor(cursor) {
    const container = this.map.getContainer();
    container.classList.remove("l7-draw-cursor-crosshair", "l7-draw-cursor-move", "l7-draw-cursor-grab");
    container.style.cursor = "";
    if (cursor) container.classList.add(`l7-draw-cursor-${cursor}`);
  }
};

// src/component/draw/renderer.ts
var DrawRenderer = class {
  constructor(map, readConfig, readState, onError) {
    this.map = map;
    this.readConfig = readConfig;
    this.readState = readState;
    this.onError = onError;
    this.destroyed = false;
    this.layersReady = false;
    this.renderDirty = false;
    this.layerIds = /* @__PURE__ */ new Set();
    this.renderedData = new globalThis.Map();
    this.featureRenderCache = /* @__PURE__ */ new WeakMap();
  }
  get config() {
    return this.readConfig();
  }
  async initialize() {
    const model = this.renderModel();
    await this.addLayer({
      id: this.layerId("polygon"),
      type: "polygon",
      data: model.polygons,
      fill: ({ properties }) => this.featureFill(properties),
      stroke: ({ properties }) => this.featureColor(properties),
      strokeWidth: () => this.config.styles?.lineWidth ?? 2,
      pickable: false,
      visible: this.config.visible ?? true,
      zIndex: 1e4
    });
    await this.addLayer({
      id: this.layerId("line"),
      type: "line",
      data: model.lines,
      stroke: ({ properties }) => this.featureColor(properties),
      strokeWidth: () => this.config.styles?.lineWidth ?? 2,
      strokeDasharray: ({ properties }) => properties._drawDraft ? [5, 4] : null,
      strokeLinecap: "round",
      pickable: false,
      visible: this.config.visible ?? true,
      zIndex: 10001
    });
    await this.addLayer({
      id: this.layerId("point"),
      type: "point",
      data: model.points,
      radius: () => this.config.styles?.pointRadius ?? 5,
      fill: ({ properties }) => this.featureColor(properties),
      stroke: "#ffffff",
      strokeWidth: 2,
      pickable: false,
      visible: this.config.visible ?? true,
      zIndex: 10002
    });
    await this.addLayer({
      id: this.layerId("handles"),
      type: "point",
      data: model.handles,
      radius: ({ properties }) => properties._drawHandle === "midpoint" ? this.config.styles?.midpointRadius ?? 4 : this.config.styles?.handleRadius ?? 5,
      fill: ({ properties }) => properties._drawHandle === "snap" ? this.config.styles?.snapColor ?? "#06b6d4" : properties._drawHandle === "midpoint" ? this.config.styles?.midpointColor ?? "#ffffff" : this.config.styles?.vertexColor ?? "#f59e0b",
      stroke: () => this.config.styles?.handleStrokeColor ?? "#d97706",
      strokeWidth: 1.5,
      pickable: false,
      visible: this.config.visible ?? true,
      zIndex: 10003
    });
    await this.addLayer({
      id: this.layerId("measurements"),
      type: "text",
      data: model.measurements,
      text: ({ properties }) => String(properties.text ?? ""),
      fontSize: () => this.config.styles?.measurementFontSize ?? 12,
      fill: () => this.config.styles?.measurementColor ?? "#1f2937",
      haloColor: this.config.styles?.measurementHaloColor ?? "#ffffff",
      offset: [0, -10],
      collision: false,
      pickable: false,
      visible: this.config.visible ?? true,
      zIndex: 10004
    });
    this.renderedData.set("polygon", model.polygons);
    this.renderedData.set("line", model.lines);
    this.renderedData.set("point", model.points);
    this.renderedData.set("handles", model.handles);
    this.renderedData.set("measurements", model.measurements);
    this.layersReady = true;
  }
  invalidateConfig() {
    this.renderedData.clear();
  }
  destroy() {
    this.destroyed = true;
    for (const id of this.layerIds) this.map.removeLayer(id);
    this.layerIds.clear();
  }
  layerId(suffix) {
    return `${this.config.id}-${suffix}`;
  }
  async addLayer(config) {
    await this.map.addLayer(config);
    this.layerIds.add(config.id);
  }
  featureColor(properties) {
    const styles = this.config.styles;
    if (properties._drawGuide) return styles?.snapColor ?? "#06b6d4";
    if (properties._drawDraft) return styles?.draftColor ?? styles?.activeColor ?? "#d97706";
    if (properties._drawActive) return styles?.activeColor ?? "#d97706";
    if (properties._drawHovered) return styles?.hoverColor ?? styles?.normalColor ?? "#1677ff";
    return styles?.normalColor ?? "#1677ff";
  }
  featureFill(properties) {
    const styles = this.config.styles;
    if (properties._drawDraft) return styles?.draftFill ?? styles?.activeFill ?? "#f59e0b55";
    if (properties._drawActive) return styles?.activeFill ?? "#f59e0b55";
    if (properties._drawHovered) return styles?.hoverFill ?? styles?.normalFill ?? "#1677ff44";
    return styles?.normalFill ?? "#1677ff44";
  }
  scheduleRender() {
    if (this.destroyed) return;
    if (!this.layersReady) {
      this.renderDirty = true;
      return;
    }
    if (!this.map.getLayer(this.layerId("polygon"))) return;
    this.renderDirty = true;
    if (this.renderPromise) return;
    this.renderPromise = this.flushRender().catch((error) => {
      if (!this.destroyed) this.onError(error instanceof Error ? error : new Error(String(error)));
    }).finally(() => {
      this.renderPromise = void 0;
      if (this.renderDirty && !this.destroyed) this.scheduleRender();
    });
  }
  async flushRender() {
    while (this.renderDirty && !this.destroyed) {
      this.renderDirty = false;
      const model = this.renderModel();
      const entries = [
        ["polygon", model.polygons],
        ["line", model.lines],
        ["point", model.points],
        ["handles", model.handles],
        ["measurements", model.measurements]
      ];
      for (const [suffix, data] of entries) {
        if (this.destroyed) return;
        const previous = this.renderedData.get(suffix);
        if (previous && this.map.getLayer(this.layerId(suffix)) && sameCollection(previous, data)) continue;
        if (suffix === "measurements") {
          await this.map.updateLayer(this.layerId(suffix), {
            data,
            visible: this.config.visible ?? true,
            haloColor: this.config.styles?.measurementHaloColor ?? "#ffffff"
          });
        } else await this.map.updateLayer(this.layerId(suffix), { data, visible: this.config.visible ?? true });
        this.renderedData.set(suffix, data);
      }
    }
  }
  renderModel() {
    const state = this.readState();
    const polygons = [];
    const lines = [];
    const points = [];
    for (const feature of state.features) {
      const active = feature.id !== void 0 && state.selected.has(feature.id);
      const hovered = feature.id === state.hoveredId;
      let cached = this.featureRenderCache.get(feature);
      if (!cached || cached.active !== active || cached.hovered !== hovered) {
        const properties = {
          ...feature.properties,
          _drawActive: active,
          _drawHovered: hovered
        };
        delete properties.center;
        delete properties.radius;
        cached = { active, hovered, rendered: { ...feature, properties } };
        this.featureRenderCache.set(feature, cached);
      }
      const rendered = cached.rendered;
      if (feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon") polygons.push(rendered);
      else if (feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString") lines.push(rendered);
      else points.push(rendered);
    }
    const draft = this.draftFeature(state.draft, state.circleSteps);
    if (draft) {
      if (draft.geometry.type === "Polygon") polygons.push(draft);
      else if (draft.geometry.type === "LineString") lines.push(draft);
      else points.push(draft);
    }
    if (state.box) {
      const start = this.map.unproject(state.box.startPixel);
      const end = this.map.unproject(state.box.currentPixel);
      if (start && end) {
        const rectangle = createFeature("rectangle", [start, end], { _drawDraft: true, _drawGuide: true });
        rectangle.id = "draw-box-select";
        polygons.push(rectangle);
      }
    }
    const selected = state.primary;
    const handles = [];
    if (state.snapGuide && this.config.snapping && this.config.snapping.showGuides) {
      handles.push({
        type: "Feature",
        id: "draw-snap-guide",
        geometry: { type: "Point", coordinates: state.snapGuide },
        properties: { _drawHandle: "snap" }
      });
      if (state.draft?.coordinates.length) {
        lines.push({
          type: "Feature",
          id: "draw-snap-guide-line",
          geometry: {
            type: "LineString",
            coordinates: [state.draft.coordinates[state.draft.coordinates.length - 1], state.snapGuide]
          },
          properties: { _drawDraft: true, _drawGuide: true }
        });
      }
    }
    if (selected && state.mode === "edit") {
      for (const handle of getHandles(selected, true)) {
        handles.push({
          type: "Feature",
          id: `${String(handle.featureId)}-${handle.kind}-${handle.coordPath?.join("-") ?? handle.index}`,
          geometry: { type: "Point", coordinates: handle.coordinates },
          properties: { _drawHandle: handle.kind }
        });
      }
    }
    return {
      polygons: collection(polygons),
      lines: collection(lines),
      points: collection(points),
      handles: collection(handles),
      measurements: this.measurementFeatures(state, draft)
    };
  }
  draftFeature(draft, circleSteps) {
    if (!draft) return void 0;
    const coordinates = getDraftCoordinates(draft);
    if (!coordinates.length) return void 0;
    let feature;
    if (coordinates.length === 1) {
      feature = { type: "Feature", geometry: { type: "Point", coordinates: coordinates[0] }, properties: {} };
    } else if (draft.mode === "polygon" && coordinates.length === 2) {
      feature = { type: "Feature", geometry: { type: "LineString", coordinates }, properties: {} };
    } else if (draft.mode === "line" && coordinates.length < 2) return void 0;
    else {
      feature = createFeature(draft.mode, coordinates);
      if (draft.mode === "circle") {
        feature.geometry = {
          type: "Polygon",
          coordinates: createCircle(coordinates[0], coordinates[1], circleSteps)
        };
      }
    }
    feature.properties = { ...feature.properties, _drawActive: true, _drawDraft: true };
    delete feature.properties.center;
    delete feature.properties.radius;
    return feature;
  }
  measurementFeatures(state, draft) {
    const { distance: options, area } = this.config.measure ?? {};
    const features = [];
    if (!options && !area) return collection(features);
    const append = (feature, measureState) => {
      const line = feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString";
      const polygon = feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon";
      if (line && options) {
        if (options.showWhen && !options.showWhen.includes(measureState)) return;
        const format = options.format ?? formatDistance;
        let total = 0;
        for (const coordinates of geometryPaths(feature)) {
          const distances = lineDistance(coordinates);
          total += distances.total;
          if (options.showSegment ?? true) {
            distances.segments.forEach((distance2, index) => {
              features.push({
                type: "Feature",
                geometry: {
                  type: "Point",
                  coordinates: midpoint(coordinates[index], coordinates[index + 1])
                },
                properties: { text: format(distance2) }
              });
            });
          }
        }
        if (options.showTotal ?? false) {
          features.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: featureAnchor(feature) },
            properties: { text: `Total: ${format(total)}` }
          });
        }
      } else if (polygon && area) {
        if (area.showWhen && !area.showWhen.includes(measureState)) return;
        const format = area.format ?? formatArea;
        const squareMeters = feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates.reduce((sum, coordinates) => sum + polygonArea(coordinates), 0) : feature.geometry.type === "Polygon" ? polygonArea(feature.geometry.coordinates) : 0;
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: featureAnchor(feature) },
          properties: { text: format(squareMeters) }
        });
      }
    };
    for (const feature of state.features) {
      append(feature, feature.id !== void 0 && state.selected.has(feature.id) ? "selected" : "unselected");
    }
    if (draft) append(draft, "draft");
    return collection(features);
  }
};

// src/component/draw/draw.ts
var ACTIVE_DRAW = /* @__PURE__ */ new WeakMap();
var Draw = class extends BaseComponent {
  constructor(map, overlay, config) {
    super(config);
    this.map = map;
    this.destroyed = false;
    const active = ACTIVE_DRAW.get(map);
    if (active && !active.destroyed) throw new Error("[l7] Only one Draw per map");
    const readConfig = () => this.config;
    this.editor = new DrawEditor(readConfig, {
      isDestroyed: () => this.destroyed,
      cancelGesture: () => this.interaction.cancel(),
      clearDraftGesture: () => this.interaction.clearDraftGesture(),
      clearHover: () => this.interaction.clearHover(),
      clearSnapFeedback: () => this.interaction.clearSnapFeedback(),
      updateCursor: () => this.interaction.updateCursor(),
      updateInput: () => this.interaction.updateInput(),
      updateToolbar: () => this.controls.updateToolbar(),
      render: () => this.requestRender()
    });
    ACTIVE_DRAW.set(map, this);
    const editor = this.editor;
    this.interaction = new DrawInteraction(
      map,
      editor,
      readConfig,
      () => this.destroyed,
      () => this.requestRender(),
      (pixel) => this.controls.updateHelper(pixel),
      () => this.deleteSelected()
    );
    this.renderer = new DrawRenderer(map, readConfig, () => {
      const draft = editor.currentDraft;
      return {
        features: editor.features,
        selected: editor.selection,
        primary: editor.primaryFeature,
        mode: editor.getMode(),
        draft,
        circleSteps: draft?.mode === "circle" ? editor.modeOptions("circle").steps : void 0,
        ...this.interaction.preview
      };
    }, (error) => editor.reportError(error));
    this.controls = new DrawControls(this.host, overlay, map.getContainer(), readConfig, () => ({
      mode: editor.getMode(),
      hasSelection: editor.selection.size > 0,
      hasFeatures: editor.features.length > 0,
      draftCount: editor.currentDraft?.coordinates.length ?? 0,
      canMutate: editor.canMutateFromUI,
      canUndo: editor.canUndo(),
      canRedo: editor.canRedo()
    }), (mode) => editor.minPoints(mode), (control, event) => this.runControl(control, event));
    this.interaction.attachEvents();
    this.interaction.updateCursor();
    this.interaction.updateInput();
  }
  async initialize() {
    await this.renderer.initialize();
    this.requestRender();
    this.readyTimer = setTimeout(() => this.editor.emit("ready"), 0);
  }
  refresh() {
  }
  getMode() {
    return this.editor.getMode();
  }
  getModeState() {
    return this.editor.getModeState();
  }
  setMode(mode, options = {}) {
    this.editor.setMode(mode, options);
  }
  finishDrawing() {
    return this.editor.finishDrawing();
  }
  abortDrawing() {
    this.editor.abortDrawing();
  }
  removeLastPoint() {
    this.editor.removeLastPoint();
  }
  appendCoordinates(coordinates) {
    this.editor.appendCoordinates(coordinates);
  }
  add(input) {
    return this.editor.add(input);
  }
  get(id) {
    return this.editor.get(id);
  }
  getAll({ bbox = false } = {}) {
    return this.editor.getAll(bbox);
  }
  set(data) {
    this.editor.set(data);
  }
  delete(ids) {
    this.editor.delete(ids);
  }
  deleteAll() {
    this.editor.deleteAll();
  }
  deleteSelected() {
    this.delete(this.getSelectedIds());
  }
  setFeatureProperty(id, property, value) {
    this.editor.setFeatureProperty(id, property, value);
  }
  canUndo() {
    return this.editor.canUndo();
  }
  canRedo() {
    return this.editor.canRedo();
  }
  undo() {
    return this.editor.undo();
  }
  redo() {
    return this.editor.redo();
  }
  selectFeature(id) {
    this.editor.selectFeature(id);
  }
  selectFeatures(ids) {
    this.editor.selectFeatures(ids);
  }
  clearSelection() {
    this.editor.clearSelection();
  }
  getPrimary() {
    return this.editor.getPrimary();
  }
  getSelectedIds() {
    return this.editor.getSelectedIds();
  }
  getSelectedFeatures() {
    return this.editor.getSelectedFeatures();
  }
  on(event, handler) {
    this.editor.on(event, handler);
  }
  off(event, handler) {
    this.editor.off(event, handler);
  }
  setHint(content) {
    this.controls.setHint(content, this.interaction.helperPixel);
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.interaction.detach();
    this.controls.detach();
    this.renderer.destroy();
    this.editor.emit("destroy");
    this.editor.clearListeners();
    this.interaction.restoreContainer();
    this.controls.removeHelper();
    if (ACTIVE_DRAW.get(this.map) === this) ACTIVE_DRAW.delete(this.map);
    super.destroy();
  }
  update(patch) {
    super.update(patch);
    if (patch.mode !== void 0 && patch.mode !== this.getMode()) this.setMode(patch.mode);
  }
  onUpdate(previous) {
    this.renderer.invalidateConfig();
    if (!this.config.snapping && previous.snapping) this.interaction.clearSnapFeedback();
    if (this.config.visible === false && previous.visible !== false) {
      this.interaction.cancel();
      this.interaction.clearHover();
      this.editor.abortDrawing();
    }
    this.editor.updateHistoryOptions(previous.history);
    if (this.config.data !== previous.data && this.config.data) this.set(this.config.data);
    if (this.config.buttons !== previous.buttons) this.controls.createButtons();
    this.controls.place();
    this.interaction.updateCursor();
    this.interaction.updateInput();
    this.controls.updateToolbar();
    this.requestRender();
  }
  requestRender() {
    if (this.destroyed) return;
    this.controls.updateHelper(this.interaction.helperPixel);
    this.renderer.scheduleRender();
  }
  runControl(control, event) {
    if (this.config.visible === false || this.getMode() === "static") return;
    if (typeof control !== "string") {
      control.onClick({ map: this.map, event });
      return;
    }
    if (control === "undo") this.undo();
    else if (control === "redo") this.redo();
    else if (control === "delete") this.deleteSelected();
    else if (control === "clear") this.deleteAll();
    else this.setMode(control);
    this.interaction.focusContainer();
  }
};

// src/component/marker.ts
var DRAG_THRESHOLD = 3;
var Marker = class extends BaseComponent {
  constructor(map, overlay, config) {
    super(config);
    this.map = map;
    this.overlay = overlay;
    this.events = new AbortController();
    this.suppressClick = false;
    this.onClick = (event) => {
      if (this.suppressClick && event.detail !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        this.config.onClick?.({ coordinates: [...this.config.coordinates], originalEvent: event });
      }
    };
    this.onKeyDown = (event) => {
      if (event.target !== this.host || this.config.element || !this.config.onClick) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (!event.repeat) this.host.click();
    };
    this.onDown = (event) => {
      if (!event.isPrimary || event.button !== 0 || this.drag) return;
      this.suppressClick = false;
      if (!this.config.draggable || this.host.hidden) return;
      const point = this.map.project(this.config.coordinates);
      if (!point) return;
      const start = this.pointerPixel(event);
      const target = event.target instanceof Element ? event.target : this.host;
      target.setPointerCapture(event.pointerId);
      this.drag = {
        id: event.pointerId,
        target,
        start,
        coordinates: [...this.config.coordinates],
        grab: [start[0] - point[0], start[1] - point[1]]
      };
    };
    this.onMove = (event) => {
      const drag = this.drag;
      if (!drag || drag.id !== event.pointerId) return;
      const [x, y] = this.pointerPixel(event);
      if (!drag.resume) {
        if (Math.hypot(x - drag.start[0], y - drag.start[1]) < DRAG_THRESHOLD) return;
        drag.resume = this.map.suspendGestures();
        this.suppressClick = true;
        this.host.setAttribute("data-dragging", "");
        this.config.onDragStart?.({ coordinates: [...drag.coordinates], originalEvent: event });
        if (this.drag !== drag) return;
      }
      const point = this.map.unproject([x - drag.grab[0], y - drag.grab[1]]);
      const [previousX, previousY] = this.config.coordinates;
      if (!point || point[0] === previousX && point[1] === previousY) return;
      this.update({ coordinates: point });
      this.config.onDrag?.({ coordinates: [...point], originalEvent: event });
    };
    this.host.className = "l7-marker";
    overlay.append(this.host);
    this.setElement();
    this.configure();
    this.refresh();
    const { signal } = this.events;
    this.host.addEventListener("click", this.onClick, { signal, capture: true });
    this.host.addEventListener("keydown", this.onKeyDown, { signal });
    this.host.addEventListener("pointerdown", this.onDown, { signal });
    this.host.addEventListener("pointermove", this.onMove, { signal });
    this.host.addEventListener("pointerup", (event) => this.finish(event, false), { signal });
    for (const type of ["pointercancel", "lostpointercapture"]) {
      this.host.addEventListener(type, (event) => this.finish(event, true), { signal });
    }
    this.host.addEventListener("dragstart", (event) => {
      if (this.drag) event.preventDefault();
    }, { signal });
  }
  onUpdate(previous) {
    const { draggable, visible, element, icon, color, size } = this.config;
    if (!draggable || visible === false || previous.element !== element) {
      this.releaseDrag();
    }
    if (element !== previous.element || !element && (icon !== previous.icon || color !== previous.color || size !== previous.size)) {
      this.setElement();
    }
    this.configure();
    this.refresh();
  }
  refresh() {
    const { coordinates, visible = true, offsetX = 0, offsetY = 0 } = this.config;
    const point = this.map.project(coordinates);
    this.host.hidden = !visible || !point;
    if (point) {
      this.host.style.left = `${point[0] + offsetX}px`;
      this.host.style.top = `${point[1] + offsetY}px`;
    }
  }
  destroy() {
    this.events.abort();
    this.releaseDrag();
    super.destroy();
  }
  setElement() {
    const { element, icon, color, size } = this.config;
    this.host.replaceChildren(element ?? createMarkerPin(icon, color, size));
  }
  configure() {
    const { anchor = "bottom", draggable, element, onClick } = this.config;
    this.host.dataset.anchor = anchor;
    this.host.toggleAttribute("data-draggable", !!draggable);
    this.host.toggleAttribute("data-clickable", !!onClick);
    if (!element && onClick) {
      this.host.tabIndex = 0;
      this.host.setAttribute("role", "button");
      this.host.setAttribute("aria-label", "Map marker");
    } else {
      this.host.removeAttribute("tabindex");
      this.host.removeAttribute("role");
      this.host.removeAttribute("aria-label");
    }
  }
  pointerPixel(event) {
    const rect = this.overlay.getBoundingClientRect();
    return [
      (event.clientX - rect.left) * this.overlay.clientWidth / rect.width,
      (event.clientY - rect.top) * this.overlay.clientHeight / rect.height
    ];
  }
  finish(event, cancelled) {
    if (this.drag?.id !== event.pointerId) return;
    const drag = this.releaseDrag();
    if (!drag?.resume) return;
    if (cancelled) this.update({ coordinates: drag.coordinates });
    this.config.onDragEnd?.({ coordinates: [...this.config.coordinates], originalEvent: event, cancelled });
  }
  releaseDrag() {
    const drag = this.drag;
    if (!drag) return;
    this.drag = void 0;
    this.host.removeAttribute("data-dragging");
    if (drag.target.hasPointerCapture(drag.id)) drag.target.releasePointerCapture(drag.id);
    drag.resume?.();
    return drag;
  }
};

// src/component/popup.ts
var Popup = class extends BaseComponent {
  constructor(map, overlay, config) {
    super(config);
    this.map = map;
    this.content = document.createElement("div");
    this.close = document.createElement("button");
    this.events = new AbortController();
    this.host.className = "l7-popup";
    this.content.className = "l7-popup-content";
    this.close.className = "l7-popup-close";
    this.close.type = "button";
    this.close.setAttribute("aria-label", "Close popup");
    this.close.textContent = "\xD7";
    this.close.addEventListener("click", () => this.update({ visible: false }), { signal: this.events.signal });
    this.host.append(this.content, this.close);
    overlay.append(this.host);
    this.setContent();
    this.place();
  }
  onUpdate(previous) {
    if (this.config.content !== previous.content) this.setContent();
    this.place();
  }
  refresh() {
    this.place();
  }
  place() {
    const { coordinates, visible = true, closeButton = true, offsetX = 0, offsetY = 0 } = this.config;
    const point = this.map.project(coordinates);
    this.host.hidden = !visible || !point;
    this.host.style.pointerEvents = this.config.interactive === false ? "none" : "";
    this.close.hidden = !closeButton;
    if (point) {
      this.host.style.left = `${point[0] + offsetX}px`;
      this.host.style.top = `${point[1] + offsetY}px`;
    }
  }
  destroy() {
    this.events.abort();
    super.destroy();
  }
  setContent() {
    this.content.replaceChildren(this.config.content);
  }
};

// src/component/scale.ts
var Scale = class extends BaseComponent {
  constructor(map, overlay, config) {
    super(config);
    this.map = map;
    this.label = document.createElement("span");
    this.host.className = "l7-scale";
    this.label.className = "l7-scale-label";
    this.host.append(this.label);
    overlay.append(this.host);
  }
  initialize() {
    this.refresh(this.map.getViewport());
  }
  onUpdate() {
    this.refresh(this.map.getViewport());
  }
  refresh(viewport) {
    const { visible = true, position = "bottom-left", offsetX = 0, offsetY = 0, maxWidth = 100, unit = "metric" } = this.config;
    const [side] = position.split("-");
    const vertical = side === "left" || side === "right";
    const [x, y] = POSITION[position];
    this.host.dataset.side = side;
    this.host.style.left = `${x}%`;
    this.host.style.top = `${y}%`;
    this.host.style.transform = `translate(${-x}%, ${-y}%) translate(${offsetX}px, ${offsetY}px)`;
    const scale = measureScale(viewport, maxWidth, unit, vertical);
    this.host.hidden = !visible || !scale;
    if (scale) {
      this.host.style.setProperty("--l7-scale-length", `${scale.length}px`);
      this.label.textContent = scale.label;
    }
  }
};

// src/source/tile-source.ts
var TileSource = class {
  constructor(options) {
    this.options = options;
    this.cache = /* @__PURE__ */ new Map();
    this.inflight = /* @__PURE__ */ new Map();
    this.visible = /* @__PURE__ */ new Set();
  }
  setVisible(ids) {
    this.visible = new Set(ids);
    if (this.options.cancelInvisibleRequests) {
      for (const [id, controller] of this.inflight) {
        if (this.visible.has(id)) continue;
        controller.abort();
        this.inflight.delete(id);
      }
    }
    this.evict();
  }
  has(id) {
    return this.cache.has(id);
  }
  get(id) {
    const value = this.cache.get(id);
    if (value === void 0) return void 0;
    this.cache.delete(id);
    this.cache.set(id, value);
    return value;
  }
  ensure(id, maxConcurrentRequests = this.options.maxConcurrentRequests ?? Infinity) {
    if (this.cache.has(id) || this.inflight.has(id)) return;
    if (this.inflight.size >= maxConcurrentRequests) return;
    const controller = new AbortController();
    this.inflight.set(id, controller);
    this.options.load(id, controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      this.cache.delete(id);
      this.cache.set(id, value);
      this.evict();
      if (this.options.maxConcurrentRequests === void 0) this.options.invalidate();
    }).catch((error) => {
      if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      this.options.onError?.(id, error);
    }).finally(() => {
      if (this.inflight.get(id) !== controller) return;
      this.inflight.delete(id);
      if (this.options.maxConcurrentRequests !== void 0) this.options.invalidate();
    });
  }
  clear() {
    for (const controller of this.inflight.values()) controller.abort();
    this.inflight.clear();
    this.cache.clear();
    this.visible.clear();
  }
  evict() {
    while (this.cache.size > this.options.maxCacheSize) {
      const oldest = [...this.cache.keys()].find((id) => !this.visible.has(id));
      if (!oldest) return;
      this.cache.delete(oldest);
    }
  }
};

// src/source/geojson.ts
import { FixedSizeList, Float64, Field, List, vectorFromArray, tableFromArrays } from "apache-arrow";
var XY = new FixedSizeList(2, new Field("xy", new Float64()));
var PATH = new List(new Field("coords", XY));
var XYZ = new FixedSizeList(3, new Field("xyz", new Float64()));
var PATH_3D = new List(new Field("coords", XYZ));
var PATHS_3D = new List(new Field("paths", PATH_3D));
var RINGS = new List(new Field("paths", PATH));
var POLYGON = new List(new Field("rings", RINGS));
function arrowTypeFor(type) {
  switch (type) {
    case "Point":
      return XY;
    case "LineString":
      return PATH;
    case "MultiLineString":
    case "Polygon":
      return RINGS;
    case "MultiPolygon":
      return POLYGON;
    default:
      assert(false, `Unsupported GeoJSON geometry: ${type}`);
  }
}
function tableFromGeoJSON(geojson) {
  assert(
    geojson?.type === "FeatureCollection" && Array.isArray(geojson.features),
    "Expected a GeoJSON FeatureCollection: { type: 'FeatureCollection', features }",
    TypeError
  );
  const features = geojson.features.flatMap((feature, index) => {
    const { geometry: geometry2 } = feature;
    assert(geometry2.coordinates !== null, `features[${index}].geometry.coordinates must not be null`, TypeError);
    return geometry2.type === "MultiPoint" ? geometry2.coordinates.map((coordinates2) => ({ ...feature, geometry: { type: "Point", coordinates: coordinates2 } })) : [feature];
  });
  if (features.length === 0) return { arrow: tableFromArrays({}), length: 0 };
  let type = features[0].geometry.type;
  for (const f of features) {
    const next = f.geometry.type;
    if (next === type || `Multi${next}` === type) continue;
    assert(next === `Multi${type}`, `Cannot mix ${type} and ${next} geometries in one FeatureCollection`);
    type = next;
  }
  const coordinates = features.map(({ geometry: geometry2 }) => geometry2.type === type ? geometry2.coordinates : [geometry2.coordinates]);
  let geometryType = arrowTypeFor(type);
  if (type === "Point" && coordinates.some((position) => position.length === 3)) {
    geometryType = XYZ;
    for (const [index, [x, y, z = 0]] of coordinates.entries()) {
      coordinates[index] = [x, y, z];
    }
  } else if (type === "LineString" || type === "MultiLineString") {
    const paths = type === "LineString" ? coordinates.map((path) => [path]) : coordinates;
    if (paths.some((feature) => feature.some((path) => path.some((position) => position.length === 3)))) {
      geometryType = type === "LineString" ? PATH_3D : PATHS_3D;
      for (const [index, feature] of paths.entries()) {
        const normalized = feature.map((path) => path.map(([x, y, z = 0]) => [x, y, z]));
        coordinates[index] = type === "LineString" ? normalized[0] : normalized;
      }
    }
  }
  const geometry = vectorFromArray(coordinates, geometryType);
  const arrow = tableFromArrays({
    // The runtime accepts Vector columns even though the type signature does not cover them (tableFromArrays only declares arrays)
    geometry,
    properties: features.map((f) => f.properties ?? {})
  });
  const featureIds = features.some(({ id }) => id !== void 0) ? features.map(({ id }) => id) : void 0;
  return { arrow, geometryColumn: "geometry", length: arrow.numRows, ...featureIds && { featureIds } };
}
var geojsonLoader = async (input) => {
  let text;
  if (typeof input === "string") {
    const response = await fetch(input);
    assert(response.ok, `GeoJSON request failed: ${response.status}`);
    text = await response.text();
  } else {
    text = new TextDecoder().decode(input);
  }
  return tableFromGeoJSON(JSON.parse(text));
};

// src/source/resolve.ts
function isDataTable(data) {
  return typeof data === "object" && data !== null && "arrow" in data && "length" in data;
}
async function resolveData(data) {
  if (isDataTable(data)) return data;
  if (typeof data === "string" || data instanceof Uint8Array) return geojsonLoader(data);
  return tableFromGeoJSON(data);
}

// src/layer/utils/attributes.ts
function isConstantChannel(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "value" in value;
}
function isFieldChannel(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "field" in value;
}
function fieldPath(field) {
  const keys = field.split(".");
  assert(keys.every(Boolean), "channel.field must be a non-empty dot-separated path");
  return keys;
}
function fieldValue(properties, path) {
  let current = properties;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return void 0;
    if (key === "__proto__" || !Object.prototype.hasOwnProperty.call(current, key)) {
      return void 0;
    }
    current = current[key];
  }
  return current;
}
function fallbackValue(channel) {
  if ("fallback" in channel) return channel.fallback;
  if (channel.scale && "unknown" in channel.scale) return channel.scale.unknown;
  assert(false, `Cannot map field "${channel.field}"; set fallback or scale.unknown`);
}
function numericDomain(values, explicit) {
  if (explicit) {
    assert(
      explicit.length === 2 && explicit.every((value) => typeof value === "number" && Number.isFinite(value)),
      "Continuous scale domain must contain two finite numbers"
    );
    return [explicit[0], explicit[1]];
  }
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  assert(Number.isFinite(min), "Numeric scale requires at least one finite value");
  return [min, max];
}
function thresholdIndex(thresholds, value) {
  let low = 0;
  let high = thresholds.length;
  while (low < high) {
    const middle = low + high >>> 1;
    if (value >= thresholds[middle]) low = middle + 1;
    else high = middle;
  }
  return low;
}
function transform(value, type) {
  if (type === "log") return Math.log(value);
  if (type === "sqrt") return Math.sign(value) * Math.sqrt(Math.abs(value));
  return value;
}
function interpolate(a, b, t) {
  if (typeof a === "number" && typeof b === "number") {
    return a + (b - a) * t;
  }
  const colorLike = (typeof a === "string" && a.startsWith("#") || Array.isArray(a)) && (typeof b === "string" && b.startsWith("#") || Array.isArray(b));
  if (colorLike) {
    const ca = parseColor(a);
    const cb = parseColor(b);
    return ca.map(
      (value, index) => Math.max(0, Math.min(1, value + (cb[index] - value) * t))
    );
  }
  return t < 0.5 ? a : b;
}
function interpolateRange(range, t) {
  assert(range.length > 0, "scale.range must not be empty");
  if (range.length === 1) return range[0];
  const scaled = t * (range.length - 1);
  const index = Math.max(0, Math.min(range.length - 2, Math.floor(scaled)));
  return interpolate(range[index], range[index + 1], scaled - index);
}
function scaleValues(raw, channel) {
  const scale = channel.scale;
  if (!scale || scale.type == null || scale.type === "identity") {
    assert(!scale?.domain && !scale?.range, "Identity scales do not accept domain or range; set scale.type");
    return raw.map(
      (value) => value === null || value === void 0 ? fallbackValue(channel) : value
    );
  }
  const type = scale.type;
  const range = scale.range;
  assert(range?.length, `${type} scale requires a non-empty range`);
  if (type === "ordinal") {
    const domain = scale.domain ?? [...new Set(raw.filter((value) => value !== null && value !== void 0))];
    assert(
      domain.every(
        (value) => typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)
      ),
      "Ordinal scale domain must contain only strings, finite numbers, or booleans"
    );
    assert(new Set(domain).size === domain.length, "Ordinal scale domain must not contain duplicates");
    const indexes = new Map(domain.map((value, index) => [value, index]));
    return raw.map((value) => {
      const index = indexes.get(value);
      if (index === void 0) return fallbackValue(channel);
      return range[index % range.length];
    });
  }
  if (type === "threshold") {
    const thresholds = scale.domain;
    assert(
      thresholds?.every((value) => typeof value === "number" && Number.isFinite(value)),
      "Threshold scale domain must contain only finite numbers"
    );
    for (let index = 1; index < thresholds.length; index++) {
      assert(!(thresholds[index] <= thresholds[index - 1]), "Threshold scale domain must be strictly increasing");
    }
    assert(range.length === thresholds.length + 1, "Threshold scale range must have one more entry than its domain");
    return raw.map((value) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return fallbackValue(channel);
      return range[thresholdIndex(thresholds, value)];
    });
  }
  const [domainMin, domainMax] = numericDomain(raw, scale.domain);
  assert(type !== "log" || !(domainMin <= 0 || domainMax <= 0), "Log scale domain must be greater than 0");
  const min = transform(domainMin, type);
  const max = transform(domainMax, type);
  return raw.map((value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallbackValue(channel);
    if (type === "log" && value <= 0) return fallbackValue(channel);
    let t = max === min ? 0.5 : (transform(value, type) - min) / (max - min);
    if (scale.clamp) t = Math.max(0, Math.min(1, t));
    if (type === "quantize") {
      const index = Math.max(0, Math.min(range.length - 1, Math.floor(t * range.length)));
      return range[index];
    }
    return interpolateRange(range, t);
  });
}
function resolveValuesFrom(propertiesOf, length, value) {
  if (length === 0) return [];
  if (typeof value === "function") {
    return Array.from({ length }, (_, index) => {
      const properties = propertiesOf(index) ?? {};
      return value({ properties, index }, index);
    });
  }
  const constantChannel = isConstantChannel(value);
  const fieldChannel = isFieldChannel(value);
  assert(!(constantChannel && fieldChannel), "ChannelSpec cannot specify both value and field");
  if (constantChannel) return new Array(length).fill(value.value);
  if (fieldChannel) {
    const path = fieldPath(value.field);
    const raw = Array.from(
      { length },
      (_, index) => fieldValue(propertiesOf(index) ?? {}, path)
    );
    return scaleValues(raw, value);
  }
  return new Array(length).fill(value);
}
function resolveAccessor(data, value) {
  return resolveValuesFrom((index) => getProperties(data, index), data.length, value);
}
function resolveColors(data, value, opacity = 1) {
  return resolveColorsFrom((index) => getProperties(data, index), data.length, value, opacity);
}
function resolveColorsFrom(propertiesOf, length, value, opacity = 1) {
  const values = resolveValuesFrom(propertiesOf, length, value);
  const out = new Float32Array(length * 4);
  for (let index = 0; index < length; index++) {
    const [r, g, b, a] = parseColor(values[index]);
    out[index * 4] = r;
    out[index * 4 + 1] = g;
    out[index * 4 + 2] = b;
    out[index * 4 + 3] = a * opacity;
  }
  return out;
}
function resolveFloats(data, value) {
  return checkedFloat32(resolveAccessor(data, value));
}
function resolveFloatsFrom(propertiesOf, length, value) {
  return checkedFloat32(resolveValuesFrom(propertiesOf, length, value));
}
function checkedFloat32(values) {
  assert(values.every((value) => typeof value === "number" && Number.isFinite(value)), "Numeric channel must resolve to finite numbers");
  return Float32Array.from(values);
}

// src/layer/utils/shader.ts
import { lngLatToWorld, worldToLngLat } from "@math.gl/geospatial/web-mercator";
var PROJECT_GLSL = (
  /* glsl */
  `
uniform mat4 u_view_projection;
uniform float u_center_world_x;
uniform bool u_wrap_longitude;
uniform float u_units_per_meter;
uniform vec2 u_viewport;
uniform float u_dpr;
uniform float u_projection;
uniform float u_mercator_weight;
uniform mat4 u_mercator_matrix;
uniform float u_mercator_units_per_meter;
uniform bool u_mercator_relative;
uniform mat4 u_mercator_relative_matrix;
uniform vec4 u_mercator_origin;

vec3 globeNormal(vec2 pos) {
  vec2 angle = radians(pos);
  return vec3(cos(angle.y) * cos(angle.x), cos(angle.y) * sin(angle.x), sin(angle.y));
}

float mercatorLatitude(float latitude) {
  return asinh(tan(radians(clamp(latitude, -85.05112878, 85.05112878))));
}

vec3 mercatorPosition(vec2 pos, float elevation, float unitsPerMeter, float wrapAnchor) {
  float x = (pos.x / 360.0 + 0.5) * 512.0;
  float y = (0.5 + mercatorLatitude(pos.y) / 6.283185307179586) * 512.0;
#ifndef PROJECT_UNWRAPPED
  float anchorX = (wrapAnchor / 360.0 + 0.5) * 512.0;
  if (u_wrap_longitude) x -= floor((anchorX - u_center_world_x) / 512.0 + 0.5) * 512.0;
#endif
  return vec3(x, y, elevation * unitsPerMeter);
}

vec3 mercatorPosition(vec2 pos, float elevation, float unitsPerMeter) {
  return mercatorPosition(pos, elevation, unitsPerMeter, pos.x);
}

vec4 projectRelativeMercator(vec2 pos, vec3 offset) {
  float x = (pos.x - u_mercator_origin.x) * (512.0 / 360.0);
#ifndef PROJECT_UNWRAPPED
  if (u_wrap_longitude) x -= floor(x / 512.0 + 0.5) * 512.0;
#endif
  float latitude = clamp(pos.y, -85.05112878, 85.05112878);
  float delta = radians(latitude - u_mercator_origin.y);
  float sineDifference = 2.0 * sin(delta * 0.5) * cos(radians(u_mercator_origin.y) + delta * 0.5);
  float ratio = sineDifference / (u_mercator_origin.w - u_mercator_origin.z * sineDifference);
  float y = abs(ratio) < 0.01
    ? ratio * (1.0 + ratio * ratio / 3.0)
    : atanh(clamp(ratio, -0.99999994, 0.99999994));
  vec3 world = vec3(x, y * (512.0 / 6.283185307179586), 0.0) + offset * u_units_per_meter;
  return u_mercator_relative_matrix * vec4(world, 1.0);
}

vec3 worldPosition(vec2 pos, float elevation) {
  if (u_projection == 1.0) return vec3(pos, elevation * u_units_per_meter);
  if (u_projection == 2.0) return globeNormal(pos) * (1.0 + elevation * u_units_per_meter);
  return mercatorPosition(pos, elevation, u_units_per_meter);
}

vec4 mixProjection(vec4 globe, vec4 mercator) {
  vec3 ndc = mix(globe.xyz, mercator.xyz / max(mercator.w, 1e-6), u_mercator_weight);
  if (globe.z > 1.0) ndc.z = globe.z;
  float w = mix(1.0, max(mercator.w, 1e-6), u_mercator_weight);
  return vec4(ndc * w, w);
}

// A shared longitude keeps all vertices of a surface in the same world copy.
vec4 projectPosition(vec2 pos, float elevation, float wrapAnchor) {
  if (u_mercator_relative) return projectRelativeMercator(pos, vec3(0.0, 0.0, elevation));
  vec3 world = u_projection == 0.0 ? mercatorPosition(pos, elevation, u_units_per_meter, wrapAnchor) : worldPosition(pos, elevation);
  vec4 clip = u_view_projection * vec4(world, 1.0);
  if (u_mercator_weight == 0.0) return clip;
  return mixProjection(clip, u_mercator_matrix * vec4(mercatorPosition(pos, elevation, u_mercator_units_per_meter, wrapAnchor), 1.0));
}

vec4 projectPosition(vec2 pos, float elevation) {
  return projectPosition(pos, elevation, pos.x);
}

vec4 projectOffset(vec2 pos, vec3 offset) {
  if (u_mercator_relative) return projectRelativeMercator(pos, offset);
  vec3 world = worldPosition(pos, offset.z);
  vec2 xy = offset.xy * u_units_per_meter;
  if (u_projection == 2.0) {
    float lon = radians(pos.x);
    vec3 east = vec3(-sin(lon), cos(lon), 0.0);
    vec3 north = cross(globeNormal(pos), east);
    world += east * xy.x + north * xy.y;
  } else {
    world.xy += xy;
  }
  vec4 clip = u_view_projection * vec4(world, 1.0);
  if (u_mercator_weight == 0.0) return clip;
  vec3 mercator = mercatorPosition(pos, offset.z, u_mercator_units_per_meter);
  mercator.xy += offset.xy * u_mercator_units_per_meter;
  return mixProjection(clip, u_mercator_matrix * vec4(mercator, 1.0));
}

vec3 clipToScreen(vec4 clip) {
  vec2 ndc = clip.xy / clip.w;
  return vec3(
    (ndc.x + 1.0) * 0.5 * u_viewport.x,
    (1.0 - ndc.y) * 0.5 * u_viewport.y,
    u_projection == 2.0 ? clip.z / clip.w : 0.0
  );
}

vec3 projectToScreen(vec2 pos, float elevation, float wrapAnchor) {
  return clipToScreen(projectPosition(pos, elevation, wrapAnchor));
}

vec3 projectToScreen(vec2 pos, float elevation) {
  return projectToScreen(pos, elevation, pos.x);
}

vec3 projectToScreen(vec2 pos) {
  return projectToScreen(pos, 0.0);
}

// screen.xy holds canvas pixels with y downward; screen.z keeps the back-face clip depth of the globe.
vec4 screenToNdc(vec3 screen) {
  return vec4(
    screen.x / u_viewport.x * 2.0 - 1.0,
    1.0 - screen.y / u_viewport.y * 2.0,
    screen.z, 1.0
  );
}
`
);
function relativeMercatorUniforms(viewport) {
  const [longitude, latitude] = worldToLngLat(viewport.centerWorld).map(Math.fround);
  const [x, y] = lngLatToWorld([longitude, latitude]);
  const matrix = viewport.viewProjectionMatrix.slice();
  for (let row = 0; row < 4; row++) {
    matrix[12 + row] += matrix[row] * x + matrix[4 + row] * y;
  }
  const angle = latitude * Math.PI / 180;
  return {
    u_mercator_relative_matrix: matrix,
    u_mercator_origin: [longitude, latitude, Math.sin(angle), Math.cos(angle) ** 2]
  };
}
function projectionUniforms(viewport) {
  const vp = viewport;
  const globe = vp instanceof GlobeViewport ? vp : void 0;
  const mercator = globe?.mercator;
  const relative = vp instanceof WebMercatorViewport && vp.zoom + Math.log2(vp.dpr) >= 15;
  return {
    u_mercator_relative: relative,
    ...relative && relativeMercatorUniforms(vp),
    u_mercator_weight: globe?.mercatorWeight ?? 0,
    ...mercator && {
      u_mercator_matrix: mercator.viewProjectionMatrix,
      u_mercator_units_per_meter: mercator.unitsPerMeter
    },
    u_view_projection: vp.viewProjectionMatrix,
    u_center_world_x: (mercator ?? vp).centerWorld[0],
    u_wrap_longitude: (mercator ?? vp).wrapLongitude !== false,
    u_units_per_meter: vp.unitsPerMeter,
    u_viewport: [vp.width, vp.height],
    u_dpr: vp.dpr,
    u_projection: vp.projection === "globe" ? 2 : vp.projection === "cartesian" ? 1 : 0
  };
}

// src/layer/utils/geometry.ts
import { FixedSizeList as FixedSizeList2, List as List2 } from "apache-arrow";
function readPoint(p) {
  const v = p;
  if (!v) return null;
  return [v.get(0), v.get(1)];
}
function readLinePosition(p) {
  const row = p;
  if (!row) return null;
  const x = row.get(0);
  const y = row.get(1);
  const z = row.length > 2 ? row.get(2) : null;
  return typeof z === "number" ? [x, y, z] : [x, y];
}
function readPathRow(row, read) {
  const out = [];
  for (let j = 0; j < row.length; j++) {
    const point = read(row.get(j));
    if (point) out.push(point);
  }
  return out;
}
function readPathsRow(row, read) {
  const out = [];
  for (let r = 0; r < row.length; r++) {
    const sub = row.get(r);
    if (!sub) continue;
    out.push(readPathRow(sub, read));
  }
  return out;
}
function readPaths(data) {
  return readPathFeatures(data, readPoint);
}
function readLinePaths(data) {
  return readPathFeatures(data, readLinePosition);
}
function readPathFeatures(data, read) {
  if (data.length === 0) return [];
  const geometry = data.arrow.getChild(data.geometryColumn ?? "geometry");
  assert(geometry, "Layer data requires a geometry column");
  const childType = geometry.type.children[0].type;
  assert(childType instanceof FixedSizeList2 || childType instanceof List2, "Expected LineString or MultiLineString geometry");
  const out = [];
  for (let i = 0; i < data.length; i++) {
    const row = geometry.get(i);
    if (row) out.push(childType instanceof FixedSizeList2 ? [readPathRow(row, read)] : readPathsRow(row, read));
    else out.push([]);
  }
  return out;
}
function readPolygonsRow(row) {
  const out = [];
  for (let p = 0; p < row.length; p++) {
    const sub = row.get(p);
    if (!sub) continue;
    out.push(readPathsRow(sub, readPoint));
  }
  return out;
}
function readPolygons(data) {
  if (data.length === 0) return [];
  const geometry = data.arrow.getChild(data.geometryColumn ?? "geometry");
  assert(geometry, "Layer data requires a geometry column");
  const childType = geometry.type.children[0].type;
  assert(childType instanceof List2, "Expected Polygon or MultiPolygon geometry");
  const isPolygon = childType.children[0].type instanceof FixedSizeList2;
  const out = [];
  for (let i = 0; i < data.length; i++) {
    const row = geometry.get(i);
    if (row) out.push(isPolygon ? [readPathsRow(row, readPoint)] : readPolygonsRow(row));
    else out.push([]);
  }
  return out;
}
function extractPositions(data) {
  if (data.length === 0) return new Float32Array(0);
  const geometry = data.arrow.getChild(data.geometryColumn ?? "geometry");
  assert(
    geometry?.type instanceof FixedSizeList2 && (geometry.type.listSize === 2 || geometry.type.listSize === 3),
    "Expected Point geometry"
  );
  const out = new Float32Array(data.length * 2);
  const { listSize } = geometry.type;
  const coords = geometry.getChildAt(0);
  for (let index = 0; index < data.length; index++) {
    out[index * 2] = coords.get(index * listSize);
    out[index * 2 + 1] = coords.get(index * listSize + 1);
  }
  return out;
}
function extractPointElevations(data) {
  const geometry = data.arrow.getChild(data.geometryColumn ?? "geometry");
  if (!(geometry?.type instanceof FixedSizeList2) || geometry.type.listSize !== 3) return void 0;
  const coords = geometry.getChildAt(0);
  return Float32Array.from({ length: data.length }, (_, index) => coords.get(index * 3 + 2) ?? 0);
}

// src/layer/utils/bounds.ts
function extendBounds(bounds, coordinates) {
  for (let i = 0; i < coordinates.length; i++) {
    const item = coordinates[i];
    if (item.length === 0) continue;
    if (typeof item[0] === "number") {
      const x = item[0];
      const y = item[1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < bounds[0]) bounds[0] = x;
      if (y < bounds[1]) bounds[1] = y;
      if (x > bounds[2]) bounds[2] = x;
      if (y > bounds[3]) bounds[3] = y;
    } else {
      extendBounds(bounds, item);
    }
  }
}
function coordinateBounds(coordinates) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  extendBounds(bounds, coordinates);
  return bounds[0] <= bounds[2] ? bounds : null;
}

// src/layer/utils/geodesic.ts
import { GeodesicPath } from "@math.gl/geospatial/geodesics";
var STEP_METERS = 222e3;
var DECK_EARTH_RADIUS = 6370972;
var DECK_ARC_VERTICES = 50;
var RADIANS_PER_DEGREE = Math.PI / 180;
function densifyArc(a, b, minSteps = 4) {
  const path = new GeodesicPath(a, b);
  if (path.length < 7 && minSteps === 4) return [a, b];
  const steps = Math.min(64, Math.max(4, Math.round(path.length / STEP_METERS)));
  const count = minSteps === 4 ? steps : Math.max(minSteps, steps + steps % 2);
  return Array.from({ length: count + 1 }, (_, index) => {
    const point = path.sample(index / count);
    return [point[0], point[1]];
  });
}
function densifyPath(path) {
  if (path.length < 2) return path;
  const out = [];
  for (let index = 0; index < path.length - 1; index++) {
    const segment = densifyArc(path[index], path[index + 1]);
    out.push(...segment.slice(0, -1));
  }
  out.push(path[path.length - 1]);
  return out;
}
function elevateArcPath(path, height) {
  const positions = [];
  for (let index = 1; index < path.length; index++) {
    const [x0, y0, z0 = 0] = path[index - 1];
    const [x1, y1, z1 = 0] = path[index];
    const segment = densifyArc([x0, y0], [x1, y1], 16);
    const steps = segment.length - 1;
    for (let step = 0; step < steps; step++) {
      const progress = step / steps;
      const [longitude, latitude] = segment[step];
      const elevation = z0 + (z1 - z0) * progress + 4 * height * progress * (1 - progress);
      positions.push([longitude, latitude, elevation]);
    }
  }
  if (path.length) positions.push(path[path.length - 1]);
  return positions;
}
function scaleArcPath(path, scale) {
  const positions = [];
  for (let index = 1; index < path.length; index++) {
    const [x0, y0, z0 = 0] = path[index - 1];
    const [x1, y1, z1 = 0] = path[index];
    const haversine = Math.sin((y1 - y0) * RADIANS_PER_DEGREE / 2) ** 2 + Math.cos(y0 * RADIANS_PER_DEGREE) * Math.cos(y1 * RADIANS_PER_DEGREE) * Math.sin((x1 - x0) * RADIANS_PER_DEGREE / 2) ** 2;
    const angle = 2 * Math.asin(Math.sqrt(Math.min(1, haversine)));
    const a = globePosition([x0, y0]);
    const b = globePosition([x1, y1]);
    const height = DECK_EARTH_RADIUS * angle * Math.max(0, scale);
    const delta = z1 - z0;
    positions.push(path[index - 1]);
    for (let step = 1; step < DECK_ARC_VERTICES - 1; step++) {
      const fraction = step / (DECK_ARC_VERTICES - 1);
      const t = fraction * fraction * (3 - 2 * fraction);
      let longitude = x0 + (x1 - x0) * t;
      let latitude = y0 + (y1 - y0) * t;
      if (angle > 0 && Math.abs(Math.PI - angle) >= 1e-3) {
        const weightA = Math.sin((1 - t) * angle);
        const weightB = Math.sin(t * angle);
        const x = a[0] * weightA + b[0] * weightB;
        const y = a[1] * weightA + b[1] * weightB;
        const z = a[2] * weightA + b[2] * weightB;
        longitude = Math.atan2(y, x) / RADIANS_PER_DEGREE;
        latitude = Math.atan2(z, Math.hypot(x, y)) / RADIANS_PER_DEGREE;
      }
      const ratio = delta < 0 ? 1 - t : t;
      const elevation = height === 0 ? z0 + delta * t : Math.min(z0, z1) + Math.sqrt(ratio * (height ** 2 * (1 - ratio) + delta ** 2));
      positions.push([longitude, latitude, elevation]);
    }
  }
  if (path.length) positions.push(path[path.length - 1]);
  return positions;
}
function sampleGlobeSegment(a, b, write) {
  const dx = globeLongitudeDelta(b[0] - a[0]);
  const dy = b[1] - a[1];
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2));
  write(a, 0);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    write([a[0] + dx * t, a[1] + dy * t], t);
  }
}
function globeLongitudeDelta(delta) {
  return Math.abs(delta) > 180 && Math.abs(delta) < 360 ? delta - 360 * Math.sign(delta) : delta;
}

// src/layer/utils/polygon.ts
import { lngLatToWorld as lngLatToWorld3, MAX_LATITUDE as MAX_LATITUDE2 } from "@math.gl/geospatial/web-mercator";

// src/layer/polygon/triangulate.ts
import earcut from "earcut";
function triangulate(rings, project) {
  const flat = [];
  const points = [];
  const holeIndices = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    if (flat.length > 0) holeIndices.push(flat.length / 2);
    for (const point of ring) {
      const [x, y] = project ? project(point) : point;
      flat.push(x, y);
      points.push(point);
    }
  }
  if (flat.length === 0) return [];
  const indices = earcut(flat, holeIndices);
  const tris = [];
  for (let i = 0; i < indices.length; i += 3) {
    tris.push([points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]]);
  }
  return tris;
}

// src/layer/utils/mesh-pick.ts
import { lngLatToWorld as lngLatToWorld2 } from "@math.gl/geospatial/web-mercator";
function toClip(matrix, x, y, z) {
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
    matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]
  ];
}
function mercatorClip(viewport, position, elevation, east, north, wrapAnchor) {
  const [x, y] = lngLatToWorld2([position[0], Math.max(-85.05112878, Math.min(85.05112878, position[1]))]);
  const anchorX = wrapAnchor === void 0 ? x : (wrapAnchor / 360 + 0.5) * 512;
  const wraps = viewport.wrapLongitude === false ? 0 : Math.floor((anchorX - viewport.centerWorld[0]) / 512 + 0.5);
  const scale = viewport.unitsPerMeter;
  return toClip(viewport.viewProjectionMatrix, x - wraps * 512 + east * scale, y + north * scale, elevation * scale);
}
function meshVertexClip(viewport, position, elevation, east = 0, north = 0, wrapAnchor) {
  if (!(viewport instanceof GlobeViewport)) {
    if (viewport.projection === "cartesian") {
      const units = viewport.unitsPerMeter;
      return toClip(
        viewport.viewProjectionMatrix,
        position[0] + east * units,
        position[1] + north * units,
        elevation * units
      );
    }
    return mercatorClip(viewport, position, elevation, east, north, wrapAnchor);
  }
  const [x, y, z] = globePosition(position);
  const longitude = position[0] * Math.PI / 180;
  const sin = Math.sin(longitude);
  const cos = Math.cos(longitude);
  const scale = viewport.unitsPerMeter;
  const radius = 1 + elevation * scale;
  const globe = toClip(
    viewport.viewProjectionMatrix,
    x * radius - (sin * east + z * cos * north) * scale,
    y * radius + (cos * east - z * sin * north) * scale,
    z * radius + (x * cos + y * sin) * north * scale
  );
  const { mercator, mercatorWeight: weight } = viewport;
  if (!mercator || weight === 0) return globe;
  const [mx, my, mz, mw] = mercatorClip(mercator, position, elevation, east, north, wrapAnchor);
  const mwClamped = Math.max(1e-6, mw);
  const w = 1 + (mwClamped - 1) * weight;
  const depth = globe[2] > 1 ? globe[2] : globe[2] + (mz / mwClamped - globe[2]) * weight;
  return [
    (globe[0] + (mx / mwClamped - globe[0]) * weight) * w,
    (globe[1] + (my / mwClamped - globe[1]) * weight) * w,
    depth * w,
    w
  ];
}
function meshPickPoint(pixel, viewport) {
  return [2 * pixel[0] / viewport.width - 1, 1 - 2 * pixel[1] / viewport.height];
}
function meshTriangleDepth(vertices, offset, [x, y]) {
  const aw = vertices[offset + 3];
  const bw = vertices[offset + 7];
  const cw = vertices[offset + 11];
  const ax = vertices[offset] - x * aw;
  const ay = vertices[offset + 1] - y * aw;
  const bx = vertices[offset + 4] - x * bw;
  const by = vertices[offset + 5] - y * bw;
  const cx = vertices[offset + 8] - x * cw;
  const cy = vertices[offset + 9] - y * cw;
  const a = bx * cy - by * cx;
  const b = cx * ay - cy * ax;
  const c = ax * by - ay * bx;
  if ((a < 0 || b < 0 || c < 0) && (a > 0 || b > 0 || c > 0)) return Infinity;
  const w = a * aw + b * bw + c * cw;
  if (w * (a + b + c) <= 0) return Infinity;
  const depth = (a * vertices[offset + 2] + b * vertices[offset + 6] + c * vertices[offset + 10]) / w;
  return Math.abs(depth) <= 1 ? depth : Infinity;
}

// src/layer/utils/polygon.ts
function samePoint2(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}
function mercatorPoint([longitude, latitude]) {
  return lngLatToWorld3([longitude, Math.max(-MAX_LATITUDE2, Math.min(MAX_LATITUDE2, latitude))]);
}
var globePolygons = /* @__PURE__ */ new WeakMap();
var polygonAnchors = /* @__PURE__ */ new WeakMap();
function longitudeNear(longitude, reference) {
  return longitude + 360 * Math.round((reference - longitude) / 360);
}
function unwrapRing(ring, reference) {
  if (!ring.length) return ring;
  let previous = ring[0][0];
  let longitude = longitudeNear(previous, reference);
  return ring.map(([x, y]) => {
    longitude += globeLongitudeDelta(x - previous);
    previous = x;
    return [longitude, y];
  });
}
function longitudeMidpoint(ring) {
  let min = ring[0]?.[0] ?? 0;
  let max = min;
  for (const [x] of ring) {
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  return (min + max) / 2;
}
function polygonWrapAnchor(rings) {
  const cached = polygonAnchors.get(rings);
  if (cached !== void 0) return cached;
  const anchor = longitudeMidpoint(rings[0] ?? []);
  polygonAnchors.set(rings, anchor);
  return anchor;
}
function unwrapGlobePolygon(rings) {
  const cached = globePolygons.get(rings);
  if (cached) return cached;
  const anchor = rings[0]?.[0]?.[0] ?? 0;
  const outer = unwrapRing(rings[0] ?? [], anchor);
  const longitude = longitudeMidpoint(outer);
  const polygon = { rings: [outer, ...rings.slice(1).map((ring) => unwrapRing(ring, longitude))], longitude };
  globePolygons.set(rings, polygon);
  return polygon;
}
function subdivideGlobeTriangle(a, b, c, write) {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  if (Math.max(ab, bc, ca) <= 8) {
    write(a);
    write(b);
    write(c);
    return;
  }
  if (bc > ab && bc >= ca) return subdivideGlobeTriangle(b, c, a, write);
  if (ca > ab) return subdivideGlobeTriangle(c, a, b, write);
  const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  subdivideGlobeTriangle(a, middle, c, write);
  subdivideGlobeTriangle(middle, b, c, write);
}
function buildPolygonMesh(polygons, elevations, extruded, projection) {
  const positions = [];
  const featureIndexes = [];
  const shades = [];
  const globe = projection === "globe";
  const project = projection === void 0 ? mercatorPoint : void 0;
  for (let featureIndex = 0; featureIndex < polygons.length; featureIndex++) {
    const elevation = extruded ? Math.max(0, elevations[featureIndex] ?? 0) : 0;
    for (const polygon of polygons[featureIndex]) {
      const unwrapped = globe ? unwrapGlobePolygon(polygon) : void 0;
      const rings = unwrapped?.rings ?? polygon;
      const anchor = unwrapped?.longitude ?? polygonWrapAnchor(polygon);
      const write = (point, height, shade) => {
        positions.push(point[0], point[1], height, anchor);
        featureIndexes.push(featureIndex);
        shades.push(shade);
      };
      for (const triangle of triangulate(rings, project)) {
        if (globe) {
          subdivideGlobeTriangle(triangle[0], triangle[1], triangle[2], (point) => write(point, elevation, 1));
        } else {
          for (const point of triangle) write(point, elevation, 1);
        }
      }
      if (!extruded || elevation === 0) continue;
      for (const ring of rings) {
        if (ring.length < 2) continue;
        const edgeCount = samePoint2(ring[0], ring[ring.length - 1]) ? ring.length - 1 : ring.length;
        for (let index = 0; index < edgeCount; index++) {
          const a = ring[index];
          const b = ring[(index + 1) % edgeCount];
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const length = Math.hypot(dx, dy) || 1;
          const light = Math.max(0.48, Math.min(0.86, 0.66 + (dy * -0.4 - dx * 0.6) / length * 0.18));
          write(a, 0, light);
          write(b, 0, light);
          write(b, elevation, light);
          write(a, 0, light);
          write(b, elevation, light);
          write(a, elevation, light);
        }
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    featureIndexes: Uint32Array.from(featureIndexes),
    shades: Float32Array.from(shades)
  };
}
function containsProjectedRing(ring, pixel, viewport, wrapAnchor) {
  if (viewport.projection === "globe") return containsProjectedPolygon([ring], pixel, viewport);
  if (wrapAnchor !== void 0 && viewport instanceof WebMercatorViewport && viewport.wrapLongitude) {
    return containsRing(ring, meshPickPoint(pixel, viewport), (vertex) => {
      const [x, y, , w] = meshVertexClip(viewport, vertex, 0, 0, 0, wrapAnchor);
      return [x / w, y / w];
    });
  }
  return containsRing(ring, pixel, (point) => viewport.project(point));
}
function containsRing(ring, pixel, project) {
  if (ring.length < 3) return false;
  let inside = false;
  const last = ring[ring.length - 1];
  let [ax, ay] = project ? project(last) : last;
  for (const point of ring) {
    const [bx, by] = project ? project(point) : point;
    if (ay > pixel[1] !== by > pixel[1] && pixel[0] < ax + (bx - ax) * (pixel[1] - ay) / (by - ay)) {
      inside = !inside;
    }
    ax = bx;
    ay = by;
  }
  return inside;
}
function containsProjectedPolygon(rings, pixel, viewport) {
  if (viewport.projection === "globe") {
    const [longitude, latitude] = viewport.unproject(pixel);
    const polygon = unwrapGlobePolygon(rings);
    const x = longitudeNear(longitude, polygon.longitude);
    let inside2 = false;
    for (const ring of polygon.rings) {
      if (containsRing(ring, [x, latitude])) inside2 = !inside2;
    }
    return inside2;
  }
  let inside = false;
  const anchor = polygonWrapAnchor(rings);
  for (const ring of rings) {
    if (containsProjectedRing(ring, pixel, viewport, anchor)) inside = !inside;
  }
  return inside;
}

// src/layer/utils/aggregate.ts
var EARTH_WIDTH = 40075016686e-3;
var MAX_LATITUDE3 = 85.05112878;
function toMercatorMeters(lng, lat) {
  const latitude = Math.max(-MAX_LATITUDE3, Math.min(MAX_LATITUDE3, lat));
  const x = (lng + 180) / 360 * EARTH_WIDTH;
  const y = EARTH_WIDTH / (2 * Math.PI) * (Math.PI - Math.asinh(Math.tan(latitude * Math.PI / 180)));
  return [x, y];
}
function fromMercatorMeters(x, y) {
  const lng = x / EARTH_WIDTH * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / EARTH_WIDTH)) * 180 / Math.PI;
  return [lng, lat];
}
function aggregateCells(positions, weights, cellKey, keyRing) {
  const statsByKey = /* @__PURE__ */ new Map();
  for (let i = 0; i < positions.length; i += 2) {
    const [x, y] = toMercatorMeters(positions[i], positions[i + 1]);
    const key = cellKey(x, y);
    let stats = statsByKey.get(key);
    if (!stats) statsByKey.set(key, stats = { count: 0, weightSum: 0 });
    stats.count++;
    stats.weightSum += weights[i / 2];
  }
  const cells = [];
  for (const [key, stats] of statsByKey) {
    const ring = keyRing(key).map(([x, y]) => fromMercatorMeters(x, y));
    const centerLongitude = ring.reduce((sum, [longitude]) => sum + longitude, 0) / ring.length;
    cells.push({ ring, stats, centerLongitude });
  }
  return cells;
}
function buildCellVertices(cells, colors, globe = false) {
  const pos = [];
  const col = [];
  for (let f = 0; f < cells.length; f++) {
    const { ring, centerLongitude } = cells[f];
    const c = [colors[f * 4], colors[f * 4 + 1], colors[f * 4 + 2], colors[f * 4 + 3]];
    const write = (v) => {
      pos.push(v[0], v[1], centerLongitude);
      col.push(c[0], c[1], c[2], c[3]);
    };
    for (let i = 1; i < ring.length - 1; i++) {
      if (globe) subdivideGlobeTriangle(ring[0], ring[i], ring[i + 1], write);
      else {
        write(ring[0]);
        write(ring[i]);
        write(ring[i + 1]);
      }
    }
  }
  return {
    positions: Float32Array.from(pos),
    vertColors: Float32Array.from(col)
  };
}
function pickCell(cells, pixel, viewport) {
  if (viewport.projection === "globe") {
    const [longitude, latitude] = viewport.unproject(pixel);
    if (!Number.isFinite(longitude)) return null;
    for (let f = 0; f < cells.length; f++) {
      const { ring, centerLongitude } = cells[f];
      const x = longitude + 360 * Math.round((centerLongitude - longitude) / 360);
      if (containsRing(ring, [x, latitude])) return f;
    }
    return null;
  }
  for (let f = 0; f < cells.length; f++) {
    const { ring, centerLongitude } = cells[f];
    if (containsProjectedRing(ring, pixel, viewport, centerLongitude)) return f;
  }
  return null;
}

// src/layer/utils/glow.ts
function resolveGlow(data, style) {
  if (!style) return;
  const opacity = Math.max(0, Math.min(1, style.opacity ?? 0.5));
  if (!opacity) return;
  const radii = resolveFloats(data, style.radius).map((radius) => Number.isFinite(radius) ? Math.max(0, radius) : 0);
  if (!radii.some((radius) => radius > 0)) return;
  const color = style.color === void 0 ? [0, 0, 0, -1] : parseColor(style.color);
  if (color[3] === 0) return;
  return { radii, uniforms: { u_glow_color: color, u_glow_opacity: opacity } };
}
var GLOW_FRAGMENT_GLSL = `
uniform vec4 u_glow_color;
uniform float u_glow_opacity;

vec4 shadeGlow(vec4 source, float edge, float distance) {
  // Negative alpha selects the feature's own color.
  vec4 color = u_glow_color.a < 0.0 ? vec4(source.rgb, 1.0) : u_glow_color;
  color.a *= source.a * u_glow_opacity * (1.0 - smoothstep(edge, 1.0, distance));
  if (color.a <= 0.0) discard;
  return color;
}
`;

// src/layer/utils/point-sprite.ts
var SPRITE_VERTEX = `#version 300 es
in vec2 a_pos;
in float a_size;
in vec4 a_color;
out vec4 v_color;
#ifdef POINT_PULSE
uniform float u_pulse_scale;
uniform float u_pulse_opacity;
#endif
#ifdef POINT_GLOW
in float a_glow_radius;
out float v_core_radius;
#endif
#ifdef POINT_ELEVATION
in float a_elevation;
#endif
#ifdef POINT_STROKE
in float a_stroke_width;
in vec4 a_stroke_color;
out float v_inner_radius;
out vec4 v_stroke_color;
#ifdef POINT_GLOW
out float v_stroke_outer;
#endif
#endif
${PROJECT_GLSL}
void main(void) {
#ifdef POINT_ELEVATION
  gl_Position = screenToNdc(projectToScreen(a_pos, a_elevation));
#else
  gl_Position = screenToNdc(projectToScreen(a_pos));
#endif
  float core_diameter = a_size;
#ifdef POINT_PULSE
  core_diameter *= u_pulse_scale;
#endif
  float diameter = core_diameter;
#ifdef POINT_GLOW
  if (core_diameter > 0.0) diameter += 2.0 * a_glow_radius;
#endif
#ifdef POINT_STROKE
  // The stroke is centered on the boundary (half inside, half outside, like SVG/canvas); the sprite diameter grows by strokeWidth to fit the outer half
  diameter += a_stroke_width;
#endif
#ifdef POINT_GLOW
  v_core_radius = core_diameter / max(2.0 * diameter, 0.001);
#endif
  gl_PointSize = diameter * u_dpr;
  v_color = a_color;
#ifdef POINT_PULSE
  v_color.a *= u_pulse_opacity;
#endif
#ifdef POINT_STROKE
  v_inner_radius = max(0.0, (core_diameter - a_stroke_width) / max(2.0 * diameter, 0.001));
#ifdef POINT_GLOW
  v_stroke_outer = (core_diameter + a_stroke_width) / max(2.0 * diameter, 0.001);
#endif
  v_stroke_color = a_stroke_color;
#ifdef POINT_PULSE
  v_stroke_color.a *= u_pulse_opacity;
#endif
#endif
}
`;
var SPRITE_FRAGMENT = `#version 300 es
precision highp float;
in vec4 v_color;
#ifdef POINT_GLOW
in float v_core_radius;
${GLOW_FRAGMENT_GLSL}
#endif
#ifdef POINT_STROKE
in float v_inner_radius;
in vec4 v_stroke_color;
#ifdef POINT_GLOW
in float v_stroke_outer;
#endif
#endif
out vec4 fragColor;
void main(void) {
  vec2 offset = gl_PointCoord - 0.5;
#if defined(POINT_SQUARE)
  float radius = max(abs(offset.x), abs(offset.y));
#elif defined(POINT_DIAMOND)
  float radius = abs(offset.x) + abs(offset.y);
#else
  float radius = length(offset);
#endif
  if (radius > 0.5 || v_color.a < 0.0) discard;
#ifdef POINT_STROKE
  if (radius > v_inner_radius) {
#ifdef POINT_GLOW
    // The outer half of the stroke overlays the glow area, stroke wins; the glow continues further out
    if (radius > v_stroke_outer) {
      fragColor = shadeGlow(v_color, 2.0 * v_core_radius, 2.0 * radius);
      return;
    }
#endif
    fragColor = v_stroke_color;
    return;
  }
#endif
#ifdef POINT_GLOW
  if (v_core_radius < 0.5 && radius > v_core_radius) {
    fragColor = shadeGlow(v_color, 2.0 * v_core_radius, 2.0 * radius);
    return;
  }
#endif
  fragColor = v_color;
}
`;

// src/layer/utils/icon.ts
function buildIconFrames(names, mapping, atlasWidth, atlasHeight) {
  const uvRects = new Float32Array(names.length * 4);
  const layouts = new Float32Array(names.length * 3);
  names.forEach((name, index) => {
    const frame = mapping[name];
    assert(frame, `Icon missing from iconMapping: ${name}`);
    assert(!(frame.width <= 0 || frame.height <= 0), `iconMapping.${name} requires positive width and height`);
    uvRects.set([
      frame.x / atlasWidth,
      frame.y / atlasHeight,
      (frame.x + frame.width) / atlasWidth,
      (frame.y + frame.height) / atlasHeight
    ], index * 4);
    layouts.set([
      frame.width / frame.height,
      (frame.anchorX ?? frame.width / 2) / frame.width,
      (frame.anchorY ?? frame.height / 2) / frame.height
    ], index * 3);
  });
  return { uvRects, layouts };
}

// src/layer/utils/image.ts
function loadImage(url, signal) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      img.src = "";
      reject(new DOMException("Image load canceled", "AbortError"));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    img.crossOrigin = "anonymous";
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error(`[l7] Image load failed: ${url}`));
    };
    signal?.addEventListener("abort", abort, { once: true });
    img.src = url;
  });
}

// src/layer/utils/cog.ts
function targetSize(width, height, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
async function selectImage(tiff, base, targetWidth) {
  if (base.getWidth() === targetWidth) return base;
  const count = await tiff.getImageCount();
  let selected = base;
  for (let index = 1; index < count; index++) {
    const candidate = await tiff.getImage(index);
    if (Math.abs(candidate.getWidth() - targetWidth) < Math.abs(selected.getWidth() - targetWidth)) {
      selected = candidate;
    }
  }
  return selected;
}
async function openCog(url, maxSize, signal, blockSize = 64 * 1024) {
  const dependency = getLoaderRegistry().cog;
  assert(dependency, 'Import "@antv/l7/loaders/cog" before loading a COG URL');
  assert(Number.isSafeInteger(blockSize) && blockSize > 0, "COG blockSize must be a positive integer");
  const fromUrl = dependency.fromUrl;
  const options = { blockSize };
  const tiff = await fromUrl(url, options, signal);
  const base = await tiff.getImage();
  const [width, height] = targetSize(base.getWidth(), base.getHeight(), maxSize);
  const image = await selectImage(tiff, base, width);
  return { base, image, width, height, bounds: base.getBoundingBox() };
}
async function loadCogImage(url, maxSize, signal, blockSize) {
  const { image, width, height, bounds } = await openCog(url, maxSize, signal, blockSize);
  const rgb = await image.readRGB({
    width,
    height,
    interleave: true,
    resampleMethod: "bilinear",
    signal
  });
  const channels = Math.max(3, Math.floor(rgb.length / (width * height)));
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    pixels[index * 4] = rgb[index * channels];
    pixels[index * 4 + 1] = rgb[index * channels + 1];
    pixels[index * 4 + 2] = rgb[index * channels + 2];
    pixels[index * 4 + 3] = channels > 3 ? rgb[index * channels + 3] : 255;
  }
  return {
    bounds,
    width,
    height,
    pixels
  };
}
async function loadCogRaster(url, maxSize, samples, signal, blockSize) {
  const { base, image, width, height, bounds } = await openCog(url, maxSize, signal, blockSize);
  const bands = await image.readRasters({ samples, width, height, resampleMethod: "nearest", signal });
  return { bounds, width, height, bands, noData: image.getGDALNoData() ?? base.getGDALNoData() };
}
async function loadCogTerrain(url, maxSize, signal) {
  const { image, width, height, bounds } = await openCog(url, maxSize, signal);
  const raster = await image.readRasters({
    samples: [0],
    width,
    height,
    interleave: true,
    resampleMethod: "bilinear",
    signal
  });
  const noData = image.getGDALNoData();
  const elevations = Float32Array.from(
    raster,
    (value) => Number.isFinite(value) && value !== noData ? value : 0
  );
  return {
    bounds,
    width,
    height,
    elevations
  };
}

// src/layer/utils/raster.ts
function rasterValue(operation, left, right, noData) {
  if (!Number.isFinite(left) || left === noData) return null;
  if (operation === "band") return left;
  if (!Number.isFinite(right) || right === noData) return null;
  let value;
  switch (operation) {
    case "add":
      value = left + right;
      break;
    case "subtract":
      value = left - right;
      break;
    case "multiply":
      value = left * right;
      break;
    case "divide":
      value = left / right;
      break;
    case "normalizedDifference":
      value = (left - right) / (left + right);
      break;
  }
  return Number.isFinite(value) ? value : null;
}
function renderRaster(raster, analysis) {
  const { bounds, width, height, bands: [left, right], noData } = raster;
  const [min, max] = analysis.domain ?? (analysis.operation === "normalizedDifference" ? [-1, 1] : [0, 255]);
  assert(min < max, "Raster analysis domain must be strictly increasing");
  const ramp = analysis.colorRamp?.map(parseColor);
  assert(!ramp || ramp.length >= 2, "Raster analysis colorRamp needs at least two colors");
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const value = rasterValue(analysis.operation, left[i], right?.[i], noData);
    if (value === null) continue;
    const offset = i * 4;
    const normalized = Math.max(0, Math.min(1, (value - min) / (max - min)));
    if (ramp) {
      const t = normalized * (ramp.length - 1);
      const index = Math.min(Math.floor(t), ramp.length - 2);
      const frac = t - index;
      const start = ramp[index];
      const end = ramp[index + 1];
      for (let channel = 0; channel < 3; channel++) {
        pixels[offset + channel] = Math.round(255 * (start[channel] + (end[channel] - start[channel]) * frac));
      }
    } else {
      pixels.fill(Math.round(255 * normalized), offset, offset + 3);
    }
    pixels[offset + 3] = 255;
  }
  return { bounds, width, height, pixels };
}

// src/layer/utils/column.ts
function buildColumnVertices() {
  const faces = [
    { shade: 1, vertices: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { shade: 0.82, vertices: [[-1, -1, 0], [1, -1, 0], [1, -1, 1], [-1, -1, 0], [1, -1, 1], [-1, -1, 1]] },
    { shade: 0.7, vertices: [[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 0], [1, 1, 1], [1, -1, 1]] },
    { shade: 0.62, vertices: [[1, 1, 0], [-1, 1, 0], [-1, 1, 1], [1, 1, 0], [-1, 1, 1], [1, 1, 1]] },
    { shade: 0.74, vertices: [[-1, 1, 0], [-1, -1, 0], [-1, -1, 1], [-1, 1, 0], [-1, -1, 1], [-1, 1, 1]] }
  ];
  const corners = [];
  const shades = [];
  for (const face of faces) {
    for (const vertex of face.vertices) {
      corners.push(...vertex);
      shades.push(face.shade);
    }
  }
  return { corners: Float32Array.from(corners), shades: Float32Array.from(shades) };
}
function buildCylinderVertices() {
  const sides = 16;
  const corners = new Float32Array(sides * 9 * 3);
  const shades = new Float32Array(sides * 9);
  for (let side = 0; side < sides; side++) {
    const start = 2 * Math.PI * side / sides;
    const end = 2 * Math.PI * (side + 1) / sides;
    const x0 = Math.cos(start);
    const y0 = Math.sin(start);
    const x1 = Math.cos(end);
    const y1 = Math.sin(end);
    const startShade = 0.75 + 0.18 * Math.cos(start + Math.PI / 3);
    const endShade = 0.75 + 0.18 * Math.cos(end + Math.PI / 3);
    corners.set([
      0,
      0,
      1,
      x0,
      y0,
      1,
      x1,
      y1,
      1,
      x0,
      y0,
      0,
      x1,
      y1,
      0,
      x1,
      y1,
      1,
      x0,
      y0,
      0,
      x1,
      y1,
      1,
      x0,
      y0,
      1
    ], side * 27);
    shades.set([1, 1, 1, startShade, endShade, endShade, startShade, endShade, startShade], side * 9);
  }
  return { corners, shades };
}

// src/layer/utils/terrain.ts
function buildTerrainMesh(data) {
  const [west, south, east, north] = data.bounds;
  const positions = new Float32Array((data.width - 1) * (data.height - 1) * 6 * 3);
  const uvs = new Float32Array((data.width - 1) * (data.height - 1) * 6 * 2);
  let positionOffset = 0;
  let uvOffset = 0;
  const write = (x, y) => {
    const u = x / (data.width - 1);
    const v = y / (data.height - 1);
    positions[positionOffset++] = west + u * (east - west);
    positions[positionOffset++] = north - v * (north - south);
    positions[positionOffset++] = data.elevations[y * data.width + x];
    uvs[uvOffset++] = u;
    uvs[uvOffset++] = v;
  };
  for (let y = 0; y < data.height - 1; y++) {
    for (let x = 0; x < data.width - 1; x++) {
      write(x, y);
      write(x + 1, y);
      write(x + 1, y + 1);
      write(x, y);
      write(x + 1, y + 1);
      write(x, y + 1);
    }
  }
  return { positions, uvs };
}

// src/layer/utils/trips.ts
function toNumberArray(value) {
  const values = Array.isArray(value) ? value : value && typeof value === "object" && "length" in value && "get" in value ? Array.from(
    { length: value.length },
    (_, index) => value.get(index)
  ) : [];
  assert(values.every((item) => typeof item === "number" && Number.isFinite(item)), "trips.timestamps must contain only finite numbers");
  return values;
}

// src/layer/utils/mvt.ts
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
function decodeMvtTile(bytes, { z, x, y }, promoteId) {
  const tile = new VectorTile(new PbfReader(bytes));
  const layers = /* @__PURE__ */ new Map();
  for (const [name, layer] of Object.entries(tile.layers)) {
    const field = typeof promoteId === "string" ? promoteId : promoteId?.[name];
    let features;
    layers.set(name, () => features ?? (features = Array.from({ length: layer.length }, (_, index) => {
      const raw = layer.feature(index);
      const properties = raw.properties;
      let feature;
      return {
        properties,
        getFeature: () => {
          if (feature) return feature;
          const id = field === void 0 ? raw.id : properties[field];
          feature = {
            ...typeof id === "string" || typeof id === "number" ? { id: JSON.stringify(field === void 0 ? [name, z, x, y, id] : [name, id]) } : {},
            geometry: raw.toGeoJSON(x, y, z).geometry,
            properties: { ...properties, sourceLayer: name, ...raw.id === void 0 ? {} : { id: raw.id } }
          };
          return feature;
        }
      };
    })));
  }
  return layers;
}
function selectMvtFeatures(tile, names, filter) {
  const groups = { points: [], lines: [], polygons: [] };
  for (const name of names ?? tile.keys()) {
    for (const { getFeature, properties } of tile.get(name)?.() ?? []) {
      if (filter && !filter(properties, name)) continue;
      const feature = getFeature();
      switch (feature.geometry.type) {
        case "Point":
        case "MultiPoint":
          groups.points.push(feature);
          break;
        case "LineString":
        case "MultiLineString":
          groups.lines.push(feature);
          break;
        case "Polygon":
        case "MultiPolygon":
          groups.polygons.push(feature);
          break;
      }
    }
  }
  return groups;
}

// src/layer/utils/point-cloud.ts
var CHUNK_SIZE_METERS = 200;
function reorderChunk(source, indexes, keepIndexes) {
  const order = [
    ...indexes.filter((_, index) => index % 16 === 0),
    ...indexes.filter((_, index) => index % 4 === 0 && index % 16 !== 0),
    ...indexes.filter((_, index) => index % 4 !== 0)
  ];
  const positions = new Float32Array(order.length * 3);
  const colors = new Float32Array(order.length * 4);
  const center = [0, 0, 0];
  for (let target = 0; target < order.length; target++) {
    const sourceIndex = order[target];
    positions.set(source.positions.subarray(sourceIndex * 3, sourceIndex * 3 + 3), target * 3);
    colors.set(source.colors.subarray(sourceIndex * 4, sourceIndex * 4 + 4), target * 4);
    center[0] += source.positions[sourceIndex * 3];
    center[1] += source.positions[sourceIndex * 3 + 1];
    center[2] += source.positions[sourceIndex * 3 + 2];
  }
  if (order.length) {
    center[0] /= order.length;
    center[1] /= order.length;
    center[2] /= order.length;
  }
  return {
    positions,
    colors,
    center,
    counts: [Math.ceil(order.length / 16), Math.ceil(order.length / 4), order.length],
    ...keepIndexes && { indexes: Uint32Array.from(order) }
  };
}
function buildPointCloudChunks(attributes, lod, keepIndexes = false) {
  if (!lod || attributes.pointCount === 0) {
    return [{
      positions: attributes.positions,
      colors: attributes.colors,
      center: [0, 0, 0],
      counts: [attributes.pointCount, attributes.pointCount, attributes.pointCount]
    }];
  }
  const groups = /* @__PURE__ */ new Map();
  for (let index = 0; index < attributes.pointCount; index++) {
    const x = attributes.positions[index * 3];
    const y = attributes.positions[index * 3 + 1];
    const key = `${Math.floor(x / CHUNK_SIZE_METERS)},${Math.floor(y / CHUNK_SIZE_METERS)}`;
    const indexes = groups.get(key);
    if (indexes) indexes.push(index);
    else groups.set(key, [index]);
  }
  return [...groups.values()].map((indexes) => reorderChunk(attributes, indexes, keepIndexes));
}
function selectPointCloudLod(counts, pixelsPerMeter, distanceRatio) {
  if (pixelsPerMeter < 0.03 || distanceRatio > 0.45) return counts[0];
  if (pixelsPerMeter < 0.1 || distanceRatio > 0.22) return counts[1];
  return counts[2];
}
function offsetLngLat(anchor, offset) {
  const latitude = anchor[1] + offset[1] / 111320;
  const longitude = anchor[0] + offset[0] / (111320 * Math.cos(anchor[1] * Math.PI / 180));
  return [longitude, latitude];
}
async function loadPointCloud(url, signal) {
  const dependencies = getLoaderRegistry().pointCloud;
  assert(dependencies, 'Import "@antv/l7/loaders/point-cloud" before loading a point cloud URL');
  const load = dependencies.load;
  const mesh = await load(url, [dependencies.PLYLoader, dependencies.LASLoader], {
    core: { worker: true, fetch: { signal } }
  });
  const positions = mesh.attributes.POSITION?.value;
  assert(positions, "Point cloud file is missing the POSITION attribute");
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    bounds[0] = Math.min(bounds[0], positions[index]);
    bounds[1] = Math.min(bounds[1], positions[index + 1]);
    bounds[2] = Math.min(bounds[2], positions[index + 2]);
    bounds[3] = Math.max(bounds[3], positions[index]);
    bounds[4] = Math.max(bounds[4], positions[index + 1]);
    bounds[5] = Math.max(bounds[5], positions[index + 2]);
  }
  const origin = [(bounds[0] + bounds[3]) / 2, (bounds[1] + bounds[4]) / 2, bounds[2]];
  const localPositions = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 3) {
    localPositions[index] = positions[index] - origin[0];
    localPositions[index + 1] = positions[index + 1] - origin[1];
    localPositions[index + 2] = positions[index + 2] - origin[2];
  }
  return {
    positions: localPositions,
    colors: mesh.attributes.COLOR_0?.value
  };
}
function buildPointCloudAttributes(data, color, opacity) {
  assert(data.positions.length % 3 === 0, "point-cloud.positions length must be a multiple of 3");
  const pointCount = data.positions.length / 3;
  const positions = data.positions instanceof Float32Array ? data.positions : Float32Array.from(data.positions);
  const colors = new Float32Array(pointCount * 4);
  const fallback = parseColor(color);
  if (!data.colors) {
    for (let index = 0; index < pointCount; index++) {
      colors.set([fallback[0], fallback[1], fallback[2], fallback[3] * opacity], index * 4);
    }
    return { positions, colors, pointCount };
  }
  const channels = data.colors.length / pointCount;
  assert(channels === 3 || channels === 4, "point-cloud.colors must contain RGB or RGBA values for each point");
  for (let index = 0; index < pointCount; index++) {
    const source = index * channels;
    const target = index * 4;
    colors[target] = data.colors[source] / 255;
    colors[target + 1] = data.colors[source + 1] / 255;
    colors[target + 2] = data.colors[source + 2] / 255;
    colors[target + 3] = (channels === 4 ? data.colors[source + 3] / 255 : 1) * opacity;
  }
  return { positions, colors, pointCount };
}

// src/layer/utils/quad.ts
import { Model as Model2 } from "@luma.gl/engine";
function validPoint(value) {
  return Array.isArray(value) && value.length === 2 && value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate));
}
function boundsToCoordinates(bounds) {
  if (Array.isArray(bounds)) {
    assert(
      bounds.length === 4 && bounds.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)),
      "bitmap.bounds must contain four finite numbers"
    );
    const [west, south, east, north] = bounds;
    return [
      [west, north],
      [east, north],
      [east, south],
      [west, south]
    ];
  }
  assert(
    bounds && validPoint(bounds.topLeft) && validPoint(bounds.topRight) && validPoint(bounds.bottomRight) && validPoint(bounds.bottomLeft),
    "bitmap.bounds requires four corners with finite coordinates"
  );
  return [bounds.topLeft, bounds.topRight, bounds.bottomRight, bounds.bottomLeft];
}
function buildImageQuad(coordinates, divisions = 1, latitudeAt) {
  const [tl, tr, br, bl] = coordinates;
  const positions = new Float32Array(divisions * divisions * 12);
  const uvs = new Float32Array(positions.length);
  const order = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
  let index = 0;
  for (let row = 0; row < divisions; row++) {
    for (let column = 0; column < divisions; column++) {
      for (const [x, y] of order) {
        const u = (column + x) / divisions;
        const v = (row + y) / divisions;
        const left = (1 - v) * (1 - u);
        const right = (1 - v) * u;
        positions[index] = left * tl[0] + right * tr[0] + v * (u * br[0] + (1 - u) * bl[0]);
        positions[index + 1] = latitudeAt?.(v) ?? left * tl[1] + right * tr[1] + v * (u * br[1] + (1 - u) * bl[1]);
        uvs[index] = u;
        uvs[index + 1] = v;
        index += 2;
      }
    }
  }
  return { positions, uvs };
}
var QUAD_VERTEX_BODY = `
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
${PROJECT_GLSL}
void main(void) {
  gl_Position = screenToNdc(projectToScreen(a_pos));
  v_uv = a_uv;
}
`;
var QUAD_VERTEX = `#version 300 es${QUAD_VERTEX_BODY}`;
var RASTER_TILE_VERTEX = `#version 300 es
#define PROJECT_UNWRAPPED${QUAD_VERTEX_BODY}`;
var GEOGRAPHIC_IMAGE_VERTEX = `#version 300 es
#define PROJECT_UNWRAPPED
in vec2 a_pos;
out vec2 v_lon_mercator_y;
uniform float u_longitude_offset;
${PROJECT_GLSL}
void main(void) {
  v_lon_mercator_y = vec2(a_pos.x, mercatorLatitude(a_pos.y));
  vec4 clip = projectPosition(a_pos + vec2(u_longitude_offset, 0.0), 0.0);
  gl_Position = vec4(clip.xy, 0.0, clip.w);
}
`;
var GEOGRAPHIC_IMAGE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_lon_mercator_y;
uniform sampler2D u_texture;
uniform float u_opacity;
uniform vec4 u_image_bounds;
out vec4 fragColor;
void main(void) {
  vec2 coordinate = vec2(v_lon_mercator_y.x, degrees(atan(sinh(v_lon_mercator_y.y))));
  vec2 uv = (coordinate - u_image_bounds.xw) / (u_image_bounds.zy - u_image_bounds.xw);
  vec4 c = texture(u_texture, uv);
  fragColor = vec4(c.rgb, c.a * u_opacity);
}
`;
var QUAD_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_opacity;
out vec4 fragColor;
void main(void) {
  vec4 c = texture(u_texture, v_uv);
  fragColor = vec4(c.rgb, c.a * u_opacity);
}
`;
function createImageQuadModel(device, resources, id, quad, image, vs = QUAD_VERTEX, fs = QUAD_FRAGMENT) {
  const texture = resources.add(createQuadTexture(device, `${id}-texture`, image));
  return createTexturedQuadModel(device, resources, id, quad, texture, vs, fs);
}
function createQuadTexture(device, id, image) {
  return device.createTexture({
    id,
    data: "pixels" in image ? image.pixels : image,
    width: image.width,
    height: image.height,
    format: "rgba8unorm",
    sampler: { magFilter: "linear", minFilter: "linear" }
  });
}
function createTexturedQuadModel(device, resources, id, quad, texture, vs, fs = QUAD_FRAGMENT) {
  return resources.add(new Model2(device, {
    id,
    vs,
    fs,
    topology: "triangle-list",
    bufferLayout: [
      { name: "a_pos", stepMode: "vertex", format: "float32x2" },
      { name: "a_uv", stepMode: "vertex", format: "float32x2" }
    ],
    vertexCount: quad.positions.length / 2,
    attributes: {
      a_pos: resources.add(device.createBuffer({ data: quad.positions })),
      a_uv: resources.add(device.createBuffer({ data: quad.uvs }))
    },
    bindings: { u_texture: texture },
    parameters: OVER_BLEND
  }));
}
function drawImageQuad(model, renderPass, viewport, opacity, uniforms = {}) {
  model.props.uniforms = {
    ...projectionUniforms(viewport),
    u_opacity: opacity,
    ...uniforms
  };
  model.draw(renderPass);
}

// src/layer/utils/tile.ts
var MERCATOR_MAX_LAT = 85.05112878;
var XYZ_TILE_SIZE = 256;
function tileCorners(z, x, y) {
  const n = 2 ** z;
  const west = x / n * 360 - 180;
  const east = (x + 1) / n * 360 - 180;
  const north = tileLat(y, z);
  const south = tileLat(y + 1, z);
  return [
    [west, north],
    [east, north],
    [east, south],
    [west, south]
  ];
}
function buildTileQuad({ z, x, y }, globe, sourceZoom = z) {
  const corners = tileCorners(z, x, y);
  const divisions = 2 ** Math.max(0, 6 - z);
  const quad = globe ? buildImageQuad(corners, divisions, (v) => tileLat(y + v, z)) : buildImageQuad(corners);
  if (sourceZoom < z) {
    const scale = 2 ** (z - sourceZoom);
    const column = wrapColumn(x, scale);
    const row = y % scale;
    for (let index = 0; index < quad.uvs.length; index += 2) {
      quad.uvs[index] = (column + quad.uvs[index]) / scale;
      quad.uvs[index + 1] = (row + quad.uvs[index + 1]) / scale;
    }
  }
  return quad;
}
function ancestorTile(tile, z) {
  const scale = 2 ** (tile.z - z);
  return { z, x: Math.floor(tile.x / scale), y: Math.floor(tile.y / scale) };
}
function visibleTiles(viewport, maxZoom = 22, worldCopies = false, maxTiles = Infinity, zoomOffset = 0) {
  const z = Math.max(0, Math.min(maxZoom, Math.floor(viewport.zoom) + zoomOffset));
  if (viewport instanceof GlobeViewport) return visibleGlobeTiles(viewport, z);
  if (viewport.projection) return [];
  const n = 2 ** z;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [px, py] of [
    [0, 0],
    [viewport.width, 0],
    [0, viewport.height],
    [viewport.width, viewport.height]
  ]) {
    const [lng, lat] = viewport.unproject([px, py]);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)));
    north = Math.max(north, Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)));
  }
  const y0 = Math.max(0, Math.floor(latToRow(north, n)) - 1);
  const y1 = Math.min(n - 1, Math.floor(latToRow(south, n)) + 1);
  let x0 = Math.floor((west + 180) / 360 * n) - 1;
  let x1 = Math.floor((east + 180) / 360 * n) + 1;
  if (Number.isFinite(maxTiles)) {
    if (viewport.wrapLongitude === false) {
      x0 = Math.max(0, x0);
      x1 = Math.min(n - 1, x1);
    }
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > maxTiles) {
      if (z > 0) return visibleTiles(viewport, z - 1, worldCopies, maxTiles, zoomOffset);
      const centerColumn = Math.floor(viewport.centerWorld[0] / 512);
      x0 = Math.max(x0, centerColumn - Math.floor(maxTiles / 2));
      x1 = Math.min(x1, x0 + maxTiles - 1);
    }
  }
  const columns = /* @__PURE__ */ new Set();
  if (worldCopies) {
    for (let x = x0; x <= x1; x++) columns.add(x);
  } else if (east - west >= 360) {
    for (let x = 0; x < n; x++) columns.add(x);
  } else {
    for (let x = x0; x <= x1; x++) columns.add(wrapColumn(x, n));
  }
  const tiles = [];
  for (const x of columns) {
    for (let y = y0; y <= y1; y++) tiles.push({ z, x, y });
  }
  return tiles;
}
function visibleRasterTiles(viewport, maxZoom) {
  if (!(viewport instanceof GlobeViewport)) return visibleTiles(viewport, maxZoom, true);
  const worldPixels = 2 * Math.PI * viewport.radius;
  const z = Math.max(0, Math.min(Math.floor(maxZoom), Math.round(Math.log2(worldPixels / XYZ_TILE_SIZE))));
  const tiles = visibleGlobeTiles(viewport, z);
  if (!viewport.mercator?.wrapLongitude) return tiles;
  const n = 2 ** z;
  const center = viewport.mercator.centerWorld[0] * n / 512;
  return tiles.map((tile) => ({ ...tile, x: tile.x - Math.round((tile.x + 0.5 - center) / n) * n }));
}
function visibleGlobeTiles(viewport, targetZoom) {
  const tiles = [];
  const visit = (z, x, y) => {
    const [northwest, , southeast] = tileCorners(z, x, y);
    const [west, north] = northwest;
    const [east, south] = southeast;
    const latitude = (north + south) / 2;
    const center = [(west + east) / 2, latitude];
    const angle = (north - south + (east - west) * Math.cos(latitude * Math.PI / 180)) * Math.PI / 360;
    const chord = 2 * Math.sin(Math.min(Math.PI, angle) / 2) + 1e-12;
    if (viewport.projectDepth(center) > 1 + chord) return;
    const [px, py] = viewport.projectGlobe(center);
    const radius = chord * viewport.radius;
    if (px + radius < 0 || px - radius > viewport.width || py + radius < 0 || py - radius > viewport.height) return;
    if (z === targetZoom) {
      tiles.push({ z, x, y });
      return;
    }
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) visit(z + 1, x * 2 + dx, y * 2 + dy);
    }
  };
  visit(0, 0, 0);
  return tiles;
}
function tileLat(y, z) {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
}
function latToRow(lat, n) {
  const latR = lat * Math.PI / 180;
  return (1 - Math.asinh(Math.tan(latR)) / Math.PI) / 2 * n;
}
function tileId(tile) {
  return `${tile.z}/${tile.x}/${tile.y}`;
}
function tileFromId(id) {
  const [z, x, y] = id.split("/").map(Number);
  return { z, x, y };
}
function sourceTile(tile) {
  return { ...tile, x: wrapColumn(tile.x, 2 ** tile.z) };
}
function wrapColumn(x, n) {
  return (x % n + n) % n;
}

// src/layer/utils/options.ts
function resolveLayerId(options, fallback) {
  return options.id ?? fallback;
}
function resolveVisible(options) {
  return options.visible ?? true;
}
function resolveOpacity(options) {
  return options.opacity ?? 1;
}
function resolvePickable(options) {
  return options.pickable ?? Boolean(options.onHover || options.onClick);
}

// src/layer/utils/resource-tracker.ts
var ResourceTracker = class {
  constructor() {
    this.resources = [];
  }
  add(resource) {
    this.resources.push(resource);
    return resource;
  }
  destroy() {
    for (let index = this.resources.length - 1; index >= 0; index--) {
      this.resources[index].destroy();
    }
    this.resources.length = 0;
  }
};

// src/layer/raster-tile/raster-tile-layer.ts
var RasterTileLayer = class {
  constructor(options) {
    this.pickable = false;
    this.preloadIds = [];
    /** Next retry timestamp for failed tiles (backoff for rate-limited sources returning 429) */
    this.retryAt = /* @__PURE__ */ new Map();
    this.retryTimers = /* @__PURE__ */ new Map();
    this.models = /* @__PURE__ */ new Map();
    this.textures = /* @__PURE__ */ new Map();
    this.device = null;
    this.lastKey = "";
    this.invalidate = () => {
    };
    this.id = resolveLayerId(options, "raster-tile-layer");
    this.visible = resolveVisible(options);
    this.tileData = Array.isArray(options.data) ? [...options.data] : options.data;
    if (typeof this.tileData !== "function") {
      const templates = Array.isArray(this.tileData) ? this.tileData : [this.tileData];
      assert(
        templates.length > 0 && templates.every(
          (template) => typeof template === "string" && ["{z}", "{x}", "{y}"].every((token) => template.includes(token))
        ),
        "raster-tile.data requires XYZ URL templates or a loader function"
      );
    }
    this.minZoom = options.minTileZoom ?? 0;
    this.maxZoom = options.maxTileZoom ?? 20;
    assert(!(this.maxZoom < this.minZoom), "maxTileZoom must not be less than minTileZoom");
    this.opacity = resolveOpacity(options);
    this.cacheSize = options.maxCacheSize ?? 128;
    this.source = new TileSource({
      maxCacheSize: this.cacheSize,
      cancelInvisibleRequests: typeof this.tileData === "function",
      load: (id, signal) => this.loadTile(id, signal),
      invalidate: () => this.invalidate(),
      onError: (id, error) => this.onTileError(id, error)
    });
  }
  build({ device, invalidate }) {
    this.device = device;
    this.invalidate = invalidate;
  }
  /** Warm destination tiles at full resolution and the flight corridor one level lower. */
  preload(viewports) {
    this.preparedFlight = viewports.some((view) => view instanceof GlobeViewport && view.isFlying) ? "waiting" : void 0;
    const destination = /* @__PURE__ */ new Set();
    const corridor = /* @__PURE__ */ new Map();
    viewports.forEach((view, index) => {
      if (Math.max(0, view.zoom) < this.minZoom) return;
      const isDestination = index === viewports.length - 1;
      const tiles = visibleRasterTiles(view, this.maxZoom).map((tile) => {
        const [x, y] = view.project([(tile.x + 0.5) * 360 / 2 ** tile.z - 180, tileLat(tile.y + 0.5, tile.z)]);
        const distance2 = (x - view.width / 2) ** 2 + (y - view.height / 2) ** 2;
        return { tile, distance: distance2 };
      }).sort((a, b) => a.distance - b.distance);
      for (const { tile } of tiles) {
        if (isDestination) {
          destination.add(tileId(sourceTile(tile)));
        } else {
          const z = Math.max(Math.min(Math.floor(this.minZoom), tile.z), tile.z - 1);
          const ids2 = corridor.get(z) ?? /* @__PURE__ */ new Set();
          ids2.add(tileId(sourceTile(ancestorTile(tile, z))));
          corridor.set(z, ids2);
        }
      }
    });
    const route = [...corridor.values()].map((ids2) => [...ids2]);
    const landing = [...destination];
    const ids = /* @__PURE__ */ new Set();
    const groups = [landing, ...route];
    const limit = Math.max(...groups.map((group) => group.length));
    for (let index = 0; index < limit; index++) {
      for (const group of groups) {
        if (group[index]) ids.add(group[index]);
      }
    }
    this.preloadIds = [...ids].filter((id) => !this.source.has(id)).slice(0, Math.floor(this.cacheSize / 2));
    this.invalidate();
  }
  draw(renderPass, viewport) {
    const device = this.device;
    if (!device) return;
    const vp = viewport;
    const globe = vp.projection === "globe";
    const tiles = Math.max(0, vp.zoom) < this.minZoom ? [] : visibleRasterTiles(vp, this.maxZoom);
    const sources2 = tiles.map(sourceTile);
    const requested = /* @__PURE__ */ new Set();
    const visible = new Set(sources2.map(tileId));
    const placements = [];
    const minLevel = Math.max(0, Math.floor(this.minZoom));
    for (let index = 0; index < tiles.length; index++) {
      const target = sources2[index];
      const fallback = this.loadedAncestor(target, minLevel);
      if (fallback) {
        visible.add(tileId(fallback));
        placements.push({ tile: tiles[index], source: fallback });
      } else if (target.z > minLevel) {
        const preview = tileId(ancestorTile(target, minLevel));
        requested.add(preview);
        visible.add(preview);
      }
    }
    this.preloadIds = this.preloadIds.filter((id) => !this.source.has(id));
    this.source.setVisible(/* @__PURE__ */ new Set([...visible, ...this.preloadIds]));
    if (this.preparedFlight && vp instanceof GlobeViewport && vp.isFlying) {
      this.preparedFlight = "playing";
    } else {
      if (this.preparedFlight === "playing") this.preparedFlight = void 0;
      for (const tile of sources2) requested.add(tileId(tile));
    }
    const now = Date.now();
    for (const id of requested) {
      if (now >= (this.retryAt.get(id) ?? 0)) this.source.ensure(id);
    }
    for (const id of this.preloadIds) {
      if (now >= (this.retryAt.get(id) ?? 0)) this.source.ensure(id, 8);
    }
    const key = `${globe}:` + placements.map(({ tile, source }) => `${tileId(tile)}:${tileId(source)}`).join("|");
    if (key !== this.lastKey) {
      this.syncModels(device, placements, globe);
      this.lastKey = key;
    }
    for (const { model } of this.models.values()) {
      drawImageQuad(model, renderPass, viewport, this.opacity);
    }
  }
  /** Raster basemap; no features to pick. */
  pick() {
    return null;
  }
  destroy() {
    this.source.clear();
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    for (const { resources } of this.models.values()) resources.destroy();
    this.models.clear();
    for (const texture of this.textures.values()) texture.destroy();
    this.textures.clear();
    this.retryAt.clear();
    this.preloadIds = [];
    this.preparedFlight = void 0;
    this.lastKey = "";
    this.device = null;
    this.invalidate = () => {
    };
  }
  async loadTile(id, signal) {
    const tile = tileFromId(id);
    const data = this.tileData;
    const template = Array.isArray(data) ? data[(tile.x + tile.y) % data.length] : data;
    if (typeof template === "function") {
      const image2 = await template(tile, signal);
      signal.throwIfAborted();
      this.retryAt.delete(id);
      return image2;
    }
    const url = template.replace("{z}", String(tile.z)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
    const image = await loadImage(url, signal);
    this.retryAt.delete(id);
    return image;
  }
  onTileError(id, error) {
    this.retryAt.set(id, Date.now() + 5e3);
    const timer = setTimeout(() => {
      this.retryTimers.delete(id);
      this.invalidate();
    }, 5e3);
    this.retryTimers.set(id, timer);
    console.warn("[l7] Raster tile load failed:", id, error);
  }
  loadedAncestor(tile, minLevel) {
    for (let z = tile.z; z >= Math.min(minLevel, tile.z); z--) {
      const ancestor = ancestorTile(tile, z);
      if (this.source.get(tileId(ancestor))) return ancestor;
    }
  }
  /** Draws only one texture per location; missing tiles fall back to the corresponding region of a loaded ancestor tile. */
  syncModels(device, placements, globe) {
    const wanted = /* @__PURE__ */ new Set();
    const usedTextures = /* @__PURE__ */ new Set();
    for (const { tile, source } of placements) {
      const sourceId = tileId(source);
      const id = `${globe}:${tileId(tile)}:${sourceId}`;
      wanted.add(id);
      usedTextures.add(sourceId);
      if (!this.models.has(id)) {
        let texture = this.textures.get(sourceId);
        if (!texture) {
          texture = createQuadTexture(device, `${this.id}-${sourceId}-texture`, this.source.get(sourceId)).transferOwnershipTo(null);
          this.textures.set(sourceId, texture);
        }
        this.models.set(id, this.createModel(device, tile, texture, source.z, id, globe));
      }
    }
    for (const [id, entry] of this.models) {
      if (!wanted.has(id)) {
        entry.resources.destroy();
        this.models.delete(id);
      }
    }
    for (const [id, texture] of this.textures) {
      if (!usedTextures.has(id)) {
        texture.destroy();
        this.textures.delete(id);
      }
    }
  }
  createModel(device, tile, texture, sourceZoom, id, globe) {
    const resources = new ResourceTracker();
    try {
      const quad = buildTileQuad(tile, globe, sourceZoom);
      const model = createTexturedQuadModel(device, resources, `${this.id}-${id}`, quad, texture, RASTER_TILE_VERTEX);
      return { model, resources };
    } catch (error) {
      resources.destroy();
      throw error;
    }
  }
};

// src/layer/utils/symbol-layout.ts
function transformedBounds(bounds, transform2, index) {
  const [left, top, right, bottom] = bounds;
  const [x, y, cos, sin] = transform2.subarray(index * 4, index * 4 + 4);
  const cx = x + (left + right) / 2 * cos - (top + bottom) / 2 * sin;
  const cy = y + (left + right) / 2 * sin + (top + bottom) / 2 * cos;
  const rx = (right - left) / 2 * Math.abs(cos) + (bottom - top) / 2 * Math.abs(sin);
  const ry = (right - left) / 2 * Math.abs(sin) + (bottom - top) / 2 * Math.abs(cos);
  return [cx - rx, cy - ry, cx + rx, cy + ry];
}
function wrapText(text, maxWidth, advance) {
  return text.split(/\r\n?|\n/).flatMap((paragraph) => {
    if (maxWidth === Infinity) return [paragraph];
    const lines = [];
    let line = "";
    let width = 0;
    let whitespace = "";
    const flush = () => {
      lines.push(line);
      line = "";
      width = 0;
    };
    const measure = (word) => [...word].reduce((total, character) => total + advance(character), 0);
    for (const token of paragraph.match(/\S+|\s+/g) ?? []) {
      if (/^\s/.test(token)) {
        whitespace = token;
        continue;
      }
      const tokenWidth = measure(token);
      if (line && width + measure(whitespace) + tokenWidth > maxWidth) flush();
      if (line) {
        line += whitespace;
        width += measure(whitespace);
      }
      whitespace = "";
      for (const character of token) {
        const size = advance(character);
        if (line && width + size > maxWidth) flush();
        line += character;
        width += size;
      }
    }
    lines.push(line);
    return lines;
  });
}
function placeSymbols(positions, bounds, order, viewport) {
  const visible = [];
  const reserve = symbolGrid(viewport);
  for (const index of order) {
    const boundsAt = bounds[index];
    if (!boundsAt) continue;
    const box = projectSymbol([positions[index * 2], positions[index * 2 + 1]], boundsAt, viewport);
    if (box && reserve([box])) visible[index] = boundsAt;
  }
  return visible;
}
function projectSymbol(position, bounds, viewport) {
  const coordinates = [position[0], position[1]];
  if ((viewport.projectDepth?.(coordinates) ?? 0) > 1) return;
  const [x, y] = viewport.project(coordinates);
  const px = x / viewport.dpr;
  const py = y / viewport.dpr;
  if (!Number.isFinite(px + py)) return;
  return [px + bounds[0] - 1, py + bounds[1] - 1, px + bounds[2] + 1, py + bounds[3] + 1];
}
function symbolGrid(viewport) {
  const width = viewport.width / viewport.dpr;
  const height = viewport.height / viewport.dpr;
  const size = 32;
  const columns = Math.ceil(width / size) + 1;
  const cells = /* @__PURE__ */ new Map();
  return (boxes) => {
    const pending = [];
    for (const box of boxes) {
      const [left, top, right, bottom] = box;
      if (right < 0 || bottom < 0 || left > width || top > height) continue;
      for (let row = Math.floor(Math.max(0, top) / size); row <= Math.floor(Math.min(height, bottom) / size); row++) {
        for (let col = Math.floor(Math.max(0, left) / size); col <= Math.floor(Math.min(width, right) / size); col++) {
          const cell = row * columns + col;
          if (cells.get(cell)?.some(([l, t, r, b]) => left < r && right > l && top < b && bottom > t)) return false;
          pending.push([cell, box]);
        }
      }
    }
    for (const [cell, box] of pending) {
      const entries = cells.get(cell);
      if (entries) entries.push(box);
      else cells.set(cell, [box]);
    }
    return pending.length > 0;
  };
}
function placeSymbolLayers(layers, viewport) {
  const groups = /* @__PURE__ */ new Map();
  const visible = /* @__PURE__ */ new Map();
  for (const layer of layers) {
    if (!layer.getCollisionSymbols) continue;
    visible.set(layer, /* @__PURE__ */ new Map());
    const key = layer.collisionGroup ?? layer;
    const group = groups.get(key) ?? /* @__PURE__ */ new Map();
    groups.set(key, group);
    for (const { index, position, bounds, alternatives, priority, featureId } of layer.getCollisionSymbols(viewport)) {
      const box = projectSymbol(position, bounds, viewport);
      if (!box) continue;
      const symbolKey = layer.collisionGroup !== void 0 && featureId !== void 0 ? JSON.stringify([featureId, ...position]) : JSON.stringify([layer.id, index]);
      const candidate = group.get(symbolKey) ?? { priority, symbols: [] };
      group.set(symbolKey, candidate);
      candidate.priority = Math.max(priority, candidate.priority);
      const boxes = [box, ...(alternatives ?? []).map((alternative) => projectSymbol(position, alternative, viewport))];
      candidate.symbols.push({ layer, index, boxes });
    }
  }
  for (const group of groups.values()) {
    const reserve = symbolGrid(viewport);
    for (const { symbols } of [...group.values()].sort((a, b) => b.priority - a.priority)) {
      const length = Math.max(...symbols.map(({ boxes }) => boxes.length));
      for (let index = 0; index < length; index++) {
        if (!reserve(symbols.map(({ boxes }) => boxes[index] ?? boxes[0]))) continue;
        for (const symbol of symbols) visible.get(symbol.layer).set(symbol.index, index < symbol.boxes.length ? index : 0);
        break;
      }
    }
  }
  for (const [layer, indexes] of visible) layer.applyCollisionSymbols?.(indexes, viewport);
}
function pickSymbol(positions, bounds, pixel, viewport, transforms) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (let index = 0; index < bounds.length; index++) {
    const box = bounds[index];
    if (!box) continue;
    const coordinates = [positions[index * 2], positions[index * 2 + 1]];
    if ((viewport.projectDepth?.(coordinates) ?? 0) > 1) continue;
    const [x, y] = viewport.project(coordinates);
    const offset = index * 4;
    const dx = (pixel[0] - x) / viewport.dpr - (transforms?.[offset] ?? 0);
    const dy = (pixel[1] - y) / viewport.dpr - (transforms?.[offset + 1] ?? 0);
    const cosine = transforms?.[offset + 2] ?? 1;
    const sine = transforms?.[offset + 3] ?? 0;
    const localX = cosine * dx + sine * dy;
    const localY = -sine * dx + cosine * dy;
    const distance2 = dx * dx + dy * dy;
    if (localX >= box[0] && localY >= box[1] && localX <= box[2] && localY <= box[3] && distance2 < nearestDistance) {
      nearest = index;
      nearestDistance = distance2;
    }
  }
  return nearest;
}

// src/runtime/frame-scheduler.ts
var FrameScheduler = class {
  constructor(render) {
    this.render = render;
    this.frameId = 0;
    this.destroyed = false;
    this.invalidate = () => {
      if (this.destroyed || this.frameId) return;
      this.frameId = requestAnimationFrame(this.flush);
    };
    this.flush = () => {
      this.frameId = 0;
      if (!this.destroyed) this.render();
    };
  }
  renderNow() {
    if (this.destroyed) return;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.render();
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
  }
};

// src/layer/point/point-layer.ts
import { Model as Model3 } from "@luma.gl/engine";

// src/layer/point/pick.ts
function pickPoint(positions, pixel, viewport, radius, shape = "circle", isVisible, order = "nearest", elevations, radiusScale = 1, strokeWidths) {
  let best = -1;
  let bestDist = Infinity;
  for (let offset = 0; offset < positions.length; offset += 2) {
    const i = order === "topmost" ? positions.length - 2 - offset : offset;
    if (isVisible && !isVisible(i / 2)) continue;
    const r = (typeof radius === "number" ? radius : radius[i / 2] * radiusScale / 2 + Math.max(2, (strokeWidths?.[i / 2] ?? 0) / 2)) * viewport.dpr;
    const coordinates = [positions[i], positions[i + 1]];
    const elevation = elevations?.[i / 2];
    if ((viewport.projectDepth?.(coordinates, elevation) ?? 0) > 1) continue;
    const [x, y] = viewport.project(coordinates, elevation);
    const dx = x - pixel[0];
    const dy = y - pixel[1];
    const dist = dx * dx + dy * dy;
    const hit = shape === "square" ? Math.max(Math.abs(dx), Math.abs(dy)) <= r : shape === "diamond" ? Math.abs(dx) + Math.abs(dy) <= r : dist <= r * r;
    if (hit && order === "topmost") return i / 2;
    if (hit && dist < bestDist) {
      best = i / 2;
      bestDist = dist;
    }
  }
  return best >= 0 ? best : null;
}

// src/layer/utils/feature-styles.ts
import { Buffer } from "@luma.gl/core";
var FeatureStyles = class {
  constructor(data, getId, baseColors, opacity) {
    this.baseColors = baseColors;
    this.opacity = opacity;
    this.states = /* @__PURE__ */ new Map();
    this.highlights = /* @__PURE__ */ new Map();
    this.offsets = new Uint32Array();
    this.colors = new Float32Array();
    this.ids = getId === void 0 ? data.featureIds : resolveAccessor(data, getId);
  }
  idAt(index) {
    return this.ids?.[index] ?? index;
  }
  hasStableId(id) {
    return this.ids?.includes(id) ?? false;
  }
  visibleAt(index) {
    return this.states.get(this.idAt(index))?.visible !== false;
  }
  build(device, offsets) {
    this.offsets = offsets;
    this.colors = new Float32Array(offsets[offsets.length - 1] * 4);
    for (let index = 0; index < offsets.length - 1; index++) this.paint(index);
    this.buffer = device.createBuffer({ data: this.colors, usage: Buffer.VERTEX | Buffer.COPY_DST });
    return this.buffer;
  }
  detach() {
    this.buffer = void 0;
  }
  set(updates, paint, highlight = false) {
    if (updates.size === 0) return;
    const states = highlight ? this.highlights : this.states;
    const length = this.baseColors.length / 4;
    if (this.ids && !this.rows) {
      this.rows = /* @__PURE__ */ new Map();
      for (let index = 0; index < length; index++) {
        const id = this.idAt(index);
        const group = this.rows.get(id);
        if (group) group.push(index);
        else this.rows.set(id, [index]);
      }
    }
    let first = Infinity;
    let last = 0;
    for (const [id, state] of updates) {
      let rows = this.rows?.get(id);
      if (!this.rows && typeof id === "number" && Number.isInteger(id) && id >= 0 && id < length) rows = [id];
      if (!rows) continue;
      if (state === null) {
        if (!states.delete(id)) continue;
      } else {
        const color = state[paint];
        states.set(id, { visible: state.visible, color: Array.isArray(color) ? [...color] : color });
      }
      if (!this.buffer) continue;
      for (const index of rows) {
        this.paint(index);
        first = Math.min(first, this.offsets[index]);
        last = Math.max(last, this.offsets[index + 1]);
      }
    }
    if (first < last) this.buffer?.write(this.colors.subarray(first * 4, last * 4), first * 4 * Float32Array.BYTES_PER_ELEMENT);
  }
  paint(index) {
    const id = this.idAt(index);
    const state = this.states.get(id);
    const color = this.highlights.get(id)?.color ?? state?.color;
    const [r, g, b, a] = color === void 0 ? this.baseColors.subarray(index * 4, index * 4 + 4) : parseColor(color);
    const alpha = state?.visible === false ? -1 : color === void 0 ? a : a * this.opacity;
    for (let offset = this.offsets[index] * 4; offset < this.offsets[index + 1] * 4; offset += 4) {
      this.colors[offset] = r;
      this.colors[offset + 1] = g;
      this.colors[offset + 2] = b;
      this.colors[offset + 3] = alpha;
    }
  }
};

// src/layer/point/point-layer.ts
var PointLayer = class {
  constructor(data, options = {}) {
    this.pulseStart = 0;
    this.radiusScale = 1;
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "point-layer");
    this.data = data;
    this.shape = options.shape ?? "circle";
    this.positions = extractPositions(data);
    this.elevations = extractPointElevations(data);
    const radii = resolveFloats(data, options.radius ?? 5);
    for (let index = 0; index < radii.length; index++) {
      radii[index] = radii[index] * 2;
    }
    this.sizes = radii;
    const opacity = resolveOpacity(options);
    this.offsets = Uint32Array.from({ length: data.length + 1 }, (_, index) => index);
    this.styles = new FeatureStyles(data, options.featureId, resolveColors(data, options.fill ?? "#1890ff", opacity), opacity);
    this.glow = resolveGlow(data, options.glow);
    if (options.pulse && options.pulse.duration > 0) this.pulse = options.pulse;
    if (options.strokeWidth !== void 0) {
      this.stroke = {
        widths: resolveFloats(data, options.strokeWidth),
        styles: new FeatureStyles(data, options.featureId, resolveColors(data, options.stroke ?? "#000000", opacity), opacity)
      };
    }
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
  }
  build({ device, invalidate }) {
    if (this.positions.length === 0) return;
    this.resources.destroy();
    this.invalidate = invalidate;
    this.pulseStart = performance.now();
    const { glow, stroke } = this;
    this.model = this.resources.add(new Model3(device, {
      id: this.id,
      vs: SPRITE_VERTEX,
      fs: SPRITE_FRAGMENT,
      defines: {
        ...this.elevations && { POINT_ELEVATION: true },
        ...stroke && { POINT_STROKE: true },
        ...glow && { POINT_GLOW: true },
        ...this.pulse && { POINT_PULSE: true },
        ...this.shape === "square" && { POINT_SQUARE: true },
        ...this.shape === "diamond" && { POINT_DIAMOND: true }
      },
      topology: "point-list",
      // v10 requires an explicit buffer memory layout, otherwise attribute binding fails silently (reads default value 0)
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x2" },
        { name: "a_size", stepMode: "vertex", format: "float32" },
        { name: "a_color", stepMode: "vertex", format: "float32x4" },
        ...glow ? [{ name: "a_glow_radius", format: "float32" }] : [],
        ...this.elevations ? [{ name: "a_elevation", format: "float32" }] : [],
        ...stroke ? [
          { name: "a_stroke_width", format: "float32" },
          { name: "a_stroke_color", format: "float32x4" }
        ] : []
      ],
      vertexCount: this.positions.length / 2,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: this.positions })),
        a_size: this.resources.add(device.createBuffer({ data: this.sizes })),
        a_color: this.resources.add(this.styles.build(device, this.offsets)),
        ...glow && { a_glow_radius: this.resources.add(device.createBuffer({ data: glow.radii })) },
        ...this.elevations && { a_elevation: this.resources.add(device.createBuffer({ data: this.elevations })) },
        ...stroke && {
          a_stroke_width: this.resources.add(device.createBuffer({ data: stroke.widths })),
          a_stroke_color: this.resources.add(stroke.styles.build(device, this.offsets))
        }
      },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const model = this.model;
    if (!model) return;
    const uniforms = projectionUniforms(viewport);
    if (this.glow) Object.assign(uniforms, this.glow.uniforms);
    if (this.pulse) {
      const { duration, radiusScale = 2 } = this.pulse;
      const progress = (performance.now() - this.pulseStart) % duration / duration;
      this.radiusScale = 1 + (radiusScale - 1) * progress;
      Object.assign(uniforms, { u_pulse_scale: this.radiusScale, u_pulse_opacity: 1 - progress });
      this.invalidate?.();
    }
    model.props.uniforms = uniforms;
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    return pickPoint(
      this.positions,
      pixel,
      viewport,
      this.sizes,
      this.shape,
      (index) => this.styles.visibleAt(index),
      "topmost",
      this.elevations,
      this.radiusScale,
      this.stroke?.widths
    );
  }
  getFeatureId(index) {
    return this.styles.idAt(index);
  }
  hasStableFeatureId(id) {
    return this.styles.hasStableId(id);
  }
  setFeatureStates(updates) {
    this.styles.set(updates, "fill");
    this.stroke?.styles.set(updates, "stroke");
    this.invalidate?.();
  }
  setFeatureHighlights(updates) {
    this.styles.set(updates, "fill", true);
    this.stroke?.styles.set(updates, "stroke", true);
    this.invalidate?.();
  }
  destroy() {
    this.resources.destroy();
    this.styles.detach();
    this.stroke?.styles.detach();
    this.invalidate = void 0;
    this.model = null;
  }
};

// src/layer/line/line-layer.ts
import { Model as Model4 } from "@luma.gl/engine";
import { Buffer as Buffer2 } from "@luma.gl/core";

// src/layer/line/distance.ts
function distToSegmentSq(p, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const lenSq = abx * abx + aby * aby;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (apx * abx + apy * aby) / lenSq));
  const dx = apx - t * abx;
  const dy = apy - t * aby;
  return dx * dx + dy * dy;
}

// src/layer/utils/line-stroke.ts
var LINE_WRAP_GLSL = (
  /* glsl */
  `
bool crossesWrapCut(vec2 a, vec2 b) {
  if (u_projection != 0.0 || !u_wrap_longitude) return false;
  float center = (u_center_world_x / 512.0 - 0.5) * 360.0;
  return floor((a.x - center) / 360.0 + 0.5) != floor((b.x - center) / 360.0 + 0.5);
}
`
);
function projectLinePosition(position, viewport, scale = 1) {
  return position.length === 2 ? viewport.project(position) : viewport.project([position[0], position[1]], position[2] * scale);
}
function projectLineDepth(position, viewport, scale = 1) {
  if (!viewport.projectDepth) return 0;
  return position.length === 2 ? viewport.projectDepth(position) : viewport.projectDepth([position[0], position[1]], position[2] * scale);
}
function crossesWrapCut(a, b, viewport) {
  if (!(viewport instanceof WebMercatorViewport) || !viewport.wrapLongitude) return false;
  const center = (viewport.centerWorld[0] / 512 - 0.5) * 360;
  return Math.round((a[0] - center) / 360) !== Math.round((b[0] - center) / 360);
}
var LINE_JOIN_GLSL = (
  /* glsl */
  `
float cross2(vec2 a, vec2 b) {
  return a.x * b.y - a.y * b.x;
}

vec2 lineJoin(vec2 incoming, vec2 outgoing, vec2 direction, float radius) {
  vec2 normal = vec2(direction.y, -direction.x);
  float incomingLength = length(incoming);
  float outgoingLength = length(outgoing);
  float sharedLength = min(incomingLength, outgoingLength);
  if (sharedLength < 1e-6) return normal * radius;
  vec2 from = incoming / incomingLength;
  vec2 to = outgoing / outgoingLength;
  if (dot(from, to) < -0.999) return normal * radius;
  vec2 tangent = normalize(from + to);
  vec2 miter = vec2(tangent.y, -tangent.x);
  float scale = radius / max(dot(miter, vec2(to.y, -to.x)), 0.25);
  // Keep the join within the neighboring segments, including tightly spaced vertices.
  float limit = 0.5 * sharedLength / max(abs(dot(miter, to)), 1e-6);
  return miter * min(scale, limit);
}
`
);
function isClosedPath(path) {
  const last = path[path.length - 1];
  return path.length > 2 && path[0][0] === last[0] && path[0][1] === last[1] && (path[0][2] ?? 0) === (last[2] ?? 0);
}
function lineDistances(path, viewport) {
  const distance2 = new Float64Array(path.length);
  const world = ([x, y, z = 0]) => {
    if (viewport.projection === "cartesian") return [x, y, z / (viewport.metersPerUnit ?? 1)];
    const radius = 1 + z / 63710088e-1;
    return globePosition([x, y]).map((axis) => axis * radius);
  };
  let previous = world(path[0]);
  for (let i = 1; i < path.length; i++) {
    const next = world(path[i]);
    distance2[i] = distance2[i - 1] + Math.hypot(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]);
    previous = next;
  }
  return distance2;
}
function sameLineProjection(previous, next) {
  return previous !== void 0 && previous.width === next.width && previous.height === next.height && previous.dpr === next.dpr && previous.projection === next.projection && previous.wrapLongitude === next.wrapLongitude && previous.centerWorld[0] === next.centerWorld[0] && (!(previous instanceof GlobeViewport) || !(next instanceof GlobeViewport) || previous.mercatorWeight === next.mercatorWeight && (!previous.mercator || !next.mercator || sameLineProjection(previous.mercator, next.mercator))) && previous.viewProjectionMatrix.every((value, index) => value === next.viewProjectionMatrix[index]);
}
function updateDashDistances(paths, distances, dashArrays, viewport, scale = 1) {
  let offset = 0;
  for (const [index, feature] of paths.entries()) {
    const dash = dashArrays[index];
    for (const path of feature) {
      if (path.length < 2) continue;
      if (!dash) {
        offset += (path.length - 1) * 2;
        continue;
      }
      const period = dash[0] + dash[1];
      let distance2 = 0;
      let start = projectLinePosition(path[0], viewport, scale);
      for (let index2 = 1; index2 < path.length; index2++) {
        const end = projectLinePosition(path[index2], viewport, scale);
        const length = crossesWrapCut(path[index2 - 1], path[index2], viewport) ? 0 : Math.hypot(end[0] - start[0], end[1] - start[1]) / viewport.dpr;
        distances[offset++] = distance2;
        distances[offset++] = length;
        distance2 = (distance2 + length) % period;
        start = end;
      }
    }
  }
}
function lineJoin(incoming, outgoing, direction, radius) {
  const incomingLength = Math.hypot(...incoming);
  const outgoingLength = Math.hypot(...outgoing);
  const sharedLength = Math.min(incomingLength, outgoingLength);
  const normal = [direction[1] * radius, -direction[0] * radius];
  if (sharedLength < 1e-6) return normal;
  const fromX = incoming[0] / incomingLength;
  const fromY = incoming[1] / incomingLength;
  const toX = outgoing[0] / outgoingLength;
  const toY = outgoing[1] / outgoingLength;
  if (fromX * toX + fromY * toY < -0.999) return normal;
  const length = Math.hypot(fromX + toX, fromY + toY);
  const x = (fromY + toY) / length;
  const y = -(fromX + toX) / length;
  const scale = radius / Math.max(x * toY - y * toX, 0.25);
  const limit = 0.5 * sharedLength / Math.max(Math.abs(x * toX + y * toY), 1e-6);
  return [x * Math.min(scale, limit), y * Math.min(scale, limit)];
}
function triangleProgress(pixel, a, b, c) {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const cx = c[0] - a[0];
  const cy = c[1] - a[1];
  const px = pixel[0] - a[0];
  const py = pixel[1] - a[1];
  const area = bx * cy - by * cx;
  if (Math.abs(area) < 1e-6) return;
  const u = (px * cy - py * cx) / area;
  const v = (bx * py - by * px) / area;
  if (u >= 0 && v >= 0 && u + v <= 1) return v;
}
function hitsStrokePath(path, pixel, width, viewport, dash, cap = "butt", join = "miter", scale = 1) {
  const projected = path.map((position) => projectLinePosition(position, viewport, scale));
  const radius = width * viewport.dpr * 0.5;
  const margin = 4 * Math.abs(radius);
  const period = dash ? dash[0] + dash[1] : 1;
  const closed = isClosedPath(path);
  let offset = 0;
  for (let index = 0; index < projected.length - 1; index++) {
    if (crossesWrapCut(path[index], path[index + 1], viewport)) continue;
    const start = projected[index];
    const end = projected[index + 1];
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    const cssLength = length / viewport.dpr;
    const segmentOffset = offset;
    offset = (offset + cssLength) % period;
    if (length < 1e-6) continue;
    if (pixel[0] < Math.min(start[0], end[0]) - margin || pixel[0] > Math.max(start[0], end[0]) + margin || pixel[1] < Math.min(start[1], end[1]) - margin || pixel[1] > Math.max(start[1], end[1]) + margin) continue;
    const direction = [dx / length, dy / length];
    const previousIndex = index > 0 ? index - 1 : closed ? projected.length - 2 : -1;
    const nextIndex = index + 2 < projected.length ? index + 2 : closed ? 1 : -1;
    const previous = previousIndex >= 0 && !crossesWrapCut(path[previousIndex], path[index], viewport) ? projected[previousIndex] : start;
    const next = nextIndex >= 0 && !crossesWrapCut(path[index + 1], path[nextIndex], viewport) ? projected[nextIndex] : end;
    const segment = [dx, dy];
    const incoming = [start[0] - previous[0], start[1] - previous[1]];
    const outgoing = [next[0] - end[0], next[1] - end[1]];
    const a = lineJoin(incoming, segment, direction, radius);
    const b = lineJoin(segment, outgoing, direction, radius);
    const startTurn = incoming[0] * dy - incoming[1] * dx;
    const endTurn = dx * outgoing[1] - dy * outgoing[0];
    const normal = [direction[1] * radius, -direction[0] * radius];
    const corner = (center, offset2, turn, side) => {
      const v = join !== "miter" && turn * side > 0 ? normal : offset2;
      return [center[0] + side * v[0], center[1] + side * v[1]];
    };
    const startMinus = corner(start, a, startTurn, -1);
    const startPlus = corner(start, a, startTurn, 1);
    const endMinus = corner(end, b, endTurn, -1);
    const endPlus = corner(end, b, endTurn, 1);
    const first = triangleProgress(pixel, startMinus, startPlus, endMinus);
    const second = first === void 0 ? triangleProgress(pixel, endMinus, endPlus, startPlus) : void 0;
    let progress = first ?? (second === void 0 ? void 0 : 1 - second);
    if (progress === void 0 && cap !== "butt") {
      for (const [center, endPosition] of [[start, 0], [end, 1]]) {
        if (endPosition === 0 ? previousIndex >= 0 : nextIndex >= 0) continue;
        const x = pixel[0] - center[0];
        const y = pixel[1] - center[1];
        const along = (x * direction[0] + y * direction[1]) * (endPosition === 0 ? -1 : 1);
        const across = x * direction[1] - y * direction[0];
        if (along >= 0 && along <= radius && Math.abs(across) <= radius && (cap === "square" || Math.hypot(x, y) <= radius)) progress = endPosition;
      }
    }
    if (progress === void 0 && join !== "miter" && startTurn !== 0) {
      const side = Math.sign(startTurn);
      const from = Math.atan2(-incoming[0] * side, incoming[1] * side);
      const to = Math.atan2(-dx * side, dy * side);
      const sweep = Math.atan2(Math.sin(to - from), Math.cos(to - from));
      const inner = corner(start, a, startTurn, -side);
      const steps = join === "round" ? 8 : 1;
      for (let step = 0; step < steps; step++) {
        const at = (fraction) => [
          start[0] + Math.cos(from + sweep * fraction) * radius,
          start[1] + Math.sin(from + sweep * fraction) * radius
        ];
        if (triangleProgress(pixel, inner, at(step / steps), at((step + 1) / steps)) !== void 0) progress = 0;
      }
    }
    if (progress !== void 0 && (!dash || (segmentOffset + progress * cssLength) % period < dash[0])) {
      const startDepth = projectLineDepth(path[index], viewport, scale);
      const endDepth = projectLineDepth(path[index + 1], viewport, scale);
      if (startDepth + (endDepth - startDepth) * progress <= 1) return true;
    }
  }
  return false;
}

// src/layer/utils/path.ts
function hitsProjectedPath(path, pixel, toleranceSq, viewport, scale = 1) {
  if (path.length < 2) return false;
  let a = projectLinePosition(path[0], viewport, scale);
  let aDepth = projectLineDepth(path[0], viewport, scale);
  for (let index = 1; index < path.length; index++) {
    const b = projectLinePosition(path[index], viewport, scale);
    const bDepth = projectLineDepth(path[index], viewport, scale);
    if ((aDepth <= 1 || bDepth <= 1) && (a[0] !== b[0] || a[1] !== b[1] || scale !== 0) && !crossesWrapCut(path[index - 1], path[index], viewport)) {
      if (aDepth > 1 || bDepth > 1) {
        const t = (1 - aDepth) / (bDepth - aDepth);
        const edge = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (distToSegmentSq(pixel, aDepth > 1 ? edge : a, bDepth > 1 ? edge : b) <= toleranceSq) return true;
      } else if (distToSegmentSq(pixel, a, b) <= toleranceSq) {
        return true;
      }
    }
    a = b;
    aDepth = bDepth;
  }
  return false;
}

// src/layer/utils/elevation-scale.ts
var ElevationScale = class {
  constructor({ elevationScale = 1, transitions }) {
    const transition = transitions?.elevationScale;
    this.target = elevationScale;
    this.duration = transition?.duration ?? 0;
    this.from = transition?.from ?? elevationScale;
    this.active = this.duration > 0 && this.from !== this.target;
    this.value = this.active ? this.from : this.target;
  }
  inherit(previous) {
    if (previous.target === this.target && previous.duration === this.duration) {
      this.from = previous.from;
      this.value = previous.value;
      this.start = previous.start;
      this.active = previous.active;
      return;
    }
    this.restart(previous.value);
  }
  setTarget(target) {
    if (target === this.target) return;
    this.target = target;
    this.restart(this.value);
  }
  restart(from) {
    this.from = from;
    this.start = void 0;
    this.active = this.duration > 0 && this.from !== this.target;
    this.value = this.active ? this.from : this.target;
  }
  sample(invalidate) {
    if (!this.active) return this.value;
    const now = performance.now();
    this.start ?? (this.start = now);
    const progress = Math.min(1, (now - this.start) / this.duration);
    const eased = progress * progress * (3 - 2 * progress);
    this.active = progress < 1;
    this.value = this.active ? this.from + (this.target - this.from) * eased : this.target;
    if (this.active) invalidate?.();
    return this.value;
  }
};

// src/layer/line/line-layer.ts
var SEG_CORNERS = new Float32Array([0, -1, 1, -1, 0, 1, 1, -1, 1, 1, 0, 1]);
var VERTEX2 = `#version 300 es
in vec2 a_start;
in vec2 a_end;
in vec4 a_neighbors;
#ifdef ELEVATED
in vec4 a_elevation;
uniform float u_elevation_scale;
#endif
in vec2 a_corner;
in vec4 a_color;
in float a_width;
out vec4 v_color;
#ifdef STROKE_GRADIENT
in vec4 a_end_color;
in vec2 a_gradient_progress;
#endif
#ifdef STROKE_GLOW
in float a_glow_radius;
out vec2 v_glow_coord;
flat out float v_core_radius;
#endif
#ifdef STROKE_ANIMATION
in vec2 a_path_progress;
out float v_path_progress;
#endif
#ifdef ROUND_CAP
out vec2 v_cap;
#endif
#ifdef DASHED
in vec2 a_dash_distance;
in vec2 a_dash_array;
out float v_distance;
flat out vec2 v_dash_array;
#endif
${PROJECT_GLSL}
${LINE_JOIN_GLSL}
${LINE_WRAP_GLSL}
void main(void) {
  if (crossesWrapCut(a_start, a_end)) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
#ifdef ELEVATED
  vec4 elevation = a_elevation * u_elevation_scale;
#else
  vec4 elevation = vec4(0.0);
#endif
  vec3 start = projectToScreen(a_start, elevation.x);
  vec3 end = projectToScreen(a_end, elevation.y);
  vec2 s = start.xy;
  vec2 e = end.xy;
  vec2 dir = e - s;
  float segmentLength = length(dir);
  vec2 direction = dir / max(segmentLength, 1e-6);
  float radius = a_width * 0.5 * u_dpr;
#ifdef STROKE_GLOW
  float coreRadius = radius;
  if (radius > 0.0) radius += a_glow_radius * u_dpr;
  v_core_radius = radius > 0.0 ? coreRadius / radius : 1.0;
  v_glow_coord = vec2(0.0, a_corner.y);
#endif
  vec2 previous = crossesWrapCut(a_neighbors.xy, a_start) ? s : projectToScreen(a_neighbors.xy, elevation.z).xy;
  vec2 next = crossesWrapCut(a_end, a_neighbors.zw) ? e : projectToScreen(a_neighbors.zw, elevation.w).xy;
  float progress = a_corner.x;
  vec2 incoming = progress == 0.0 ? s - previous : dir;
  vec2 outgoing = progress == 0.0 ? dir : next - e;
  vec2 normal = vec2(direction.y, -direction.x) * radius;
  vec2 offset = lineJoin(incoming, outgoing, direction, radius);
#ifdef CUSTOM_JOIN
  if (cross2(incoming, outgoing) * a_corner.y > 0.0) offset = normal;
#endif
  vec2 pos = mix(s, e, progress) + a_corner.y * offset;
#ifdef ROUND_CAP
  v_cap = vec2(0.0);
#endif
#ifdef CUSTOM_CAP
  if (gl_VertexID >= 6 && gl_VertexID < 18) {
    progress = gl_VertexID < 12 ? 0.0 : 1.0;
    bool endpoint = progress == 0.0 ? all(equal(a_neighbors.xy, a_start)) && elevation.z == elevation.x
      : all(equal(a_neighbors.zw, a_end)) && elevation.w == elevation.y;
    float extension = endpoint && segmentLength > 1e-6 ? a_corner.x : 0.0;
    pos = mix(s, e, progress) + a_corner.y * normal + (2.0 * progress - 1.0) * extension * direction * radius;
#ifdef STROKE_GLOW
    v_glow_coord.x = extension;
#endif
#ifdef ROUND_CAP
    v_cap = vec2(extension, a_corner.y);
#endif
  }
#endif
#ifdef CUSTOM_JOIN
  if (gl_VertexID >= JOIN_START) {
    progress = 0.0;
    pos = s;
    vec2 from = s - previous;
    float side = sign(cross2(from, dir));
    if (side != 0.0) {
      vec2 normalFrom = side * normalize(vec2(from.y, -from.x));
      vec2 normalTo = side * vec2(direction.y, -direction.x);
      float angle = atan(cross2(normalFrom, normalTo), dot(normalFrom, normalTo)) * a_corner.x;
      vec2 arc = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * normalFrom * radius;
      pos += a_corner.y == 0.0 ? -side * lineJoin(from, dir, direction, radius) : arc;
    }
  }
#endif
  float depth = mix(start.z, end.z, progress);
#ifdef ELEVATED
  // Keep high arcs within the globe's near plane while preserving horizon clipping.
  depth = max(depth, -1.0);
#endif
  gl_Position = screenToNdc(vec3(pos, depth));
  v_color = a_color;
#ifdef STROKE_GRADIENT
  v_color = mix(a_color, a_end_color, mix(a_gradient_progress.x, a_gradient_progress.y, progress));
#endif
#ifdef STROKE_ANIMATION
  v_path_progress = mix(a_path_progress.x, a_path_progress.y, progress);
#endif
#ifdef DASHED
  v_distance = a_dash_distance.x + progress * a_dash_distance.y;
  v_dash_array = a_dash_array;
#endif
}
`;
var FRAGMENT2 = `#version 300 es
precision highp float;
in vec4 v_color;
#ifdef STROKE_GLOW
in vec2 v_glow_coord;
flat in float v_core_radius;
${GLOW_FRAGMENT_GLSL}
#endif
#ifdef STROKE_ANIMATION
in float v_path_progress;
uniform float u_stroke_animation_progress;
#endif
#ifdef ROUND_CAP
in vec2 v_cap;
#endif
#ifdef DASHED
in float v_distance;
flat in vec2 v_dash_array;
#endif
out vec4 fragColor;
void main(void) {
  if (v_color.a < 0.0) discard;
#ifdef ROUND_CAP
  if (dot(v_cap, v_cap) > 1.0) discard;
#endif
#ifdef DASHED
  if (v_dash_array.x > 0.0 && mod(v_distance, v_dash_array.x + v_dash_array.y) >= v_dash_array.x) discard;
#endif
  fragColor = v_color;
#ifdef STROKE_ANIMATION
  if (u_stroke_animation_progress >= 0.0) {
    float age = fract(u_stroke_animation_progress - v_path_progress);
    fragColor.a *= mix(1.0, 0.28, smoothstep(0.0, 0.24, age));
  }
#endif
#ifdef STROKE_GLOW
#ifdef ROUND_CAP
  float distance = length(v_glow_coord);
#else
  float distance = max(abs(v_glow_coord.x), abs(v_glow_coord.y));
#endif
  if (v_core_radius < 1.0 && distance > v_core_radius) {
    fragColor = shadeGlow(fragColor, v_core_radius, distance);
  }
#endif
}
`;
var LineLayer = class {
  constructor(data, options = {}, arcPaths) {
    this.device = null;
    this.globe = false;
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "line-layer");
    this.elevationScale = new ElevationScale(options);
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.strokeAnimationDuration = options.strokeAnimation?.duration ?? 0;
    this.strokeAnimationDelay = options.strokeAnimation?.delay ?? 0;
    this.cap = options.strokeLinecap ?? "butt";
    this.join = options.strokeLinejoin ?? "miter";
    this.greatCircle = options.curve === "great-circle";
    this.sourcePaths = arcPaths ? [] : readLinePaths(data).map((feature) => feature.map(
      (path) => path.filter(([x, y, z = 0], index) => index === 0 || x !== path[index - 1][0] || y !== path[index - 1][1] || z !== (path[index - 1][2] ?? 0))
    ));
    this.elevated = (arcPaths ?? this.sourcePaths).some((feature) => feature.some(
      (path) => path.some((position) => Boolean(position[2]))
    ));
    this.paths = arcPaths ?? (this.greatCircle ? this.sourcePaths.map((feature) => feature.map(
      (path) => this.elevated ? elevateArcPath(path, 0) : densifyPath(path.map(([x, y]) => [x, y]))
    )) : this.sourcePaths);
    this.widths = resolveFloats(data, options.strokeWidth ?? 1);
    const opacity = resolveOpacity(options);
    this.styles = new FeatureStyles(data, options.featureId, resolveColors(data, options.stroke ?? "#1890ff", opacity), opacity);
    if (options.strokeEnd !== void 0) {
      this.endStyles = new FeatureStyles(data, options.featureId, resolveColors(data, options.strokeEnd, opacity), opacity);
    }
    this.glow = resolveGlow(data, options.glow);
    if (options.strokeDasharray) {
      this.dashArrays = resolveAccessor(data, options.strokeDasharray).map((pattern) => {
        if (pattern == null) return null;
        const [dash, gap] = pattern;
        assert(dash > 0 && gap > 0 && Number.isFinite(dash + gap), "strokeDasharray requires two positive finite lengths", RangeError);
        return [dash, gap];
      });
    }
  }
  build({ device, viewport, invalidate }) {
    this.invalidate = invalidate;
    this.device = device;
    this.buildModel(device, viewport);
  }
  buildModel(device, viewport) {
    const globe = viewport.projection === "globe";
    this.resources.destroy();
    this.styles.detach();
    this.endStyles?.detach();
    this.model = null;
    this.dashBuffer = void 0;
    this.dashViewport = void 0;
    this.globe = globe;
    if (!this.greatCircle) this.paths = globe ? this.sourcePaths.map((feature) => feature.map((path) => {
      if (path.length < 2) return path;
      const sampled = [];
      for (let i = 1; i < path.length; i++) {
        const [x0, y0, z0 = 0] = path[i - 1];
        const [x1, y1, z1 = 0] = path[i];
        sampleGlobeSegment([x0, y0], [x1, y1], (point, t) => {
          sampled.push(this.elevated ? [point[0], point[1], z0 + (z1 - z0) * t] : point);
        });
      }
      sampled.push(path[path.length - 1]);
      return sampled;
    })) : this.sourcePaths;
    let segCount = 0;
    for (const paths of this.paths) {
      for (const path of paths) segCount += Math.max(path.length - 1, 0);
    }
    if (segCount === 0) return;
    const starts = new Float32Array(segCount * 2);
    const ends = new Float32Array(segCount * 2);
    const neighbors = new Float32Array(segCount * 4);
    const elevations = this.elevated ? new Float32Array(segCount * 4) : void 0;
    const segmentWidths = new Float32Array(segCount);
    const segmentGlow = this.glow && new Float32Array(segCount);
    const gradientProgress = this.endStyles && new Float32Array(segCount * 2);
    const offsets = new Uint32Array(this.paths.length + 1);
    const segmentDashes = this.dashArrays && new Float32Array(segCount * 2);
    const pathProgress = this.strokeAnimationDuration > 0 ? new Float32Array(segCount * 2) : void 0;
    this.dashDistances = this.dashArrays && new Float32Array(segCount * 2);
    let segmentIndex = 0;
    for (let f = 0; f < this.paths.length; f++) {
      const width = this.widths[f];
      const phase = f * 0.61803398875 % 1;
      for (const path of this.paths[f]) {
        if (path.length < 2) continue;
        const closed = isClosedPath(path);
        const distances = gradientProgress && lineDistances(path, viewport);
        const totalDistance = distances?.[path.length - 1] || 1;
        for (let j = 0; j < path.length - 1; j++) {
          const positionOffset = segmentIndex * 2;
          starts[positionOffset] = path[j][0];
          starts[positionOffset + 1] = path[j][1];
          ends[positionOffset] = path[j + 1][0];
          ends[positionOffset + 1] = path[j + 1][1];
          const colorOffset = segmentIndex * 4;
          const previous = path[j - 1] ?? (closed ? path[path.length - 2] : path[j]);
          const next = path[j + 2] ?? (closed ? path[1] : path[j + 1]);
          neighbors[colorOffset] = previous[0];
          neighbors[colorOffset + 1] = previous[1];
          neighbors[colorOffset + 2] = next[0];
          neighbors[colorOffset + 3] = next[1];
          if (elevations) {
            elevations[colorOffset] = path[j][2] ?? 0;
            elevations[colorOffset + 1] = path[j + 1][2] ?? 0;
            elevations[colorOffset + 2] = previous[2] ?? 0;
            elevations[colorOffset + 3] = next[2] ?? 0;
          }
          segmentWidths[segmentIndex] = width;
          if (segmentGlow) segmentGlow[segmentIndex] = this.glow.radii[f];
          const dash = this.dashArrays?.[f];
          if (dash) segmentDashes.set(dash, positionOffset);
          if (gradientProgress && distances) {
            gradientProgress[positionOffset] = distances[j] / totalDistance;
            gradientProgress[positionOffset + 1] = distances[j + 1] / totalDistance;
          }
          if (pathProgress) {
            pathProgress[positionOffset] = phase + j / (path.length - 1);
            pathProgress[positionOffset + 1] = phase + (j + 1) / (path.length - 1);
          }
          segmentIndex++;
        }
      }
      offsets[f + 1] = segmentIndex;
    }
    this.dashBuffer = this.dashDistances && this.resources.add(device.createBuffer({
      data: this.dashDistances,
      usage: Buffer2.VERTEX | Buffer2.COPY_DST
    }));
    const corners = [...SEG_CORNERS];
    if (this.cap !== "butt") corners.push(...SEG_CORNERS, ...SEG_CORNERS);
    const joinStart = corners.length / 2;
    if (this.join !== "miter") {
      const steps = this.join === "round" ? 8 : 1;
      for (let step = 0; step < steps; step++) corners.push(0, 0, step / steps, 1, (step + 1) / steps, 1);
    }
    this.model = this.resources.add(new Model4(device, {
      id: this.id,
      vs: VERTEX2,
      fs: FRAGMENT2,
      defines: {
        ...elevations && { ELEVATED: true },
        ...pathProgress && { STROKE_ANIMATION: true },
        ...segmentGlow && { STROKE_GLOW: true },
        ...gradientProgress && { STROKE_GRADIENT: true },
        ...this.dashBuffer && { DASHED: true },
        ...this.cap !== "butt" && { CUSTOM_CAP: true },
        ...this.cap === "round" && { ROUND_CAP: true },
        ...this.join !== "miter" && { CUSTOM_JOIN: true, JOIN_START: joinStart }
      },
      topology: "triangle-list",
      isInstanced: true,
      bufferLayout: [
        { name: "a_start", stepMode: "instance", format: "float32x2" },
        { name: "a_end", stepMode: "instance", format: "float32x2" },
        { name: "a_neighbors", stepMode: "instance", format: "float32x4" },
        ...elevations ? [{ name: "a_elevation", stepMode: "instance", format: "float32x4" }] : [],
        { name: "a_corner", stepMode: "vertex", format: "float32x2" },
        { name: "a_color", stepMode: "instance", format: "float32x4" },
        { name: "a_width", stepMode: "instance", format: "float32" },
        ...segmentGlow ? [{ name: "a_glow_radius", stepMode: "instance", format: "float32" }] : [],
        ...gradientProgress ? [
          { name: "a_end_color", stepMode: "instance", format: "float32x4" },
          { name: "a_gradient_progress", stepMode: "instance", format: "float32x2" }
        ] : [],
        ...pathProgress ? [{ name: "a_path_progress", stepMode: "instance", format: "float32x2" }] : [],
        ...this.dashBuffer ? [
          { name: "a_dash_distance", stepMode: "instance", format: "float32x2" },
          { name: "a_dash_array", stepMode: "instance", format: "float32x2" }
        ] : []
      ],
      vertexCount: corners.length / 2,
      instanceCount: segCount,
      attributes: {
        a_start: this.resources.add(device.createBuffer({ data: starts })),
        a_end: this.resources.add(device.createBuffer({ data: ends })),
        a_neighbors: this.resources.add(device.createBuffer({ data: neighbors })),
        ...elevations && { a_elevation: this.resources.add(device.createBuffer({ data: elevations })) },
        a_corner: this.resources.add(device.createBuffer({ data: Float32Array.from(corners) })),
        a_color: this.resources.add(this.styles.build(device, offsets)),
        a_width: this.resources.add(device.createBuffer({ data: segmentWidths })),
        ...segmentGlow && { a_glow_radius: this.resources.add(device.createBuffer({ data: segmentGlow })) },
        ...gradientProgress && this.endStyles && {
          a_end_color: this.resources.add(this.endStyles.build(device, offsets)),
          a_gradient_progress: this.resources.add(device.createBuffer({ data: gradientProgress }))
        },
        ...pathProgress && { a_path_progress: this.resources.add(device.createBuffer({ data: pathProgress })) },
        ...this.dashBuffer && {
          a_dash_distance: this.dashBuffer,
          a_dash_array: this.resources.add(device.createBuffer({ data: segmentDashes }))
        }
      },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const globe = viewport.projection === "globe";
    if (this.device && !this.greatCircle && globe !== this.globe) this.buildModel(this.device, viewport);
    const model = this.model;
    if (!model) return;
    const uniforms = projectionUniforms(viewport);
    const scale = this.elevated ? this.elevationScale.sample(this.invalidate) : 1;
    if (this.elevated) uniforms.u_elevation_scale = scale;
    if (this.glow) Object.assign(uniforms, this.glow.uniforms);
    if (this.dashArrays && this.dashDistances && this.dashBuffer) {
      const next = viewport;
      if (this.dashElevationScale !== scale || !sameLineProjection(this.dashViewport, next)) {
        updateDashDistances(this.paths, this.dashDistances, this.dashArrays, viewport, scale);
        this.dashBuffer.write(this.dashDistances);
        this.dashViewport = next;
        this.dashElevationScale = scale;
      }
    }
    if (this.strokeAnimationDuration > 0) {
      const now = performance.now();
      this.startedAt ?? (this.startedAt = now);
      const elapsed = now - this.startedAt - this.strokeAnimationDelay;
      uniforms.u_stroke_animation_progress = elapsed < 0 ? -1 : elapsed % this.strokeAnimationDuration / this.strokeAnimationDuration;
      this.invalidate?.();
    }
    model.props.uniforms = uniforms;
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    const scale = this.elevationScale.value;
    for (let f = this.paths.length - 1; f >= 0; f--) {
      if (!this.styles.visibleAt(f) || this.widths[f] <= 0) continue;
      const dash = this.dashArrays?.[f] ?? void 0;
      const styled = this.cap !== "butt" || this.join !== "miter";
      const tolSq = ((this.widths[f] / 2 + 2) * viewport.dpr) ** 2;
      for (const path of this.paths[f]) {
        if (!styled && !dash && hitsProjectedPath(path, pixel, tolSq, viewport, scale)) return f;
        if ((styled || dash || path.length > 2) && hitsStrokePath(path, pixel, this.widths[f], viewport, dash, this.cap, this.join, scale)) return f;
      }
    }
    return null;
  }
  getFeatureId(index) {
    return this.styles.idAt(index);
  }
  hasStableFeatureId(id) {
    return this.styles.hasStableId(id);
  }
  setFeatureStates(updates) {
    this.styles.set(updates, "stroke");
    this.endStyles?.set(updates, "stroke");
    this.invalidate?.();
  }
  setFeatureHighlights(updates) {
    this.styles.set(updates, "stroke", true);
    this.endStyles?.set(updates, "stroke", true);
    this.invalidate?.();
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.styles.detach();
    this.endStyles?.detach();
    this.model = null;
    this.invalidate = void 0;
    this.dashBuffer = void 0;
    this.dashViewport = void 0;
  }
};

// src/layer/arc/arc-layer.ts
var ArcLayer = class extends LineLayer {
  constructor(data, options = {}) {
    const { arcHeight, ...lineOptions } = options;
    const heights = arcHeight === void 0 ? void 0 : resolveFloats(data, arcHeight);
    const paths = readLinePaths(data).map((feature, index) => feature.map((path) => {
      const distinct = path.filter(([x, y, z = 0], i) => i === 0 || x !== path[i - 1][0] || y !== path[i - 1][1] || z !== (path[i - 1][2] ?? 0));
      const height = Math.max(0, heights?.[index] ?? 0);
      if (height > 0 || distinct.some((position) => position[2])) return scaleArcPath(distinct, height);
      return densifyPath(distinct.map(([x, y]) => [x, y]));
    }));
    super(data, {
      ...lineOptions,
      id: options.id ?? "arc-layer",
      curve: "great-circle"
    }, paths);
  }
};

// src/layer/polygon/polygon-layer.ts
import { Model as Model5 } from "@luma.gl/engine";
var EMPTY_BOUNDS = [Infinity, Infinity, -Infinity, -Infinity];
var VERTEX3 = `#version 300 es
in vec4 a_pos;
in vec4 a_color;
in float a_shade;
out vec4 v_color;
${PROJECT_GLSL}
void main(void) {
  gl_Position = projectPosition(a_pos.xy, a_pos.z, a_pos.w);
  v_color = vec4(a_color.rgb * a_shade, a_color.a);
}
`;
var FRAGMENT3 = `#version 300 es
precision highp float;
in vec4 v_color;
#ifdef PATTERN
uniform sampler2D u_pattern;
uniform vec2 u_pattern_size;
uniform vec2 u_pattern_viewport;
#endif
out vec4 fragColor;
void main(void) {
  if (v_color.a < 0.0) discard;
#ifdef PATTERN
  vec2 pixel = vec2(gl_FragCoord.x, u_pattern_viewport.x - gl_FragCoord.y);
  fragColor = v_color * texture(u_pattern, pixel / (u_pattern_size * u_pattern_viewport.y));
#else
  fragColor = v_color;
#endif
}
`;
var PolygonLayer = class {
  constructor(data, options = {}) {
    this.resources = new ResourceTracker();
    this.device = null;
    this.model = null;
    this.id = resolveLayerId(options, "polygon-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.polygons = readPolygons(data);
    this.extruded = options.extruded ?? options.elevation !== void 0;
    const opacity = resolveOpacity(options);
    this.patternUrl = this.extruded ? void 0 : options.fillPatternUrl;
    this.patternSize = options.fillPatternSize;
    this.styles = new FeatureStyles(data, options.featureId, resolveColors(
      data,
      options.fill ?? (this.patternUrl ? "#ffffff" : "#1890ff"),
      opacity
    ), opacity);
    this.elevations = resolveFloats(data, options.elevation ?? 0);
    if (!this.extruded && options.strokeWidth !== void 0) {
      const widths = resolveFloats(data, options.strokeWidth);
      const colors = resolveAccessor(data, options.stroke ?? "#000000");
      const outlineData = tableFromGeoJSON({
        type: "FeatureCollection",
        features: this.polygons.map((polygon, index) => ({
          id: this.styles.idAt(index),
          geometry: { type: "MultiLineString", coordinates: polygon.flat() }
        }))
      });
      this.outline = new LineLayer(outlineData, {
        id: this.id + "-outline",
        opacity,
        strokeWidth: (_, index) => widths[index],
        stroke: (_, index) => colors[index]
      });
    }
  }
  build(context, signal) {
    const { device, viewport, invalidate } = context;
    this.device = device;
    this.invalidate = invalidate;
    if (this.patternUrl && this.data.length > 0) {
      return loadImage(this.patternUrl, signal).then((image) => {
        signal?.throwIfAborted();
        this.pattern?.destroy();
        this.pattern = device.createTexture({
          id: this.id + "-pattern",
          data: image,
          width: image.width,
          height: image.height,
          sampler: { addressModeU: "repeat", addressModeV: "repeat", magFilter: "linear", minFilter: "linear" }
        });
        this.patternSize ?? (this.patternSize = [image.width, image.height]);
        this.buildModel(device, viewport.projection);
        this.outline?.build(context);
      });
    }
    this.buildModel(device, viewport.projection);
    this.outline?.build(context);
  }
  buildModel(device, projection) {
    this.resources.destroy();
    this.styles.detach();
    this.model = null;
    this.projection = projection;
    const mesh = buildPolygonMesh(this.polygons, this.elevations, this.extruded, projection);
    this.mesh = this.extruded ? { positions: mesh.positions, featureIndexes: mesh.featureIndexes } : void 0;
    this.projectedMesh = void 0;
    if (mesh.positions.length === 0) return;
    const offsets = new Uint32Array(this.data.length + 1);
    for (const index of mesh.featureIndexes) offsets[index + 1]++;
    for (let index = 1; index < offsets.length; index++) offsets[index] += offsets[index - 1];
    this.model = this.resources.add(new Model5(device, {
      id: this.id,
      vs: VERTEX3,
      fs: FRAGMENT3,
      defines: this.pattern ? { PATTERN: true } : {},
      ...this.pattern && { bindings: { u_pattern: this.pattern } },
      topology: "triangle-list",
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x4" },
        { name: "a_color", stepMode: "vertex", format: "float32x4" },
        { name: "a_shade", stepMode: "vertex", format: "float32" }
      ],
      vertexCount: mesh.featureIndexes.length,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: mesh.positions })),
        a_color: this.resources.add(this.styles.build(device, offsets)),
        a_shade: this.resources.add(device.createBuffer({ data: mesh.shades }))
      },
      parameters: {
        ...OVER_BLEND,
        depthWriteEnabled: this.extruded,
        depthCompare: "less-equal"
      }
    }));
  }
  draw(renderPass, viewport) {
    if (this.device && viewport.projection !== this.projection) this.buildModel(this.device, viewport.projection);
    const model = this.model;
    if (!model) return;
    model.props.uniforms = {
      ...projectionUniforms(viewport),
      ...this.pattern && { u_pattern_size: this.patternSize, u_pattern_viewport: [viewport.height, viewport.dpr] }
    };
    model.draw(renderPass);
    this.outline?.draw(renderPass, viewport);
  }
  /** Screen-space even-odd rule: all rings count together, holes cancel out automatically. */
  pick(pixel, viewport) {
    const hit = this.pickDepth(pixel, viewport);
    if (hit !== void 0) return hit?.featureIndex ?? null;
    const outline = this.outline?.pick(pixel, viewport);
    if (outline != null) return outline;
    if (this.polygons.length === 0) return null;
    const prototype = Object.getPrototypeOf(viewport);
    const canPreFilter = prototype === WebMercatorViewport.prototype && viewport.pitch === 0 || prototype === CartesianViewport.prototype || prototype === GlobeViewport.prototype;
    let x = 0;
    let y = 0;
    let useBounds = false;
    if (canPreFilter) {
      [x, y] = viewport.unproject(pixel);
      const finite = Number.isFinite(x) && Number.isFinite(y);
      if (viewport.projection === "globe" && !finite) return null;
      useBounds = finite;
      if (useBounds && viewport.projection !== "globe") {
        const [px, py] = viewport.project([x, y]);
        useBounds = Math.abs(px - pixel[0]) <= 1 && Math.abs(py - pixel[1]) <= 1;
      }
    }
    const bounds = useBounds ? this.featureBounds() : void 0;
    const wraps = viewport.projection === "globe" || viewport instanceof WebMercatorViewport && viewport.wrapLongitude;
    for (let f = this.polygons.length - 1; f >= 0; f--) {
      if (!this.styles.visibleAt(f)) continue;
      if (bounds) {
        const o = f * 4;
        if (y + 1e-9 < bounds[o + 1] || y - 1e-9 > bounds[o + 3]) continue;
        const minX = bounds[o];
        const maxX = bounds[o + 2];
        if (!wraps) {
          if (x + 1e-9 < minX || x - 1e-9 > maxX) continue;
        } else if (maxX - minX < 180) {
          const lng = x + 360 * Math.round(((minX + maxX) / 2 - x) / 360);
          if (lng + 1e-9 < minX || lng - 1e-9 > maxX) continue;
        }
      }
      let inside = false;
      for (const rings of this.polygons[f]) {
        if (containsProjectedPolygon(rings, pixel, viewport)) inside = !inside;
      }
      if (inside) return f;
    }
    return null;
  }
  featureBounds() {
    if (this.bboxes) return this.bboxes;
    const bounds = new Float64Array(this.polygons.length * 4);
    for (let f = 0; f < this.polygons.length; f++) {
      bounds.set(coordinateBounds(this.polygons[f]) ?? EMPTY_BOUNDS, f * 4);
    }
    return this.bboxes = bounds;
  }
  pickDepth(pixel, viewport) {
    if (!this.mesh || !("viewProjectionMatrix" in viewport)) return void 0;
    const { positions, featureIndexes } = this.mesh;
    if (this.projectedMesh?.viewport !== viewport) {
      const vertices2 = new Float64Array(featureIndexes.length * 4);
      for (let index2 = 0; index2 < featureIndexes.length; index2++) {
        const offset = index2 * 4;
        vertices2.set(meshVertexClip(
          viewport,
          [positions[offset], positions[offset + 1]],
          positions[offset + 2],
          0,
          0,
          positions[offset + 3]
        ), offset);
      }
      this.projectedMesh = { viewport, vertices: vertices2 };
    }
    const { vertices } = this.projectedMesh;
    const point = meshPickPoint(pixel, viewport);
    let index = null;
    let depth = Infinity;
    for (let triangle = featureIndexes.length - 3; triangle >= 0; triangle -= 3) {
      const feature = featureIndexes[triangle];
      if (!this.styles.visibleAt(feature)) continue;
      const candidate = meshTriangleDepth(vertices, triangle * 4, point);
      if (candidate < depth) {
        depth = candidate;
        index = feature;
      }
    }
    return index === null ? null : { featureIndex: index, depth };
  }
  getFeatureId(index) {
    return this.styles.idAt(index);
  }
  hasStableFeatureId(id) {
    return this.styles.hasStableId(id);
  }
  setFeatureStates(updates) {
    this.styles.set(updates, "fill");
    this.outline?.setFeatureStates(updates);
    this.invalidate?.();
  }
  setFeatureHighlights(updates) {
    this.styles.set(updates, "fill", true);
    this.outline?.setFeatureHighlights(updates);
    this.invalidate?.();
  }
  destroy() {
    this.outline?.destroy();
    this.resources.destroy();
    this.pattern?.destroy();
    this.pattern = void 0;
    this.styles.detach();
    this.device = null;
    this.invalidate = void 0;
    this.model = null;
    this.mesh = void 0;
    this.projectedMesh = void 0;
    this.bboxes = void 0;
  }
};

// src/layer/utils/s2.ts
function parseS2Id(value, format) {
  let id;
  if (typeof value === "string") {
    if (format === "token") {
      if (!/^[\da-f]{1,16}$/i.test(value)) return void 0;
      id = BigInt(`0x${value.padEnd(16, "0")}`);
    } else {
      if (!/^\d{1,20}$/.test(value)) return void 0;
      id = BigInt(value);
    }
  } else if (typeof value === "bigint") {
    id = value;
  } else if (typeof value === "number" && Number.isSafeInteger(value)) {
    id = BigInt(value);
  } else {
    return void 0;
  }
  if (id > 0n && id >> 61n < 6n && (id & -id & 0x1555555555555555n) !== 0n) return id;
}
function s2Token(id) {
  return id.toString(16).padStart(16, "0").replace(/0+$/, "");
}
var POS_TO_IJ = [[0, 1, 3, 2], [0, 2, 3, 1], [3, 2, 0, 1], [3, 1, 0, 2]];
var POS_TO_ORIENTATION = [1, 0, 0, 3];
var TO_DEGREES = 180 / Math.PI;
function stToUv(s) {
  return s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) ** 2) / 3;
}
function facePoint(face, u, v) {
  switch (face) {
    case 0:
      return [1, u, v];
    case 1:
      return [-u, 1, v];
    case 2:
      return [-u, -v, 1];
    case 3:
      return [-1, -v, -u];
    case 4:
      return [v, -1, -u];
    default:
      return [v, u, -1];
  }
}
function s2CellRing(id) {
  const face = Number(id >> 61n);
  const marker = id & -id;
  let orientation2 = face & 1;
  let i = 0;
  let j = 0;
  let size = 1;
  for (let shift = 59n; shift > 0n && 1n << shift > marker; shift -= 2n) {
    const position = Number(id >> shift & 3n);
    const ij = POS_TO_IJ[orientation2][position];
    orientation2 ^= POS_TO_ORIENTATION[position];
    i = i * 2 + (ij >> 1);
    j = j * 2 + (ij & 1);
    size *= 2;
  }
  const u0 = stToUv(i / size);
  const v0 = stToUv(j / size);
  const u1 = stToUv((i + 1) / size);
  const v1 = stToUv((j + 1) / size);
  const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const steps = Math.max(1, 64 / size);
  const ring = [];
  const append = (u, v, alongU = u, alongV = v) => {
    const [x, y, z] = facePoint(face, u, v);
    const [lngX, lngY] = x === 0 && y === 0 ? facePoint(face, alongU, alongV) : [x, y];
    let lng = Math.atan2(lngY, lngX) * TO_DEGREES;
    const previous = ring[ring.length - 1]?.[0] ?? lng;
    lng += 360 * Math.round((previous - lng) / 360);
    ring.push([lng, Math.atan2(z, Math.hypot(x, y)) * TO_DEGREES]);
  };
  for (let edge = 0; edge < 4; edge++) {
    const [u, v] = corners[edge];
    const [nextU, nextV] = corners[(edge + 1) % 4];
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      append(u + (nextU - u) * t, v + (nextV - v) * t, nextU, nextV);
    }
    if (nextU === 0 && nextV === 0 && (face === 2 || face === 5)) append(0, 0, u, v);
  }
  const [firstLng, firstLat] = ring[0];
  const turn = Math.round((ring[ring.length - 1][0] - firstLng) / 360);
  if (turn) {
    const pole = face === 2 ? 90 : -90;
    const endLng = firstLng + 360 * turn;
    ring.push([endLng, firstLat], [endLng, pole], [firstLng, pole]);
  }
  ring.push(ring[0]);
  return ring;
}

// src/layer/s2/s2-layer.ts
var S2Layer = class extends PolygonLayer {
  constructor(rows, options) {
    const { field, idFormat = "token", ...style } = options;
    super(tableFromGeoJSON({
      type: "FeatureCollection",
      features: rows.map((row, index) => {
        const value = typeof field === "function" ? field(row, index) : row[field];
        const id = parseS2Id(value, idFormat);
        assert(id !== void 0, `Invalid S2 cell ID at row ${index}`);
        return {
          id: s2Token(id),
          geometry: { type: "Polygon", coordinates: [s2CellRing(id)] },
          // Arrow's inferred column must have a single type and cannot store unsigned BigInts as Int64.
          properties: typeof field === "string" ? { ...row, [field]: String(value) } : row
        };
      })
    }), { ...style, id: style.id ?? "s2-layer" });
  }
};

// src/layer/heatmap/heatmap-layer.ts
import { Model as Model6 } from "@luma.gl/engine";

// src/layer/heatmap/ramp.ts
var DEFAULT_RAMP = [
  "#0000ff00",
  "#0000ff",
  "#00ffff",
  "#00ff00",
  "#ffff00",
  "#ff0000"
];
function buildColorizeFragment(ramp) {
  assert(
    Array.isArray(ramp) && ramp.length >= 2,
    "heatmap.colorRamp must be an array of at least two colors or stops"
  );
  const evenlySpaced = typeof ramp[0] === "string" || Array.isArray(ramp[0]);
  let previous = -1;
  const stops = Array.from(ramp, (entry, i) => {
    const path = `heatmap.colorRamp[${i}]`;
    const isColor = typeof entry === "string" || Array.isArray(entry);
    assert(isColor === evenlySpaced, `${path} must not mix colors and stops`);
    assert(isColor || entry && typeof entry === "object", `${path} must be a color or stop`);
    const position = isColor ? i / (ramp.length - 1) : entry.position;
    assert(Number.isFinite(position) && position >= 0 && position <= 1, `${path}.position must be in [0, 1]`);
    assert(position > previous, `${path}.position must be strictly increasing`);
    previous = position;
    const color = isColor ? entry : entry.color;
    assert(typeof color === "string" || Array.isArray(color), `${path}.color must be a hex color or RGBA tuple`);
    return { position: position.toExponential(), color: parseColor(color) };
  });
  const declares = stops.map(({ color }, i) => `const vec4 RAMP_${i} = vec4(${color.map((v) => v.toFixed(4)).join(", ")});`).join("\n");
  const mixes = stops.slice(1).map(({ position: end }, i) => {
    const start = stops[i].position;
    return `if (density >= ${end}) c = RAMP_${i + 1};
  else if (density > ${start}) c = mix(c, RAMP_${i + 1}, (density - ${start}) / (${end} - ${start}));`;
  }).join("\n  ");
  return `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_density;
uniform float u_opacity;
uniform float u_globe_radius;
uniform vec2 u_globe_center;
out vec4 fragColor;
${declares}
void main(void) {
  if (u_globe_radius > 0.0 && distance(gl_FragCoord.xy, u_globe_center) > u_globe_radius) discard;
  float density = texture(u_density, v_uv).r;
  if (density <= 0.0) discard;
  vec4 c = RAMP_0;
  ${mixes}
  fragColor = vec4(c.rgb, c.a * u_opacity);
}
`;
}

// src/layer/heatmap/heatmap-layer.ts
var SPLAT_VERTEX = `#version 300 es
in vec2 a_pos;
in float a_weight;
uniform float u_radius;
out float v_weight;
${PROJECT_GLSL}
void main(void) {
  gl_Position = screenToNdc(projectToScreen(a_pos));
  gl_PointSize = u_radius * u_dpr * 2.0;
  v_weight = a_weight;
}
`;
var SPLAT_FRAGMENT = `#version 300 es
precision highp float;
uniform float u_intensity;
in float v_weight;
out vec4 fragColor;
void main(void) {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float f = 1.0 - d;
  fragColor = vec4(f * f * u_intensity * v_weight, 0.0, 0.0, 1.0);
}
`;
var COLORIZE_VERTEX = `#version 300 es
out vec2 v_uv;
void main(void) {
  vec2 pos = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  v_uv = (pos + 1.0) * 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;
var HeatmapLayer = class {
  constructor(data, options = {}) {
    this.pickable = false;
    this.splatResources = new ResourceTracker();
    this.targetResources = new ResourceTracker();
    this.device = null;
    this.fbo = null;
    this.splatModel = null;
    this.colorizeModel = null;
    this.id = resolveLayerId(options, "heatmap-layer");
    this.data = data;
    this.positions = extractPositions(data);
    this.weights = resolveFloats(data, options.weight ?? 1);
    this.radius = options.radius ?? 30;
    this.intensity = options.intensity ?? 0.05;
    this.opacity = resolveOpacity(options);
    this.visible = resolveVisible(options);
    this.colorizeFragment = buildColorizeFragment(options.colorRamp ?? DEFAULT_RAMP);
  }
  build({ device }) {
    this.splatResources.destroy();
    this.targetResources.destroy();
    this.fbo = null;
    this.colorizeModel = null;
    this.device = device;
    if (this.positions.length === 0) return;
    this.splatModel = this.splatResources.add(new Model6(device, {
      id: `${this.id}-splat`,
      vs: SPLAT_VERTEX,
      fs: SPLAT_FRAGMENT,
      topology: "point-list",
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x2" },
        { name: "a_weight", stepMode: "vertex", format: "float32" }
      ],
      vertexCount: this.positions.length / 2,
      attributes: {
        a_pos: this.splatResources.add(device.createBuffer({ data: this.positions })),
        a_weight: this.splatResources.add(device.createBuffer({ data: this.weights }))
      },
      // Accumulation pass: additive blending. luma only sets blendFunc when operation is passed explicitly;
      // otherwise it falls back to the WebGL default (SRC_ALPHA, 1-SRC_ALPHA), where alpha=1 splats overwrite everything
      parameters: {
        blend: true,
        blendColorOperation: "add",
        blendColorSrcFactor: "one",
        blendColorDstFactor: "one",
        blendAlphaOperation: "add",
        blendAlphaSrcFactor: "one",
        blendAlphaDstFactor: "one"
      }
    }));
  }
  draw(renderPass, viewport) {
    const device = this.device;
    const splat = this.splatModel;
    if (!device || !splat) return;
    const vp = viewport;
    if (!this.fbo || this.fbo.width !== vp.width || this.fbo.height !== vp.height) {
      this.rebuildTargets(device, vp.width, vp.height);
    }
    const accPass = device.beginRenderPass({ framebuffer: this.fbo, clearColor: [0, 0, 0, 0] });
    splat.props.uniforms = {
      ...projectionUniforms(vp),
      u_radius: this.radius,
      u_intensity: this.intensity
    };
    splat.draw(accPass);
    accPass.end();
    const colorize = this.colorizeModel;
    const globe = vp instanceof GlobeViewport ? vp : void 0;
    const [centerX, centerY] = globe?.centerPixel ?? [0, 0];
    colorize.props.uniforms = {
      u_opacity: this.opacity,
      u_globe_radius: globe?.radius ?? 0,
      u_globe_center: [centerX, vp.height - centerY]
    };
    colorize.draw(renderPass);
  }
  /** The heatmap is a continuous screen-space field; no features to pick. */
  pick() {
    return null;
  }
  rebuildTargets(device, width, height) {
    this.targetResources.destroy();
    this.fbo = this.targetResources.add(device.createFramebuffer({
      width,
      height,
      colorAttachments: ["rgba8unorm"]
    }));
    this.colorizeModel = this.targetResources.add(new Model6(device, {
      id: `${this.id}-colorize`,
      vs: COLORIZE_VERTEX,
      fs: this.colorizeFragment,
      topology: "triangle-list",
      vertexCount: 3,
      bindings: { u_density: this.fbo.colorAttachments[0] },
      // Splat accumulation uses separate additive blending; screen compositing uses standard over blending
      parameters: OVER_BLEND
    }));
  }
  destroy() {
    this.targetResources.destroy();
    this.colorizeModel = null;
    this.splatResources.destroy();
    this.splatModel = null;
    this.fbo = null;
    this.device = null;
  }
};

// src/layer/wind/wind-layer.ts
import { Buffer as Buffer3 } from "@luma.gl/core";
import { Model as Model7 } from "@luma.gl/engine";

// src/layer/wind/utils.ts
import { addMetersToLngLat as offsetMeters } from "@math.gl/geospatial/web-mercator";
function buildWindField(positions, u, v) {
  const longitudes = [...new Set(Array.from({ length: u.length }, (_, i) => positions[i * 2]))].sort(
    (a, b) => a - b
  );
  const latitudes = [...new Set(Array.from({ length: v.length }, (_, i) => positions[i * 2 + 1]))].sort(
    (a, b) => a - b
  );
  const longitudeIndex = new Map(longitudes.map((value, index) => [value, index]));
  const latitudeIndex = new Map(latitudes.map((value, index) => [value, index]));
  const gridU = new Float32Array(longitudes.length * latitudes.length).fill(Number.NaN);
  const gridV = new Float32Array(gridU.length).fill(Number.NaN);
  for (let index = 0; index < u.length; index++) {
    const x = longitudeIndex.get(positions[index * 2]);
    const y = latitudeIndex.get(positions[index * 2 + 1]);
    gridU[y * longitudes.length + x] = u[index];
    gridV[y * longitudes.length + x] = v[index];
  }
  let hasCompleteCell = false;
  for (let y = 0; y < latitudes.length - 1 && !hasCompleteCell; y++) {
    for (let x = 0; x < longitudes.length - 1; x++) {
      const indexes = [
        y * longitudes.length + x,
        y * longitudes.length + x + 1,
        (y + 1) * longitudes.length + x,
        (y + 1) * longitudes.length + x + 1
      ];
      if (indexes.every(
        (index) => Number.isFinite(gridU[index]) && Number.isFinite(gridV[index])
      )) {
        hasCompleteCell = true;
        break;
      }
    }
  }
  assert(hasCompleteCell, "Wind layer requires at least one complete 2x2 grid cell");
  return {
    units: "m/s",
    west: longitudes[0],
    south: latitudes[0],
    east: longitudes[longitudes.length - 1],
    north: latitudes[latitudes.length - 1],
    columns: longitudes.length,
    rows: latitudes.length,
    longitudes,
    latitudes,
    u: gridU,
    v: gridV
  };
}
function sampleWind(field, longitude, latitude) {
  if (longitude < field.west || longitude > field.east || latitude < field.south || latitude > field.north) {
    return null;
  }
  const x = findInterval(field.longitudes, longitude);
  const y = findInterval(field.latitudes, latitude);
  if (!x || !y) return null;
  const [x0, tx] = x;
  const [y0, ty] = y;
  const indexes = [
    y0 * field.columns + x0,
    y0 * field.columns + x0 + 1,
    (y0 + 1) * field.columns + x0,
    (y0 + 1) * field.columns + x0 + 1
  ];
  if (indexes.some((index) => !Number.isFinite(field.u[index]) || !Number.isFinite(field.v[index]))) {
    return null;
  }
  const interpolate2 = (values) => {
    const top = values[indexes[0]] * (1 - tx) + values[indexes[1]] * tx;
    const bottom = values[indexes[2]] * (1 - tx) + values[indexes[3]] * tx;
    return top * (1 - ty) + bottom * ty;
  };
  return [interpolate2(field.u), interpolate2(field.v)];
}
function addMetersToLngLat(longitude, latitude, eastMeters, northMeters) {
  const position = offsetMeters([longitude, latitude], [eastMeters, northMeters]);
  return [position[0], position[1]];
}
function advectWind(field, longitude, latitude, deltaSeconds, timeScale) {
  const first = sampleWind(field, longitude, latitude);
  if (!first) return null;
  const halfStep = addMetersToLngLat(
    longitude,
    latitude,
    first[0] * deltaSeconds * timeScale * 0.5,
    first[1] * deltaSeconds * timeScale * 0.5
  );
  const middle = sampleWind(field, halfStep[0], halfStep[1]);
  if (!middle) return null;
  return addMetersToLngLat(
    longitude,
    latitude,
    middle[0] * deltaSeconds * timeScale,
    middle[1] * deltaSeconds * timeScale
  );
}
function findInterval(values, value) {
  if (values.length < 2 || value < values[0] || value > values[values.length - 1]) return null;
  let low = 0;
  let high = values.length - 1;
  while (low + 1 < high) {
    const middle = low + high >> 1;
    if (values[middle] <= value) low = middle;
    else high = middle;
  }
  const span = values[low + 1] - values[low];
  return [low, span === 0 ? 0 : (value - values[low]) / span];
}
function random01(index, salt) {
  const value = Math.sin((index + 1) * (12.9898 + salt * 17.23)) * 43758.5453;
  return value - Math.floor(value);
}

// src/layer/wind/wind-layer.ts
var VERTEX4 = `#version 300 es
in vec2 a_pos;
in vec2 a_velocity;
in float a_size;
in vec4 a_color;
in float a_opacity;
uniform float u_trail_length;
out vec4 v_color;
out vec2 v_direction;
out float v_sprite_size;
out float v_width;
out float v_trail_length;
${PROJECT_GLSL}
void main(void) {
  float speed = length(a_velocity);
  vec3 screen = projectToScreen(a_pos);
  vec2 direction = vec2(0.0);
  if (speed > 0.0) {
    vec2 next = projectToScreen(a_pos + a_velocity / speed * 0.01).xy;
    vec2 delta = next - screen.xy;
    direction = delta / max(length(delta), 1e-6);
  }
  float trailLength = u_trail_length * u_dpr;
  float width = a_size * u_dpr;
  float spriteSize = max(trailLength, width);
  screen.xy -= direction * trailLength * 0.5;
  gl_Position = screenToNdc(screen);
  gl_PointSize = speed > 0.0 ? spriteSize : 0.0;
  v_color = vec4(a_color.rgb, a_color.a * a_opacity);
  v_direction = direction;
  v_sprite_size = spriteSize;
  v_width = width;
  v_trail_length = trailLength;
}
`;
var FRAGMENT4 = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_direction;
in float v_sprite_size;
in float v_width;
in float v_trail_length;
out vec4 fragColor;
void main(void) {
  // WebGL gl_PointCoord is y-down like screen coordinates, so no extra flip is needed.
  vec2 p = (gl_PointCoord - 0.5) * v_sprite_size;
  float along = dot(p, v_direction);
  float across = abs(dot(p, vec2(-v_direction.y, v_direction.x)));
  float halfLength = v_trail_length * 0.5;
  float halfWidth = v_width * 0.5;
  if (abs(along) > halfLength || across > halfWidth) discard;
  float tail = smoothstep(-halfLength, halfLength, along);
  float edge = 1.0 - smoothstep(halfWidth * 0.35, halfWidth, across);
  fragColor = vec4(v_color.rgb, v_color.a * tail * edge);
}
`;
var WindLayer = class {
  constructor(data, options = {}) {
    this.pickable = false;
    this.seedIndex = 0;
    this.lastFrame = 0;
    this.resources = new ResourceTracker();
    this.positionBuffer = null;
    this.velocityBuffer = null;
    this.opacityBuffer = null;
    this.model = null;
    this.invalidate = () => {
    };
    this.id = resolveLayerId(options, "wind-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    const sourcePositions = extractPositions(data);
    const u = resolveFloats(data, options.u ?? { field: "u", fallback: 0 });
    const v = resolveFloats(data, options.v ?? { field: "v", fallback: 0 });
    const sourceSizes = resolveFloats(data, options.strokeWidth ?? 2);
    const sourceColors = resolveColors(
      data,
      options.stroke ?? "#1890ff",
      resolveOpacity(options)
    );
    this.field = data.length === 0 ? null : buildWindField(sourcePositions, u, v);
    const particleCount = this.field ? options.particleCount ?? 1200 : 0;
    this.positions = new Float32Array(particleCount * 2);
    this.velocities = new Float32Array(particleCount * 2);
    this.sizes = new Float32Array(particleCount);
    this.colors = new Float32Array(particleCount * 4);
    this.opacities = new Float32Array(particleCount);
    this.ages = new Float32Array(particleCount);
    this.maxAges = new Float32Array(particleCount);
    this.speedFactor = options.speedFactor ?? 1e4;
    this.trailLength = options.trailLengthPixels ?? 12;
    if (!this.field) return;
    for (let index = 0; index < particleCount; index++) {
      const sourceIndex = index % data.length;
      this.sizes[index] = sourceSizes[sourceIndex];
      this.colors.set(sourceColors.subarray(sourceIndex * 4, sourceIndex * 4 + 4), index * 4);
      this.maxAges[index] = 4 + random01(index, 3) * 8;
      this.seedParticle(index, this.field);
    }
  }
  build({ device, invalidate }) {
    if (!this.field) return;
    this.invalidate = invalidate;
    this.resources.destroy();
    this.positionBuffer = this.resources.add(device.createBuffer({
      data: this.positions,
      usage: Buffer3.VERTEX | Buffer3.COPY_DST
    }));
    this.velocityBuffer = this.resources.add(device.createBuffer({
      data: this.velocities,
      usage: Buffer3.VERTEX | Buffer3.COPY_DST
    }));
    this.opacityBuffer = this.resources.add(device.createBuffer({
      data: this.opacities,
      usage: Buffer3.VERTEX | Buffer3.COPY_DST
    }));
    this.model = this.resources.add(new Model7(device, {
      id: this.id,
      vs: VERTEX4,
      fs: FRAGMENT4,
      topology: "point-list",
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x2" },
        { name: "a_velocity", stepMode: "vertex", format: "float32x2" },
        { name: "a_size", stepMode: "vertex", format: "float32" },
        { name: "a_color", stepMode: "vertex", format: "float32x4" },
        { name: "a_opacity", stepMode: "vertex", format: "float32" }
      ],
      vertexCount: this.positions.length / 2,
      attributes: {
        a_pos: this.positionBuffer,
        a_velocity: this.velocityBuffer,
        a_size: this.resources.add(device.createBuffer({ data: this.sizes })),
        a_color: this.resources.add(device.createBuffer({ data: this.colors })),
        a_opacity: this.opacityBuffer
      },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const model = this.model;
    if (!model || !this.field) return;
    this.advance(performance.now(), this.field);
    model.props.uniforms = {
      ...projectionUniforms(viewport),
      u_trail_length: this.trailLength
    };
    model.draw(renderPass);
    this.invalidate();
  }
  pick() {
    return null;
  }
  destroy() {
    this.resources.destroy();
    this.model = null;
    this.positionBuffer = null;
    this.velocityBuffer = null;
    this.opacityBuffer = null;
    this.invalidate = () => {
    };
  }
  advance(now, field) {
    if (this.lastFrame === 0) {
      this.lastFrame = now;
      return;
    }
    const delta = Math.min((now - this.lastFrame) / 1e3, 0.05);
    this.lastFrame = now;
    for (let index = 0; index < this.positions.length / 2; index++) {
      if (this.ages[index] < 0) {
        this.ages[index] -= delta;
        this.opacities[index] = Math.max(0, 1 + this.ages[index] / 0.8);
        if (this.ages[index] <= -0.8) this.seedParticle(index, field);
        continue;
      }
      const offset = index * 2;
      const wind = sampleWind(field, this.positions[offset], this.positions[offset + 1]);
      if (!wind || Math.hypot(wind[0], wind[1]) < 0.01) {
        this.startFadeOut(index);
        continue;
      }
      const next = advectWind(
        field,
        this.positions[offset],
        this.positions[offset + 1],
        delta,
        this.speedFactor
      );
      if (!next) {
        this.startFadeOut(index);
        continue;
      }
      this.velocities[offset] = next[0] - this.positions[offset];
      this.velocities[offset + 1] = next[1] - this.positions[offset + 1];
      this.positions[offset] = next[0];
      this.positions[offset + 1] = next[1];
      this.ages[index] += delta;
      this.opacities[index] = Math.max(
        0,
        Math.min(this.ages[index] / 0.3, (this.maxAges[index] - this.ages[index]) / 0.8)
      );
      if (this.ages[index] >= this.maxAges[index]) this.seedParticle(index, field);
    }
    this.positionBuffer?.write(this.positions);
    this.velocityBuffer?.write(this.velocities);
    this.opacityBuffer?.write(this.opacities);
  }
  seedParticle(index, field) {
    const offset = index * 2;
    const seed = this.seedIndex++;
    this.positions[offset] = field.west + (field.east - field.west) * random01(seed, 1);
    this.positions[offset + 1] = field.south + (field.north - field.south) * random01(seed, 2);
    const wind = sampleWind(field, this.positions[offset], this.positions[offset + 1]);
    const direction = wind ? addMetersToLngLat(this.positions[offset], this.positions[offset + 1], wind[0], wind[1]) : null;
    this.velocities[offset] = direction ? direction[0] - this.positions[offset] : 0;
    this.velocities[offset + 1] = direction ? direction[1] - this.positions[offset + 1] : 0;
    this.ages[index] = 0;
    this.opacities[index] = 0;
  }
  startFadeOut(index) {
    this.ages[index] = Math.min(-1e-6, (this.opacities[index] - 1) * 0.8);
  }
};

// src/layer/cell-layer.ts
import { Model as Model8 } from "@luma.gl/engine";
var VERTEX5 = `#version 300 es
in vec3 a_pos;
in vec4 a_color;
out vec4 v_color;
${PROJECT_GLSL}
void main(void) {
  gl_Position = screenToNdc(projectToScreen(a_pos.xy, 0.0, a_pos.z));
  v_color = a_color;
}
`;
var FRAGMENT5 = `#version 300 es
precision highp float;
in vec4 v_color;
out vec4 fragColor;
void main(void) {
  fragColor = v_color;
}
`;
var CellLayer = class {
  constructor(data, options, defaultId, layout) {
    this.device = null;
    this.globe = false;
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, defaultId);
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.cells = aggregateCells(
      extractPositions(data),
      resolveFloats(data, options.weight ?? 1),
      layout.key,
      layout.ring
    );
    this.colors = resolveColorsFrom(
      (i) => this.cells[i].stats,
      this.cells.length,
      options.fill ?? "#1890ff",
      resolveOpacity(options)
    );
  }
  build({ device, viewport }) {
    this.device = device;
    this.buildModel(device, viewport.projection === "globe");
  }
  buildModel(device, globe) {
    this.resources.destroy();
    this.model = null;
    this.globe = globe;
    const { positions, vertColors } = buildCellVertices(this.cells, this.colors, globe);
    if (positions.length === 0) return;
    this.model = this.resources.add(new Model8(device, {
      id: this.id,
      vs: VERTEX5,
      fs: FRAGMENT5,
      topology: "triangle-list",
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x3" },
        { name: "a_color", stepMode: "vertex", format: "float32x4" }
      ],
      vertexCount: positions.length / 3,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: positions })),
        a_color: this.resources.add(device.createBuffer({ data: vertColors }))
      },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const globe = viewport.projection === "globe";
    if (this.device && globe !== this.globe) this.buildModel(this.device, globe);
    const model = this.model;
    if (!model) return;
    model.props.uniforms = projectionUniforms(viewport);
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    return pickCell(this.cells, pixel, viewport);
  }
  getFeatureProperties(index) {
    return this.cells[index].stats;
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.model = null;
  }
};

// src/layer/grid/grid-layer.ts
var GridLayer = class extends CellLayer {
  constructor(data, options = {}) {
    const size = options.cellSizeMeters ?? 5e4;
    super(data, options, "grid-layer", {
      key: (x, y) => `${Math.floor(x / size)}:${Math.floor(y / size)}`,
      ring: (key) => {
        const [i, j] = key.split(":").map(Number);
        const left = i * size;
        const top = j * size;
        const right = (i + 1) * size;
        const bottom = (j + 1) * size;
        return [[left, top], [right, top], [right, bottom], [left, bottom]];
      }
    });
  }
};

// src/layer/hexagon/hex.ts
function hexKey(x, y, r) {
  const q = (Math.sqrt(3) / 3 * x - y / 3) / r;
  const rr = 2 / 3 * y / r;
  const cx = q;
  const cz = rr;
  const cy = -cx - cz;
  let rx = Math.round(cx);
  const ry = Math.round(cy);
  let rz = Math.round(cz);
  const dx = Math.abs(rx - cx);
  const dy = Math.abs(ry - cy);
  const dz = Math.abs(rz - cz);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dz >= dy) rz = -rx - ry;
  return `${rx}:${rz}`;
}
function hexCenter(key, r) {
  const [q, rr] = key.split(":").map(Number);
  return [r * Math.sqrt(3) * (q + rr / 2), r * 1.5 * rr];
}
function hexCorners(cx, cy, r) {
  const out = [];
  for (let k = 0; k < 6; k++) {
    const theta = Math.PI / 6 + Math.PI / 3 * k;
    out.push([cx + r * Math.cos(theta), cy + r * Math.sin(theta)]);
  }
  return out;
}

// src/layer/hexagon/hexagon-layer.ts
var HexagonLayer = class extends CellLayer {
  constructor(data, options = {}) {
    const radius = options.radius ?? 5e4;
    super(data, options, "hexagon-layer", {
      key: (x, y) => hexKey(x, y, radius),
      ring: (key) => {
        const [x, y] = hexCenter(key, radius);
        return hexCorners(x, y, radius);
      }
    });
  }
};

// src/layer/cluster/cluster-layer.ts
import { Model as Model9 } from "@luma.gl/engine";
import Supercluster from "supercluster";
var WORLD_BBOX = [-180, -85, 180, 85];
var ClusterLayer = class {
  constructor(data, options = {}) {
    this.features = [];
    this.positions = new Float32Array(0);
    this.sizes = new Float32Array(0);
    this.colors = new Float32Array(0);
    this.clusteredZoom = -1;
    this.modelResources = new ResourceTracker();
    this.device = null;
    this.model = null;
    this.id = resolveLayerId(options, "cluster-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.maxZoom = options.maxClusterZoom ?? 16;
    this.radiusOption = options.radius ?? 5;
    this.colorOption = options.fill ?? "#1890ff";
    this.opacity = resolveOpacity(options);
    const positions = extractPositions(data);
    const features = [];
    for (let i = 0; i < data.length; i++) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [positions[i * 2], positions[i * 2 + 1]] },
        properties: getProperties(data, i) ?? {}
      });
    }
    this.index = new Supercluster({
      radius: options.clusterRadius ?? 40,
      maxZoom: this.maxZoom,
      minPoints: options.minPoints ?? 2
    });
    this.index.load(features);
    this.applyClusters(0);
  }
  build({ device }) {
    this.modelResources.destroy();
    this.device = device;
    this.model = this.createModel(device);
  }
  draw(renderPass, viewport) {
    const vp = viewport;
    const zoom = Math.max(0, Math.min(this.maxZoom + 1, Math.floor(vp.zoom)));
    if (zoom !== this.clusteredZoom) this.applyClusters(zoom);
    const model = this.model;
    if (!model) return;
    model.props.uniforms = projectionUniforms(vp);
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    return pickPoint(this.positions, pixel, viewport, this.sizes);
  }
  getFeatureProperties(index) {
    return this.features[index].properties;
  }
  destroy() {
    this.modelResources.destroy();
    this.model = null;
    this.device = null;
  }
  /** Gets clusters at the given zoom and rebuilds render data. */
  applyClusters(zoom) {
    this.clusteredZoom = zoom;
    this.features = this.index.getClusters(WORLD_BBOX, zoom).map(
      (feature) => {
        const properties = feature.properties ?? {};
        const rest = { ...properties };
        const cluster = rest.cluster;
        const clusterId = rest.cluster_id;
        const pointCount = rest.point_count;
        delete rest.cluster;
        delete rest.cluster_id;
        delete rest.point_count;
        delete rest.point_count_abbreviated;
        return {
          ...feature,
          properties: cluster ? { ...rest, isCluster: true, clusterId, pointCount } : { ...rest, isCluster: false }
        };
      }
    );
    const n = this.features.length;
    this.positions = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const [lng, lat] = this.features[i].geometry.coordinates;
      this.positions[i * 2] = lng;
      this.positions[i * 2 + 1] = lat;
    }
    const radii = resolveFloatsFrom((i) => this.features[i].properties, n, this.radiusOption);
    for (let index = 0; index < radii.length; index++) {
      radii[index] = radii[index] * 2;
    }
    this.sizes = radii;
    this.colors = resolveColorsFrom(
      (i) => this.features[i].properties,
      n,
      this.colorOption,
      this.opacity
    );
    this.modelResources.destroy();
    this.model = null;
    if (this.device) this.model = this.createModel(this.device);
  }
  createModel(device) {
    if (this.positions.length === 0) return null;
    return this.modelResources.add(new Model9(device, {
      id: this.id,
      vs: SPRITE_VERTEX,
      fs: SPRITE_FRAGMENT,
      topology: "point-list",
      bufferLayout: [
        { name: "a_pos", stepMode: "vertex", format: "float32x2" },
        { name: "a_size", stepMode: "vertex", format: "float32" },
        { name: "a_color", stepMode: "vertex", format: "float32x4" }
      ],
      vertexCount: this.positions.length / 2,
      attributes: {
        a_pos: this.modelResources.add(device.createBuffer({ data: this.positions })),
        a_size: this.modelResources.add(device.createBuffer({ data: this.sizes })),
        a_color: this.modelResources.add(device.createBuffer({ data: this.colors }))
      },
      parameters: OVER_BLEND
    }));
  }
};

// src/layer/bitmap/bitmap-layer.ts
var BitmapLayer = class {
  constructor(options) {
    this.pickable = false;
    this.resources = new ResourceTracker();
    this.device = null;
    this.image = null;
    this.globe = false;
    this.model = null;
    this.id = resolveLayerId(options, "bitmap-layer");
    this.visible = resolveVisible(options);
    this.url = options.image;
    this.opacity = resolveOpacity(options);
    this.coordinates = boundsToCoordinates(options.bounds);
  }
  /** The image texture loads asynchronously, so build is async (Map awaits it). */
  async build({ device, viewport }, signal) {
    this.destroy();
    const image = await loadImage(this.url, signal);
    this.device = device;
    this.image = image;
    this.buildModel(device, image, viewport.projection === "globe");
  }
  buildModel(device, image, globe) {
    this.resources.destroy();
    this.globe = globe;
    const quad = buildImageQuad(this.coordinates, globe ? 64 : 1);
    this.model = createImageQuadModel(device, this.resources, this.id, quad, image);
  }
  draw(renderPass, viewport) {
    const globe = viewport.projection === "globe";
    if (this.device && this.image && globe !== this.globe) this.buildModel(this.device, this.image, globe);
    if (this.model) drawImageQuad(this.model, renderPass, viewport, this.opacity);
  }
  /** Static overlay image; no features to pick. */
  pick() {
    return null;
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.image = null;
    this.model = null;
  }
};

// src/layer/icon/icon-layer.ts
import { Model as Model10 } from "@luma.gl/engine";
import { Buffer as Buffer4 } from "@luma.gl/core";
var ICON_UVS = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
var VERTEX6 = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
in vec4 a_uv_rect;
in vec3 a_layout;
in vec4 a_transform;
in float a_size;
in vec4 a_color;
#ifdef COLLISION
in float a_visible;
#endif
out vec2 v_uv;
out vec4 v_color;
${PROJECT_GLSL}
void main(void) {
#ifdef COLLISION
  if (a_visible == 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif
  vec3 screen = projectToScreen(a_pos);
  vec2 size = vec2(a_layout.x, 1.0) * a_size;
  vec2 p = (a_uv - a_layout.yz) * size;
  float c = a_transform.z;
  float s = a_transform.w;
  screen.xy += (vec2(c * p.x - s * p.y, s * p.x + c * p.y) + a_transform.xy) * u_dpr;
  gl_Position = screenToNdc(screen);
  v_uv = mix(a_uv_rect.xy, a_uv_rect.zw, a_uv);
  v_color = a_color;
}
`;
var FRAGMENT6 = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
uniform sampler2D u_icon;
out vec4 fragColor;
void main(void) {
  vec4 c = texture(u_icon, v_uv);
  fragColor = vec4(c.rgb * v_color.rgb, c.a * v_color.a);
}
`;
var IconLayer = class {
  constructor(data, options) {
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "icon-layer");
    this.data = data;
    assert(options.iconUrl, "Icon layer requires iconUrl");
    assert(
      !options.iconMapping || Object.keys(options.iconMapping).length > 0,
      "iconMapping must not be empty"
    );
    this.iconUrl = options.iconUrl;
    this.iconMapping = options.iconMapping;
    const defaultIcon = options.iconMapping ? Object.keys(options.iconMapping)[0] : "__single__";
    this.iconNames = resolveAccessor(data, options.iconKey ?? defaultIcon);
    assert(this.iconNames.every((name) => typeof name === "string" && name.length > 0), "icon.iconKey must resolve to non-empty strings");
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.positions = extractPositions(data);
    this.collisionGroup = options.collisionGroup;
    this.sizes = resolveFloats(data, options.height ?? 16);
    this.colors = resolveColors(data, options.tint ?? "#ffffff", resolveOpacity(options));
    this.anchors = options.anchor === void 0 ? void 0 : resolveAccessor(data, options.anchor);
    const offsets = resolveAccessor(data, options.offset ?? [0, 0]);
    const rotations = resolveFloats(data, options.rotation ?? 0);
    this.transforms = new Float32Array(data.length * 4);
    offsets.forEach(([x, y], index) => {
      const radians = rotations[index] * Math.PI / 180;
      this.transforms.set([x, y, Math.cos(radians), Math.sin(radians)], index * 4);
    });
    if (options.collision || this.collisionGroup !== void 0) {
      const priorities = resolveFloats(data, options.collisionPriority ?? 0);
      this.getCollisionSymbols = () => this.bounds?.flatMap((bounds, index) => {
        if (this.sizes[index] <= 0 || this.colors[index * 4 + 3] <= 0) return [];
        return [{
          index,
          position: [this.positions[index * 2], this.positions[index * 2 + 1]],
          bounds: transformedBounds(bounds, this.transforms, index),
          priority: priorities[index],
          featureId: data.featureIds?.[index]
        }];
      }) ?? [];
    }
  }
  /** The icon texture loads asynchronously, so build is async (Map awaits it). */
  async build({ device }, signal) {
    if (this.positions.length === 0) return;
    this.resources.destroy();
    const img = await loadImage(this.iconUrl, signal);
    const mapping = this.iconMapping ?? {
      __single__: { x: 0, y: 0, width: img.width, height: img.height }
    };
    const frames = buildIconFrames(this.iconNames, mapping, img.width, img.height);
    this.bounds = this.iconNames.map((_, index) => {
      const layout = index * 3;
      const height = this.sizes[index];
      const width = frames.layouts[layout] * height;
      if (this.anchors) frames.layouts.set(this.anchors[index], layout + 1);
      const x = -frames.layouts[layout + 1] * width;
      const y = -frames.layouts[layout + 2] * height;
      return [x, y, x + width, y + height];
    });
    const texture = this.resources.add(device.createTexture({
      id: `${this.id}-texture`,
      data: img,
      width: img.width,
      height: img.height,
      sampler: { magFilter: "linear", minFilter: "linear" }
    }));
    if (this.getCollisionSymbols) {
      this.visibilityBuffer = this.resources.add(device.createBuffer({
        data: new Float32Array(this.data.length).fill(1),
        usage: Buffer4.VERTEX | Buffer4.COPY_DST
      }));
    }
    this.model = this.resources.add(new Model10(device, {
      id: this.id,
      vs: VERTEX6,
      fs: FRAGMENT6,
      defines: this.visibilityBuffer ? { COLLISION: true } : {},
      topology: "triangle-list",
      isInstanced: true,
      bufferLayout: [
        { name: "a_pos", stepMode: "instance", format: "float32x2" },
        { name: "a_uv", stepMode: "vertex", format: "float32x2" },
        { name: "a_uv_rect", stepMode: "instance", format: "float32x4" },
        { name: "a_layout", stepMode: "instance", format: "float32x3" },
        { name: "a_transform", stepMode: "instance", format: "float32x4" },
        { name: "a_size", stepMode: "instance", format: "float32" },
        { name: "a_color", stepMode: "instance", format: "float32x4" },
        ...this.visibilityBuffer ? [{ name: "a_visible", stepMode: "instance", format: "float32" }] : []
      ],
      vertexCount: 6,
      instanceCount: this.data.length,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: this.positions })),
        a_uv: this.resources.add(device.createBuffer({ data: ICON_UVS })),
        a_uv_rect: this.resources.add(device.createBuffer({ data: frames.uvRects })),
        a_layout: this.resources.add(device.createBuffer({ data: frames.layouts })),
        a_transform: this.resources.add(device.createBuffer({ data: this.transforms })),
        a_size: this.resources.add(device.createBuffer({ data: this.sizes })),
        a_color: this.resources.add(device.createBuffer({ data: this.colors })),
        ...this.visibilityBuffer && { a_visible: this.visibilityBuffer }
      },
      bindings: { u_icon: texture },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const model = this.model;
    if (!model) return;
    model.props.uniforms = projectionUniforms(viewport);
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    const bounds = this.visibleBounds ?? this.bounds;
    return bounds ? pickSymbol(this.positions, bounds, pixel, viewport, this.transforms) : null;
  }
  applyCollisionSymbols(visible) {
    if (!this.bounds || !this.visibilityBuffer) return;
    this.visibleBounds = this.bounds.map((bounds, index) => visible.has(index) ? bounds : void 0);
    const visibility = new Float32Array(this.bounds.length);
    for (const index of visible.keys()) visibility[index] = 1;
    this.visibilityBuffer.write(visibility);
  }
  destroy() {
    this.resources.destroy();
    this.model = null;
    this.bounds = void 0;
    this.visibleBounds = void 0;
    this.visibilityBuffer = void 0;
  }
};

// src/layer/text/text-layer.ts
import { Model as Model11 } from "@luma.gl/engine";
import { Buffer as Buffer5 } from "@luma.gl/core";

// src/layer/text/atlas.ts
import TinySDF from "@mapbox/tiny-sdf";
function packShelf(items, atlasWidth) {
  const positions = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const item of items) {
    if (x + item.width > atlasWidth && x > 0) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    positions.push([x, y]);
    x += item.width;
    rowHeight = Math.max(rowHeight, item.height);
  }
  return { positions, atlasHeight: y + rowHeight };
}
function buildTextAtlas(chars, options, atlasWidth = 512) {
  const buffer = Math.ceil(options.fontSize / 8);
  const sdf = new TinySDF({
    fontSize: options.fontSize,
    buffer,
    radius: 8,
    cutoff: 0.25,
    fontFamily: options.fontFamily,
    fontWeight: options.fontWeight
  });
  const unique = [...new Set(chars)];
  const glyphs = unique.map((character) => sdf.draw(character));
  const { positions, atlasHeight } = packShelf(
    glyphs.map((glyph) => ({ width: glyph.width, height: glyph.height })),
    atlasWidth
  );
  const canvas = document.createElement("canvas");
  canvas.width = atlasWidth;
  canvas.height = Math.max(1, atlasHeight);
  const ctx = canvas.getContext("2d");
  const cells = /* @__PURE__ */ new Map();
  unique.forEach((ch, i) => {
    const glyph = glyphs[i];
    const [x, y] = positions[i];
    const image = ctx.createImageData(glyph.width, glyph.height);
    for (let index = 0; index < glyph.data.length; index++) {
      const value = glyph.data[index];
      image.data[index * 4] = value;
      image.data[index * 4 + 1] = value;
      image.data[index * 4 + 2] = value;
      image.data[index * 4 + 3] = 255;
    }
    ctx.putImageData(image, x, y);
    cells.set(ch, {
      x,
      y,
      width: glyph.width,
      height: glyph.height,
      glyphLeft: glyph.glyphLeft,
      glyphTop: glyph.glyphTop,
      glyphHeight: glyph.glyphHeight,
      advance: glyph.glyphAdvance
    });
  });
  return { cells, width: canvas.width, height: canvas.height, buffer, texture: canvas };
}
function totalAdvance(text, cells) {
  let width = 0;
  for (const ch of text) {
    width += cells.get(ch)?.advance ?? 0;
  }
  return width;
}
function centeredBaseline(text, cells, anchor = 0.5) {
  let top = 0;
  let bottom = 0;
  for (const character of text) {
    const cell = cells.get(character);
    if (!cell) continue;
    top = Math.max(top, cell.glyphTop);
    bottom = Math.max(bottom, cell.glyphHeight - cell.glyphTop);
  }
  return top - (top + bottom) * anchor;
}

// src/layer/utils/path-label.ts
function visibleRange(start, dx, dy, viewport) {
  let from = 0;
  let to = 1;
  for (const [direction, distance2] of [
    [-dx, start[0]],
    [dx, viewport.width / viewport.dpr - start[0]],
    [-dy, start[1]],
    [dy, viewport.height / viewport.dpr - start[1]]
  ]) {
    if (direction < 0) from = Math.max(from, distance2 / direction);
    else if (direction > 0) to = Math.min(to, distance2 / direction);
    else if (distance2 < 0) return;
  }
  return from < to ? [from, to] : void 0;
}
function projectLabelPath(paths, width, viewport) {
  let best;
  for (const path of paths) {
    const points = path.map((point) => {
      const [x, y] = viewport.project(point);
      return { screen: [x / viewport.dpr, y / viewport.dpr], depth: viewport.projectDepth?.(point) ?? 0 };
    });
    let segments2 = [];
    let length2 = 0;
    let first = 0;
    const finish = (current) => {
      if (length2 >= width && segments2.length && (!current || length2 > current.length)) {
        current = { anchor: path[first], segments: segments2, length: length2 };
      }
      segments2 = [];
      length2 = 0;
      return current;
    };
    for (let index2 = 1; index2 < points.length; index2++) {
      const start = points[index2 - 1];
      const end = points[index2];
      if (start.depth > 1 || end.depth > 1) {
        best = finish(best);
        first = index2;
        continue;
      }
      const dx = end.screen[0] - start.screen[0];
      const dy = end.screen[1] - start.screen[1];
      const distance2 = Math.hypot(dx, dy);
      if (!Number.isFinite(distance2) || distance2 < 1e-6) continue;
      const range = visibleRange(start.screen, dx, dy, viewport);
      if (!range) {
        best = finish(best);
        first = index2;
        continue;
      }
      const [from, to] = range;
      const fraction = to - from;
      const depthChange = end.depth - start.depth;
      segments2.push({
        start: [start.screen[0] + dx * from, start.screen[1] + dy * from],
        depth: start.depth + depthChange * from,
        endDepth: start.depth + depthChange * to,
        dx: dx * fraction,
        dy: dy * fraction,
        length: distance2 * fraction,
        offset: length2
      });
      length2 += distance2 * fraction;
      if (to < 1) {
        best = finish(best);
        first = index2;
      }
    }
    best = finish(best);
  }
  if (!best) return;
  const { anchor, segments, length } = best;
  const middle = segments.find((segment) => segment.offset + segment.length >= length / 2);
  const reversed = middle.dx < 0 || middle.dx === 0 && middle.dy > 0;
  let index = reversed ? segments.length - 1 : 0;
  return {
    anchor,
    at(advance) {
      const distance2 = (length - width) / 2 + (reversed ? width - advance : advance);
      while (index > 0 && distance2 < segments[index].offset) index--;
      while (index < segments.length - 1 && distance2 > segments[index].offset + segments[index].length) index++;
      const { start, depth, endDepth, dx, dy, length: size, offset } = segments[index];
      const fraction = (distance2 - offset) / size;
      const sign = reversed ? -1 : 1;
      return {
        x: start[0] + dx * fraction,
        y: start[1] + dy * fraction,
        cos: sign * dx / size,
        sin: sign * dy / size,
        depth: depth + (endDepth - depth) * fraction
      };
    }
  };
}

// src/layer/text/text-layer.ts
var CHAR_UVS = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
var ATLAS_FONT_SIZE = 24;
var VERTEX7 = `#version 300 es
#ifndef LINE_PLACEMENT
in vec2 a_pos;
#endif
in vec4 a_rect;   // [x, y, w, h] relative to the anchor (atlas font size)
in vec2 a_uv;     // corner 0/1
in vec4 a_tlbr;   // atlas UV
in vec3 a_transform;
#ifdef LINE_PLACEMENT
in vec3 a_path;
#endif
in vec4 a_color;
#ifdef COLLISION
in float a_visible;
#endif
out vec2 v_uv;
out vec4 v_color;
#ifdef LABEL_BACKGROUND
flat out vec2 v_background_size;
#endif
${PROJECT_GLSL}
void main(void) {
#ifdef COLLISION
  if (a_visible == 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif
  vec2 px = a_rect.xy + a_uv * a_rect.zw;
#ifdef LINE_PLACEMENT
  mat2 rotation = mat2(a_path.x, a_path.y, -a_path.y, a_path.x);
  vec3 screen = vec3((rotation * px * a_transform.z + a_transform.xy) * u_dpr, a_path.z);
#else
  vec3 screen = projectToScreen(a_pos);
  screen.xy += (px * a_transform.z + a_transform.xy) * u_dpr;
#endif
  gl_Position = screenToNdc(screen);
  v_uv = mix(a_tlbr.xy, a_tlbr.zw, a_uv);
  v_color = a_color;
#ifdef LABEL_BACKGROUND
  v_background_size = a_rect.zw * a_transform.z;
  if (a_tlbr.x < 0.0) v_uv = -1.0 - a_uv;
#endif
}
`;
var FRAGMENT7 = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
uniform sampler2D u_atlas;
uniform vec4 u_outline;
#ifdef LABEL_BACKGROUND
flat in vec2 v_background_size;
uniform vec4 u_background_border_color;
uniform vec2 u_background_shape;
#endif
out vec4 fragColor;
void main(void) {
#ifdef LABEL_BACKGROUND
  if (v_uv.x < 0.0) {
    vec2 halfSize = v_background_size * 0.5;
    float radius = min(u_background_shape.x, min(halfSize.x, halfSize.y));
    vec2 q = abs((-v_uv - 1.5) * v_background_size) - halfSize + radius;
    float distance = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
    float border = u_background_shape.y;
    vec4 color = border > 0.0
      ? mix(v_color, u_background_border_color, smoothstep(-border - 0.5, -border + 0.5, distance))
      : v_color;
    float alpha = color.a * (1.0 - smoothstep(-0.75, 0.0, distance));
    if (alpha <= 0.0) discard;
    fragColor = vec4(color.rgb, alpha);
    return;
  }
#endif
  float d = texture(u_atlas, v_uv).r;
  // In tiny-sdf encoding, higher values are inside the glyph; the current cutoff puts the edge at 0.75
  float fill = smoothstep(0.65, 0.85, d);
  // Stroke ring: one band outside the edge (\u22482px at atlas size); degenerates to the plain glyph when u_outline.a = 0
  float ring = smoothstep(0.45, 0.75, d);
  float hasOutline = step(0.001, u_outline.a);
  float alpha = mix(fill, max(fill, ring), hasOutline);
  vec4 col = mix(u_outline, v_color, fill);
  fragColor = vec4(col.rgb, col.a * alpha);
}
`;
var TextLayer = class {
  constructor(data, options) {
    this.pathGlyphs = [];
    this.anchorOffsets = [];
    this.visibleBounds = [];
    this.bounds = [];
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "text-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.fontFamily = options.fontFamily ?? "sans-serif";
    this.fontWeight = options.fontWeight ?? "normal";
    this.texts = resolveAccessor(data, options.text);
    assert(this.texts.every((text) => typeof text === "string"), "text.text must resolve to strings");
    this.paths = options.placement === "line" ? readPaths(data) : void 0;
    this.positions = this.paths ? new Float32Array(data.length * 2) : extractPositions(data);
    this.pathWidths = new Float32Array(this.paths ? data.length : 0);
    if (this.paths) this.texts = this.texts.map((text) => text.replace(/[\r\n]+/g, " "));
    this.sizes = resolveFloats(data, options.fontSize ?? 14);
    this.colors = resolveColors(data, options.fill ?? "#333333", resolveOpacity(options));
    this.anchors = resolveAccessor(data, options.anchor ?? [0.5, 0.5]);
    this.offsets = resolveAccessor(data, options.offset ?? [0, 0]);
    this.maxWidth = options.wrapWidth ?? Infinity;
    this.lineHeight = options.lineHeight ?? 1.2;
    this.anchorCandidates = this.paths ? void 0 : options.anchorCandidates;
    this.collisionGroup = options.collisionGroup;
    const collision = options.collision || this.collisionGroup !== void 0 || this.anchorCandidates?.length;
    this.glyphOffsets = new Uint32Array(collision || this.paths ? data.length + 1 : 0);
    if (collision) {
      const priority = resolveFloats(data, options.collisionPriority ?? 0);
      this.collisionOrder = Array.from(priority.keys()).sort((a, b) => priority[b] - priority[a]);
      if (this.collisionGroup !== void 0 || this.anchorCandidates?.length) {
        this.getCollisionSymbols = (viewport) => {
          this.updatePathLayout(viewport);
          return this.bounds.flatMap((bounds, index) => bounds && this.colors[index * 4 + 3] > 0 ? [{
            index,
            bounds,
            position: [this.positions[index * 2], this.positions[index * 2 + 1]],
            priority: priority[index],
            featureId: this.paths ? void 0 : data.featureIds?.[index],
            alternatives: this.anchorOffsets[index]?.map(([x, y]) => [bounds[0] + x, bounds[1] + y, bounds[2] + x, bounds[3] + y])
          }] : []);
        };
      }
    }
    this.outline = parseColor(options.haloColor ?? "#00000000");
    if (options.background && !this.paths) {
      const { color, padding = [6, 3], borderRadius = 4, borderWidth = 0, borderColor = color } = options.background;
      this.background = { color: parseColor(color), padding, borderColor: parseColor(borderColor), shape: [borderRadius, borderWidth] };
      this.background.color[3] *= resolveOpacity(options);
      this.background.borderColor[3] *= resolveOpacity(options);
    }
    this.charSet = [...new Set(this.texts.join("").replace(/[\r\n]/g, ""))];
  }
  /** The SDF atlas depends on canvas 2D, so build is async (Map awaits it). */
  async build({ device }) {
    if (this.charSet.length === 0) return;
    this.resources.destroy();
    this.collisionViewport = void 0;
    this.pathViewport = void 0;
    this.pathGlyphs.length = 0;
    const atlas = buildTextAtlas(this.charSet, {
      fontSize: ATLAS_FONT_SIZE,
      fontFamily: this.fontFamily,
      fontWeight: this.fontWeight
    });
    const texture = this.resources.add(device.createTexture({
      id: `${this.id}-atlas`,
      data: atlas.texture,
      width: atlas.width,
      height: atlas.height,
      sampler: { magFilter: "linear", minFilter: "linear" }
    }));
    const pos = [];
    const rect = [];
    const tlbr = [];
    const transforms = [];
    const color = [];
    this.bounds = [];
    this.anchorOffsets = [];
    for (let f = 0; f < this.texts.length; f++) {
      if (this.glyphOffsets.length) this.glyphOffsets[f] = transforms.length / 3;
      const text = this.texts[f];
      if (!text) continue;
      const scale = this.sizes[f] / ATLAS_FONT_SIZE;
      const [anchorX, anchorY] = this.anchors[f];
      const [offsetX, offsetY] = this.offsets[f];
      const [r, g, b, a] = [
        this.colors[f * 4],
        this.colors[f * 4 + 1],
        this.colors[f * 4 + 2],
        this.colors[f * 4 + 3]
      ];
      const lines = this.paths ? [text] : wrapText(text, this.maxWidth / scale, (character) => atlas.cells.get(character).advance);
      const lineStep = this.lineHeight * ATLAS_FONT_SIZE;
      const baseline = centeredBaseline(text, atlas.cells, anchorY) - (lines.length - 1) * lineStep * anchorY;
      if (this.paths) this.pathWidths[f] = totalAdvance(text, atlas.cells) * scale;
      if (this.anchorCandidates?.length) {
        const width = Math.max(...lines.map((line) => totalAdvance(line, atlas.cells)));
        const height = centeredBaseline(text, atlas.cells, 0) - centeredBaseline(text, atlas.cells, 1) + (lines.length - 1) * lineStep;
        this.anchorOffsets[f] = this.anchorCandidates.map(([x, y]) => [(anchorX - x) * width * scale, (anchorY - y) * height * scale]);
      }
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      const backgroundOffset = rect.length;
      if (this.background) {
        pos.push(this.positions[f * 2], this.positions[f * 2 + 1]);
        rect.push(0, 0, 0, 0);
        tlbr.push(-1, 0, 0, 0);
        transforms.push(offsetX, offsetY, scale);
        color.push(...this.background.color);
      }
      for (const [lineIndex, line] of lines.entries()) {
        let cursor = this.paths ? 0 : -totalAdvance(line, atlas.cells) * anchorX;
        for (const ch of line) {
          const gr = atlas.cells.get(ch);
          const shift = this.paths ? -gr.advance / 2 : cursor;
          const x = shift + gr.glyphLeft - atlas.buffer;
          const y = baseline + lineIndex * lineStep - gr.glyphTop - atlas.buffer;
          const u0 = gr.x / atlas.width;
          const v0 = gr.y / atlas.height;
          const u1 = (gr.x + gr.width) / atlas.width;
          const v1 = (gr.y + gr.height) / atlas.height;
          if (!this.paths) pos.push(this.positions[f * 2], this.positions[f * 2 + 1]);
          rect.push(x, y, gr.width, gr.height);
          tlbr.push(u0, v0, u1, v1);
          transforms.push(offsetX, offsetY, scale);
          color.push(r, g, b, a);
          if (this.paths) this.pathGlyphs.push({
            advance: (cursor + gr.advance / 2) * scale,
            bounds: [
              (x + atlas.buffer) * scale,
              (y + atlas.buffer) * scale,
              (x + gr.width - atlas.buffer) * scale,
              (y + gr.height - atlas.buffer) * scale
            ]
          });
          if (gr.glyphHeight > 0) {
            bounds[0] = Math.min(bounds[0], (x + atlas.buffer) * scale + offsetX);
            bounds[1] = Math.min(bounds[1], (y + atlas.buffer) * scale + offsetY);
            bounds[2] = Math.max(bounds[2], (x + gr.width - atlas.buffer) * scale + offsetX);
            bounds[3] = Math.max(bounds[3], (y + gr.height - atlas.buffer) * scale + offsetY);
          }
          cursor += gr.advance;
        }
      }
      if (bounds[0] !== Infinity) {
        if (this.background && scale > 0) {
          const [x, y] = this.background.padding;
          bounds[0] -= x;
          bounds[1] -= y;
          bounds[2] += x;
          bounds[3] += y;
          rect[backgroundOffset] = (bounds[0] - offsetX) / scale;
          rect[backgroundOffset + 1] = (bounds[1] - offsetY) / scale;
          rect[backgroundOffset + 2] = (bounds[2] - bounds[0]) / scale;
          rect[backgroundOffset + 3] = (bounds[3] - bounds[1]) / scale;
        }
        this.bounds[f] = bounds;
      }
    }
    if (this.glyphOffsets.length) this.glyphOffsets[this.texts.length] = transforms.length / 3;
    if (this.collisionOrder) {
      this.visibility = new Float32Array(transforms.length / 3);
      this.visibilityBuffer = this.resources.add(device.createBuffer({
        data: this.visibility,
        usage: Buffer5.VERTEX | Buffer5.COPY_DST
      }));
    }
    const transformData = Float32Array.from(transforms);
    if (this.paths || this.anchorCandidates?.length) this.transforms = transformData;
    this.transformBuffer = this.resources.add(device.createBuffer({
      data: transformData,
      ...this.transforms && { usage: Buffer5.VERTEX | Buffer5.COPY_DST }
    }));
    if (this.paths) {
      this.pathTransforms = new Float32Array(transforms.length);
      this.pathBuffer = this.resources.add(device.createBuffer({
        data: this.pathTransforms,
        usage: Buffer5.VERTEX | Buffer5.COPY_DST
      }));
    }
    this.model = this.resources.add(new Model11(device, {
      id: this.id,
      vs: VERTEX7,
      fs: FRAGMENT7,
      defines: {
        ...this.visibilityBuffer && { COLLISION: true },
        ...this.pathBuffer && { LINE_PLACEMENT: true },
        ...this.background && { LABEL_BACKGROUND: true }
      },
      topology: "triangle-list",
      isInstanced: true,
      bufferLayout: [
        ...!this.paths ? [{ name: "a_pos", stepMode: "instance", format: "float32x2" }] : [],
        { name: "a_rect", stepMode: "instance", format: "float32x4" },
        { name: "a_uv", stepMode: "vertex", format: "float32x2" },
        { name: "a_tlbr", stepMode: "instance", format: "float32x4" },
        { name: "a_transform", stepMode: "instance", format: "float32x3" },
        ...this.pathBuffer ? [{ name: "a_path", stepMode: "instance", format: "float32x3" }] : [],
        { name: "a_color", stepMode: "instance", format: "float32x4" },
        ...this.visibilityBuffer ? [{ name: "a_visible", stepMode: "instance", format: "float32" }] : []
      ],
      vertexCount: 6,
      instanceCount: transforms.length / 3,
      attributes: {
        ...!this.paths && { a_pos: this.resources.add(device.createBuffer({ data: Float32Array.from(pos) })) },
        a_rect: this.resources.add(device.createBuffer({ data: Float32Array.from(rect) })),
        a_uv: this.resources.add(device.createBuffer({ data: CHAR_UVS })),
        a_tlbr: this.resources.add(device.createBuffer({ data: Float32Array.from(tlbr) })),
        a_transform: this.transformBuffer,
        ...this.pathBuffer && { a_path: this.pathBuffer },
        a_color: this.resources.add(device.createBuffer({ data: Float32Array.from(color) })),
        ...this.visibilityBuffer && { a_visible: this.visibilityBuffer }
      },
      bindings: { u_atlas: texture },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const model = this.model;
    if (!model) return;
    this.updatePathLayout(viewport);
    this.updateCollision(viewport);
    model.props.uniforms = {
      ...projectionUniforms(viewport),
      u_outline: this.outline,
      ...this.background && { u_background_border_color: this.background.borderColor, u_background_shape: this.background.shape }
    };
    model.draw(renderPass);
  }
  pick(pixel, viewport) {
    this.updatePathLayout(viewport);
    this.updateCollision(viewport);
    if (this.paths) return this.pickPath(pixel, viewport);
    if (this.collisionOrder) {
      return pickSymbol(this.positions, this.visibleBounds, pixel, viewport);
    }
    return pickSymbol(this.positions, this.bounds, pixel, viewport);
  }
  destroy() {
    this.resources.destroy();
    this.model = null;
    this.bounds = [];
    this.visibleBounds = [];
    this.visibility = void 0;
    this.visibilityBuffer = void 0;
    this.transforms = void 0;
    this.transformBuffer = void 0;
    this.anchorOffsets = [];
    this.collisionViewport = void 0;
    this.pathViewport = void 0;
    this.pathBuffer = void 0;
    this.pathTransforms = void 0;
  }
  updateCollision(viewport) {
    if (!this.collisionOrder || !this.visibility || this.collisionViewport === viewport) return;
    this.visibleBounds = placeSymbols(this.positions, this.bounds, this.collisionOrder, viewport);
    this.writeCollision(viewport);
  }
  applyCollisionSymbols(visible, viewport) {
    this.visibleBounds = this.bounds.map((bounds, index) => {
      const placement = visible.get(index);
      if (!bounds || placement === void 0) return;
      const [x, y] = this.anchorOffsets[index]?.[placement - 1] ?? [0, 0];
      if (this.transforms && !this.paths) {
        const [offsetX, offsetY] = this.offsets[index];
        for (let glyph = this.glyphOffsets[index]; glyph < this.glyphOffsets[index + 1]; glyph++) {
          this.transforms[glyph * 3] = offsetX + x;
          this.transforms[glyph * 3 + 1] = offsetY + y;
        }
      }
      return [bounds[0] + x, bounds[1] + y, bounds[2] + x, bounds[3] + y];
    });
    if (this.transforms && !this.paths) this.transformBuffer?.write(this.transforms);
    this.writeCollision(viewport);
  }
  writeCollision(viewport) {
    if (!this.visibility) return;
    this.collisionViewport = viewport;
    for (let index = 0; index < this.texts.length; index++) {
      this.visibility.fill(this.visibleBounds[index] ? 1 : 0, this.glyphOffsets[index], this.glyphOffsets[index + 1]);
    }
    this.visibilityBuffer?.write(this.visibility);
  }
  updatePathLayout(viewport) {
    if (!this.paths || !this.transforms || !this.pathTransforms || this.pathViewport === viewport) return;
    this.pathViewport = viewport;
    this.bounds = [];
    for (let f = 0; f < this.paths.length; f++) {
      const start = this.glyphOffsets[f];
      const end = this.glyphOffsets[f + 1];
      if (start === end) continue;
      const path = projectLabelPath(this.paths[f], this.pathWidths[f], viewport);
      if (!path) {
        for (let glyph = start; glyph < end; glyph++) this.pathTransforms[glyph * 3 + 2] = 2;
        continue;
      }
      this.positions.set(path.anchor, f * 2);
      const [anchorX, anchorY] = viewport.project([this.positions[f * 2], this.positions[f * 2 + 1]]);
      const [offsetX, offsetY] = this.offsets[f];
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (let glyph = start; glyph < end; glyph++) {
        const { advance, bounds: [left, top, right, bottom] } = this.pathGlyphs[glyph];
        const { x, y, cos, sin, depth } = path.at(advance);
        const tx = x + offsetX * cos - offsetY * sin;
        const ty = y + offsetX * sin + offsetY * cos;
        this.transforms[glyph * 3] = tx;
        this.transforms[glyph * 3 + 1] = ty;
        this.pathTransforms.set([cos, sin, depth], glyph * 3);
        if (bottom <= top) continue;
        const cx = tx - anchorX / viewport.dpr + (left + right) / 2 * cos - (top + bottom) / 2 * sin;
        const cy = ty - anchorY / viewport.dpr + (left + right) / 2 * sin + (top + bottom) / 2 * cos;
        const rx = (right - left) / 2 * Math.abs(cos) + (bottom - top) / 2 * Math.abs(sin);
        const ry = (right - left) / 2 * Math.abs(sin) + (bottom - top) / 2 * Math.abs(cos);
        bounds[0] = Math.min(bounds[0], cx - rx);
        bounds[1] = Math.min(bounds[1], cy - ry);
        bounds[2] = Math.max(bounds[2], cx + rx);
        bounds[3] = Math.max(bounds[3], cy + ry);
      }
      if (bounds[0] !== Infinity) this.bounds[f] = bounds;
    }
    this.transformBuffer?.write(this.transforms);
    this.pathBuffer?.write(this.pathTransforms);
  }
  pickPath(pixel, viewport) {
    const [x, y] = pixel.map((value) => value / viewport.dpr);
    const bounds = this.collisionOrder ? this.visibleBounds : this.bounds;
    for (let f = 0; f < bounds.length; f++) {
      if (!bounds[f]) continue;
      for (let glyph = this.glyphOffsets[f]; glyph < this.glyphOffsets[f + 1]; glyph++) {
        const index = glyph * 3;
        const [cos, sin] = this.pathTransforms.subarray(index, index + 2);
        const dx = x - this.transforms[index];
        const dy = y - this.transforms[index + 1];
        const localX = dx * cos + dy * sin;
        const localY = -dx * sin + dy * cos;
        const [left, top, right, bottom] = this.pathGlyphs[glyph].bounds;
        if (bottom > top && localX >= left && localX <= right && localY >= top && localY <= bottom) return f;
      }
    }
    return null;
  }
};

// src/layer/mask/mask-layer.ts
import { Model as Model12 } from "@luma.gl/engine";
var VEIL_VERTEX = `#version 300 es
void main(void) {
  vec2 pos = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;
var VEIL_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 fragColor;
void main(void) {
  fragColor = u_color;
}
`;
var MASK_VERTEX = `#version 300 es
in vec4 a_pos;
${PROJECT_GLSL}
void main(void) {
  gl_Position = projectPosition(a_pos.xy, 0.0, a_pos.w);
}
`;
var MASK_FRAGMENT = `#version 300 es
precision highp float;
out vec4 fragColor;
void main(void) {
  fragColor = vec4(0.0);
}
`;
var MaskLayer = class {
  constructor(data, options = {}) {
    this.pickable = false;
    this.resources = new ResourceTracker();
    this.device = null;
    this.veilModel = null;
    this.maskModel = null;
    this.id = resolveLayerId(options, "mask-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    const polygons = readPolygons(data);
    if (data.length > 0) {
      assert(polygons[0]?.length, "Mask layer requires at least one Polygon feature");
    }
    this.polygons = polygons[0] ?? [];
    this.veil = parseColor(options.overlayColor ?? "#00000080");
    const opacity = resolveOpacity(options);
    this.veil[3] *= opacity;
    if (options.targetLayerIds) {
      assert(
        options.targetLayerIds.length > 0 && options.targetLayerIds.every((id) => id.trim().length > 0),
        "mask.targetLayerIds must contain at least one ID and no blank IDs"
      );
      this.maskTargets = [...new Set(options.targetLayerIds)];
      this.maskMode = options.clipMode ?? "inside";
    }
  }
  build({ device, viewport }) {
    if (this.polygons.length === 0) return;
    this.device = device;
    this.buildModels(device, viewport.projection);
  }
  buildModels(device, projection) {
    this.resources.destroy();
    this.projection = projection;
    const shape = this.maskTargets ? this.polygons : [[this.polygons[0][0]]];
    const { positions } = buildPolygonMesh([shape], [0], false, projection);
    this.maskModel = this.resources.add(new Model12(device, {
      id: `${this.id}-stencil`,
      vs: MASK_VERTEX,
      fs: MASK_FRAGMENT,
      topology: "triangle-list",
      bufferLayout: [{ name: "a_pos", stepMode: "vertex", format: "float32x4" }],
      vertexCount: positions.length / 4,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: positions }))
      },
      parameters: {
        colorMask: 0,
        depthWriteEnabled: false,
        depthCompare: "always",
        stencilReadMask: 255,
        // Spotlight flips only the second bit, reserving the first for target-layer clipping.
        stencilWriteMask: this.maskTargets ? 1 : 2,
        stencilCompare: "always",
        stencilPassOperation: this.maskTargets ? "replace" : "invert"
      }
    }));
    if (this.maskTargets) return;
    this.veilModel = this.resources.add(new Model12(device, {
      id: this.id,
      vs: VEIL_VERTEX,
      fs: VEIL_FRAGMENT,
      topology: "triangle-list",
      vertexCount: 3,
      parameters: OVER_BLEND,
      uniforms: { u_color: this.veil }
    }));
  }
  draw(renderPass, viewport) {
    if (!this.veilModel) return;
    this.drawMask(renderPass, viewport);
    this.veilModel.draw(renderPass);
    this.drawMask(renderPass, viewport);
  }
  drawMask(renderPass, viewport) {
    if (this.device && viewport.projection !== this.projection) this.buildModels(this.device, viewport.projection);
    if (!this.maskModel) return;
    this.maskModel.props.uniforms = projectionUniforms(viewport);
    this.maskModel.draw(renderPass);
  }
  containsMaskPoint(pixel, viewport) {
    return this.polygons.some((rings) => containsProjectedPolygon(rings, pixel, viewport));
  }
  /** The mask is a fullscreen dimming layer; no features to pick. */
  pick() {
    return null;
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.veilModel = null;
    this.maskModel = null;
  }
};

// src/layer/terrain-tile/terrain-tile-layer.ts
import { lngLatToWorld as lngLatToWorld4, MAX_LATITUDE as MAX_LATITUDE4 } from "@math.gl/geospatial/web-mercator";

// src/layer/utils/terrain-model.ts
import { Buffer as Buffer6 } from "@luma.gl/core";
import { Model as Model13 } from "@luma.gl/engine";
var VERTEX_BODY = `
in vec3 a_pos;
in vec2 a_uv;
uniform float u_elevation_scale;
uniform float u_reference_elevation;
out vec3 v_world;
out vec2 v_uv;
#ifdef TERRAIN_TILE
in vec2 a_slope;
uniform vec2 u_tile_origin;
uniform mat4 u_tile_matrix;
out vec3 v_normal;
#endif
${PROJECT_GLSL}
void main(void) {
  float elevation = (a_pos.z - u_reference_elevation) * u_elevation_scale;
#ifdef TERRAIN_TILE
  if (u_projection == 2.0) {
    vec2 world = a_pos.xy + u_tile_origin;
    vec2 pos = vec2((world.x / 512.0 - 0.5) * 360.0, degrees(atan(sinh((world.y / 512.0 - 0.5) * 6.283185307179586))));
    vec3 radial = globeNormal(pos);
    vec3 east = vec3(-sin(radians(pos.x)), cos(radians(pos.x)), 0.0);
    vec3 north = cross(radial, east);
    float units = 512.0 * u_units_per_meter / (6.283185307179586 * cos(radians(pos.y)));
    v_world = radial * (1.0 + a_pos.z * u_elevation_scale * u_units_per_meter);
    v_normal = radial + (east * a_slope.x + north * a_slope.y) * units * u_elevation_scale;
    gl_Position = u_view_projection * vec4(v_world, 1.0);
    if (u_mercator_weight > 0.0) {
      gl_Position = mixProjection(gl_Position, u_tile_matrix * vec4(a_pos.xy, elevation * u_mercator_units_per_meter, 1.0));
      v_normal = mix(v_normal, vec3(a_slope * u_elevation_scale * u_mercator_units_per_meter, 1.0), u_mercator_weight);
    }
  } else {
    v_world = vec3(a_pos.xy, elevation * u_units_per_meter);
    v_normal = vec3(a_slope * u_elevation_scale * u_units_per_meter, 1.0);
    gl_Position = u_tile_matrix * vec4(v_world, 1.0);
  }
#else
  v_world = worldPosition(a_pos.xy, elevation);
  gl_Position = projectPosition(a_pos.xy, elevation);
#endif
  v_uv = a_uv;
}
`;
var FRAGMENT8 = `
precision highp float;
in vec3 v_world;
in vec2 v_uv;
#ifdef TERRAIN_TILE
in vec3 v_normal;
#endif
uniform vec4 u_color;
uniform sampler2D u_image;
uniform float u_has_image;
uniform float u_lighting;
out vec4 fragColor;
void main(void) {
#ifdef TERRAIN_TILE
  vec3 normal = normalize(v_normal);
#else
  vec3 normal = normalize(cross(dFdx(v_world), dFdy(v_world)));
#endif
  float light = 0.55 + 0.45 * abs(dot(normal, normalize(vec3(-0.4, 0.6, 1.0))));
  vec4 imageColor = texture(u_image, v_uv);
  vec4 base = mix(u_color, vec4(imageColor.rgb, imageColor.a * u_color.a), u_has_image);
  fragColor = vec4(base.rgb * mix(1.0, light, u_lighting), base.a);
}
`;
function createTerrainModel(device, resources, id, mesh, image, depthWriteEnabled = true) {
  const header = `#version 300 es
${mesh.slopes ? "#define TERRAIN_TILE\n" : ""}`;
  const texture = resources.add(device.createTexture({
    id: `${id}-image`,
    data: image && "pixels" in image ? Uint8Array.from(image.pixels) : image ?? new Uint8Array([255, 255, 255, 255]),
    width: image?.width ?? 1,
    height: image?.height ?? 1,
    sampler: { magFilter: "linear", minFilter: "linear" }
  }));
  return resources.add(new Model13(device, {
    id,
    vs: header + VERTEX_BODY,
    fs: header + FRAGMENT8,
    topology: "triangle-list",
    bufferLayout: [
      { name: "a_pos", stepMode: "vertex", format: "float32x3" },
      { name: "a_uv", stepMode: "vertex", format: "float32x2" },
      ...mesh.slopes ? [{ name: "a_slope", stepMode: "vertex", format: "float32x2" }] : []
    ],
    vertexCount: mesh.positions.length / 3,
    indexCount: mesh.indices?.length,
    indexBuffer: mesh.indices && resources.add(device.createBuffer({ usage: Buffer6.INDEX, data: mesh.indices })),
    attributes: {
      a_pos: resources.add(device.createBuffer({ data: mesh.positions })),
      a_uv: resources.add(device.createBuffer({ data: mesh.uvs })),
      ...mesh.slopes && { a_slope: resources.add(device.createBuffer({ data: mesh.slopes })) }
    },
    bindings: { u_image: texture },
    parameters: { ...OVER_BLEND, depthWriteEnabled, depthCompare: "less-equal" }
  }));
}
function drawTerrainModel(model, renderPass, viewport, elevationScale, color, hasImage, referenceElevation = 0, lighting = 1, tile, depthWrite) {
  model.props.uniforms = {
    ...projectionUniforms(viewport),
    ...tile && { u_tile_origin: tile.origin },
    ...tile?.matrix && { u_tile_matrix: tile.matrix },
    u_elevation_scale: elevationScale,
    u_reference_elevation: referenceElevation,
    u_lighting: lighting,
    u_color: color,
    u_has_image: hasImage ? 1 : 0
  };
  model.draw(renderPass, depthWrite === void 0 ? void 0 : {
    pipelineParameters: { depthWriteEnabled: depthWrite }
  });
}

// src/layer/utils/terrain-tile.ts
var DIVISIONS = 32;
var SIDE = DIVISIONS + 3;
function terrainGrid() {
  const uvs = new Float32Array(SIDE * SIDE * 2);
  const indices = new Uint16Array((SIDE - 1) ** 2 * 6);
  let index = 0;
  for (let row = 0; row < SIDE; row++) {
    for (let column = 0; column < SIDE; column++) {
      const vertex = row * SIDE + column;
      uvs[vertex * 2] = Math.max(0, Math.min(DIVISIONS, column - 1)) / DIVISIONS;
      uvs[vertex * 2 + 1] = Math.max(0, Math.min(DIVISIONS, row - 1)) / DIVISIONS;
      if (row === SIDE - 1 || column === SIDE - 1) continue;
      indices.set([vertex, vertex + 1, vertex + SIDE + 1, vertex, vertex + SIDE + 1, vertex + SIDE], index);
      index += 6;
    }
  }
  return { uvs, indices };
}
var GRID = terrainGrid();
function terrainTileOrigin({ z, x, y }) {
  const size = 512 / 2 ** z;
  return [x * size, 512 - y * size];
}
function terrainTileMatrix(matrix, tile) {
  const [x, y] = terrainTileOrigin(tile);
  const translated = matrix.slice();
  for (let row = 0; row < 4; row++) {
    translated[12 + row] += matrix[row] * x + matrix[4 + row] * y;
  }
  return translated;
}
function terrainHeight(elevations, u, v) {
  const x = u * DIVISIONS;
  const y = v * DIVISIONS;
  const column = Math.min(Math.floor(x), DIVISIONS - 1);
  const row = Math.min(Math.floor(y), DIVISIONS - 1);
  const dx = x - column;
  const dy = y - row;
  const index = row * (DIVISIONS + 1) + column;
  const topLeft = elevations[index];
  const bottomRight = elevations[index + DIVISIONS + 2];
  return dx >= dy ? (1 - dx) * topLeft + (dx - dy) * elevations[index + 1] + dy * bottomRight : (1 - dy) * topLeft + (dy - dx) * elevations[index + DIVISIONS + 1] + dx * bottomRight;
}
function sampleTerrarium({ data, width, height }) {
  const elevations = new Float32Array((DIVISIONS + 1) ** 2);
  const sample = (x, y) => {
    const i = (y * width + x) * 4;
    return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
  };
  for (let row = 0; row <= DIVISIONS; row++) {
    const y = Math.max(0, Math.min(height - 1, row / DIVISIONS * height - 0.5));
    const y0 = Math.floor(y);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = y - y0;
    for (let column = 0; column <= DIVISIONS; column++) {
      const x = Math.max(0, Math.min(width - 1, column / DIVISIONS * width - 0.5));
      const x0 = Math.floor(x);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = x - x0;
      const top = sample(x0, y0) * (1 - fx) + sample(x1, y0) * fx;
      const bottom = sample(x0, y1) * (1 - fx) + sample(x1, y1) * fx;
      elevations[row * (DIVISIONS + 1) + column] = top * (1 - fy) + bottom * fy;
    }
  }
  return elevations;
}
function buildTerrainTileMesh(tile, elevations) {
  const positions = new Float32Array(SIDE * SIDE * 3);
  const slopes = new Float32Array(SIDE * SIDE * 2);
  const tileSize = 512 / 2 ** tile.z;
  const step = tileSize / DIVISIONS;
  const skirt = Math.max(30, 16e4 / 2 ** tile.z);
  const heightAt = (x, y) => elevations[y * (DIVISIONS + 1) + x];
  for (let row = 0; row < SIDE; row++) {
    const y = Math.max(0, Math.min(DIVISIONS, row - 1));
    const v = y / DIVISIONS;
    const north = Math.max(0, y - 1);
    const south = Math.min(DIVISIONS, y + 1);
    for (let column = 0; column < SIDE; column++) {
      const x = Math.max(0, Math.min(DIVISIONS, column - 1));
      const u = x / DIVISIONS;
      const west = Math.max(0, x - 1);
      const east = Math.min(DIVISIONS, x + 1);
      const vertex = row * SIDE + column;
      const border = row === 0 || column === 0 || row === SIDE - 1 || column === SIDE - 1;
      positions[vertex * 3] = u * tileSize;
      positions[vertex * 3 + 1] = -v * tileSize;
      positions[vertex * 3 + 2] = heightAt(x, y) - (border ? skirt : 0);
      slopes[vertex * 2] = (heightAt(west, y) - heightAt(east, y)) / ((east - west) * step);
      slopes[vertex * 2 + 1] = (heightAt(x, south) - heightAt(x, north)) / ((south - north) * step);
    }
  }
  return { positions, slopes, ...GRID };
}
function selectTerrainTiles(target, hasTile) {
  const selected = /* @__PURE__ */ new Map();
  for (let tile of target) {
    while (true) {
      if (hasTile(tileId(tile))) {
        selected.set(tileId(tile), tile);
        break;
      }
      if (tile.z === 0) break;
      tile = ancestorTile(tile, tile.z - 1);
    }
  }
  const underlays = /* @__PURE__ */ new Set();
  for (const tile of selected.values()) {
    for (let z = tile.z - 1; z >= 0; z--) {
      const id = tileId(ancestorTile(tile, z));
      if (selected.has(id)) underlays.add(id);
    }
  }
  return { tiles: [...selected.values()].sort((a, b) => a.z - b.z), underlays };
}

// src/layer/terrain-tile/terrain-tile-layer.ts
var MAX_MODELS = 128;
var UPLOADS_PER_FRAME = 3;
var OVERVIEW_ZOOM_OFFSET = 6;
var TerrainTileLayer = class {
  constructor(options) {
    this.options = options;
    this.pickable = false;
    this.models = /* @__PURE__ */ new Map();
    this.retries = /* @__PURE__ */ new Map();
    this.requests = /* @__PURE__ */ new Set();
    this.tileKey = "";
    this.displayed = [];
    this.underlays = /* @__PURE__ */ new Set();
    this.viewport = null;
    this.referenceElevation = 0;
    this.renderedScale = 0;
    this.selectionDirty = true;
    this.context = null;
    this.demContext = null;
    this.uploadFrame = null;
    this.id = resolveLayerId(options, "terrain-tile-layer");
    this.visible = resolveVisible(options);
    this.elevationScale = options.elevationScale ?? 1;
    const [r, g, b, a] = parseColor(options.fill ?? "#6c9f5d");
    this.color = [r, g, b, a * resolveOpacity(options)];
    this.source = new TileSource({
      maxCacheSize: 128,
      maxConcurrentRequests: 8,
      cancelInvisibleRequests: true,
      load: (id, signal) => this.loadTile(tileFromId(id), signal),
      invalidate: () => this.context?.invalidate(),
      onError: (id) => {
        this.retries.set(id, setTimeout(() => {
          this.retries.delete(id);
          this.context?.invalidate();
        }, 5e3));
      }
    });
  }
  build(context) {
    this.context = context;
    this.uploadFrame = new FrameScheduler(() => {
      this.prepareModels(context.device);
      context.invalidate();
    });
  }
  setElevationScale(scale) {
    if (scale === this.elevationScale) return;
    this.elevationScale = scale;
    this.context?.invalidate();
  }
  draw(renderPass, viewport) {
    if (!this.context) return;
    const globe = viewport instanceof GlobeViewport ? viewport : void 0;
    this.viewport = viewport instanceof WebMercatorViewport ? viewport : null;
    const mercator = this.viewport ?? globe?.mercator;
    const maxZoom = this.options.maxTileZoom ?? 15;
    const tiles = globe ? visibleRasterTiles(globe, maxZoom) : mercator ? visibleTiles(mercator, maxZoom, true, 96, 1) : [];
    const isFlying = globe?.isFlying ?? false;
    const key = `${isFlying}:${tiles.map(tileId).join("|")}`;
    if (key !== this.tileKey) {
      const centerWorld = mercator?.centerWorld ?? (globe && lngLatToWorld4(globe.unproject(globe.centerPixel)));
      this.updateRequests(tiles, key, centerWorld, isFlying);
    }
    if (!globe && !mercator) return;
    for (const id of this.requests) {
      if (!this.models.has(id) && !this.retries.has(id)) this.source.ensure(id);
    }
    for (const id of this.requests) {
      if (this.models.has(id) || !this.source.has(id)) continue;
      this.uploadFrame?.invalidate();
      break;
    }
    if (this.selectionDirty) {
      const selection = selectTerrainTiles(tiles, (id) => this.models.has(tileId(sourceTile(tileFromId(id)))));
      this.displayed = selection.tiles;
      this.underlays = selection.underlays;
      this.selectionDirty = false;
      for (const tile of this.displayed) {
        const id = tileId(sourceTile(tile));
        const entry = this.models.get(id);
        this.models.delete(id);
        this.models.set(id, entry);
      }
    }
    const referenceElevation = mercator && this.options.centerOnTerrain && this.elevationScale !== 0 ? this.elevationAtWorld(mercator.centerWorld[0], mercator.centerWorld[1]) ?? 0 : 0;
    this.referenceElevation = referenceElevation;
    this.renderedScale = this.elevationScale;
    const lighting = Math.min(1, Math.abs(this.elevationScale));
    const projection = mercator && this.options.centerOnTerrain && lighting > 0 ? mercator.terrainViewProjectionMatrix() : mercator?.viewProjectionMatrix;
    for (const tile of this.displayed) {
      const { model } = this.models.get(tileId(sourceTile(tile)));
      drawTerrainModel(
        model,
        renderPass,
        viewport,
        this.elevationScale,
        this.color,
        Boolean(this.options.image),
        referenceElevation,
        lighting,
        {
          origin: terrainTileOrigin(tile),
          matrix: projection && terrainTileMatrix(projection, tile)
        },
        this.underlays.has(tileId(tile)) ? false : void 0
      );
    }
    if (this.models.size > MAX_MODELS) {
      const drawn = new Set(this.displayed.map((tile) => tileId(sourceTile(tile))));
      for (const [id, entry] of this.models) {
        if (this.models.size <= MAX_MODELS) break;
        if (this.requests.has(id) || drawn.has(id)) continue;
        entry.resources.destroy();
        this.models.delete(id);
      }
    }
  }
  /** Sample unscaled DEM meters from the currently rendered terrain, if available. */
  queryElevation([longitude, latitude]) {
    const [x, y] = lngLatToWorld4([longitude, Math.max(-MAX_LATITUDE4, Math.min(MAX_LATITUDE4, latitude))]);
    return this.elevationAtWorld(x, y, true);
  }
  /** CSS pixel coordinates of an anchor above the currently drawn terrain. */
  projectOnTerrain(coordinates, offset = 0) {
    if (!this.viewport) return null;
    const height = this.queryElevation(coordinates);
    if (height === null) return null;
    const elevation = (height - this.referenceElevation) * this.renderedScale + offset;
    const [x, y] = this.viewport.project(coordinates, elevation);
    return [x / this.viewport.dpr, y / this.viewport.dpr];
  }
  elevationAtWorld(x, y, wrap = false) {
    for (let index = this.displayed.length - 1; index >= 0; index--) {
      const tile = this.displayed[index];
      const n = 2 ** tile.z;
      const column = x * n / 512;
      const u = column - tile.x + (wrap ? Math.round((tile.x + 0.5 - column) / n) * n : 0);
      const v = (1 - y / 512) * n - tile.y;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      return terrainHeight(this.models.get(tileId(sourceTile(tile))).elevations, u, v);
    }
    return null;
  }
  pick() {
    return null;
  }
  destroy() {
    this.viewport = null;
    this.context = null;
    this.demContext = null;
    this.uploadFrame?.destroy();
    this.uploadFrame = null;
    this.requests.clear();
    this.tileKey = "";
    this.displayed = [];
    this.underlays.clear();
    this.selectionDirty = true;
    this.source.clear();
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    for (const { resources } of this.models.values()) resources.destroy();
    this.models.clear();
  }
  updateRequests(tiles, key, centerWorld, isFlying) {
    this.tileKey = key;
    this.selectionDirty = true;
    this.requests.clear();
    const zoom = tiles[0]?.z ?? 0;
    if (centerWorld) {
      const centerX = centerWorld[0] * 2 ** zoom / 512;
      const centerY = (1 - centerWorld[1] / 512) * 2 ** zoom;
      const distance2 = ({ x, y }) => (x + 0.5 - centerX) ** 2 + (y + 0.5 - centerY) ** 2;
      tiles.sort((a, b) => distance2(a) - distance2(b));
    }
    const levels = isFlying ? [0, Math.max(0, zoom - OVERVIEW_ZOOM_OFFSET), Math.max(0, zoom - 3)] : [0, Math.max(0, zoom - OVERVIEW_ZOOM_OFFSET), Math.max(0, zoom - 3), Math.max(0, zoom - 1), zoom];
    for (const level of new Set(levels)) {
      for (const tile of tiles) {
        const candidate = ancestorTile(tile, level);
        this.requests.add(tileId(sourceTile(candidate)));
      }
    }
    this.source.setVisible(this.requests);
    for (const [id, timer] of this.retries) {
      if (this.requests.has(id)) continue;
      clearTimeout(timer);
      this.retries.delete(id);
    }
  }
  async loadTile(tile, signal) {
    const url = (template) => template.replace("{z}", String(tile.z)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      const [dem, image] = await Promise.all([
        loadImage(url(this.options.data), controller.signal),
        this.options.image ? loadImage(url(this.options.image), controller.signal) : void 0
      ]);
      signal.throwIfAborted();
      const context = this.demContext ?? (this.demContext = document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
      const { naturalWidth: width, naturalHeight: height } = dem;
      if (context.canvas.width !== width) context.canvas.width = width;
      if (context.canvas.height !== height) context.canvas.height = height;
      context.clearRect(0, 0, width, height);
      context.drawImage(dem, 0, 0);
      return { elevations: sampleTerrarium(context.getImageData(0, 0, width, height)), image };
    } finally {
      signal.removeEventListener("abort", abort);
      controller.abort();
    }
  }
  prepareModels(device) {
    let uploads = 0;
    for (const id of this.requests) {
      if (this.models.has(id) || !this.source.has(id)) continue;
      if (uploads === UPLOADS_PER_FRAME) break;
      const data = this.source.get(id);
      const resources = new ResourceTracker();
      try {
        const mesh = buildTerrainTileMesh(tileFromId(id), data.elevations);
        const model = createTerrainModel(device, resources, `${this.id}-${id}`, mesh, data.image, this.options.depthWrite);
        this.models.set(id, { model, resources, elevations: data.elevations });
        this.selectionDirty = true;
        uploads++;
      } catch (error) {
        resources.destroy();
        throw error;
      }
    }
  }
};

// src/layer/mvt/mvt-source.ts
var MvtSource = class {
  constructor(options) {
    this.subscribers = /* @__PURE__ */ new Set();
    assert(typeof options?.tiles === "string" || typeof options?.tiles === "function", "MVT source requires a tiles URL template or loader", TypeError);
    this.minTileZoom = options.minTileZoom ?? 0;
    this.maxTileZoom = options.maxTileZoom ?? 20;
    this.cache = new TileSource({
      maxCacheSize: options.maxCacheSize ?? 64,
      cancelInvisibleRequests: true,
      load: (id, signal) => this.loadTile(id, options, signal),
      invalidate: () => {
        for (const subscriber of this.subscribers) subscriber.invalidate();
      },
      onError: (id, error) => console.warn("[l7] MVT tile load failed:", id, error)
    });
  }
  has(id) {
    return this.cache.has(id);
  }
  get(id) {
    return this.cache.get(id);
  }
  /** Track the tiles needed by one layer without cancelling requests from another. */
  subscribe(invalidate) {
    const subscriber = { invalidate, visible: [] };
    this.subscribers.add(subscriber);
    return {
      get visible() {
        return subscriber.visible;
      },
      request: (requested, displayed) => {
        if (!requested.length && !displayed.length && !subscriber.visible.length) return;
        subscriber.visible = [...requested, ...displayed];
        this.updateVisible();
        for (const id of requested) this.cache.ensure(id);
      },
      release: () => {
        this.subscribers.delete(subscriber);
        if (this.subscribers.size) this.updateVisible();
        else this.cache.clear();
      }
    };
  }
  updateVisible() {
    this.cache.setVisible([...this.subscribers].flatMap(({ visible }) => visible));
  }
  async loadTile(id, { tiles, promoteId }, signal) {
    const tile = tileFromId(id);
    let bytes;
    if (typeof tiles === "function") {
      bytes = await tiles(tile, signal);
    } else {
      const url = tiles.replace("{z}", String(tile.z)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
      const response = await fetch(url, { signal });
      assert(response.ok, `HTTP ${response.status} ${response.statusText}`);
      bytes = await response.arrayBuffer();
    }
    signal.throwIfAborted();
    if (bytes === null) return /* @__PURE__ */ new Map();
    return decodeMvtTile(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), tile, promoteId);
  }
};
var sources = /* @__PURE__ */ new WeakMap();
function resolveMvtSource(data) {
  let source = sources.get(data);
  if (!source) {
    source = new MvtSource(data);
    sources.set(data, source);
  }
  return source;
}

// src/layer/mvt/mvt-layer.ts
var MvtLayer = class {
  constructor(options) {
    this.selections = /* @__PURE__ */ new WeakMap();
    this.children = [];
    this.tileChildren = /* @__PURE__ */ new Map();
    this.displayed = [];
    this.featureStates = /* @__PURE__ */ new Map();
    this.featureHighlights = /* @__PURE__ */ new Map();
    this.context = null;
    this.lastKey = "";
    this.id = resolveLayerId(options, "mvt-layer");
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.sourceLayers = options.sourceLayer ? Array.isArray(options.sourceLayer) ? options.sourceLayer : [options.sourceLayer] : void 0;
    this.options = options;
    const { point, line, polygon } = options;
    const styles = [
      point?.radius,
      point?.fill,
      point?.stroke,
      point?.strokeWidth,
      line?.stroke,
      line?.strokeWidth,
      polygon?.fill,
      polygon?.stroke,
      polygon?.strokeWidth
    ];
    this.batchStyles = styles.some(
      (style) => typeof style === "function" || typeof style === "object" && "field" in style
    );
    this.source = resolveMvtSource(options.data);
  }
  build(context) {
    this.context = context;
    this.subscription ?? (this.subscription = this.source.subscribe(() => this.context?.invalidate()));
  }
  draw(renderPass, viewport) {
    const context = this.context;
    if (!context) return;
    const vp = viewport;
    const { minTileZoom, maxTileZoom } = this.source;
    const tiles = Math.max(0, vp.zoom) < minTileZoom ? [] : visibleTiles(vp, maxTileZoom);
    const displayed = this.selectTiles(tiles);
    this.subscription?.request(tiles.map(tileId), displayed.map(tileId));
    const key = displayed.map(tileId).join("|");
    if (key !== this.lastKey) {
      this.syncChildren({ ...context, viewport }, displayed);
      this.displayed = displayed;
      this.lastKey = key;
    }
    for (const child of this.children) child.layer.draw(renderPass, viewport);
  }
  pick(pixel, viewport) {
    for (let index = this.children.length - 1; index >= 0; index--) {
      const child = this.children[index];
      const feature = child.layer.pick(pixel, viewport);
      if (feature !== null) return child.offset + feature;
    }
    return null;
  }
  getFeatureProperties(index) {
    for (const child of this.children) {
      if (index >= child.offset && index < child.offset + child.data.length) {
        return getProperties(child.data, index - child.offset);
      }
    }
    return null;
  }
  getFeatureId(index) {
    const child = this.children.find(({ offset, data }) => index >= offset && index < offset + data.length);
    return child?.data.featureIds?.[index - child.offset];
  }
  setFeatureStates(updates) {
    this.setStates(updates, false);
  }
  setFeatureHighlights(updates) {
    this.setStates(updates, true);
  }
  setStates(updates, highlight) {
    const states = highlight ? this.featureHighlights : this.featureStates;
    const changed = /* @__PURE__ */ new Map();
    for (const [id, state] of updates) {
      if (typeof id !== "string") continue;
      const copy = state && {
        ...state,
        fill: Array.isArray(state.fill) ? [...state.fill] : state.fill,
        stroke: Array.isArray(state.stroke) ? [...state.stroke] : state.stroke
      };
      if (copy) states.set(id, copy);
      else states.delete(id);
      changed.set(id, copy);
    }
    for (const { layer } of this.children) {
      if (highlight) layer.setFeatureHighlights(changed);
      else layer.setFeatureStates(changed);
    }
  }
  destroy() {
    this.subscription?.release();
    this.subscription = void 0;
    this.featureStates.clear();
    this.featureHighlights.clear();
    this.clearChildren();
    this.context = null;
  }
  /** @internal Keep pending requests alive until the replacement layer's first draw. */
  inheritVisibleTiles(previous) {
    if (this.source !== previous.source || !this.visible) return;
    const visible = previous.subscription?.visible;
    if (visible?.length) this.subscription?.request([], visible);
  }
  /** @internal Hidden layers must not keep shared tiles pinned. */
  releaseVisibleTiles() {
    this.subscription?.request([], []);
    this.clearChildren();
  }
  clearChildren() {
    for (const child of this.children) child.layer.destroy();
    this.children = [];
    this.tileChildren.clear();
    this.displayed = [];
    this.lastKey = "";
  }
  selectTiles(tiles) {
    const selected = /* @__PURE__ */ new Map();
    const minZoom = Math.max(0, Math.floor(this.source.minTileZoom));
    for (const target of tiles) {
      let tile = target;
      while (tile.z > minZoom && !this.source.has(tileId(tile))) {
        tile = ancestorTile(tile, tile.z - 1);
      }
      const id = tileId(tile);
      if (this.source.has(id)) {
        selected.set(id, tile);
      } else {
        for (const previous of this.displayed) {
          if (previous.z > target.z && tileId(ancestorTile(previous, target.z)) === tileId(target)) {
            selected.set(tileId(previous), previous);
          }
        }
      }
    }
    return [...selected.values()].filter((tile) => {
      while (tile.z > minZoom) {
        tile = ancestorTile(tile, tile.z - 1);
        if (selected.has(tileId(tile))) return false;
      }
      return true;
    });
  }
  syncChildren(context, tiles) {
    if (this.batchStyles) {
      const groups = { points: [], lines: [], polygons: [] };
      for (const tile of tiles) {
        const value = this.featuresForTile(tileId(tile));
        groups.points.push(...value.points);
        groups.lines.push(...value.lines);
        groups.polygons.push(...value.polygons);
      }
      for (const child of this.children) child.layer.destroy();
      this.children = this.buildChildren(context, groups, this.id);
    } else {
      const ids = new Set(tiles.map(tileId));
      for (const [id, children] of this.tileChildren) {
        if (ids.has(id)) continue;
        for (const child of children) child.layer.destroy();
        this.tileChildren.delete(id);
      }
      this.children = tiles.flatMap((tile) => {
        const id = tileId(tile);
        let children = this.tileChildren.get(id);
        if (!children) {
          children = this.buildChildren(context, this.featuresForTile(id), `${this.id}-${id}`);
          this.tileChildren.set(id, children);
        }
        return children;
      }).sort((a, b) => a.order - b.order);
    }
    let offset = 0;
    for (const child of this.children) {
      child.offset = offset;
      offset += child.data.length;
    }
  }
  featuresForTile(id) {
    const tile = this.source.get(id);
    let groups = this.selections.get(tile);
    if (!groups) {
      try {
        groups = selectMvtFeatures(tile, this.sourceLayers, this.options.filter);
      } catch (error) {
        console.warn("[l7] MVT tile feature selection failed:", this.id, id, error);
        groups = { points: [], lines: [], polygons: [] };
      }
      this.selections.set(tile, groups);
    }
    return groups;
  }
  buildChildren(context, groups, id) {
    const children = [];
    const { opacity, point, line, polygon } = this.options;
    const options = { opacity, pickable: this.pickable };
    const { polygons, lines, points } = groups;
    if (polygons.length) {
      const data = tableFromGeoJSON({ type: "FeatureCollection", features: polygons });
      const layer = new PolygonLayer(data, {
        ...options,
        id: `${id}-polygons`,
        fill: polygon?.fill ?? "#1890ff",
        stroke: polygon?.stroke,
        strokeWidth: polygon?.strokeWidth
      });
      children.push({ layer, data, offset: 0, order: 0 });
    }
    if (lines.length) {
      const data = tableFromGeoJSON({ type: "FeatureCollection", features: lines });
      const layer = new LineLayer(data, {
        ...options,
        id: `${id}-lines`,
        strokeWidth: line?.strokeWidth ?? 1,
        stroke: line?.stroke ?? "#1890ff"
      });
      children.push({ layer, data, offset: 0, order: 1 });
    }
    if (points.length) {
      const data = tableFromGeoJSON({ type: "FeatureCollection", features: points });
      const layer = new PointLayer(data, {
        ...options,
        id: `${id}-points`,
        radius: point?.radius ?? 3,
        fill: point?.fill ?? "#1890ff",
        stroke: point?.stroke,
        strokeWidth: point?.strokeWidth
      });
      children.push({ layer, data, offset: 0, order: 2 });
    }
    try {
      for (const { layer } of children) {
        layer.setFeatureStates(this.featureStates);
        layer.setFeatureHighlights(this.featureHighlights);
        layer.build(context);
      }
    } catch (error) {
      for (const child of children) child.layer.destroy();
      throw error;
    }
    return children;
  }
};

// src/layer/cog/cog-layer.ts
var CogLayer = class {
  constructor(options) {
    this.pickable = false;
    this.resources = new ResourceTracker();
    this.device = null;
    this.globe = false;
    this.model = null;
    this.image = null;
    this.raster = null;
    this.id = resolveLayerId(options, "cog-layer");
    this.visible = resolveVisible(options);
    this.input = options.data;
    this.maxSize = options.maxSize ?? 2048;
    this.blockSize = options.blockSize;
    this.bounds = options.bounds;
    this.opacity = resolveOpacity(options);
    this.analysis = options.analysis ?? (typeof this.input !== "string" && "bands" in this.input ? { operation: "band", bands: [0] } : void 0);
  }
  async build({ device, viewport }, signal) {
    this.destroy();
    const { analysis, input } = this;
    let raster = null;
    let image;
    if (analysis) {
      if (typeof input === "string") {
        raster = await loadCogRaster(input, this.maxSize, analysis.bands, signal, this.blockSize);
      } else if ("bands" in input) {
        const bands = analysis.bands.map((index) => input.bands[index]);
        assert(bands.every(Boolean), "Raster analysis band index is out of range");
        raster = { ...input, bands };
      } else {
        assert(false, "Raster analysis requires a COG URL or raw band data");
      }
      image = renderRaster(raster, analysis);
    } else {
      image = typeof input === "string" ? await loadCogImage(input, this.maxSize, signal, this.blockSize) : input;
    }
    signal?.throwIfAborted();
    if (this.bounds) image = { ...image, bounds: this.bounds };
    this.device = device;
    this.image = image;
    this.raster = raster;
    this.buildModel(device, image, viewport);
  }
  buildModel(device, image, viewport) {
    this.resources.destroy();
    this.globe = viewport.projection === "globe";
    const mercator = viewport instanceof WebMercatorViewport;
    const quad = buildImageQuad(boundsToCoordinates(image.bounds), this.globe ? 64 : 1);
    this.model = mercator ? createImageQuadModel(device, this.resources, this.id, quad, image, GEOGRAPHIC_IMAGE_VERTEX, GEOGRAPHIC_IMAGE_FRAGMENT) : createImageQuadModel(device, this.resources, this.id, quad, image);
  }
  draw(renderPass, viewport) {
    const globe = viewport.projection === "globe";
    if (this.device && this.image && globe !== this.globe) this.buildModel(this.device, this.image, viewport);
    if (!this.model || !this.image) return;
    if (viewport instanceof WebMercatorViewport) {
      const bounds = this.image.bounds;
      const center = (viewport.centerWorld[0] / 512 - 0.5) * 360;
      const offset = Math.round((center - (bounds[0] + bounds[2]) / 2) / 360) * 360;
      for (const longitude of viewport.wrapLongitude ? [offset - 360, offset, offset + 360] : [0]) {
        drawImageQuad(this.model, renderPass, viewport, this.opacity, {
          u_image_bounds: bounds,
          u_longitude_offset: longitude
        });
      }
      return;
    }
    drawImageQuad(this.model, renderPass, viewport, this.opacity);
  }
  pick() {
    return null;
  }
  /** Reads the nearest pixel of the decoded grid by longitude/latitude. */
  queryPixel([longitude, latitude]) {
    if (!this.image) return null;
    const { bounds: [west, south, east, north], width, height, pixels } = this.image;
    const x = longitude >= west && longitude <= east ? longitude : longitude - 360 * Math.round((longitude - (west + east) / 2) / 360);
    if (!(x >= west && x <= east && latitude >= south && latitude <= north)) return null;
    const column = Math.min(width - 1, Math.floor(width * (x - west) / (east - west)));
    const row = Math.min(height - 1, Math.floor(height * (north - latitude) / (north - south)));
    const index = row * width + column;
    const offset = index * 4;
    const rgba = [pixels[offset], pixels[offset + 1], pixels[offset + 2], pixels[offset + 3]];
    if (!this.raster || !this.analysis) return { column, row, rgba };
    const bands = this.raster.bands.map((band) => band[index]);
    const value = rasterValue(this.analysis.operation, bands[0], bands[1], this.raster.noData);
    return { column, row, rgba, bands, value };
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.model = null;
    this.image = null;
    this.raster = null;
  }
};

// src/layer/trips/trips-layer.ts
import { Model as Model14 } from "@luma.gl/engine";

// src/layer/utils/trips-picking.ts
function clippedPixel(a, b, t, viewport) {
  const w = a[3] + (b[3] - a[3]) * t;
  const x = (a[0] + (b[0] - a[0]) * t) / w;
  const y = (a[1] + (b[1] - a[1]) * t) / w;
  return [(x + 1) * viewport.width / 2, (1 - y) * viewport.height / 2];
}
function hitsTripTrail(path, times, pixel, viewport, radius, current, loop, trail) {
  if (path.length < 2) return false;
  const modulo = (time) => time - loop * Math.floor(time / loop);
  const mercator = viewport instanceof WebMercatorViewport && viewport.pitch !== 0 ? viewport : void 0;
  let previous = viewport.project(path[0]);
  let previousDepth = viewport.projectDepth?.(path[0]) ?? 0;
  let previousClip = mercator && meshVertexClip(mercator, path[0], 0);
  for (let index = 1; index < path.length; index++) {
    let a = previous;
    let b = viewport.project(path[index]);
    const depthA = previousDepth;
    const depthB = viewport.projectDepth?.(path[index]) ?? 0;
    const clipA = previousClip;
    const clipB = mercator && meshVertexClip(mercator, path[index], 0);
    previous = b;
    previousDepth = depthB;
    previousClip = clipB;
    if (crossesWrapCut(path[index - 1], path[index], viewport)) continue;
    let start = times[index - 1];
    let end = times[index];
    let startCap = index === 1;
    let endCap = index === path.length - 1;
    if (clipA && clipB) {
      const nearA = clipA[2] + clipA[3];
      const nearB = clipB[2] + clipB[3];
      if (nearA < 0 && nearB < 0) continue;
      if (nearA < 0 || nearB < 0) {
        const t = nearA / (nearA - nearB);
        const clipped = clippedPixel(clipA, clipB, t, viewport);
        const time = start + (end - start) * t;
        if (nearA < 0) {
          a = clipped;
          start = time;
          startCap = false;
        } else {
          b = clipped;
          end = time;
          endCap = false;
        }
      }
    }
    const x = b[0] - a[0];
    const y = b[1] - a[1];
    const length = Math.hypot(x, y);
    if (length > 0) {
      const relativeX = pixel[0] - a[0];
      const relativeY = pixel[1] - a[1];
      const along = (relativeX * x + relativeY * y) / length;
      const across = (relativeX * y - relativeY * x) / length;
      const progress = Math.max(0, Math.min(1, along / length));
      const cap = (distance2) => distance2 * distance2 + across * across <= radius * radius;
      const onStroke = along < 0 ? startCap && cap(along) : along > length ? endCap && cap(along - length) : Math.abs(across) <= radius;
      if (onStroke && depthA + (depthB - depthA) * progress <= 1) {
        const delta = end - start;
        const duration = Math.max(delta, 1e-6);
        const head = (current - start) / duration;
        const headDistance = along - head * length;
        if (head >= 0 && head <= 1 && headDistance > 0) {
          if (cap(headDistance)) return true;
        } else {
          const tail = (modulo(current - start) - trail) / duration;
          const tailDistance = along - tail * length;
          if (tail >= 0 && tail < 1 && tailDistance < radius) {
            if (tailDistance >= 0 || cap(tailDistance)) return true;
          } else if (modulo(current - start - progress * delta) <= trail) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

// src/layer/trips/trips-layer.ts
var SEG_CORNERS2 = new Float32Array([0, -1, 1, -1, 0, 1, 1, -1, 1, 1, 0, 1]);
var VERTEX8 = `#version 300 es
in vec2 a_previous;
in vec2 a_start;
in vec2 a_end;
in vec2 a_next;
in vec2 a_corner;
in vec4 a_color;
in float a_width;
in float a_start_time;
in float a_end_time;
in float a_start_cap;
in float a_end_cap;
out vec4 v_color;
out vec2 v_screen_position;
flat out vec2 v_segment_start;
flat out vec2 v_segment_direction;
flat out float v_segment_length;
flat out float v_segment_radius;
flat out float v_segment_start_time;
flat out float v_segment_end_time;
flat out float v_start_cap;
flat out float v_end_cap;
${PROJECT_GLSL}
${LINE_WRAP_GLSL}

${LINE_JOIN_GLSL}

void main(void) {
  if (crossesWrapCut(a_start, a_end)) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec4 startClip = projectPosition(a_start, 0.0);
  vec4 endClip = projectPosition(a_end, 0.0);
  float startTime = a_start_time;
  float endTime = a_end_time;
  float startCap = a_start_cap;
  float endCap = a_end_cap;
  bool mercator = u_projection == 0.0;
  float startNear = startClip.z + startClip.w;
  float endNear = endClip.z + endClip.w;
  if (mercator && min(startNear, endNear) < 0.0) {
    if (max(startNear, endNear) < 0.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
    // Clip position and time together before the perspective divide.
    float t = startNear / (startNear - endNear);
    vec4 clipped = mix(startClip, endClip, t);
    float clippedTime = mix(startTime, endTime, t);
    if (startNear < 0.0) {
      startClip = clipped;
      startTime = clippedTime;
      startCap = 0.0;
    } else {
      endClip = clipped;
      endTime = clippedTime;
      endCap = 0.0;
    }
  }
  vec3 startScreen = clipToScreen(startClip);
  vec3 endScreen = clipToScreen(endClip);
  vec2 s = startScreen.xy;
  vec2 e = endScreen.xy;
  vec2 dir = e - s;
  float lengthPx = length(dir);
  if (lengthPx < 1e-6) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec2 unitDir = dir / lengthPx;
  vec2 incoming = dir;
  vec2 outgoing = dir;
  if (a_start_cap < 0.5 && !crossesWrapCut(a_previous, a_start) && (!mercator || startNear >= 0.0)) {
    vec4 previous = projectPosition(a_previous, 0.0);
    if (!mercator || previous.z + previous.w >= 0.0) incoming = s - clipToScreen(previous).xy;
  }
  if (a_end_cap < 0.5 && !crossesWrapCut(a_end, a_next) && (!mercator || endNear >= 0.0)) {
    vec4 next = projectPosition(a_next, 0.0);
    if (!mercator || next.z + next.w >= 0.0) outgoing = clipToScreen(next).xy - e;
  }
  float radius = a_width * 0.5 * u_dpr;
  float start = -radius * startCap;
  float end = lengthPx + radius * endCap;
  float along = mix(start, end, a_corner.x);
  vec2 from = a_corner.x == 0.0 ? incoming : dir;
  vec2 to = a_corner.x == 0.0 ? dir : outgoing;
  vec2 offset = lineJoin(from, to, unitDir, radius);
  vec2 pos = s + unitDir * along + a_corner.y * offset;
  gl_Position = screenToNdc(vec3(pos, mix(startScreen.z, endScreen.z, a_corner.x)));
  v_color = a_color;
  v_screen_position = pos;
  v_segment_start = s;
  v_segment_direction = unitDir;
  v_segment_length = lengthPx;
  v_segment_radius = radius;
  v_segment_start_time = startTime;
  v_segment_end_time = endTime;
  v_start_cap = startCap;
  v_end_cap = endCap;
}
`;
var FRAGMENT9 = `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_screen_position;
flat in vec2 v_segment_start;
flat in vec2 v_segment_direction;
flat in float v_segment_length;
flat in float v_segment_radius;
flat in float v_segment_start_time;
flat in float v_segment_end_time;
flat in float v_start_cap;
flat in float v_end_cap;
uniform float u_current_time;
uniform float u_loop_length;
uniform float u_trail_length;
out vec4 fragColor;
const float MIN_TRAIL_ALPHA = 0.15;
void main(void) {
  vec2 relative = v_screen_position - v_segment_start;
  float along = dot(relative, v_segment_direction);
  float across = dot(relative, vec2(v_segment_direction.y, -v_segment_direction.x));
  if (v_start_cap > 0.5 && along < 0.0 &&
      along * along + across * across > v_segment_radius * v_segment_radius) discard;
  float endDistance = along - v_segment_length;
  if (v_end_cap > 0.5 && endDistance > 0.0 &&
      endDistance * endDistance + across * across > v_segment_radius * v_segment_radius) discard;
  float progress = clamp(along / max(v_segment_length, 1e-6), 0.0, 1.0);
  float time = mix(v_segment_start_time, v_segment_end_time, progress);
  float segmentDuration = max(v_segment_end_time - v_segment_start_time, 1e-6);
  float headProgress = (u_current_time - v_segment_start_time) / segmentDuration;
  if (headProgress >= 0.0 && headProgress <= 1.0) {
    float headDistance = along - headProgress * v_segment_length;
    if (headDistance > 0.0) {
      if (headDistance * headDistance + across * across >
          v_segment_radius * v_segment_radius) discard;
      fragColor = v_color;
      return;
    }
  }
  float startAge = mod(
    u_current_time - v_segment_start_time + u_loop_length,
    u_loop_length
  );
  float tailProgress = (startAge - u_trail_length) / segmentDuration;
  if (tailProgress >= 0.0 && tailProgress < 1.0) {
    float capAlong = along - tailProgress * v_segment_length;
    if (capAlong < v_segment_radius) {
      if (capAlong < 0.0 && capAlong * capAlong + across * across >
          v_segment_radius * v_segment_radius) discard;
      fragColor = vec4(v_color.rgb, v_color.a * MIN_TRAIL_ALPHA);
      return;
    }
  }
  float age = mod(u_current_time - time + u_loop_length, u_loop_length);
  if (age > u_trail_length) discard;
  float fade = mix(MIN_TRAIL_ALPHA, 1.0, 1.0 - age / u_trail_length);
  fragColor = vec4(v_color.rgb, v_color.a * fade);
}
`;
var TripsLayer = class {
  constructor(data, options = {}) {
    this.device = null;
    this.globe = false;
    this.startedAt = performance.now();
    this.resources = new ResourceTracker();
    this.model = null;
    this.invalidate = () => {
    };
    this.id = resolveLayerId(options, "trips-layer");
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.sourcePaths = readPaths(data);
    this.paths = this.sourcePaths;
    this.widths = resolveFloats(data, options.strokeWidth ?? 2);
    this.featureColors = resolveColors(data, options.stroke ?? "#1890ff", resolveOpacity(options));
    this.timestamps = resolveAccessor(
      data,
      options.timestamps ?? { field: "timestamps", fallback: [] }
    ).map(toNumberArray);
    this.pathTimes = this.timestamps;
    let minTime = Infinity;
    let maxTime = -Infinity;
    for (let index = 0; index < this.paths.length; index++) {
      assert(this.paths[index].length === 1, "TripsLayer only supports LineString geometry");
      const path = this.paths[index][0];
      const times = this.timestamps[index];
      assert(times.length === path.length, "trips.timestamps must match the number of path points");
      for (const time of times) {
        minTime = Math.min(minTime, time);
        maxTime = Math.max(maxTime, time);
      }
    }
    this.minTime = minTime;
    this.loopLength = Math.max(maxTime - minTime, 1e-6);
    this.trailLength = options.trailDuration ?? this.loopLength * 0.2;
    this.speed = options.speed ?? 1;
    this.manualTime = options.currentTime;
  }
  /** Sets a fixed time; pass undefined to resume auto looping. */
  setTime(time) {
    this.manualTime = time;
    this.invalidate();
  }
  build({ device, viewport, invalidate }) {
    this.invalidate = invalidate;
    this.device = device;
    this.buildModel(device, viewport.projection === "globe");
  }
  buildModel(device, globe) {
    this.resources.destroy();
    this.model = null;
    this.globe = globe;
    const timestampValues = this.timestamps.slice();
    this.paths = globe ? this.sourcePaths.map(([path], feature) => {
      if (path.length < 2) return [path];
      const sampled = [];
      const times = this.timestamps[feature];
      const sampledTimes = [];
      for (let i = 1; i < path.length; i++) {
        sampleGlobeSegment(path[i - 1], path[i], (point, t) => {
          sampled.push(point);
          sampledTimes.push(times[i - 1] + (times[i] - times[i - 1]) * t);
        });
      }
      sampled.push(path[path.length - 1]);
      sampledTimes.push(times[times.length - 1]);
      timestampValues[feature] = sampledTimes;
      return [sampled];
    }) : this.sourcePaths;
    this.pathTimes = timestampValues;
    const segmentCount = this.paths.reduce((count, [path]) => count + Math.max(0, path.length - 1), 0);
    if (segmentCount === 0) return;
    const previous = new Float32Array(segmentCount * 2);
    const starts = new Float32Array(segmentCount * 2);
    const ends = new Float32Array(segmentCount * 2);
    const next = new Float32Array(segmentCount * 2);
    const colors = new Float32Array(segmentCount * 4);
    const segmentWidths = new Float32Array(segmentCount);
    const startTimes = new Float32Array(segmentCount);
    const endTimes = new Float32Array(segmentCount);
    const startCaps = new Float32Array(segmentCount);
    const endCaps = new Float32Array(segmentCount);
    let segment = 0;
    for (let feature = 0; feature < this.paths.length; feature++) {
      const path = this.paths[feature][0];
      const times = timestampValues[feature];
      for (let index = 0; index < path.length - 1; index++) {
        previous.set(path[Math.max(0, index - 1)], segment * 2);
        starts.set(path[index], segment * 2);
        ends.set(path[index + 1], segment * 2);
        next.set(path[Math.min(path.length - 1, index + 2)], segment * 2);
        colors.set(this.featureColors.subarray(feature * 4, feature * 4 + 4), segment * 4);
        segmentWidths[segment] = this.widths[feature];
        startTimes[segment] = times[index];
        endTimes[segment] = times[index + 1];
        startCaps[segment] = index === 0 ? 1 : 0;
        endCaps[segment] = index === path.length - 2 ? 1 : 0;
        segment++;
      }
    }
    this.model = this.resources.add(new Model14(device, {
      id: this.id,
      vs: VERTEX8,
      fs: FRAGMENT9,
      topology: "triangle-list",
      isInstanced: true,
      bufferLayout: [
        { name: "a_previous", stepMode: "instance", format: "float32x2" },
        { name: "a_start", stepMode: "instance", format: "float32x2" },
        { name: "a_end", stepMode: "instance", format: "float32x2" },
        { name: "a_next", stepMode: "instance", format: "float32x2" },
        { name: "a_corner", stepMode: "vertex", format: "float32x2" },
        { name: "a_color", stepMode: "instance", format: "float32x4" },
        { name: "a_width", stepMode: "instance", format: "float32" },
        { name: "a_start_time", stepMode: "instance", format: "float32" },
        { name: "a_end_time", stepMode: "instance", format: "float32" },
        { name: "a_start_cap", stepMode: "instance", format: "float32" },
        { name: "a_end_cap", stepMode: "instance", format: "float32" }
      ],
      vertexCount: 6,
      instanceCount: segmentCount,
      attributes: {
        a_previous: this.resources.add(device.createBuffer({ data: previous })),
        a_start: this.resources.add(device.createBuffer({ data: starts })),
        a_end: this.resources.add(device.createBuffer({ data: ends })),
        a_next: this.resources.add(device.createBuffer({ data: next })),
        a_corner: this.resources.add(device.createBuffer({ data: SEG_CORNERS2 })),
        a_color: this.resources.add(device.createBuffer({ data: colors })),
        a_width: this.resources.add(device.createBuffer({ data: segmentWidths })),
        a_start_time: this.resources.add(device.createBuffer({ data: startTimes })),
        a_end_time: this.resources.add(device.createBuffer({ data: endTimes })),
        a_start_cap: this.resources.add(device.createBuffer({ data: startCaps })),
        a_end_cap: this.resources.add(device.createBuffer({ data: endCaps }))
      },
      parameters: OVER_BLEND
    }));
  }
  draw(renderPass, viewport) {
    const globe = viewport.projection === "globe";
    if (this.device && globe !== this.globe) this.buildModel(this.device, globe);
    if (!this.model) return;
    const elapsed = (performance.now() - this.startedAt) / 1e3 * this.speed;
    const current = this.manualTime ?? this.minTime + elapsed % this.loopLength;
    this.renderedTime = current;
    const uniforms = {
      ...projectionUniforms(viewport),
      u_current_time: current,
      u_loop_length: this.loopLength,
      u_trail_length: Math.max(this.trailLength, 1e-6)
    };
    this.model.props.uniforms = uniforms;
    this.model.draw(renderPass);
    if (this.manualTime === void 0) this.invalidate();
  }
  pick(pixel, viewport) {
    if (this.renderedTime === void 0) return null;
    for (let feature = this.paths.length - 1; feature >= 0; feature--) {
      if (this.featureColors[feature * 4 + 3] === 0) continue;
      const radius = this.widths[feature] * viewport.dpr / 2;
      if (hitsTripTrail(
        this.paths[feature][0],
        this.pathTimes[feature],
        pixel,
        viewport,
        radius,
        this.renderedTime,
        this.loopLength,
        Math.max(this.trailLength, 1e-6)
      )) return feature;
    }
    return null;
  }
  destroy() {
    this.resources.destroy();
    this.device = null;
    this.model = null;
    this.renderedTime = void 0;
    this.invalidate = () => {
    };
  }
};

// src/layer/column/column-layer.ts
import { Model as Model15 } from "@luma.gl/engine";
var VERTEX9 = `#version 300 es
in vec2 a_pos;
in float a_elevation;
in float a_radius;
in vec4 a_color;
in vec3 a_corner;
in float a_shade;
out vec4 v_color;
uniform float u_elevation_scale;
${PROJECT_GLSL}
void main(void) {
  gl_Position = projectOffset(a_pos, vec3(a_corner.xy * a_radius, a_corner.z * a_elevation * u_elevation_scale));
  v_color = vec4(a_color.rgb * a_shade, a_color.a);
}
`;
var FRAGMENT10 = `#version 300 es
precision highp float;
in vec4 v_color;
out vec4 fragColor;
void main(void) {
  fragColor = v_color;
}
`;
var ColumnLayer = class {
  constructor(data, options = {}) {
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "column-layer");
    this.elevationScale = new ElevationScale(options);
    this.geometry = options.shape === "cylinder" ? buildCylinderVertices() : buildColumnVertices();
    this.data = data;
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.positions = extractPositions(data);
    this.elevations = resolveFloats(data, options.elevation ?? 100);
    this.radii = resolveFloats(data, options.radius ?? 50);
    this.colors = resolveColors(
      data,
      options.fill ?? "#1890ff",
      resolveOpacity(options)
    );
  }
  build({ device, invalidate }) {
    if (this.positions.length === 0) return;
    this.resources.destroy();
    this.invalidate = invalidate;
    const geometry = this.geometry;
    this.model = this.resources.add(new Model15(device, {
      id: this.id,
      vs: VERTEX9,
      fs: FRAGMENT10,
      topology: "triangle-list",
      isInstanced: true,
      bufferLayout: [
        { name: "a_pos", stepMode: "instance", format: "float32x2" },
        { name: "a_elevation", stepMode: "instance", format: "float32" },
        { name: "a_radius", stepMode: "instance", format: "float32" },
        { name: "a_color", stepMode: "instance", format: "float32x4" },
        { name: "a_corner", stepMode: "vertex", format: "float32x3" },
        { name: "a_shade", stepMode: "vertex", format: "float32" }
      ],
      vertexCount: geometry.shades.length,
      instanceCount: this.data.length,
      attributes: {
        a_pos: this.resources.add(device.createBuffer({ data: this.positions })),
        a_elevation: this.resources.add(device.createBuffer({ data: this.elevations })),
        a_radius: this.resources.add(device.createBuffer({ data: this.radii })),
        a_color: this.resources.add(device.createBuffer({ data: this.colors })),
        a_corner: this.resources.add(device.createBuffer({ data: geometry.corners })),
        a_shade: this.resources.add(device.createBuffer({ data: geometry.shades }))
      },
      parameters: {
        ...OVER_BLEND,
        depthWriteEnabled: true,
        depthCompare: "less-equal"
      }
    }));
  }
  draw(renderPass, viewport) {
    if (!this.model) return;
    this.model.props.uniforms = {
      ...projectionUniforms(viewport),
      u_elevation_scale: this.elevationScale.sample(this.invalidate)
    };
    this.model.draw(renderPass);
  }
  pick(pixel, viewport) {
    return this.pickDepth(pixel, viewport)?.featureIndex ?? null;
  }
  pickDepth(pixel, viewport) {
    if (!("viewProjectionMatrix" in viewport)) return null;
    const count = this.geometry.shades.length;
    const scale = this.elevationScale.value;
    if (this.projectedMesh?.viewport !== viewport || this.projectedMesh.scale !== scale) {
      const vertices2 = new Float64Array(this.data.length * count * 4);
      const corners = this.geometry.corners;
      for (let index = 0; index < this.data.length; index++) {
        const center = [this.positions[index * 2], this.positions[index * 2 + 1]];
        const radius = this.radii[index];
        const elevation = this.elevations[index] * scale;
        for (let corner = 0; corner < count; corner++) {
          const offset = corner * 3;
          vertices2.set(meshVertexClip(
            viewport,
            center,
            corners[offset + 2] * elevation,
            corners[offset] * radius,
            corners[offset + 1] * radius
          ), (index * count + corner) * 4);
        }
      }
      this.projectedMesh = { viewport, scale, vertices: vertices2 };
    }
    const { vertices } = this.projectedMesh;
    const point = meshPickPoint(pixel, viewport);
    let depth = Infinity;
    let feature = null;
    for (let index = this.data.length - 1; index >= 0; index--) {
      const start = index * count * 4;
      for (let corner = 0; corner < count; corner += 3) {
        const candidate = meshTriangleDepth(vertices, start + corner * 4, point);
        if (candidate < depth) {
          depth = candidate;
          feature = index;
        }
      }
    }
    return feature === null ? null : { featureIndex: feature, depth };
  }
  destroy() {
    this.resources.destroy();
    this.model = null;
    this.projectedMesh = void 0;
    this.invalidate = void 0;
  }
};

// src/layer/terrain/terrain-layer.ts
var TerrainLayer = class {
  constructor(options) {
    this.pickable = false;
    this.resources = new ResourceTracker();
    this.model = null;
    this.id = resolveLayerId(options, "terrain-layer");
    this.visible = resolveVisible(options);
    this.input = options.data;
    this.elevationScale = options.elevationScale ?? 1;
    this.maxSize = options.maxSize ?? 128;
    this.image = options.image;
    const color = parseColor(options.fill ?? "#6c9f5d");
    this.color = [color[0], color[1], color[2], color[3] * resolveOpacity(options)];
  }
  async build({ device }, signal) {
    this.resources.destroy();
    const terrain = typeof this.input === "string" ? await loadCogTerrain(this.input, this.maxSize, signal) : this.input;
    const mesh = buildTerrainMesh(terrain);
    const image = typeof this.image === "string" ? await loadImage(this.image, signal) : this.image;
    this.model = createTerrainModel(device, this.resources, this.id, mesh, image);
  }
  draw(renderPass, viewport) {
    if (!this.model) return;
    drawTerrainModel(this.model, renderPass, viewport, this.elevationScale, this.color, Boolean(this.image));
  }
  pick() {
    return null;
  }
  destroy() {
    this.resources.destroy();
    this.model = null;
  }
};

// src/layer/utils/model-scene.ts
import { Matrix4 as Matrix43 } from "@math.gl/core/matrix";
import { lngLatToWorld as lngLatToWorld5, MAX_LATITUDE as MAX_LATITUDE5 } from "@math.gl/geospatial/web-mercator";

// src/layer/utils/model.ts
function modelDataToGLTF(data) {
  const accessors = [];
  const materials = [];
  const primitives = [];
  for (const { positions, indices, color } of data.primitives) {
    const vertexCount = Math.floor(positions.length / 3);
    const count = indices?.length ?? vertexCount;
    if (!count) continue;
    assert(count % 3 === 0, "Model triangle index or vertex count must be a multiple of 3");
    const value = Float32Array.from(positions).subarray(0, vertexCount * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < value.length; i++) {
      const axis = i % 3;
      min[axis] = Math.min(min[axis], value[i]);
      max[axis] = Math.max(max[axis], value[i]);
    }
    const positionAccessor = accessors.push({ type: "VEC3", componentType: 5126, count: vertexCount, value, min, max }) - 1;
    const material = materials.push({
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: parseColor(color ?? "#b8c2d1"), metallicFactor: 0 }
    }) - 1;
    const primitive = { attributes: { POSITION: positionAccessor }, material };
    if (indices) {
      primitive.indices = accessors.push({ type: "SCALAR", componentType: 5125, count, value: Uint32Array.from(indices) }) - 1;
    }
    primitives.push(primitive);
  }
  return {
    buffers: [],
    json: {
      asset: { version: "2.0" },
      accessors,
      materials,
      meshes: [{ primitives }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0
    }
  };
}

// src/layer/utils/model-picking.ts
function hitsModelBounds(inverse, x, y, [min, max]) {
  const near = inverse.transform([x, y, -1, 1]);
  const far = inverse.transform([x, y, 1, 1]);
  let entry = 0;
  let exit = 1;
  for (let axis = 0; axis < 3; axis++) {
    const start = near[axis] / near[3];
    const delta = far[axis] / far[3] - start;
    if (Math.abs(delta) < 1e-10) {
      if (start < min[axis] || start > max[axis]) return false;
      continue;
    }
    const a = (min[axis] - start) / delta;
    const b = (max[axis] - start) / delta;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (entry > exit) return false;
  }
  return true;
}

// src/layer/utils/model-scene.ts
async function loadModelScene(device, input, options, signal) {
  const dependencies = getLoaderRegistry().model;
  assert(dependencies, 'Import "@antv/l7/loaders/model" before adding a model layer');
  const { load, GLTFLoader, createScenegraphsFromGLTF, postProcessGLTF } = dependencies;
  const source = typeof input === "string" ? await load(input, GLTFLoader, { core: { fetch: { signal } } }) : modelDataToGLTF(input);
  signal?.throwIfAborted();
  const gltf = postProcessGLTF(source);
  const { animation } = options;
  assert(!animation || gltf.animations.some(({ name }) => name === animation), `glTF animation not found: ${animation}`);
  const { scenes, animator, destroy } = createScenegraphsFromGLTF(device, gltf, {
    modelOptions: { parameters: { ...OVER_BLEND, depthFormat: "depth24plus-stencil8" } }
  });
  const root = scenes[source.json.scene ?? 0];
  if (animation) animator.selectClip(animation);
  const start = performance.now();
  const [longitude, latitude, altitude] = options.coordinates;
  const [x, y] = lngLatToWorld5([longitude, Math.max(-MAX_LATITUDE5, Math.min(MAX_LATITUDE5, latitude))]);
  const [rx, ry, rz] = options.rotation;
  const transform2 = new Matrix43().rotateX(Math.PI / 2).rotateZ(rz).rotateY(ry).rotateX(rx).scale(options.scale);
  const materials = /* @__PURE__ */ new Set();
  root.traverse((node) => {
    if (!(node instanceof dependencies.ModelNode)) return;
    if (node.model.material) materials.add(node.model.material);
    node.model.shaderInputs.setProps({
      lighting: {
        useByteColors: false,
        lights: [
          { type: "ambient", color: [1, 1, 1], intensity: 0.55 },
          { type: "directional", color: [1, 1, 1], direction: [0.45, -0.65, -1], intensity: 1 }
        ]
      }
    });
  });
  for (const material of materials) {
    const color = material.shaderInputs.getUniformValues().pbrMaterial?.baseColorFactor ?? [1, 1, 1, 1];
    material.setProps({ pbrMaterial: { baseColorFactor: color.map((channel, i) => channel * options.color[i]) } });
  }
  const project = (viewport) => {
    const units = viewport.unitsPerMeter;
    const worldX = x - Math.round((x - viewport.centerWorld[0]) / 512) * 512;
    const projection = new Matrix43(viewport.viewProjectionMatrix);
    if (viewport.projection === "globe") {
      const [nx, ny, nz] = globePosition([longitude, latitude]);
      const lon = longitude * Math.PI / 180;
      const ex = -Math.sin(lon);
      const ey = Math.cos(lon);
      const radius = 1 + altitude * units;
      projection.translate([nx * radius, ny * radius, nz * radius]).multiplyRight([
        ex,
        ey,
        0,
        0,
        -nz * ey,
        nz * ex,
        nx * ey - ny * ex,
        0,
        nx,
        ny,
        nz,
        0,
        0,
        0,
        0,
        1
      ]);
    } else {
      const anchor = viewport.projection === "cartesian" ? [longitude, latitude, altitude * units] : [worldX, y, altitude * units];
      projection.translate(anchor);
    }
    projection.scale(units);
    return projection;
  };
  return {
    draw(renderPass, viewport) {
      if (animation) animator.setTime(performance.now() - start);
      const projection = project(viewport);
      const inverse = projection.clone().invert();
      const eye = viewport.projection ? inverse.transform([0, 0, -1, 1]) : inverse.transform([0, 0, 1, 0]);
      const camera = [eye[0] / eye[3], eye[1] / eye[3], eye[2] / eye[3]];
      root.traverse((node, { worldMatrix }) => {
        if (!(node instanceof dependencies.ModelNode)) return;
        const modelMatrix = worldMatrix.clone().multiplyRight(node.matrix);
        node.model.shaderInputs.setProps({
          pbrProjection: {
            modelMatrix,
            modelViewProjectionMatrix: projection.clone().multiplyRight(modelMatrix),
            normalMatrix: modelMatrix.clone().invert().transpose(),
            camera
          }
        });
        node.draw(renderPass);
      }, { worldMatrix: transform2 });
    },
    pick(pixel, viewport) {
      const projection = project(viewport);
      const x2 = pixel[0] / viewport.width * 2 - 1;
      const y2 = 1 - pixel[1] / viewport.height * 2;
      let hit = false;
      root.traverse((node, { worldMatrix }) => {
        if (hit || !(node instanceof dependencies.ModelNode)) return;
        const bounds = node.getBounds();
        if (!bounds) return;
        const inverse = projection.clone().multiplyRight(worldMatrix).multiplyRight(node.matrix).invert();
        hit = hitsModelBounds(inverse, x2, y2, bounds);
      }, { worldMatrix: transform2 });
      return hit;
    },
    destroy
  };
}

// src/layer/model/model-layer.ts
var ModelLayer = class {
  constructor(options) {
    this.scene = null;
    this.invalidate = () => {
    };
    this.id = resolveLayerId(options, "model-layer");
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.input = options.data;
    const [longitude, latitude, altitude = 0] = options.coordinates;
    assert([longitude, latitude, altitude].every(Number.isFinite), "model.coordinates must contain finite longitude, latitude, and altitude");
    const scale = options.scale ?? 1;
    const scales = typeof scale === "number" ? [scale, scale, scale] : [...scale];
    assert(scales.every(Number.isFinite), "model.scale must contain only finite numbers");
    const [r, g, b, a] = parseColor(options.tint ?? "#ffffff");
    this.placement = {
      coordinates: [longitude, latitude, altitude],
      scale: scales,
      rotation: (options.rotation ?? [0, 0, 0]).map((angle) => angle * Math.PI / 180),
      color: [r, g, b, a * resolveOpacity(options)],
      animation: typeof options.data === "string" ? options.animation : void 0
    };
  }
  async build({ device, invalidate }, signal) {
    this.destroy();
    this.invalidate = invalidate;
    this.scene = await loadModelScene(device, this.input, this.placement, signal);
  }
  draw(renderPass, viewport) {
    if (!this.scene) return;
    this.scene.draw(renderPass, viewport);
    if (this.placement.animation) this.invalidate();
  }
  pick(pixel, viewport) {
    return this.pickable && this.placement.color[3] > 0 && this.scene?.pick(pixel, viewport) ? 0 : null;
  }
  destroy() {
    this.scene?.destroy();
    this.scene = null;
    this.invalidate = () => {
    };
  }
};

// src/layer/point-cloud/point-cloud-layer.ts
import { Model as Model16 } from "@luma.gl/engine";

// src/layer/utils/point-cloud-picking.ts
import { lngLatToWorld as lngLatToWorld6, MAX_LATITUDE as MAX_LATITUDE6 } from "@math.gl/geospatial/web-mercator";
function pointCloudMatrix([longitude, latitude, altitude], viewport) {
  const units = viewport.unitsPerMeter;
  const projection = viewport.viewProjectionMatrix;
  let origin;
  let east;
  let north;
  let up;
  if (viewport.projection === "globe") {
    up = globePosition([longitude, latitude]);
    const angle = longitude * Math.PI / 180;
    east = [-Math.sin(angle), Math.cos(angle), 0];
    north = [-up[2] * east[1], up[2] * east[0], up[0] * east[1] - up[1] * east[0]];
    origin = up.map((value) => value * (1 + altitude * units));
  } else {
    east = [1, 0, 0];
    north = [0, 1, 0];
    up = [0, 0, 1];
    if (viewport.projection === "cartesian") {
      origin = [longitude, latitude, altitude * units];
    } else {
      const [x, y] = lngLatToWorld6([longitude, Math.max(-MAX_LATITUDE6, Math.min(MAX_LATITUDE6, latitude))]);
      const wrap = viewport.wrapLongitude === false ? 0 : Math.round((x - viewport.centerWorld[0]) / 512) * 512;
      origin = [x - wrap, y, altitude * units];
    }
  }
  const result = [];
  for (const axis of [east, north, up]) {
    for (let row = 0; row < 4; row++) {
      result.push(units * (projection[row] * axis[0] + projection[row + 4] * axis[1] + projection[row + 8] * axis[2]));
    }
  }
  for (let row = 0; row < 4; row++) {
    result.push(projection[row] * origin[0] + projection[row + 4] * origin[1] + projection[row + 8] * origin[2] + projection[row + 12]);
  }
  return result;
}

// src/layer/point-cloud/point-cloud-layer.ts
var VERTEX10 = `#version 300 es
in vec3 a_position;
in vec4 a_color;
uniform vec3 u_anchor;
uniform float u_point_size;
out vec4 v_color;
${PROJECT_GLSL}
void main(void) {
  gl_Position = projectOffset(u_anchor.xy, a_position + vec3(0.0, 0.0, u_anchor.z));
  gl_PointSize = u_point_size * u_dpr;
  v_color = a_color;
}
`;
var FRAGMENT11 = `#version 300 es
precision highp float;
in vec4 v_color;
out vec4 fragColor;
void main(void) {
  float distanceToCenter = length(gl_PointCoord - 0.5);
  if (distanceToCenter > 0.5) discard;
  float edge = 1.0 - smoothstep(0.38, 0.5, distanceToCenter);
  fragColor = vec4(v_color.rgb, v_color.a * edge);
}
`;
var PointCloudLayer = class {
  constructor(options) {
    this.resources = new ResourceTracker();
    this.chunks = [];
    this.id = resolveLayerId(options, "point-cloud-layer");
    this.visible = resolveVisible(options);
    this.pickable = resolvePickable(options);
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    const [longitude, latitude, altitude = 0] = options.coordinates;
    assert([longitude, latitude, altitude].every(Number.isFinite), "point-cloud.coordinates must contain finite longitude, latitude, and altitude");
    this.anchor = [longitude, latitude, altitude];
    this.radius = options.radius ?? 1;
    this.input = options.data;
    this.color = options.fill ?? "#61dafb";
    this.opacity = resolveOpacity(options);
    this.lod = options.lod ?? false;
  }
  async build({ device }, signal) {
    this.resources.destroy();
    const data = typeof this.input === "string" ? await loadPointCloud(this.input, signal) : this.input;
    signal?.throwIfAborted();
    const attributes = buildPointCloudAttributes(
      data,
      this.color,
      this.opacity
    );
    this.chunks.length = 0;
    for (const [index, chunk] of buildPointCloudChunks(attributes, this.lod, this.pickable).entries()) {
      if (chunk.counts[2] === 0) continue;
      const model = this.resources.add(new Model16(device, {
        id: `${this.id}-${index}`,
        vs: VERTEX10,
        fs: FRAGMENT11,
        topology: "point-list",
        bufferLayout: [
          { name: "a_position", stepMode: "vertex", format: "float32x3" },
          { name: "a_color", stepMode: "vertex", format: "float32x4" }
        ],
        vertexCount: chunk.counts[2],
        attributes: {
          a_position: this.resources.add(device.createBuffer({ data: chunk.positions })),
          a_color: this.resources.add(device.createBuffer({ data: chunk.colors }))
        },
        parameters: {
          ...OVER_BLEND,
          depthWriteEnabled: true,
          depthCompare: "less-equal"
        }
      }));
      this.chunks.push({
        model,
        center: chunk.center,
        counts: chunk.counts,
        drawnCount: 0,
        picking: this.pickable ? chunk : void 0
      });
    }
  }
  draw(renderPass, viewport) {
    const uniforms = {
      ...projectionUniforms(viewport),
      u_anchor: this.anchor,
      u_point_size: this.radius * 2
    };
    const metersPerUnit = viewport.metersPerUnit ?? 1;
    const projectOffset = (offset) => viewport.project(
      viewport.projection === "cartesian" ? [this.anchor[0] + offset[0] / metersPerUnit, this.anchor[1] + offset[1] / metersPerUnit] : offsetLngLat(this.anchor, offset)
    );
    const anchorPixel = projectOffset([0, 0, 0]);
    const eastPixel = projectOffset([100, 0, 0]);
    const pixelsPerMeter = Math.hypot(
      eastPixel[0] - anchorPixel[0],
      eastPixel[1] - anchorPixel[1]
    ) / 100;
    const diagonal = Math.hypot(viewport.width, viewport.height);
    for (const chunk of this.chunks) {
      chunk.drawnCount = 0;
      const pixel = projectOffset(chunk.center);
      if (pixel[0] < -64 || pixel[0] > viewport.width + 64 || pixel[1] < -64 || pixel[1] > viewport.height + 64) continue;
      const distanceRatio = Math.hypot(
        pixel[0] - viewport.width / 2,
        pixel[1] - viewport.height / 2
      ) / diagonal;
      const model = chunk.model;
      model.props.uniforms = uniforms;
      chunk.drawnCount = this.lod ? selectPointCloudLod(chunk.counts, pixelsPerMeter, distanceRatio) : chunk.counts[2];
      model.setVertexCount(chunk.drawnCount);
      model.draw(renderPass);
    }
  }
  pick([pixelX, pixelY], viewport) {
    if (!this.pickable) return null;
    const m = pointCloudMatrix(this.anchor, viewport);
    const radiusSq = (this.radius * viewport.dpr) ** 2;
    let closest = 1;
    let hit = null;
    for (const { picking, drawnCount } of this.chunks) {
      if (!picking) continue;
      for (let index = 0; index < drawnCount; index++) {
        if (picking.colors[index * 4 + 3] === 0) continue;
        const x = picking.positions[index * 3];
        const y = picking.positions[index * 3 + 1];
        const z = picking.positions[index * 3 + 2];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w <= 0) continue;
        const depth = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
        if (depth < -1 || depth > closest) continue;
        const ndcX = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
        const ndcY = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        if (Math.abs(ndcX) > 1 || Math.abs(ndcY) > 1) continue;
        const dx = pixelX - (ndcX + 1) * viewport.width / 2;
        const dy = pixelY - (1 - ndcY) * viewport.height / 2;
        if (dx * dx + dy * dy <= radiusSq) {
          closest = depth;
          hit = picking.indexes?.[index] ?? index;
        }
      }
    }
    return hit;
  }
  destroy() {
    this.resources.destroy();
    this.chunks.length = 0;
  }
};

// src/layer/factory.ts
var LAYER_TYPES = Object.freeze([
  "point",
  "line",
  "arc",
  "polygon",
  "s2",
  "heatmap",
  "wind",
  "grid",
  "hexagon",
  "cluster",
  "bitmap",
  "icon",
  "text",
  "mask",
  "raster-tile",
  "mvt",
  "cog",
  "trips",
  "column",
  "terrain",
  "terrain-tile",
  "model",
  "point-cloud"
]);
async function createLayer(config) {
  assert(typeof config.id === "string" && config.id.trim().length > 0, "Layer config requires a non-empty id");
  switch (config.type) {
    case "point": {
      return new PointLayer(await resolveData(config.data), config);
    }
    case "line": {
      return new LineLayer(await resolveData(config.data), config);
    }
    case "arc": {
      return new ArcLayer(await resolveData(config.data), config);
    }
    case "polygon": {
      return new PolygonLayer(await resolveData(config.data), config);
    }
    case "s2": {
      return new S2Layer(config.data, config);
    }
    case "heatmap": {
      return new HeatmapLayer(await resolveData(config.data), config);
    }
    case "wind": {
      return new WindLayer(await resolveData(config.data), config);
    }
    case "grid": {
      return new GridLayer(await resolveData(config.data), config);
    }
    case "hexagon": {
      return new HexagonLayer(await resolveData(config.data), config);
    }
    case "cluster": {
      return new ClusterLayer(await resolveData(config.data), config);
    }
    case "bitmap": {
      return new BitmapLayer(config);
    }
    case "icon": {
      return new IconLayer(await resolveData(config.data), config);
    }
    case "text": {
      return new TextLayer(await resolveData(config.data), config);
    }
    case "mask": {
      return new MaskLayer(await resolveData(config.data), config);
    }
    case "raster-tile": {
      return new RasterTileLayer(config);
    }
    case "mvt": {
      return new MvtLayer(config);
    }
    case "cog": {
      return new CogLayer(config);
    }
    case "trips": {
      return new TripsLayer(await resolveData(config.data), config);
    }
    case "column": {
      return new ColumnLayer(await resolveData(config.data), config);
    }
    case "terrain": {
      return new TerrainLayer(config);
    }
    case "terrain-tile": {
      return new TerrainTileLayer(config);
    }
    case "model": {
      return new ModelLayer(config);
    }
    case "point-cloud": {
      return new PointCloudLayer(config);
    }
  }
  assert(false, `Unsupported layer.type: ${String(config.type)}`);
}

// src/runtime/feature-interaction.ts
var FeatureInteraction = class {
  constructor(layer, hoverStyle, selectionStyle) {
    this.layer = layer;
    this.hoverStyle = hoverStyle;
    this.selectionStyle = selectionStyle;
  }
  get hasHoverStyle() {
    return this.hoverStyle !== void 0;
  }
  move(id) {
    if (this.hoverStyle) this.updateHighlights(id, this.selected);
  }
  leave() {
    this.updateHighlights(void 0, this.selected);
  }
  click(info) {
    if (!this.selectionStyle) return;
    const id = info?.layer === this.layer ? info.featureId : void 0;
    this.updateHighlights(this.hovered, id === this.selected ? void 0 : id);
  }
  restoreSelection(previous) {
    const id = previous?.selected;
    if (id !== void 0 && this.selectionStyle && previous?.layer.hasStableFeatureId?.(id) && this.layer.hasStableFeatureId?.(id)) {
      this.updateHighlights(void 0, id);
    }
  }
  updateHighlights(hovered, selected) {
    const previousHover = this.hovered;
    const previousSelection = this.selected;
    if (hovered === previousHover && selected === previousSelection) return;
    const { hoverStyle: hover, selectionStyle: selection } = this;
    this.hovered = hovered;
    this.selected = selected;
    const updates = /* @__PURE__ */ new Map();
    for (const id of /* @__PURE__ */ new Set([previousHover, previousSelection, hovered, selected])) {
      if (id === void 0) continue;
      const before = id === previousSelection ? selection : id === previousHover ? hover : void 0;
      const after = id === selected ? selection : id === hovered ? hover : void 0;
      if (before !== after) updates.set(id, after ?? null);
    }
    if (updates.size) this.layer.setFeatureHighlights?.(updates);
  }
};

// src/runtime/layer-manager.ts
var LayerManager = class {
  constructor(options) {
    this.options = options;
    this.entries = [];
    this.buildController = null;
    this.queue = Promise.resolve();
    this.destroyed = false;
  }
  waitForIdle() {
    return this.queue;
  }
  add(layerOrConfig, display) {
    return this.enqueue(async () => {
      await this.options.ready();
      assert(!this.destroyed, "Cannot add a layer to a destroyed map");
      const id = layerOrConfig.id;
      assert(!this.get(id), `Duplicate layer.id: ${id}`);
      const custom = isLayer(layerOrConfig);
      assert(custom || display === void 0, "Set display options directly on the layer config");
      const layer = custom ? layerOrConfig : await createLayer(layerOrConfig);
      if (this.destroyed) {
        layer.destroy();
        assert(false, "Cannot add a layer to a destroyed map");
      }
      await this.build(layer);
      if (this.destroyed) {
        layer.destroy();
        assert(false, "Cannot add a layer to a destroyed map");
      }
      const config = custom ? void 0 : { ...layerOrConfig };
      if ((config?.type === "raster-tile" || config?.type === "mvt" || config?.type === "terrain-tile") && this.options.context().viewport.projection === "cartesian") {
        console.warn(`[l7] ${config.type} layer "${layer.id}" requires a geographic view; Cartesian views are not supported`);
      }
      const { zIndex, minVisibleZoom, maxVisibleZoom } = config ?? display ?? {};
      this.entries.push({
        layer,
        config,
        display: { zIndex, minVisibleZoom, maxVisibleZoom },
        interaction: this.createInteraction(layer, config)
      });
      this.options.invalidate();
      return layer;
    });
  }
  get(id) {
    return this.entries.find(({ layer }) => layer.id === id)?.layer;
  }
  getInteraction(layer) {
    return this.entries.find((entry) => entry.layer === layer)?.interaction;
  }
  hasHoverStyles() {
    return this.entries.some(({ interaction }) => interaction?.hasHoverStyle);
  }
  selectFeature(info) {
    for (const { interaction } of this.entries) interaction?.click(info);
  }
  update(id, patch) {
    return this.enqueue(async () => {
      await this.options.ready();
      assert(!this.destroyed, "Cannot update a layer on a destroyed map");
      const entry = this.entries.find(({ layer: layer2 }) => layer2.id === id);
      assert(entry, `Layer not found: ${id}`);
      const { layer: previous, config: current, display } = entry;
      const keys = Object.keys(patch);
      if (keys.length && keys.every((key) => key === "zIndex" || key === "minVisibleZoom" || key === "maxVisibleZoom")) {
        entry.display = { ...display, ...patch };
        this.options.invalidate();
        return previous;
      }
      assert(current, "Remove and re-add class-based layers to update their configuration");
      if (keys.length === 1 && "elevationScale" in patch && (previous instanceof LineLayer || previous instanceof ColumnLayer)) {
        previous.elevationScale.setTarget(patch.elevationScale ?? 1);
        entry.config = { ...current, elevationScale: patch.elevationScale };
        this.options.invalidate();
        return previous;
      }
      const config = {
        ...current,
        ...display,
        ...patch,
        id: current.id,
        type: current.type
      };
      const layer = await createLayer(config);
      if (this.destroyed) {
        layer.destroy();
        assert(false, "Cannot update a layer on a destroyed map");
      }
      await this.build(layer);
      const interaction = this.createInteraction(layer, config);
      try {
        if (!this.destroyed && this.entries.includes(entry)) this.options.beforeDestroy?.(previous);
        assert(!this.destroyed && this.entries.includes(entry), `Layer removed before update completed: ${id}`);
        interaction?.restoreSelection(entry.interaction);
      } catch (error) {
        layer.destroy();
        throw error;
      }
      const { zIndex, minVisibleZoom, maxVisibleZoom } = config;
      if ((layer instanceof LineLayer || layer instanceof ColumnLayer) && (previous instanceof LineLayer || previous instanceof ColumnLayer)) {
        layer.elevationScale.inherit(previous.elevationScale);
      }
      if (layer instanceof MvtLayer && previous instanceof MvtLayer) {
        layer.inheritVisibleTiles(previous);
      }
      entry.layer = layer;
      entry.config = config;
      entry.display = { zIndex, minVisibleZoom, maxVisibleZoom };
      entry.interaction = interaction;
      previous.destroy();
      this.options.invalidate();
      return layer;
    });
  }
  remove(id) {
    const index = this.entries.findIndex(({ layer: layer2 }) => layer2.id === id);
    if (index < 0) return false;
    const [{ layer }] = this.entries.splice(index, 1);
    this.options.beforeDestroy?.(layer);
    layer.destroy();
    this.options.invalidate();
    return true;
  }
  visible(zoom) {
    return this.entries.filter(({ layer, display }) => layer.visible && zoom >= (display.minVisibleZoom ?? -Infinity) && zoom <= (display.maxVisibleZoom ?? Infinity)).sort((a, b) => (a.display.zIndex ?? 0) - (b.display.zIndex ?? 0)).map(({ layer }) => layer);
  }
  layersForRender(zoom) {
    const layers = this.visible(zoom);
    const visible = new Set(layers);
    for (const { layer } of this.entries) {
      if (layer instanceof MvtLayer && !visible.has(layer)) layer.releaseVisibleTiles();
    }
    return layers;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.buildController?.abort();
    this.buildController = null;
    for (const { layer } of this.entries) layer.destroy();
    this.entries.length = 0;
  }
  createInteraction(layer, config) {
    if (!layer.pickable || !layer.setFeatureHighlights || !config) return;
    const hover = "hover" in config ? config.hover : void 0;
    const selection = "selection" in config ? config.selection : void 0;
    if (hover || selection) return new FeatureInteraction(layer, hover, selection);
  }
  enqueue(task) {
    const result = this.queue.then(task);
    this.queue = result.then(
      () => void 0,
      () => void 0
    );
    return result;
  }
  async build(layer) {
    const controller = new AbortController();
    this.buildController = controller;
    try {
      await layer.build(this.options.context(), controller.signal);
    } catch (error) {
      layer.destroy();
      throw error;
    } finally {
      this.buildController = null;
    }
  }
};

// src/runtime/standalone-navigation.ts
var StandaloneNavigation = class {
  constructor(container, canvas, provider, getViewport, options) {
    this.container = container;
    this.canvas = canvas;
    this.provider = provider;
    this.getViewport = getViewport;
    this.options = options;
    this.events = new AbortController();
    this.frame = new FrameScheduler(() => this.flush());
    this.suspensions = /* @__PURE__ */ new Set();
    this.pointers = /* @__PURE__ */ new Map();
    this.gesture = "idle";
    this.touchStart = [];
    this.touching = false;
    this.moved = false;
    this.lastTouchZoom = -Infinity;
    this.onDown = (event) => {
      if (this.ignores(event)) return;
      const touch = event.pointerType === "touch";
      if (touch && !this.touchEnabled) return;
      const maxTouches = this.options.cooperativeGestures && this.options.touchPitch !== false ? 3 : 2;
      if (this.pointers.size && (!touch || !this.touching || this.pointers.size === maxTouches)) return;
      const rotate = !touch && (event.button === 2 || event.button === 0 && event.ctrlKey);
      const box = !touch && event.button === 0 && event.shiftKey && this.options.boxZoom !== false;
      if (!touch && !box && (rotate ? this.options.dragRotate === false : event.button !== 0)) return;
      this.frame.renderNow();
      if (!this.pointers.size) {
        this.moved = false;
        this.touching = touch;
        this.gesture = box ? "box" : rotate ? "rotate" : this.options.dragPan === false || touch && this.options.cooperativeGestures ? "idle" : "pan";
        if (!touch && this.gesture === "idle") return;
      } else {
        this.gesture = "touch";
        this.touchMode = void 0;
        this.moved = true;
        this.tap = void 0;
      }
      const pixel = this.pixel(event);
      this.pointers.set(event.pointerId, pixel);
      if (box) {
        event.preventDefault();
        this.boxStart = pixel;
      }
      if (!touch && (box || this.options.keyboard !== false)) this.container.focus({ preventScroll: true });
      if (this.gesture === "touch") this.touchStart = [...this.pointers.values()];
      if (!touch || !this.options.cooperativeGestures || this.pointers.size > 1) {
        this.container.setPointerCapture(event.pointerId);
      }
    };
    this.onMove = (event) => {
      const last = this.pointers.get(event.pointerId);
      if (!last) return;
      const pixel = this.pixel(event);
      if (!this.moved && Math.hypot(pixel[0] - last[0], pixel[1] - last[1]) < 3 * this.dpr) return;
      this.moved = true;
      if (this.gesture === "idle") {
        this.pointers.set(event.pointerId, pixel);
        return;
      }
      if (this.pending && this.pending.gesture !== this.gesture) this.frame.renderNow();
      const from = this.pending?.from ?? [...this.pointers.values()];
      this.pointers.set(event.pointerId, pixel);
      this.pending = { from, to: [...this.pointers.values()], gesture: this.gesture };
      this.frame.invalidate();
    };
    this.onCancel = (event) => {
      if (!this.finish(event)) return;
      this.tap = void 0;
      if (this.gesture === "box") {
        this.pending = void 0;
        this.gesture = "idle";
        this.clearBox();
      }
    };
    this.onUp = (event) => {
      if (this.gesture === "box" && this.finish(event)) {
        const start2 = this.boxStart;
        this.pending = void 0;
        this.gesture = "idle";
        this.clearBox();
        if (start2 && this.moved) this.zoomToBox(start2, this.pixel(event));
        return;
      }
      const start = this.pointers.get(event.pointerId);
      if (!this.finish(event) || !this.touching || this.options.doubleClickZoom === false) return;
      const pixel = this.pixel(event);
      if (this.moved || this.pointers.size || start && Math.hypot(pixel[0] - start[0], pixel[1] - start[1]) > 10 * this.dpr) {
        this.tap = void 0;
        return;
      }
      const now = performance.now();
      if (this.tap && now - this.tap.time < 300 && Math.hypot(pixel[0] - this.tap.pixel[0], pixel[1] - this.tap.pixel[1]) < 24 * this.dpr) {
        this.tap = void 0;
        this.moved = true;
        this.lastTouchZoom = now;
        this.zoomBy(1, pixel);
      } else {
        this.tap = { pixel, time: now };
      }
    };
    this.onClick = (event) => {
      if (!this.moved || event.detail === 0 || this.ignores(event)) return;
      this.moved = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    this.onContextMenu = (event) => {
      if (!this.ignores(event)) event.preventDefault();
    };
    this.onTouchMove = (event) => {
      const count = this.pointers.size;
      if (count >= 2 && (this.options.dragPan !== false || this.options.touchZoomRotate !== false || count >= 3 && this.options.touchPitch !== false) && !this.ignores(event)) event.preventDefault();
    };
    this.onWheel = (event) => {
      if (this.ignores(event) || this.options.cooperativeGestures && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.container.clientHeight : 1;
      this.zoomBy(-event.deltaY * unit * 2e-3, this.pixel(event));
    };
    this.onDoubleClick = (event) => {
      if (this.ignores(event) || performance.now() - this.lastTouchZoom < 300) return;
      event.preventDefault();
      this.zoomBy(event.shiftKey ? -1 : 1, this.pixel(event));
    };
    this.onKeyDown = (event) => {
      if (this.ignores(event) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" && this.gesture === "box") {
        event.preventDefault();
        const moved = this.moved;
        this.resetGesture();
        this.moved = moved;
        return;
      }
      if (this.options.keyboard === false || this.pointers.size) return;
      const viewport = this.getViewport();
      if (!viewport) return;
      const center = this.viewCenter(viewport);
      if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_") {
        event.preventDefault();
        const direction = event.key === "-" || event.key === "_" ? -1 : 1;
        this.zoomBy(direction * (event.shiftKey ? 2 : 1), center);
        return;
      }
      const x = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
      const y = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
      if (!x && !y) return;
      event.preventDefault();
      if (event.shiftKey) {
        const { bearing, pitch } = this.provider.getCameraState();
        this.changeCamera({ bearing: bearing + x * 15, pitch: pitch - y * 10 });
      } else {
        const step = viewport instanceof GlobeViewport ? Math.min(100 * viewport.dpr, viewport.radius * 0.8) : 100 * viewport.dpr;
        this.changeCamera({}, [center[0] + x * step, center[1] + y * step], center);
      }
    };
    this.previousTouchAction = container.style.touchAction;
    const { signal } = this.events;
    const keyboardEvents = options.keyboard !== false || options.boxZoom !== false;
    this.addedTabIndex = keyboardEvents && !container.hasAttribute("tabindex");
    if (this.addedTabIndex) container.tabIndex = options.keyboard === false ? -1 : 0;
    if (keyboardEvents) container.addEventListener("keydown", this.onKeyDown, { signal });
    this.touchEnabled = options.dragPan !== false || options.touchZoomRotate !== false || options.touchPitch !== false || options.doubleClickZoom !== false;
    if (this.touchEnabled) container.style.touchAction = options.cooperativeGestures ? "pan-x pan-y" : "none";
    container.addEventListener("pointerdown", this.onDown, { signal });
    container.addEventListener("pointermove", this.onMove, { signal });
    container.addEventListener("pointerup", this.onUp, { signal });
    container.addEventListener("pointercancel", this.onCancel, { signal });
    container.addEventListener("lostpointercapture", this.onCancel, { signal });
    container.addEventListener("click", this.onClick, { signal, capture: true });
    if (options.dragRotate !== false) container.addEventListener("contextmenu", this.onContextMenu, { signal });
    if (options.scrollZoom !== false) container.addEventListener("wheel", this.onWheel, { signal, passive: false });
    if (options.doubleClickZoom !== false) container.addEventListener("dblclick", this.onDoubleClick, { signal });
    if (options.cooperativeGestures && this.touchEnabled) {
      container.addEventListener("touchmove", this.onTouchMove, { signal, passive: false });
    }
  }
  suspend() {
    const token = /* @__PURE__ */ Symbol();
    this.suspensions.add(token);
    this.resetGesture();
    this.frame.renderNow();
    return () => {
      this.suspensions.delete(token);
    };
  }
  destroy() {
    this.events.abort();
    this.frame.destroy();
    this.resetGesture();
    this.suspensions.clear();
    this.container.style.touchAction = this.previousTouchAction;
    if (this.addedTabIndex) this.container.removeAttribute("tabindex");
  }
  resetGesture() {
    for (const id of this.pointers.keys()) {
      if (this.container.hasPointerCapture(id)) this.container.releasePointerCapture(id);
    }
    this.pointers.clear();
    this.gesture = "idle";
    this.touchStart = [];
    this.touchMode = void 0;
    this.touching = false;
    this.moved = false;
    this.pending = void 0;
    this.tap = void 0;
    this.lastTouchZoom = -Infinity;
    this.clearBox();
  }
  get dpr() {
    return this.getViewport()?.dpr ?? 1;
  }
  ignores(event) {
    return this.suspensions.size > 0 || event.defaultPrevented || isMapControlTarget(event.target, this.container);
  }
  pixel(event) {
    return eventPixel(event, this.canvas);
  }
  finish(event) {
    if (!this.pointers.has(event.pointerId)) return false;
    if (this.gesture === "touch") this.frame.renderNow();
    this.pointers.delete(event.pointerId);
    if (this.pointers.size >= 2) {
      this.touchStart = [...this.pointers.values()];
      this.touchMode = void 0;
    } else if (this.pointers.size === 1) {
      this.gesture = this.options.dragPan === false || this.options.cooperativeGestures ? "idle" : "pan";
    }
    return true;
  }
  viewCenter(viewport) {
    return viewport instanceof GlobeViewport ? viewport.centerPixel : [viewport.width / 2, viewport.height / 2];
  }
  updateBox(end) {
    if (!this.boxStart) return;
    if (!this.box) {
      this.box = this.container.ownerDocument.createElement("div");
      this.box.setAttribute("aria-hidden", "true");
      this.box.style.cssText = "position:absolute;z-index:1;pointer-events:none;box-sizing:border-box;border:1px solid #76b8ff;background:#76b8ff33";
      this.container.append(this.box);
    }
    const [x, y] = this.boxStart;
    this.box.style.left = `${Math.min(x, end[0]) / this.dpr}px`;
    this.box.style.top = `${Math.min(y, end[1]) / this.dpr}px`;
    this.box.style.width = `${Math.abs(x - end[0]) / this.dpr}px`;
    this.box.style.height = `${Math.abs(y - end[1]) / this.dpr}px`;
  }
  clearBox() {
    this.box?.remove();
    this.box = void 0;
    this.boxStart = void 0;
  }
  zoomToBox([x, y], [endX, endY]) {
    const viewport = this.getViewport();
    if (!viewport) return;
    const width = Math.abs(x - endX);
    const height = Math.abs(y - endY);
    if (Math.min(width, height) < 3 * viewport.dpr) return;
    const anchor = [(x + endX) / 2, (y + endY) / 2];
    if (!viewport.unproject(anchor).every(Number.isFinite)) return;
    const delta = Math.log2(Math.min(viewport.width / width, viewport.height / height));
    if (delta <= 0) return;
    const zoom = this.provider.constrainGestureZoom(this.provider.getCameraState().zoom + delta);
    this.changeCamera({ zoom }, anchor, this.viewCenter(viewport));
  }
  zoomBy(delta, pixel) {
    this.frame.renderNow();
    const { zoom } = this.provider.getCameraState();
    const next = this.provider.constrainGestureZoom(zoom + delta);
    if (next !== zoom) this.changeCamera({ zoom: next }, pixel, pixel);
  }
  flush() {
    const movement = this.pending;
    this.pending = void 0;
    if (!movement) return;
    const { from, to, gesture } = movement;
    if (gesture === "touch") {
      this.moveTouch(from, to);
    } else if (gesture === "box") {
      this.updateBox(to[0]);
    } else if (gesture === "pan") {
      this.changeCamera({}, from[0], to[0]);
    } else if (gesture === "rotate") {
      const { bearing, pitch } = this.provider.getCameraState();
      this.changeCamera({
        bearing: bearing + (to[0][0] - from[0][0]) * 0.35 / this.dpr,
        pitch: pitch - (to[0][1] - from[0][1]) * 0.35 / this.dpr
      });
    }
  }
  moveTouch(from, to) {
    const [c, d] = to;
    const [a, b] = this.touchMode ? from : this.touchStart;
    if (!this.touchMode) {
      const first = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const second = Math.hypot(d[0] - b[0], d[1] - b[1]);
      if (Math.max(first, second) < 5 * this.dpr || Math.min(first, second) < 2 * this.dpr && Math.max(first, second) < 16 * this.dpr) return;
    }
    const { zoom, bearing, pitch } = this.provider.getCameraState();
    const fromLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const toLength = Math.hypot(d[0] - c[0], d[1] - c[1]);
    const fromAngle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const toAngle = Math.atan2(d[1] - c[1], d[0] - c[0]);
    const rotation = toAngle - fromAngle;
    const angle = Math.atan2(Math.sin(rotation), Math.cos(rotation));
    const dy1 = c[1] - a[1];
    const dy2 = d[1] - b[1];
    const vertical = Math.min(Math.abs(dy1), Math.abs(dy2));
    const parallel = dy1 * dy2 > 0 && vertical > Math.max(
      Math.abs(c[0] - a[0]),
      Math.abs(d[0] - b[0]),
      Math.abs(toLength - fromLength),
      Math.abs(angle) * fromLength
    );
    if (!this.touchMode) {
      if (parallel && this.options.touchPitch !== false && (!this.options.cooperativeGestures || to.length >= 3)) {
        this.touchMode = "pitch";
      } else if (this.options.dragPan !== false || this.options.touchZoomRotate !== false) {
        this.touchMode = "transform";
      }
    }
    if (this.touchMode === "pitch") {
      this.changeCamera({ pitch: pitch - (dy1 + dy2) * 0.2 / this.dpr });
    } else if (this.touchMode === "transform") {
      const anchor = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const destination = this.options.dragPan === false ? anchor : [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
      const patch = this.options.touchZoomRotate !== false && fromLength > 0 && toLength > 0 ? {
        zoom: this.provider.constrainGestureZoom(zoom + Math.log2(toLength / fromLength)),
        bearing: bearing - angle * 180 / Math.PI
      } : {};
      this.changeCamera(patch, anchor, destination);
    }
  }
  changeCamera(patch, from, to) {
    const camera = this.provider.getCameraState();
    const next = { ...camera, ...patch };
    next.pitch = Math.max(0, Math.min(85, next.pitch));
    const viewport = this.getViewport();
    if (viewport && from && to) {
      const updated = Object.keys(patch).length ? this.provider.createViewport(viewport.width, viewport.height, viewport.dpr, next) : viewport;
      Object.assign(next, centerForAnchor(viewport, updated, from, to, next));
    }
    if (next.longitude !== camera.longitude || next.latitude !== camera.latitude || next.zoom !== camera.zoom || next.pitch !== camera.pitch || next.bearing !== camera.bearing) this.provider.setCameraState(next);
  }
};

// src/utils/attribution.ts
function createAttribution(overlay, options) {
  const entries = options.entries;
  if (!entries?.length) return void 0;
  const collapsible = options.collapsible ?? true;
  const host = document.createElement("details");
  host.className = "l7-attribution";
  if (!collapsible) host.open = true;
  const toggle = document.createElement("summary");
  toggle.className = "l7-attribution-toggle";
  toggle.textContent = "i";
  toggle.setAttribute("aria-label", "Attribution");
  if (!collapsible) toggle.style.display = "none";
  host.replaceChildren(toggle, ...entries.map((entry) => {
    const item = entry.url ? Object.assign(document.createElement("a"), { href: entry.url, target: "_blank", rel: "noreferrer noopener" }) : document.createElement("span");
    item.className = "l7-attribution-item";
    item.textContent = entry.label;
    return item;
  }));
  const [x, y] = POSITION[options.position ?? "bottom-right"];
  const { offsetX = 0, offsetY = 0 } = options;
  host.style.left = `${x}%`;
  host.style.top = `${y}%`;
  host.style.transform = `translate(${-x}%, ${-y}%) translate(${offsetX}px, ${offsetY}px)`;
  overlay.append(host);
  return () => host.remove();
}

// src/map.ts
var ComponentMap = { control: Control, draw: Draw, marker: Marker, popup: Popup, scale: Scale };
var Map2 = class {
  constructor(options) {
    this.detach = [];
    this.components = new globalThis.Map();
    this.provider = null;
    this.ownsProvider = true;
    this.basemapInstance = null;
    this.renderer = null;
    this.viewport = null;
    this.globeSurface = null;
    this.globeLighting = null;
    this.resizeObserver = null;
    this.viewListeners = /* @__PURE__ */ new Set();
    this.viewKey = "";
    this.hovered = null;
    this.hoverRefreshQueued = false;
    this.destroyed = false;
    this.dpr = 1;
    this.onCameraChange = () => {
      if (!this.renderer || !this.provider) return;
      this.scheduler.renderNow();
    };
    this.render = () => {
      const renderer = this.renderer;
      const provider = this.provider;
      if (!renderer || !provider) return;
      const [width, height] = this.canvasSize();
      renderer.device.getCanvasContext().setDrawingBufferSize(width, height);
      const viewport = provider.createViewport ? provider.createViewport(width, height, this.dpr) : new WebMercatorViewport(provider.getCameraState(), width, height, this.dpr);
      this.viewport = viewport;
      const layers = this.layerManager.layersForRender(viewport.zoom);
      placeSymbolLayers(layers, viewport);
      for (const component of this.components.values()) {
        component.refresh(viewport);
      }
      renderer.render((renderPass) => {
        if (viewport instanceof GlobeViewport) {
          this.globeSurface ?? (this.globeSurface = new GlobeSurface(renderer.device, this.globeAtmosphere, this.globeLighting));
          this.globeSurface.draw(renderPass, viewport);
        }
        const masks = layers.filter((layer) => layer.maskTargets && layer.drawMask);
        for (const layer of layers) {
          if (layer.maskTargets && layer.drawMask) {
            layer.draw(renderPass, viewport);
            continue;
          }
          const mask = masks.find((candidate) => candidate.maskTargets?.includes(layer.id));
          if (!mask) {
            layer.draw(renderPass, viewport);
            continue;
          }
          renderPass.setParameters({ stencilReference: 1 });
          mask.drawMask(renderPass, viewport);
          renderPass.setParameters({ stencilReference: mask.maskMode === "outside" ? 0 : 1 });
          layer.draw(renderPass, viewport);
          renderPass.setParameters({ stencilReference: 0 });
          mask.drawMask(renderPass, viewport);
        }
        if (viewport instanceof GlobeViewport) {
          this.globeSurface?.drawLighting(renderPass, viewport);
        }
      });
      if (this.hovered && !layers.includes(this.hovered.layer)) {
        this.clearHover();
      }
      if (this.lastPointer && (this.tooltipCallback || this.layerManager.hasHoverStyles() || layers.some((layer) => layer.onHover))) {
        this.scheduleHoverRefresh();
      }
      this.notifyViewChange();
    };
    this.beforeLayerDestroy = (layer) => {
      if (this.hovered?.layer === layer) this.clearHover();
    };
    this.mapInput = options.map;
    this.tooltipCallback = options.tooltip;
    this.attributionOptions = options.attribution;
    const basemap = options.map;
    let container;
    if (isBasemapInstance(basemap)) {
      container = getBasemapContainer(basemap);
      assert(container instanceof HTMLElement, "Basemap container is unavailable");
    } else {
      container = resolveContainer(options.container);
    }
    this.container = container;
    if (getComputedStyle(container).position === "static") {
      container.style.position = "relative";
    }
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;";
    this.canvas = canvas;
    this.scheduler = new FrameScheduler(this.render);
    this.layerManager = new LayerManager({
      ready: () => this.readyPromise,
      context: () => this.layerContext(),
      invalidate: this.scheduler.invalidate,
      beforeDestroy: this.beforeLayerDestroy
    });
    this.attachEvents(options.onClick, options.onPointerMove);
    window.addEventListener("resize", this.scheduler.invalidate);
    this.detach.push(() => window.removeEventListener("resize", this.scheduler.invalidate));
    const { minZoom, maxZoom, maxBounds } = options;
    const ready = this.init({ minZoom, maxZoom, maxBounds });
    ready.catch((e) => console.error("[l7] Map init failed:", e));
    this.readyPromise = ready;
  }
  get ready() {
    return this.readyPromise;
  }
  /** External basemap instance (returned by a factory or passed directly); null with no basemap or when a Provider is supplied */
  get instance() {
    return this.basemapInstance;
  }
  getContainer() {
    return this.container;
  }
  /** Composites the current basemap and visible layers into a device-pixel-resolution PNG. */
  async exportImage() {
    await this.layerManager.waitForIdle();
    await this.readyPromise;
    assert(this.provider, "Cannot export an image from a destroyed map");
    const basemap = this.provider.getCanvas?.();
    assert(!this.basemapInstance || basemap?.width && basemap.height, "Cannot export an image without the basemap canvas");
    this.scheduler.renderNow();
    const image = document.createElement("canvas");
    image.width = this.canvas.width;
    image.height = this.canvas.height;
    const context = image.getContext("2d");
    assert(context, "Could not create a 2D context for image export");
    if (basemap) context.drawImage(basemap, 0, 0, image.width, image.height);
    context.drawImage(this.canvas, 0, 0);
    return new Promise((resolve, reject) => {
      image.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("[l7] Could not encode the PNG image"));
      }, "image/png");
    });
  }
  /** @internal */
  canSetCamera() {
    return Boolean(this.provider?.setCameraState);
  }
  async addComponent(config) {
    await this.readyPromise;
    assert(!this.destroyed, "Cannot add a component to a destroyed map");
    const { type } = config;
    assert(Object.keys(ComponentMap).includes(type), `Unsupported component type: ${type}`);
    assert(!this.components.has(config.id), `Duplicate component.id: ${config.id}`);
    this.controlOverlay ?? (this.controlOverlay = createControlOverlay(this.container));
    const component = new ComponentMap[type](this, this.controlOverlay, config);
    try {
      const initialized = component.initialize();
      if (initialized) await initialized;
    } catch (error) {
      component.destroy();
      throw error;
    }
    this.components.set(component.id, component);
    return component;
  }
  getComponent(id) {
    return this.components.get(id);
  }
  async updateComponent(id, patch) {
    await this.readyPromise;
    const component = this.components.get(id);
    assert(component, `Component not found: ${id}`);
    component.update(patch);
    return component;
  }
  removeComponent(id) {
    const control = this.components.get(id);
    if (!control) return false;
    this.components.delete(id);
    control.destroy();
    return true;
  }
  /** Camera methods become available after ready. The planar view uses longitude / latitude as X / Y; getCenter / setCenter also work. */
  getCamera() {
    assert(this.provider, "Camera is not ready; await map.ready");
    return this.provider.getCameraState();
  }
  /** Restores the initial camera without switching the current projection. */
  resetView() {
    this.setCamera(this.getCamera().globeOffset ? { globeOffset: [0, 0], ...this.initialCamera } : this.initialCamera);
  }
  /** Returns the current viewport. Its projection methods use device pixels. */
  getViewport() {
    assert(this.viewport, "Viewport is not ready; await map.ready");
    return this.viewport;
  }
  getProjection() {
    return this.getViewport().projection ?? "mercator";
  }
  /** Switches the projection of the built-in longitude/latitude view, keeping camera parameters and added layers. */
  setProjection(projection) {
    assert(this.provider, "Viewport is not ready; await map.ready");
    assert(this.provider instanceof StandaloneCameraProvider, "setProjection requires a built-in geographic view");
    this.provider.setProjection(projection);
  }
  /** Flies to a target camera in the built-in geographic view, or queues raster imagery only when preloadOnly is set. */
  flyTo(options) {
    assert(this.provider instanceof StandaloneCameraProvider && this.viewport, "flyTo requires a ready built-in geographic view");
    const layers = this.layerManager.visible(this.viewport.zoom).filter((layer) => layer instanceof RasterTileLayer);
    return this.provider.flyTo(
      options,
      () => {
        const { width, height, dpr } = this.viewport;
        return [width, height, dpr];
      },
      layers.length ? (views) => {
        for (const layer of layers) layer.preload(views);
      } : void 0
    );
  }
  /** Observe the current view and subsequent changes once the map is ready. */
  subscribeView(listener) {
    const subscription = (view) => listener(view);
    this.viewListeners.add(subscription);
    const unsubscribe = () => {
      this.viewListeners.delete(subscription);
      if (this.viewListeners.size === 0) this.viewKey = "";
    };
    try {
      this.notifyViewChange(subscription);
    } catch (error) {
      unsubscribe();
      throw error;
    }
    return unsubscribe;
  }
  /** Pause built-in user gestures until the returned function is called. */
  suspendGestures() {
    return this.navigation?.suspend() ?? (() => {
    });
  }
  setCamera(patch) {
    const provider = this.provider;
    assert(provider, "Camera is not ready; await map.ready");
    assert(provider.setCameraState, "Camera provider does not support camera updates");
    const viewport = this.viewport;
    provider.setCameraState(patch);
    if (viewport === this.viewport) this.onCameraChange();
  }
  /** Map center in the same datum as the basemap: AMap/Tencent = GCJ-02, Baidu = BD-09, others = WGS-84. */
  getCenter() {
    const { longitude, latitude } = this.getCamera();
    return [longitude, latitude];
  }
  setCenter([longitude, latitude]) {
    this.setCamera({ longitude, latitude });
  }
  getZoom() {
    return this.getCamera().zoom;
  }
  setZoom(zoom) {
    this.setCamera({ zoom });
  }
  getBearing() {
    return this.getCamera().bearing;
  }
  setBearing(bearing) {
    this.setCamera({ bearing });
  }
  getPitch() {
    return this.getCamera().pitch;
  }
  setPitch(pitch) {
    this.setCamera({ pitch });
  }
  /** Globe lighting (globe view): day/night shading driven by the sun's subsolar point. Pass null to disable. */
  setLighting(lighting) {
    this.globeLighting = lighting;
    this.globeSurface?.setLighting(lighting);
    this.scheduler.renderNow();
  }
  getLighting() {
    return this.globeLighting;
  }
  /**
   * Fits the southwest / northeast bounds. padding follows CSS shorthand rules in CSS pixels, defaults to 0.
   * bounds share the basemap datum; the globe keeps globeOffset and scales to the available space.
   * duration is in milliseconds; when greater than 0 the map flies smoothly to the target view (reusing flyTo), otherwise it arrives instantly.
   * Instant fitting returns undefined; animated fitting returns the same Promise as flyTo, resolving false when interrupted.
   */
  fitBounds(bounds, { padding, duration = 0 } = {}) {
    assert(this.viewport, "Viewport is not ready; await map.ready");
    const camera = cameraForBounds(bounds, this.viewport, parseCSSPadding(padding));
    if (duration > 0) return this.flyTo({ ...camera, duration });
    this.setCamera(camera);
    return void 0;
  }
  /** Fits the Cartesian camera's depth clipping planes to a scene box. X/Y use local units and Z uses meters. */
  resetCameraClippingRange(bounds) {
    assert(this.viewport, "Viewport is not ready; await map.ready");
    assert(
      this.viewport.projection === "cartesian" && this.provider instanceof StandaloneCameraProvider,
      "resetCameraClippingRange requires a built-in Cartesian view"
    );
    this.provider.setDepthBounds(bounds);
    this.onCameraChange();
  }
  /** Map coordinates (same datum as the basemap) → CSS pixels relative to the container's top-left corner. Returns null on the far side of the globe. */
  project(coordinates) {
    const viewport = this.viewport;
    if (!viewport || (viewport.projectDepth?.(coordinates) ?? 0) > 1) return null;
    const [x, y] = viewport.project(coordinates);
    return [x / viewport.dpr, y / viewport.dpr];
  }
  /** CSS pixels relative to the container's top-left corner → map coordinates (same datum as the basemap). Returns null outside the globe. */
  unproject([x, y]) {
    const viewport = this.viewport;
    if (!viewport) return null;
    return this.coordinateAt([x * viewport.dpr, y * viewport.dpr]);
  }
  coordinateAt(pixel) {
    const coordinates = this.viewport?.unproject(pixel);
    return coordinates && coordinates.every(Number.isFinite) ? coordinates : null;
  }
  canvasSize() {
    this.dpr = window.devicePixelRatio || 1;
    return [
      Math.max(1, Math.round(this.canvas.clientWidth * this.dpr)),
      Math.max(1, Math.round(this.canvas.clientHeight * this.dpr))
    ];
  }
  async init(limits) {
    const basemap = await resolveBasemap(this.container, this.mapInput, limits);
    if (this.destroyed) {
      if (basemap.ownsProvider) basemap.provider.destroy?.();
      return;
    }
    this.container.appendChild(this.canvas);
    [this.canvas.width, this.canvas.height] = this.canvasSize();
    const renderer = await WebGLRenderer.create(this.canvas, basemap.backgroundColor);
    if (this.destroyed) {
      renderer.device.destroy();
      if (basemap.ownsProvider) basemap.provider.destroy?.();
      return;
    }
    this.provider = basemap.provider;
    this.initialCamera = { ...basemap.provider.getCameraState() };
    this.ownsProvider = basemap.ownsProvider;
    this.basemapInstance = basemap.instance;
    this.renderer = renderer;
    this.globeAtmosphere = basemap.atmosphere;
    this.globeLighting = basemap.lighting ?? null;
    this.provider.onCameraChange(this.onCameraChange);
    this.mountAttribution();
    this.scheduler.renderNow();
    if (basemap.provider instanceof StandaloneCameraProvider && basemap.navigation && basemap.navigation.interactive !== false) {
      this.navigation = new StandaloneNavigation(
        this.container,
        this.canvas,
        basemap.provider,
        () => this.viewport,
        basemap.navigation
      );
    }
    this.resizeObserver = new ResizeObserver(() => this.scheduler.renderNow());
    this.resizeObserver.observe(this.canvas);
    let resolution = window.matchMedia(`(resolution: ${this.dpr}dppx)`);
    const onResolutionChange = () => {
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution.addEventListener("change", onResolutionChange, { once: true });
      this.scheduler.invalidate();
    };
    resolution.addEventListener("change", onResolutionChange, { once: true });
    this.detach.push(() => resolution.removeEventListener("change", onResolutionChange));
  }
  mountAttribution() {
    const options = this.attributionOptions;
    const entries = options?.entries;
    if (!options || !entries?.length || this.attributionCleanup) return;
    this.controlOverlay ?? (this.controlOverlay = createControlOverlay(this.container));
    this.attributionCleanup = createAttribution(this.controlOverlay, options);
  }
  notifyViewChange(initial) {
    if (this.viewListeners.size === 0) return;
    const viewport = this.viewport;
    assert(viewport && this.provider, "Viewport is not ready; await map.ready");
    const camera = this.provider.getCameraState();
    const { longitude, latitude, zoom, bearing, pitch } = camera;
    const { width, height, dpr, projection = "mercator" } = viewport;
    const globe = viewport instanceof GlobeViewport ? viewport : void 0;
    const key = [
      width,
      height,
      dpr,
      projection,
      longitude,
      latitude,
      zoom,
      bearing,
      pitch,
      globe?.mercatorWeight,
      globe?.mercator?.zoom,
      ...viewport.viewProjectionMatrix
    ].join(",");
    if (!initial && key === this.viewKey) return;
    this.viewKey = key;
    const view = Object.freeze({
      camera: Object.freeze({ ...camera }),
      projection,
      width: width / dpr,
      height: height / dpr,
      dpr
    });
    if (initial) {
      initial(view);
      return;
    }
    for (const listener of [...this.viewListeners]) {
      if (this.viewKey !== key) break;
      if (this.viewListeners.has(listener)) listener(view);
    }
  }
  addLayer(layerOrConfig, display) {
    return this.layerManager.add(layerOrConfig, display);
  }
  getLayer(id) {
    return this.layerManager.get(id);
  }
  /** Updates a config-style layer: the new instance replaces the old one in its original order after building successfully. */
  updateLayer(id, patch) {
    return this.layerManager.update(id, patch);
  }
  setData(id, data) {
    return this.updateLayer(id, { data });
  }
  /** Bulk-overrides the color and visibility of line or polygon features while keeping existing geometry. null clears the overrides. */
  setFeatureStates(id, updates) {
    const layer = this.getLayer(id);
    assert(layer?.setFeatureStates, `Layer not found or does not support feature state: ${id}`);
    layer.setFeatureStates(updates);
    const hovered = this.hovered;
    if (hovered?.layer === layer && hovered.featureId !== void 0 && updates.get(hovered.featureId)?.visible === false) {
      this.clearHover();
    }
  }
  removeLayer(id) {
    return this.layerManager.remove(id);
  }
  /** Picks using CSS pixels relative to the container's top-left corner, same convention as project / MapPointerEvent.pixel. Overlapping 3D meshes are resolved by depth. */
  pick(pixel) {
    const viewport = this.viewport;
    if (!viewport) return null;
    return this.pickDevice([pixel[0] * viewport.dpr, pixel[1] * viewport.dpr]);
  }
  /** @internal Picks using canvas physical pixels (the viewport.project output convention), reused by internal event chains. */
  pickDevice(pixel) {
    if (!this.viewport) return null;
    const layers = this.layerManager.visible(this.viewport.zoom);
    const masks = layers.filter((layer2) => layer2.maskTargets && layer2.containsMaskPoint);
    let hit;
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer2 = layers[i];
      if (!layer2.pickable) continue;
      const mask = masks.find((candidate) => candidate.maskTargets?.includes(layer2.id));
      if (mask) {
        const inside = mask.containsMaskPoint(pixel, this.viewport);
        if (mask.maskMode === "outside" && inside || mask.maskMode !== "outside" && !inside) {
          continue;
        }
      }
      const mesh = layer2.pickDepth?.(pixel, this.viewport);
      if (mesh !== void 0) {
        if (mesh && (!hit || mesh.depth < hit.depth)) hit = { layer: layer2, ...mesh };
        continue;
      }
      if (hit) continue;
      const featureIndex2 = layer2.pick(pixel, this.viewport);
      if (featureIndex2 !== null) {
        hit = { layer: layer2, featureIndex: featureIndex2, depth: Infinity };
        break;
      }
    }
    if (!hit) return null;
    const { layer, featureIndex } = hit;
    const featureId = layer.getFeatureId?.(featureIndex) ?? layer.data?.featureIds?.[featureIndex];
    return {
      layer,
      featureIndex,
      ...featureId !== void 0 && { featureId },
      pixel: [pixel[0] / this.viewport.dpr, pixel[1] / this.viewport.dpr],
      coordinate: this.coordinateAt(pixel),
      properties: layer.getFeatureProperties ? layer.getFeatureProperties(featureIndex) : layer.data ? getProperties(layer.data, featureIndex) : null
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const control of this.components.values()) control.destroy();
    this.components.clear();
    this.tooltip?.destroy();
    this.tooltip = void 0;
    this.attributionCleanup?.();
    this.attributionCleanup = void 0;
    this.controlOverlay?.remove();
    this.controlOverlay = void 0;
    this.scheduler.destroy();
    this.navigation?.destroy();
    this.navigation = void 0;
    this.viewListeners.clear();
    this.viewKey = "";
    this.resizeObserver?.disconnect();
    for (const fn of this.detach) fn();
    this.detach.length = 0;
    this.provider?.offCameraChange(this.onCameraChange);
    if (this.ownsProvider) this.provider?.destroy?.();
    this.provider = null;
    this.viewport = null;
    this.hovered = null;
    this.lastPointer = void 0;
    this.layerManager.destroy();
    this.globeSurface?.destroy();
    this.renderer?.device.destroy();
    this.canvas.remove();
  }
  layerContext() {
    assert(this.renderer && this.viewport, "Layer runtime is not ready");
    return {
      device: this.renderer.device,
      viewport: this.viewport,
      invalidate: this.scheduler.invalidate
    };
  }
  clearHover() {
    this.updateHover(null);
  }
  scheduleHoverRefresh() {
    if (this.hoverRefreshQueued) return;
    this.hoverRefreshQueued = true;
    queueMicrotask(() => {
      this.hoverRefreshQueued = false;
      if (!this.lastPointer) return;
      const pixel = eventPixel(this.lastPointer, this.canvas);
      const [x, y] = pixel;
      this.updateHover(x >= 0 && y >= 0 && x < this.canvas.width && y < this.canvas.height ? this.pickDevice(pixel) : null);
    });
  }
  updateHover(info) {
    const prev = this.hovered;
    const changed = info?.layer !== prev?.layer || (info?.featureId !== void 0 ? info.featureId !== prev?.featureId : prev?.featureId !== void 0 || info?.featureIndex !== prev?.featureIndex);
    this.hovered = info;
    if (prev && prev.layer !== info?.layer) this.layerManager.getInteraction(prev.layer)?.leave();
    if (info) this.layerManager.getInteraction(info.layer)?.move(info.featureId);
    this.updateTooltip(info);
    if (changed) {
      prev?.layer.onHover?.(null);
      info?.layer.onHover?.(info);
    }
  }
  updateTooltip(info) {
    if (!this.tooltipCallback) return;
    const coordinates = info?.coordinate;
    const content = info && coordinates ? this.tooltipCallback(info) : void 0;
    if (this.destroyed || this.hovered !== info) return;
    const tooltip = this.tooltip;
    if (!coordinates || content == null || content === "") {
      if (tooltip?.options.visible) tooltip.update({ visible: false });
    } else if (!tooltip) {
      this.controlOverlay ?? (this.controlOverlay = createControlOverlay(this.container));
      this.tooltip = new Popup(this, this.controlOverlay, {
        id: "map-tooltip",
        type: "popup",
        coordinates,
        content,
        visible: true,
        closeButton: false,
        interactive: false,
        offsetY: -10
      });
    } else if (!tooltip.options.visible || content !== tooltip.options.content || coordinates.some((value, index) => value !== tooltip.options.coordinates[index])) {
      tooltip.update({ coordinates, content, visible: true });
    } else {
      tooltip.refresh();
    }
  }
  /** hover / click event proxy (the overlay canvas takes no events; listeners attach to the container) */
  attachEvents(onMapClick, onPointerMove) {
    const pointerEvent = (originalEvent, pixel, pickInfo) => {
      const dpr = this.viewport?.dpr ?? this.dpr;
      return {
        pixel: pickInfo?.pixel ?? [pixel[0] / dpr, pixel[1] / dpr],
        coordinate: pickInfo ? pickInfo.coordinate : this.coordinateAt(pixel),
        pickInfo,
        originalEvent
      };
    };
    const onMove = (e) => {
      if (isMapControlTarget(e.target, this.container)) {
        this.lastPointer = void 0;
        this.clearHover();
        return;
      }
      this.lastPointer = e;
      const pixel = eventPixel(e, this.canvas);
      const info = this.pickDevice(pixel);
      this.updateHover(info);
      onPointerMove?.(pointerEvent(e, pixel, info));
    };
    const onClick = (e) => {
      if (isMapControlTarget(e.target, this.container)) return;
      const pixel = eventPixel(e, this.canvas);
      const info = this.pickDevice(pixel);
      this.layerManager.selectFeature(info);
      if (info) info.layer.onClick?.(info);
      onMapClick?.(pointerEvent(e, pixel, info));
    };
    const onLeave = () => {
      this.lastPointer = void 0;
      this.clearHover();
    };
    this.container.addEventListener("mousemove", onMove);
    this.container.addEventListener("click", onClick);
    this.container.addEventListener("mouseleave", onLeave);
    this.detach.push(() => this.container.removeEventListener("mousemove", onMove));
    this.detach.push(() => this.container.removeEventListener("click", onClick));
    this.detach.push(() => this.container.removeEventListener("mouseleave", onLeave));
  }
};

// src/index.ts
var version = "3.0.0-rc.1";
export {
  Map2 as Map,
  lumaCore as __lumaCore,
  lumaGlsl as __lumaGlsl,
  lumaWgsl as __lumaWgsl,
  gcj02ToWgs84,
  tableFromGeoJSON,
  tdtStyle,
  version,
  wgs84ToGcj02
};
