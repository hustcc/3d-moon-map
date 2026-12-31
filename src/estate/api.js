// Estate cloud API client. Talks to the Workers backend (worker/ in the repo
// root). Base URL is relative when the API is mounted on the same domain, or
// set window.MOON_API_BASE = 'https://<worker-domain>/api' for a split deploy.

const API = (typeof window !== 'undefined' && window.MOON_API_BASE) || '/api';

async function call(path, opts) {
  const res = await fetch(API + path, Object.assign({ credentials: 'include' }, opts));
  if (!res.ok) {
    let msg = 'HTTP ' + res.status;
    try { msg = (await res.json()).error || msg; } catch (e) { /* keep status */ }
    throw new Error(msg);
  }
  return res.json();
}

export function me() {
  return call('/me').then((r) => r.user);
}

export function loginUrl() {
  return API + '/login';
}

export function logoutUrl() {
  return API + '/logout';
}

export function listPlots() {
  return call('/plots').then((r) => r.plots);
}

export function createPlot(plot, cellIds) {
  return call('/plots', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.assign({}, plot, { cells: cellIds }))
  });
}

export function deletePlot(id) {
  return call('/plots/' + encodeURIComponent(id), { method: 'DELETE' });
}

export function listCertificates(plotId) {
  return call('/certificates?plot_id=' + encodeURIComponent(plotId)).then((r) => r.certificates);
}

export function createCertificate(cert) {
  return call('/certificates', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cert)
  });
}
