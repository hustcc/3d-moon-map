// Moon Estate API — Cloudflare Workers + D1, zero dependencies.
// Auth: GitHub OAuth → signed session cookie (HMAC-SHA256 JWT, 30d).

const COOKIE_NAME = 'moon_session';
const GITHUB_AUTHORIZE = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN = 'https://github.com/login/oauth/access_token';
const GITHUB_USER = 'https://api.github.com/user';

// ---------- tiny JWT (HS256) ----------

function b64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signJwt(payload, secret) {
  const enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64url(sig);
}

async function verifyJwt(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(parts[0] + '.' + parts[1]));
  if (b64url(sig) !== parts[2]) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.exp && payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch { return null; }
}

// ---------- helpers ----------

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...(headers || {}) }
  });
}

function cors(env) {
  return {
    'access-control-allow-origin': env.SITE_URL,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS'
  };
}

function getCookie(req, name) {
  const header = req.headers.get('cookie') || '';
  const m = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function sessionCookie(token, maxAge) {
  return COOKIE_NAME + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + maxAge;
}

async function currentUser(req, env) {
  const token = getCookie(req, COOKIE_NAME);
  if (!token) return null;
  const payload = await verifyJwt(token, env.JWT_SECRET);
  if (!payload) return null;
  const row = await env.DB.prepare('SELECT id, github_id, login, avatar_url FROM users WHERE id = ?')
    .bind(payload.uid).first();
  return row || null;
}

function badRequest(msg) { return json({ error: msg }, 400); }
function unauthorized() { return json({ error: 'not signed in' }, 401); }

// ---------- OAuth ----------

async function handleLogin(req, env) {
  const state = crypto.randomUUID();
  const redirectUri = new URL(req.url).origin + '/api/callback';
  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'read:user',
    state
  });
  return new Response(null, {
    status: 302,
    headers: {
      location: GITHUB_AUTHORIZE + '?' + params,
      'set-cookie': 'moon_oauth_state=' + state + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600'
    }
  });
}

async function handleCallback(req, env) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || state !== getCookie(req, 'moon_oauth_state')) {
    return new Response(null, { status: 302, headers: { location: env.SITE_URL + '?login=failed' } });
  }
  const tokenRes = await fetch(GITHUB_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: url.origin + '/api/callback'
    })
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    return new Response(null, { status: 302, headers: { location: env.SITE_URL + '?login=failed' } });
  }
  const userRes = await fetch(GITHUB_USER, {
    headers: { authorization: 'Bearer ' + tokenData.access_token, 'user-agent': 'moon-estate' }
  });
  const gh = await userRes.json();

  // upsert user
  const existing = await env.DB.prepare('SELECT id FROM users WHERE github_id = ?').bind(gh.id).first();
  let userId;
  if (existing) {
    userId = existing.id;
    await env.DB.prepare('UPDATE users SET login = ?, avatar_url = ? WHERE id = ?')
      .bind(gh.login, gh.avatar_url, userId).run();
  } else {
    const r = await env.DB.prepare('INSERT INTO users (github_id, login, avatar_url, created_at) VALUES (?, ?, ?, ?)')
      .bind(gh.id, gh.login, gh.avatar_url, Date.now()).run();
    userId = r.meta.last_row_id;
  }

  const jwt = await signJwt({ uid: userId, login: gh.login, exp: Math.floor(Date.now() / 1000) + 30 * 86400 }, env.JWT_SECRET);
  return new Response(null, {
    status: 302,
    headers: {
      location: env.SITE_URL,
      'set-cookie': sessionCookie(jwt, 30 * 86400)
    }
  });
}

// ---------- plots ----------

function plotRow(p, userId) {
  return {
    id: p.id, user_id: userId, name: p.name, gate: p.gate || null,
    center_lat: p.center_lat, center_lng: p.center_lng,
    min_lat: p.min_lat, max_lat: p.max_lat, min_lng: p.min_lng, max_lng: p.max_lng,
    polygon: p.polygon, area_km2: p.area_km2, color: p.color || null,
    created_at: p.created_at || Date.now()
  };
}

async function handleCreatePlot(req, env, user) {
  const body = await req.json();
  if (!body.id || !body.name || !body.polygon) return badRequest('id, name, polygon required');
  const p = plotRow(body, user.id);
  const dup = await env.DB.prepare('SELECT id FROM plots WHERE id = ?').bind(p.id).first();
  if (dup) return json({ ok: true, duplicate: true }); // idempotent import
  // coarse bbox overlap check against other users' plots
  const overlap = await env.DB.prepare(
    'SELECT id FROM plots WHERE user_id != ? AND max_lat >= ? AND min_lat <= ? AND max_lng >= ? AND min_lng <= ? LIMIT 1'
  ).bind(user.id, p.min_lat, p.max_lat, p.min_lng, p.max_lng).first();
  if (overlap) return json({ error: 'overlaps plot ' + overlap.id }, 409);
  const stmts = [env.DB.prepare(
    'INSERT INTO plots (id, user_id, name, gate, center_lat, center_lng, min_lat, max_lat, min_lng, max_lng, polygon, area_km2, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(p.id, p.user_id, p.name, p.gate, p.center_lat, p.center_lng, p.min_lat, p.max_lat, p.min_lng, p.max_lng, p.polygon, p.area_km2, p.color, p.created_at)];
  if (Array.isArray(body.cells)) {
    for (const cell of body.cells.slice(0, 500)) {
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO plot_cells (plot_id, cell_id) VALUES (?, ?)').bind(p.id, String(cell)));
    }
  }
  await env.DB.batch(stmts);
  return json({ ok: true });
}

async function handleListPlots(env) {
  const r = await env.DB.prepare(
    'SELECT plots.*, users.login AS owner_login, users.avatar_url AS owner_avatar FROM plots JOIN users ON users.id = plots.user_id ORDER BY plots.created_at'
  ).all();
  return json({ plots: r.results });
}

async function handleDeletePlot(req, env, user, id) {
  const plot = await env.DB.prepare('SELECT user_id FROM plots WHERE id = ?').bind(id).first();
  if (!plot) return json({ ok: true });
  if (plot.user_id !== user.id) return json({ error: 'not your plot' }, 403);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM plots WHERE id = ?').bind(id),
    env.DB.prepare('DELETE FROM plot_cells WHERE plot_id = ?').bind(id)
  ]);
  return json({ ok: true });
}

// ---------- certificates ----------

async function handleListCertificates(req, env, user) {
  const plotId = new URL(req.url).searchParams.get('plot_id');
  if (!plotId) return badRequest('plot_id required');
  const plot = await env.DB.prepare('SELECT user_id FROM plots WHERE id = ?').bind(plotId).first();
  if (!plot || plot.user_id !== user.id) return json({ certificates: [] });
  const r = await env.DB.prepare('SELECT * FROM certificates WHERE plot_id = ? ORDER BY issued_at').bind(plotId).all();
  return json({ certificates: r.results });
}

async function handleCreateCertificate(req, env, user) {
  const body = await req.json();
  if (!body.id || !body.plot_id) return badRequest('id, plot_id required');
  const plot = await env.DB.prepare('SELECT user_id FROM plots WHERE id = ?').bind(body.plot_id).first();
  if (!plot || plot.user_id !== user.id) return json({ error: 'not your plot' }, 403);
  await env.DB.prepare('INSERT OR IGNORE INTO certificates (id, plot_id, sunlight, price_total, issued_at) VALUES (?, ?, ?, ?, ?)')
    .bind(body.id, body.plot_id, body.sunlight || null, body.price_total || null, body.issued_at || Date.now()).run();
  return json({ ok: true });
}

// ---------- router ----------

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    const c = cors(env);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c });

    if (path === '/api/login') return handleLogin(req, env);
    if (path === '/api/callback') return handleCallback(req, env);
    if (path === '/api/logout') {
      return new Response(null, { status: 302, headers: { location: env.SITE_URL, 'set-cookie': sessionCookie('', 0) } });
    }

    if (path === '/api/me') {
      const user = await currentUser(req, env);
      return json({ user: user ? { id: user.id, login: user.login, avatar_url: user.avatar_url } : null }, 200, c);
    }

    if (path === '/api/plots' && req.method === 'GET') return handleListPlots(env);
    if (path === '/api/plots' && req.method === 'POST') {
      const user = await currentUser(req, env);
      if (!user) return unauthorized();
      const res = await handleCreatePlot(req, env, user);
      return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', ...c } });
    }

    const delMatch = path.match(/^\/api\/plots\/([^/]+)$/);
    if (delMatch && req.method === 'DELETE') {
      const user = await currentUser(req, env);
      if (!user) return unauthorized();
      const res = await handleDeletePlot(req, env, user, decodeURIComponent(delMatch[1]));
      return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', ...c } });
    }

    if (path === '/api/certificates' && req.method === 'GET') {
      const user = await currentUser(req, env);
      if (!user) return unauthorized();
      return handleListCertificates(req, env, user);
    }
    if (path === '/api/certificates' && req.method === 'POST') {
      const user = await currentUser(req, env);
      if (!user) return unauthorized();
      return handleCreateCertificate(req, env, user);
    }

    return json({ error: 'not found' }, 404, c);
  }
};
