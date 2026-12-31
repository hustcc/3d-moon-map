-- Moon Estate cloud schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  github_id INTEGER NOT NULL UNIQUE,
  login TEXT NOT NULL,
  avatar_url TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plots (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  gate TEXT,
  center_lat REAL,
  center_lng REAL,
  min_lat REAL,
  max_lat REAL,
  min_lng REAL,
  max_lng REAL,
  polygon TEXT NOT NULL,
  area_km2 REAL,
  color TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plot_cells (
  plot_id TEXT NOT NULL,
  cell_id TEXT NOT NULL,
  PRIMARY KEY (plot_id, cell_id)
);

CREATE TABLE IF NOT EXISTS certificates (
  id TEXT PRIMARY KEY,
  plot_id TEXT NOT NULL,
  sunlight REAL,
  price_total REAL,
  issued_at INTEGER NOT NULL
);
