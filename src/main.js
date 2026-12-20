import * as L7 from '@antv/l7';
import './style.css';
import { mareFC, bigCraterFC, siteFC, siteLabelFC, graticuleFC } from './data/craters.js';
import { CN_FEATURES } from './data/cn-features.js';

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
    // img   = NASA LROC WAC global color mosaic (SVS CGI Moon Kit, lroc_color_2k.jpg)
    //         first painted at 4K for a fast first screen, silently upgraded to 8K once loaded
    // topo  = NASA LOLA elevation (ldem_16.tif, km) in a natural Earth-satellite palette + hillshade
    // dem   = same LOLA grid, contrast-boosted dual-azimuth shaded relief
    // hand  = hand-drawn storybook style, generated from the LROC color mosaic
    //         (luminance quantized into 5 flat tones, paper-grain overlay; same real data)
    img: 'assets/lroc-color-4k.jpg',
    topo: 'assets/lola-topo-natural.jpg',
    dem: 'assets/lola-shaded.jpg',
    hand: 'assets/moon-handdrawn.jpg'
  };
  var IMG_HD = 'assets/lroc-color-8k.jpg';

  // ---------- shared state ----------
  var currentMode = 'globe';
  var currentStyle = 'img';
  var layerState = { labels: true, sites: true, grid: true, cn: false };
  var HOME = {
    globe: { longitude: 0, latitude: 0, zoom: 0.2 },
    flat: { longitude: 0, latitude: 0, zoom: 2.0 }
  };
  var scenes = {}; // mode -> scene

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

  function addAllLayers(map, mode) {
    return addBaseLayer(map, mode, STYLES[currentStyle]).then(function () {
      return map.addLayer({
        id: 'graticule',
        type: 'line',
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
      map: {
        type: mode === 'globe' ? 'globe' : 'cartesian',
        center: [home.longitude, home.latitude],
        zoom: home.zoom
      },
      tooltip: tooltip
    });
    window['__moonMap_' + mode] = map;
    scenes[mode] = map;
    return map.ready.then(function () {
      return addAllLayers(map, mode);
    }).then(function () {
      return map;
    });
  }

  function activeMap() { return scenes[currentMode]; }

  buildScene('globe').then(function () {
    statusEl.hidden = true;
    upgradeBaseHd();
  }).catch(function (e) {
    fail('Render error: ' + (e && e.message ? e.message : 'unknown') + '. Please refresh.');
  });

  // silently upgrade the color basemap to 8K in the background
  function upgradeBaseHd() {
    var img = new Image();
    img.onload = function () {
      STYLES.img = IMG_HD;
      if (currentStyle === 'img') {
        var map = activeMap();
        if (map) map.updateLayer('moon-base', { image: IMG_HD }).catch(function () {});
      }
    };
    img.src = IMG_HD;
  }

  // ---------- basemap style switch ----------
  function applyStyle(key) {
    currentStyle = key;
    var map = activeMap();
    if (!map) return;
    map.updateLayer('moon-base', { image: STYLES[key] }).catch(function () {
      map.removeLayer('moon-base');
      addBaseLayer(map, currentMode, STYLES[key]).catch(function () {});
    });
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
    var home = HOME[currentMode];
    m.flyTo({ longitude: home.longitude, latitude: home.latitude, zoom: home.zoom, duration: 700 });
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
  var infoCtl = popover('popInfo', 'infoBtn');
  document.addEventListener('click', function () {
    basemapCtl.setOpen(false);
    layersCtl.setOpen(false);
    infoCtl.setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      basemapCtl.setOpen(false);
      layersCtl.setOpen(false);
      infoCtl.setOpen(false);
    }
  });

  // style cards
  (function () {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.style-card'));
    cards.forEach(function (card) {
      card.addEventListener('click', function () {
        var key = card.getAttribute('data-style');
        if (!STYLES[key]) return;
        cards.forEach(function (c) {
          c.setAttribute('aria-pressed', c === card ? 'true' : 'false');
        });
        applyStyle(key);
        basemapCtl.setOpen(false);
      });
    });
  })();
})();
