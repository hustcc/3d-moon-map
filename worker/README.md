# Moon Estate API

Cloudflare Workers + D1 backend for the Moon Estate feature. Zero dependencies —
the worker uses only Web APIs (fetch, Web Crypto for the session cookie).

## What it does

- **GitHub sign-in** (`/api/login` → `/api/callback`): standard OAuth code flow,
  issues a signed HttpOnly session cookie (HS256 JWT, 30 days).
- **Plots** (`/api/plots`): `GET` lists everyone's plots (the map shows them
  all); `POST` creates one for the signed-in user with a coarse bbox overlap
  check; `DELETE /api/plots/:id` only allows removing your own.
- **Certificates** (`/api/certificates`): list per plot / create, owner-only.

The signed-out site keeps working exactly as before — plots stay in the
browser's IndexedDB. On first sign-in, local plots are imported to the cloud
automatically.

## Deploy

```bash
cd worker

# 1. create the database, paste the id into wrangler.toml
npx wrangler d1 create moon-estate

# 2. create the tables
npx wrangler d1 execute moon-estate --local=false --file=schema.sql

# 3. secrets
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put JWT_SECRET   # any long random string

# 4. deploy
npx wrangler deploy
```

## GitHub OAuth App

GitHub → Settings → Developer settings → OAuth Apps → New OAuth App:

- **Application name**: Moon Estate
- **Homepage URL**: `https://moon.hust.cc`
- **Authorization callback URL**: `https://<your-worker-domain>/api/callback`
  (the `*.workers.dev` URL from step 4, or your own domain if you add a route)

Copy the client id / secret into the secrets above.

## Frontend

The site calls the API at `window.MOON_API_BASE || '/api'`. For a split deploy
(static site on GitHub Pages, API on workers.dev), set it before the bundle
loads, e.g. in `index.html`:

```html
<script>window.MOON_API_BASE = 'https://moon-estate-api.<your-subdomain>.workers.dev/api';</script>
```

Alternatively, add a Worker route on the `moon.hust.cc` domain (Cloudflare
dashboard → Workers → Add route `moon.hust.cc/api/*`) — then the default
relative path works and no CORS is involved.
