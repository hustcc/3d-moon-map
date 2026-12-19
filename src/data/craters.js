// Crater, mare and landing-site reference data.
// Crater names, coordinates and diameters: IAU / USGS public records.
// Landing sites: public mission records (Apollo, Luna, Chang'e).
// East longitude positive. Format: [name, lat, lon, ...]
// ---------- data ----------
  // 54 major craters: [name, lat, lon, diameter km], compiled from IAU/USGS public data; east positive.
  var craters = [
    ['Tycho', -43.31, -11.36, 85],
    ['Copernicus', 9.62, -20.08, 93],
    ['Kepler', 8.12, -38.01, 32],
    ['Aristarchus', 23.73, -47.49, 40],
    ['Plato', 51.62, -9.38, 101],
    ['Archimedes', 29.72, -4.01, 83],
    ['Ptolemaeus', -9.32, -1.86, 153],
    ['Alphonsus', -13.39, -2.83, 111],
    ['Arzachel', -18.26, -1.93, 97],
    ['Clavius', -58.4, -14.4, 231],
    ['Petavius', -25.1, 60.4, 184],
    ['Langrenus', -8.86, 60.9, 132],
    ['Theophilus', -11.4, 26.4, 100],
    ['Grimaldi', -5.2, -68.6, 173],
    ['Gassendi', -17.55, -39.96, 110],
    ['Eratosthenes', 14.47, -11.33, 59],
    ['Posidonius', 31.88, 29.99, 95],
    ['Bailly', -66.5, -69.1, 301],
    ['Schickard', -44.28, -54.62, 206],
    ['Humboldt', -17.0, 81.1, 199],
    ['Aristoteles', 46.84, 17.35, 87],
    ['Endymion', 53.92, 57.04, 122],
    ['Atlas', 46.72, 44.38, 87],
    ['Hercules', 46.71, 39.11, 69],
    ['Piccolomini', -29.72, 32.28, 88],
    ['Maurolycus', -42.2, 14.7, 114],
    ['Albategnius', -11.24, 4.07, 129],
    ['Aristillus', 33.87, 1.17, 55],
    ['Autolycus', 30.68, 1.48, 39],
    ['Proclus', 16.1, 46.87, 28],
    ['Taruntius', 5.65, 46.62, 56],
    ['Marius', 11.88, -50.77, 41],
    ['Seleucus', 10.48, -67.94, 43],
    ['Eudoxus', 44.12, 11.19, 67],
    ['Cassini', 40.2, 4.62, 57],
    ['Walter', -33.13, 0.98, 140],
    ['Janssen', -44.93, 40.29, 190],
    ['Zach', -61.34, 19.19, 71],
    ['Moretus', -70.4, -5.8, 114],
    ['Amundsen', -84.5, 82.1, 105],
    ['Scott', -82.08, -48.93, 97],
    ['Shackleton', -89.9, 0, 21],
    ['Hertzsprung', 1.4, -128.7, 570],
    ['Tsiolkovskiy', -20.4, 129.1, 185],
    ['Gagarin', -20.2, 149.2, 265],
    ['Korolev', -4.7, -157.4, 437],
    ['Apollo Basin', -36.1, -151.8, 537],
    ['Mendeleev', 5.7, 140.9, 313],
    ['Jackson', 22.1, -163.3, 71],
    ['King', 5.0, 120.5, 77],
    ['Menelaus', -16.28, 16.0, 26],
    ['Fra Mauro', -5.6, -17.5, 95],
    ['Linné', 43.48, 11.8, 2.4]
  ];

  // mare labels
  var maria = [
    ['Mare Imbrium', 32.8, -15.6],
    ['Mare Tranquillitatis', 8.5, 31.4],
    ['Oceanus Procellarum', 18.4, -57.4],
    ['Mare Serenitatis', 28.0, 17.5],
    ['Mare Crisium', 17.0, 59.1],
    ['Mare Nubium', -21.3, -16.6],
    ['Mare Fecunditatis', -7.8, 51.3],
    ['Mare Humorum', -24.4, -38.6],
    ['Mare Nectaris', -15.2, 35.5],
    ['Mare Frigoris', 56.0, 1.4],
    ['Mare Moscoviense · farside', 27.3, 147.9],
    ['Mare Orientale · farside', -19.4, -92.8]
  ];
  var mareFC = {
    type: 'FeatureCollection',
    features: maria.map(function (m) {
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [m[2], m[1]] },
        properties: { name: m[0] }
      };
    })
  };

  // major crater labels (diameter >= 100 km)
  var bigCraterFC = {
    type: 'FeatureCollection',
    features: craters.filter(function (c) { return c[3] >= 100; }).map(function (c) {
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c[2], c[1]] },
        properties: { name: c[0], diameter: c[3] }
      };
    })
  };

  // landing sites: Apollo / Luna / Chang'e (public mission records)
  var sites = [
    ['Apollo 11', 0.6737, 23.47295, 'NASA · 1969-07-20 · First crewed landing'],
    ['Apollo 12', -3.01184, -23.42156, 'NASA · 1969-11-19'],
    ['Apollo 14', -3.6445, -17.47753, 'NASA · 1971-02-05'],
    ['Apollo 15', 26.13407, 3.62981, 'NASA · 1971-07-30 · First lunar rover'],
    ['Apollo 16', -8.97477, 15.49749, 'NASA · 1972-04-21'],
    ['Apollo 17', 20.18935, 30.76996, 'NASA · 1972-12-11 · Last crewed mission to date'],
    ['Luna 2', 29.1, 0, 'USSR · 1959 · First human-made object on the Moon'],
    ['Luna 9', 7.08, -64.37, 'USSR · 1966 · First soft landing'],
    ['Luna 16', -0.68, 56.3, 'USSR · 1970 · First robotic sample return'],
    ['Luna 17 / Lunokhod 1', 38.28, -35, 'USSR · 1970 · First lunar rover'],
    ["Chang'e 3", 44.12, 19.51, 'China · 2013-12-14 · Yutu rover'],
    ["Chang'e 4", -45.4446, 177.5991, 'China · 2019-01-03 · First farside soft landing'],
    ["Chang'e 5", 43.06, -51.92, 'China · 2020-12-01 · Sample return']
  ];
  var siteFC = {
    type: 'FeatureCollection',
    features: sites.map(function (s) {
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s[2], s[1]] },
        properties: { name: s[0], detail: s[3] }
      };
    })
  };
  var siteLabelFC = {
    type: 'FeatureCollection',
    features: sites.map(function (s) {
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s[2], s[1]] },
        properties: { name: s[0] }
      };
    })
  };

  // Chinese labels: 1,510 official IAU lunar names in Chinese, from the National
  // Astronomical Data Center (NADC) "Chinese Moon Map" dataset, DOI: 10.12149/100891.
  // Format: [lon, lat, chinese name, category, diameter km]

  // graticule: meridians & parallels every 30°, sampled every 2° to avoid sphere shortcuts
  var graticuleFC = (function () {
    var feats = [];
    for (var lon = -180; lon < 180; lon += 30) {
      var pts = [];
      for (var lat = -88; lat <= 88; lat += 2) pts.push([lon, lat]);
      feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
    }
    for (var la = -60; la <= 60; la += 30) {
      var ps = [];
      for (var lo = -180; lo <= 180; lo += 2) ps.push([lo, la]);
      feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ps } });
    }
    return { type: 'FeatureCollection', features: feats };
  })();

export { mareFC, bigCraterFC, siteFC, siteLabelFC, graticuleFC };
