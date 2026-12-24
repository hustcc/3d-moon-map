// Estate certificate: Canvas render + preview modal. Entertainment only —
// lunar land has no legal title (Outer Space Treaty).

const GOLD = '#d4af5e';
const GOLD_SOFT = 'rgba(212, 175, 94, 0.55)';
const INK = '#e9edf5';
const MUTED = '#8b96a8';

function fmt(n) {
  return n.toLocaleString('en-US');
}

function setFont(ctx, size, weight, family) {
  ctx.font = `${weight || 400} ${size}px ${family || 'Georgia, "Times New Roman", serif'}`;
}

/** Text along a circular arc, reading clockwise from startAngle. */
function arcText(ctx, text, cx, cy, r, startAngle, endAngle) {
  const per = (endAngle - startAngle) / (text.length - 1);
  for (let i = 0; i < text.length; i++) {
    const a = startAngle + i * per;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText(text[i], 0, 0);
    ctx.restore();
  }
}

/** Corner ornament: double L-lines meeting in a small diamond. */
function corner(ctx, x, y, dx, dy) {
  ctx.save();
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.min(x, x + dx * 90), Math.min(y, y + dy * 90), 90, 90);
  ctx.beginPath();
  ctx.moveTo(x + dx * 26, y);
  ctx.lineTo(x, y + dy * 26);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.translate(x + dx * 13, y + dy * 13);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = GOLD;
  ctx.fillRect(-4, -4, 8, 8);
  ctx.restore();
}

/** The plot polygon drawn on a small moon disc (cadastral inset). */
function drawMoonInset(ctx, cx, cy, R, plot) {
  ctx.save();
  const shade = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.2, cx, cy, R);
  shade.addColorStop(0, '#2a3854');
  shade.addColorStop(1, '#141d31');
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // a few craters for texture
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  [[-0.4, -0.35, 0.14], [0.3, -0.15, 0.1], [-0.1, 0.4, 0.16], [0.45, 0.35, 0.08], [-0.55, 0.2, 0.07]].forEach(
    ([dx, dy, r]) => {
      ctx.beginPath();
      ctx.arc(cx + dx * R, cy + dy * R, r * R, 0, Math.PI * 2);
      ctx.fill();
    }
  );

  // plot polygon, fitted into the disc (storage keeps a JSON string of the ring)
  const raw = typeof plot.polygon === 'string' ? JSON.parse(plot.polygon) : plot.polygon;
  const ring = raw?.coordinates ? raw.coordinates[0] : raw;
  if (Array.isArray(ring) && ring.length) {
    const lats = ring.map((p) => p[1]);
    const lngs = ring.map((p) => p[0]);
    const dLat = Math.max(Math.max(...lats) - Math.min(...lats), 1e-6);
    const dLng = Math.max(Math.max(...lngs) - Math.min(...lngs), 1e-6);
    const k = Math.cos((plot.center_lat * Math.PI) / 180);
    const scale = (R * 1.15) / Math.max(dLat, dLng * k);
    const px = (lng) => cx + (lng - plot.center_lng) * k * scale;
    const py = (lat) => cy - (lat - plot.center_lat) * scale;
    ctx.beginPath();
    ring.forEach(([lng, lat], i) => (i ? ctx.lineTo(px(lng), py(lat)) : ctx.moveTo(px(lng), py(lat))));
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = 'rgba(244, 200, 106, 0.35)';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    ctx.strokeStyle = '#f4c86a';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

/** Official-style seal with curved text. */
function drawSeal(ctx, cx, cy, r) {
  ctx.save();
  ctx.strokeStyle = GOLD;
  ctx.fillStyle = GOLD;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
  ctx.stroke();

  setFont(ctx, 10, 600, 'Georgia, serif');
  ctx.textAlign = 'center';
  arcText(ctx, 'MOON ESTATE AUTHORITY', cx, cy, r - 20, -Math.PI * 0.82, -Math.PI * 0.18);
  arcText(ctx, '· MMXXVI ·', cx, cy, r - 20, Math.PI * 0.7, Math.PI * 0.3);

  // crescent emblem
  ctx.beginPath();
  ctx.arc(cx, cy - 4, 16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + 6, cy - 8, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#0d1526';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - 4, cy + 16, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Renders the certificate to a canvas and returns the canvas element. */
export function renderCertificate(plot, cert) {
  const W = 1200, H = 840;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // parchment-dark background with vignette
  const bg = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, W * 0.75);
  bg.addColorStop(0, '#111b31');
  bg.addColorStop(1, '#070d1a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // faint diagonal watermark
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 9);
  ctx.globalAlpha = 0.035;
  setFont(ctx, 150, 700);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('MOON ESTATE', 0, 50);
  ctx.restore();

  // guilloche rosette behind the inset
  ctx.save();
  ctx.translate(W / 2, 408);
  ctx.strokeStyle = 'rgba(212, 175, 94, 0.06)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 18; i++) {
    ctx.rotate(Math.PI / 9);
    ctx.beginPath();
    ctx.ellipse(0, 0, 210, 95, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // double border + corner ornaments
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 1;
  ctx.strokeRect(44, 44, W - 88, H - 88);
  corner(ctx, 60, 60, 1, 1);
  corner(ctx, W - 60, 60, -1, 1);
  corner(ctx, 60, H - 60, 1, -1);
  corner(ctx, W - 60, H - 60, -1, -1);

  // header
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  setFont(ctx, 14, 600, 'Georgia, serif');
  ctx.fillText('M O O N   E S T A T E   A U T H O R I T Y', W / 2, 108);
  ctx.fillStyle = INK;
  setFont(ctx, 52, 700);
  ctx.fillText(plot.name, W / 2, 172);
  ctx.fillStyle = MUTED;
  setFont(ctx, 14, 400, 'Georgia, serif');
  ctx.fillText(`Certificate No. ${cert.id}   ·   Plot ${plot.id}`, W / 2, 206);

  // divider with center diamond
  ctx.strokeStyle = GOLD_SOFT;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(200, 236);
  ctx.lineTo(W / 2 - 14, 236);
  ctx.moveTo(W / 2 + 14, 236);
  ctx.lineTo(W - 200, 236);
  ctx.stroke();
  ctx.save();
  ctx.translate(W / 2, 236);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = GOLD;
  ctx.fillRect(-4, -4, 8, 8);
  ctx.restore();

  // cadastral moon inset
  drawMoonInset(ctx, W / 2, 408, 108, plot);

  // details table
  const rows = [
    ['LOCATION (GATE)', plot.gate],
    ['AREA', fmt(Math.round(plot.area_km2)) + ' km²'],
    ['SUNLIGHT', Math.round(cert.sunlight * 100) + '% of the synodic month'],
    ['LOCKED PRICE', '¥ ' + fmt(cert.price_total)],
    ['ISSUED', new Date(cert.issued_at).toISOString().slice(0, 10) + ' (UTC)'],
  ];
  const rowY = 588, rowH = 34, colL = 330, colR = 870;
  rows.forEach(([k, v], i) => {
    const y = rowY + i * rowH;
    if (i > 0) {
      ctx.strokeStyle = 'rgba(139, 150, 168, 0.18)';
      ctx.beginPath();
      ctx.moveTo(colL, y - rowH / 2 + 4);
      ctx.lineTo(colR, y - rowH / 2 + 4);
      ctx.stroke();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = MUTED;
    setFont(ctx, 12, 400, 'Georgia, serif');
    ctx.fillText(k, colL + 130, y);
    ctx.textAlign = 'left';
    const gold = k === 'LOCKED PRICE';
    ctx.fillStyle = gold ? GOLD : INK;
    setFont(ctx, gold ? 18 : 15, gold ? 700 : 400);
    ctx.fillText(v, colR - 130, y + (gold ? 1 : 0));
  });

  // signature block (left)
  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  setFont(ctx, 26, 400, '"Snell Roundhand", "Segoe Script", "Brush Script MT", cursive');
  ctx.fillText('Moon Estate Authority', 250, 660);
  ctx.strokeStyle = 'rgba(233, 237, 245, 0.4)';
  ctx.beginPath();
  ctx.moveTo(130, 678);
  ctx.lineTo(370, 678);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  setFont(ctx, 11, 400, 'Georgia, serif');
  ctx.fillText('REGISTRAR', 250, 698);

  // seal (right)
  drawSeal(ctx, 950, 668, 62);

  // disclaimer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c98a6a';
  setFont(ctx, 12, 400, 'Georgia, serif');
  ctx.fillText('This certificate has sentimental value only — it is not a legal document', W / 2, H - 66);

  return canvas;
}

/** Opens a modal preview with a PNG download link. */
export function showCertificate(plot, cert) {
  const canvas = renderCertificate(plot, cert);
  let modal = document.getElementById('certModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'certModal';
    modal.className = 'cert-modal';
    modal.innerHTML = '<div class="cert-box"><button class="cert-close" aria-label="Close">×</button>' +
      '<div class="cert-body"></div>' +
      '<a class="cert-download" download="moon-certificate.png">Download certificate PNG</a></div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.className === 'cert-close') modal.classList.remove('open');
    });
  }
  const body = modal.querySelector('.cert-body');
  body.replaceChildren(canvas);
  modal.querySelector('.cert-download').href = canvas.toDataURL('image/png');
  modal.classList.add('open');
}
