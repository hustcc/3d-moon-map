Moon Map
=======================================================================

A live-rendered Moon built with <a href="https://l7.antv.vision" target="_blank" rel="noopener">AntV L7 3.x</a> — not a screenshot.
The bitmap basemap is wrapped on L7's globe view, with text, point and line layers stacked on top.

<p><strong>Live demo: <a href="https://moon.hust.cc" target="_blank" rel="noopener">https://moon.hust.cc</a></strong></p>

<h2>Features</h2>
<ul>
  <li>Globe / flat (Web Mercator) projection toggle, dual lazy-built scenes</li>
  <li>Three real-data basemaps: NASA LROC imagery, LOLA natural-color elevation, LOLA shaded relief</li>
  <li>Layers: mare &amp; crater labels, 1,510 Chinese lunar names (toggleable), landing sites, 30° graticule</li>
  <li>Real-time sunlight: live sub-solar point lighting, ±14.75-day time scrubber with playback (Live / 1s = 1h / 1s = 1d), moon phase readout</li>
  <li>Icon-only toolbar, zoom control component, hover tooltips</li>
</ul>

<h2>Run</h2>
<p>Static files only — serve the directory and open <code>index.html</code>:</p>
<pre><code lang="bash">npx serve .   # or: python3 -m http.server</code></pre>

<h2>Data sources &amp; licenses</h2>
<table>
  <tr><th>Data</th><th>Source</th><th>License</th></tr>
  <tr>
    <td>Imagery basemap</td>
    <td>NASA LROC WAC global color mosaic, via NASA SVS "CGI Moon Kit"</td>
    <td>NASA — public domain, credit requested</td>
  </tr>
  <tr>
    <td>Satellite / Elevation basemaps</td>
    <td>NASA LOLA laser altimetry (CGI Moon Kit <code>ldem_16.tif</code>), colorized / hillshade renders derived from it</td>
    <td>NASA — public domain</td>
  </tr>
  <tr>
    <td>Crater &amp; mare names, coordinates, diameters</td>
    <td>IAU nomenclature (IAU / USGS)</td>
    <td>Free to use with credit</td>
  </tr>
  <tr>
    <td>Chinese labels (1,510 names)</td>
    <td>《月面地形标记地图（第三版）》 by Liu Jing, National Astronomical Data Center — DOI: 10.12149/100891, CSTR: 11379.21.100891</td>
    <td>CC BY 4.0</td>
  </tr>
  <tr>
    <td>Landing sites</td>
    <td>Public mission records (Apollo, Luna, Chang'e)</td>
    <td>Facts — no restrictions</td>
  </tr>
</table>
<p>Chinese lunar name data is derived from the NADC dataset and redistributed under CC BY 4.0 with the attribution above; see <code>data/cn-features.js</code>. All 1,510 records keep the full metadata fields from the source dataset: IAU English name, ethnicity, IAU approval year, naming origin, and the dataset reference number.</p>
<p>The complete IAU / USGS Gazetteer for the Moon (9,202 records as of 2026-12-20, including approval status, coordinates, diameters, feature types, quads and etymology) is shipped verbatim in <code>data/iau-moon-nomenclature.csv</code>.</p>

<h2>License</h2>
<p>Code: MIT — see <code>LICENSE</code>. Basemap images in <code>assets/</code> are NASA public-domain data products; derived color renders are shared under the same terms with credit to NASA SVS / LRO / LOLA teams.</p>
