import * as L7 from '@antv/l7';
import './style.css';
import { mareFC, bigCraterFC, siteFC, siteLabelFC, graticuleFC } from './data/craters.js';
import { CN_FEATURES } from './data/cn-features.js';
import { subSolar, moonPhase } from './sun.js';
import { initEstate, registerMap } from './estate/index.js';

(function () {
  'use strict';
  var statusEl = document.getElementById('status');
  function fail(msg) {
    statusEl.textContent = msg;
    statusEl.className = 'err';
  }

  var cnFC = {
    type: 'FeatureCollection',
    features: CN_FEATURES.map(function (f) {
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [f[0], f[1]] },
        properties: { name: f[2], cat: f[3], diameter: f[4] }
      };
    })
  };

  var STYLES = {
    // img   = NASA LROC WAC global color mosaic (100m/px source),
    //         served as the geodetic XYZ tile pyramid in the globe view.
    //         L7's geodetic tile scheme yields no tiles in a cartesian
    //         (flat) viewport, so the flat view falls back to a stitched
    //         whole-Moon bitmap (moon-flat.jpg, cut from the same tiles).
    // topo  = NASA LOLA elevation (ldem_16.tif, km) in a natural Earth-satellite palette + hillshade
    // dem   = same LOLA grid, contrast-boosted dual-azimuth shaded relief
    // hand  = hand-drawn storybook style, generated from the LROC color mosaic
    //         (luminance quantized into 5 flat tones, paper-grain overlay; same real data)
    topo: 'assets/lola-topo-natural.jpg',
    dem: 'assets/lola-shaded.jpg',
    hand: 'assets/moon-handdrawn.jpg'
  };
  var TILE_URL = 'https://moon-tiles.hust.cc/100m/{z}/{x}/{y}.jpg';
  // Whole-Moon equirectangular bitmap (2048×1024) stitched from the same
  // tone-matched z3 tiles — flat-view basemap for the img style.
  var FLAT_IMG = 'assets/moon-flat.jpg';

  // ---------- shared state ----------
  var currentMode = 'globe';
  var currentStyle = 'img';
  var layerState = { labels: true, sites: true, grid: true, cn: false };
  var HOME = {
    globe: { longitude: 0, latitude: 0, zoom: 0.2 },
    flat: { longitude: 0, latitude: 0, zoom: 2.0 }
  };
  var scenes = {}; // mode -> scene

  // Globe home view: fit the whole globe with a 4 CSS px margin on each
  // side (diameter ≈ min(viewport w, h) − 8 px) via L7 fitBounds.
  var GLOBE_BOUNDS = [[-180, -85], [180, 85]];
  var GLOBE_HOME = { padding: 4 };

  // ---------- sunlight state ----------
  var sunOn = true;
  var sunSpeed = 0; // 0 = live, else simulated ms advanced per real second
  var sunPlaying = false;
  var simTime = Date.now(); // absolute simulated UTC ms
  var rafId = 0;
  var lastTick = 0;
  var LIGHTING = { ambient: 0.06, softness: 0.12 };

  function currentLighting() {
    if (!sunOn) return null;
    var sun = subSolar(new Date(simTime));
    return { sun: sun, ambient: LIGHTING.ambient, softness: LIGHTING.softness };
  }

  function applySun() {
    var m = scenes.globe;
    if (m) m.setLighting(currentLighting());
  }

  function fmtClock(ms) {
    var d = new Date(ms);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
      ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC';
  }

  function updateSunUi() {
    var phase = moonPhase(new Date(simTime));
    var phaseEl = document.getElementById('sunPhase');
    var clockEl = document.getElementById('sunClock');
    var scrub = document.getElementById('sunScrub');
    if (phaseEl) phaseEl.textContent = phase.name + ' · ' + Math.round(phase.illum * 100) + '% lit';
    if (clockEl) clockEl.textContent = fmtClock(simTime);
    if (scrub && document.activeElement !== scrub) {
      scrub.value = Math.max(-14.75, Math.min(14.75, (simTime - Date.now()) / 86400000));
    }
  }

  function tick(ts) {
    if (!sunPlaying) { rafId = 0; return; }
    if (sunSpeed > 0) {
      if (lastTick) simTime += (ts - lastTick) * sunSpeed;
      lastTick = ts;
      applySun();
      updateSunUi();
    }
    rafId = requestAnimationFrame(tick);
  }

  function setPlaying(on) {
    sunPlaying = on;
    lastTick = 0;
    var btn = document.getElementById('sunPlay');
    if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    var ip = document.getElementById('icoPlay'), ipa = document.getElementById('icoPause');
    if (ip) ip.style.display = on ? 'none' : '';
    if (ipa) ipa.style.display = on ? '' : 'none';
    if (on && !rafId) rafId = requestAnimationFrame(tick);
    if (!on && rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  function tooltip(info) {
    var p = info && info.properties;
    if (!p) return null;
    if (p.detail) return p.name + ' — ' + p.detail;
    if (p.cat) return p.name + ' · ' + p.cat + (p.diameter ? ' · ~' + p.diameter + ' km' : '');
    if (p.diameter) return p.name + ' · ~' + p.diameter + ' km across';
    return p.name || null;
  }

  function baseBounds(mode) {
    // flat (Web Mercator) cannot project the poles; clamp to Mercator limits
    return mode === 'globe' ? [-180, -90, 180, 90] : [-180, -85.05, 180, 85.05];
  }

  function addBaseLayer(map, mode, image, attempt) {
    // retry transient image-load failures
    attempt = attempt || 0;
    return map.addLayer({
      id: 'moon-base',
      type: 'bitmap',
      zIndex: 0,
      image: image,
      bounds: baseBounds(mode),
      opacity: 1
    }).catch(function (e) {
      if (attempt < 3) {
        return new Promise(function (res) { setTimeout(res, 1500); }).then(function () {
          return addBaseLayer(map, mode, image, attempt + 1);
        });
      }
      throw e;
    });
  }

  // Geodetic XYZ tile pyramid (z0–z8) cut from the 100m/px LROC WAC mosaic —
  // equirectangular crops, no reprojection, covering the full ±90° latitude
  // range (no polar caps to fill). Globe-view basemap for the img style:
  // tiles-only, no bitmap underneath, avoiding the base-map jump when tiles
  // arrive. (In the flat view L7's geodetic scheme loads no tiles at all,
  // so the img style uses the moon-flat bitmap there instead.)
  // maxTileZoom 8 = the 100m source is fully consumed (1:1 tiles at z8).
  function addTileLayer(map) {
    return map.addLayer({
      id: 'moon-tiles',
      type: 'raster-tile',
      zIndex: 1,
      data: TILE_URL,
      tileScheme: 'geodetic',
      maxTileZoom: 8,
      opacity: 1
    }).catch(function () {});
  }

  function addAllLayers(map, mode) {
    // img: tiles-only in the globe view; the flat view gets the moon-flat
    // bitmap (geodetic tiles don't load in a cartesian viewport). Other
    // styles are bitmaps in both views.
    var base = currentStyle === 'img'
      ? (mode === 'globe' ? addTileLayer(map) : addBaseLayer(map, mode, FLAT_IMG))
      : addBaseLayer(map, mode, STYLES[currentStyle]);
    return base.then(function () {
      return map.addLayer({
        id: 'graticule',
        type: 'line',
        zIndex: 2,
        data: graticuleFC,
        color: '#ffffff',
        width: 1.2,
        opacity: 0.5,
        visible: layerState.grid
      });
    }).then(function () {
      return map.addLayer({
        id: 'mare-labels',
        type: 'text',
        zIndex: 3,
        data: mareFC,
        text: function (d) { return (d && d.properties && d.properties.name) || ''; },
        fontSize: 13,
        fill: '#dfe7f2',
        haloColor: '#060a12',
        collision: true,
        opacity: 0.92,
        visible: layerState.labels
      });
    }).then(function () {
      return map.addLayer({
        id: 'crater-labels',
        type: 'text',
        zIndex: 4,
        data: bigCraterFC,
        text: function (d) { return (d && d.properties && d.properties.name) || ''; },
        fontSize: 11,
        fill: '#b9c4d4',
        haloColor: '#060a12',
        collision: true,
        opacity: 0.85,
        visible: layerState.labels
      });
    }).then(function () {
      return map.addLayer({
        id: 'cn-labels',
        type: 'text',
        zIndex: 5,
        data: cnFC,
        text: function (d) { return (d && d.properties && d.properties.name) || ''; },
        fontSize: 10,
        fill: '#bfe8cf',
        haloColor: '#060a12',
        collision: true,
        opacity: 0.9,
        visible: layerState.cn
      });
    }).then(function () {
      return map.addLayer({
        id: 'site-points',
        type: 'point',
        zIndex: 6,
        data: siteFC,
        shape: 'circle',
        radius: 4.5,
        fill: '#f4c86a',
        stroke: '#ffffff',
        strokeWidth: 1.4,
        visible: layerState.sites
      });
    }).then(function () {
      return map.addLayer({
        id: 'site-labels',
        type: 'text',
        zIndex: 7,
        data: siteLabelFC,
        text: function (d) { return (d && d.properties && d.properties.name) || ''; },
        fontSize: 11,
        fill: '#f4c86a',
        haloColor: '#060a12',
        anchor: [0, 0.5],
        offset: [9, 0],
        collision: true,
        visible: layerState.sites
      });
    });
  }

  function buildScene(mode) {
    if (scenes[mode]) return Promise.resolve(scenes[mode]);
    var home = HOME[mode];
    var map = new L7.Map({
      container: mode === 'globe' ? 'mapGlobe' : 'mapFlat',
      map: Object.assign(
        { type: mode === 'globe' ? 'globe' : 'cartesian', center: [home.longitude, home.latitude], zoom: home.zoom },
        mode === 'globe' ? { lighting: currentLighting() } : {}
      ),
      tooltip: tooltip
    });
    window['__moonMap_' + mode] = map;
    scenes[mode] = map;
    return map.ready.then(function () {
      if (mode === 'globe') map.fitBounds(GLOBE_BOUNDS, GLOBE_HOME);
      return addAllLayers(map, mode);
    }).then(function () {
      return registerMap(map);
    }).then(function () {
      return map;
    });
  }

  function activeMap() { return scenes[currentMode]; }

  buildScene('globe').then(function () {
    statusEl.hidden = true;
    initEstate();
  }).catch(function (e) {
    fail('Render error: ' + (e && e.message ? e.message : 'unknown') + '. Please refresh.');
  });

  // ---------- basemap style switch ----------
  function applyStyle(key) {
    currentStyle = key;
    var map = activeMap();
    if (!map) return;
    if (key === 'img') {
      if (currentMode === 'globe') {
        // globe: tiles-only, drop the bitmap basemap if one is present
        try { map.removeLayer('moon-base'); } catch (e) { /* already gone */ }
        addTileLayer(map);
      } else {
        // flat: geodetic tiles don't load here, use the moon-flat bitmap
        try { map.removeLayer('moon-tiles'); } catch (e) { /* already gone */ }
        try {
          map.updateLayer('moon-base', { image: FLAT_IMG }).catch(function () {
            map.removeLayer('moon-base');
            addBaseLayer(map, currentMode, FLAT_IMG).catch(function () {});
          });
        } catch (e) {
          addBaseLayer(map, currentMode, FLAT_IMG).catch(function () {});
        }
      }
    } else {
      // removeLayer is synchronous (returns undefined), guard just in case
      try { map.removeLayer('moon-tiles'); } catch (e) { /* already gone */ }
      try {
        map.updateLayer('moon-base', { image: STYLES[key] }).catch(function () {
          map.removeLayer('moon-base');
          addBaseLayer(map, currentMode, STYLES[key]).catch(function () {});
        });
      } catch (e) {
        addBaseLayer(map, currentMode, STYLES[key]).catch(function () {});
      }
    }
  }

  // ---------- globe / flat toggle ----------
  var viewBtn = document.getElementById('btnView');
  var icoGlobe = document.getElementById('icoGlobe');
  var icoFlat = document.getElementById('icoFlat');
  viewBtn.addEventListener('click', function () {
    var next = currentMode === 'globe' ? 'flat' : 'globe';
    var building = next;
    viewBtn.disabled = true;
    buildScene(next).then(function () {
      currentMode = building;
      document.getElementById('mapGlobe').hidden = currentMode !== 'globe';
      document.getElementById('mapFlat').hidden = currentMode !== 'flat';
      viewBtn.setAttribute('aria-pressed', currentMode === 'globe' ? 'true' : 'false');
      icoGlobe.style.display = currentMode === 'globe' ? '' : 'none';
      icoFlat.style.display = currentMode === 'globe' ? 'none' : '';
      // lighting renders only in the globe view; hide the sunlight controls in flat mode
      document.getElementById('btnSun').hidden = currentMode !== 'globe';
      if (currentMode !== 'globe') sunCtl.setOpen(false);
      viewBtn.disabled = false;
    }).catch(function (e) {
      viewBtn.disabled = false;
      fail('Render error: ' + (e && e.message ? e.message : 'unknown') + '. Please refresh.');
    });
  });

  // ---------- layer toggles ----------
  function bindToggle(btnId, apply) {
    var btn = document.getElementById(btnId);
    btn.addEventListener('click', function () {
      var next = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
      apply(next);
    });
  }
  bindToggle('tGrid', function (v) { layerState.grid = v; var m = activeMap(); if (m) m.updateLayer('graticule', { visible: v }).catch(function () {}); });
  bindToggle('tLabel', function (v) {
    layerState.labels = v;
    var m = activeMap(); if (!m) return;
    m.updateLayer('mare-labels', { visible: v }).catch(function () {});
    m.updateLayer('crater-labels', { visible: v }).catch(function () {});
  });
  bindToggle('tCn', function (v) { layerState.cn = v; var m = activeMap(); if (m) m.updateLayer('cn-labels', { visible: v }).catch(function () {}); });
  bindToggle('tSite', function (v) {
    layerState.sites = v;
    var m = activeMap(); if (!m) return;
    m.updateLayer('site-points', { visible: v }).catch(function () {});
    m.updateLayer('site-labels', { visible: v }).catch(function () {});
  });

  // ---------- zoom ----------
  document.getElementById('zin').addEventListener('click', function () {
    var m = activeMap(); if (m) m.setZoom(m.getZoom() + 0.6);
  });
  document.getElementById('zout').addEventListener('click', function () {
    var m = activeMap(); if (m) m.setZoom(m.getZoom() - 0.6);
  });
  document.getElementById('zreset').addEventListener('click', function () {
    var m = activeMap(); if (!m) return;
    if (currentMode === 'globe') { m.fitBounds(GLOBE_BOUNDS, { padding: 4, duration: 700 }); return; }
    var home = HOME.flat;
    m.flyTo({ longitude: home.longitude, latitude: home.latitude, zoom: home.zoom, bearing: 0, duration: 700 });
  });

  // ---------- popovers ----------
  function popover(id, btnId) {
    var btn = document.getElementById(btnId);
    var pop = document.getElementById(id);
    function setOpen(open) {
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      // close the other popovers
      ['popBasemap', 'popLayers', 'popInfo'].forEach(function (pid) {
        if (pid !== id) {
          document.getElementById(pid).hidden = true;
          document.getElementById(pid === 'popBasemap' ? 'btnBasemap' : pid === 'popLayers' ? 'btnLayers' : 'infoBtn').setAttribute('aria-expanded', 'false');
        }
      });
      setOpen(pop.hidden);
    });
    pop.addEventListener('click', function (e) { e.stopPropagation(); });
    return { pop: pop, btn: btn, setOpen: setOpen };
  }
  var basemapCtl = popover('popBasemap', 'btnBasemap');
  var layersCtl = popover('popLayers', 'btnLayers');
  var sunCtl = popover('popSun', 'btnSun');
  var infoCtl = popover('popInfo', 'infoBtn');
  document.addEventListener('click', function () {
    basemapCtl.setOpen(false);
    layersCtl.setOpen(false);
    sunCtl.setOpen(false);
    infoCtl.setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      basemapCtl.setOpen(false);
      layersCtl.setOpen(false);
      sunCtl.setOpen(false);
      infoCtl.setOpen(false);
    }
  });

  // style cards
  (function () {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.style-card'));
    cards.forEach(function (card) {
      card.addEventListener('click', function () {
        var key = card.getAttribute('data-style');
        if (key !== 'img' && !STYLES[key]) return;
        cards.forEach(function (c) {
          c.setAttribute('aria-pressed', c === card ? 'true' : 'false');
        });
        applyStyle(key);
        basemapCtl.setOpen(false);
      });
    });
  })();

  // ---------- sunlight controls ----------
  bindToggle('tSun', function (v) {
    sunOn = v;
    applySun();
  });

  document.getElementById('sunPlay').addEventListener('click', function () {
    setPlaying(!sunPlaying);
  });

  Array.prototype.forEach.call(document.querySelectorAll('.sun-speed'), function (btn) {
    btn.addEventListener('click', function () {
      sunSpeed = Number(btn.getAttribute('data-speed'));
      Array.prototype.forEach.call(document.querySelectorAll('.sun-speed'), function (b) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      if (sunSpeed > 0) setPlaying(true);
    });
  });

  document.getElementById('sunNow').addEventListener('click', function () {
    simTime = Date.now();
    setPlaying(false);
    applySun();
    updateSunUi();
  });

  document.getElementById('sunScrub').addEventListener('input', function (e) {
    simTime = Date.now() + Number(e.target.value) * 86400000;
    applySun();
    updateSunUi();
  });

  // live clock / phase refresh when idle in live mode
  setInterval(function () {
    if (!sunPlaying && sunSpeed === 0) {
      simTime = Date.now();
      if (sunOn) applySun();
      updateSunUi();
    }
  }, 60000);

  updateSunUi();
})();
