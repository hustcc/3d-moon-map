// Estate certificate: Canvas render + preview modal. Entertainment only —
// lunar land has no legal title (Outer Space Treaty).

function fmt(n) {
  return n.toLocaleString('en-US');
}

/** Renders the certificate to a canvas and returns the canvas element. */
export function renderCertificate(plot, cert) {
  const W = 900, H = 620;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // background
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#f4c86a';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.strokeStyle = 'rgba(244, 200, 106, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(34, 34, W - 68, H - 68);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4c86a';
  ctx.font = '600 15px -apple-system, sans-serif';
  ctx.fillText('M O O N   E S T A T E   C E R T I F I C A T E', W / 2, 86);
  ctx.fillStyle = '#e8edf5';
  ctx.font = '700 44px Georgia, serif';
  ctx.fillText(plot.name, W / 2, 150);
  ctx.fillStyle = '#93a0b4';
  ctx.font = '15px -apple-system, sans-serif';
  ctx.fillText('Certificate No. ' + cert.id + '  ·  Plot ' + plot.id, W / 2, 186);

  // moon motif
  ctx.beginPath();
  ctx.arc(W / 2, 280, 62, 0, Math.PI * 2);
  ctx.fillStyle = '#1c2740';
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 200, 106, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2 - 20, 265, 9, 0, Math.PI * 2);
  ctx.arc(W / 2 + 18, 295, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#2a3a5c';
  ctx.fill();

  const rows = [
    ['Location (Gate)', plot.gate],
    ['Area', fmt(Math.round(plot.area_km2)) + ' km²'],
    ['Sunlight', Math.round(cert.sunlight * 100) + '% of the synodic month'],
    ['Locked Price', '¥ ' + fmt(cert.price_total)],
    ['Issued', new Date(cert.issued_at).toISOString().slice(0, 10) + ' (UTC)']
  ];
  ctx.textAlign = 'right';
  ctx.font = '14px -apple-system, sans-serif';
  rows.forEach(([k], i) => {
    ctx.fillStyle = '#5d6a7e';
    ctx.fillText(k, W / 2 - 30, 400 + i * 30);
  });
  ctx.textAlign = 'left';
  rows.forEach(([, v], i) => {
    ctx.fillStyle = '#e8edf5';
    ctx.font = (i === 3 ? '600 ' : '') + '14px -apple-system, sans-serif';
    ctx.fillText(v, W / 2 + 30, 400 + i * 30);
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f0876a';
  ctx.font = '12px -apple-system, sans-serif';
  ctx.fillText('本证书仅具浪漫效力，不具备任何法律效力 · Not a legal document', W / 2, H - 62);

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
      '<a class="cert-download" download="moon-certificate.png">下载证书 PNG</a></div>';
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
