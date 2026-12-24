// Estate storage: IndexedDB with three objectStores matching the design doc
// (plots / plot_cells / certificates). Public interface: add / remove /
// getById / queryByBBox — swap for a relational backend without UI changes.

const DB_NAME = 'moon-estate';
const DB_VERSION = 1;

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const plots = db.createObjectStore('plots', { keyPath: 'id' });
        plots.createIndex('bbox', ['minLat', 'maxLat', 'minLng', 'maxLng']);
        const cells = db.createObjectStore('plot_cells', { keyPath: ['plot_id', 'cell_id'] });
        cells.createIndex('cell', 'cell_id');
        db.createObjectStore('certificates', { keyPath: 'id' })
          .createIndex('plot', 'plot_id');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => resolve(out.result !== undefined ? out.result : out);
    t.onerror = () => reject(t.error);
  }));
}

export function add(plot, cellIds) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(['plots', 'plot_cells'], 'readwrite');
    t.objectStore('plots').put(plot);
    const cells = t.objectStore('plot_cells');
    cellIds.forEach((cell_id) => cells.put({ plot_id: plot.id, cell_id: cell_id }));
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  }));
}

export function remove(id) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(['plots', 'plot_cells'], 'readwrite');
    t.objectStore('plots').delete(id);
    t.objectStore('plot_cells').delete(IDBKeyRange.bound([id, ''], [id, '\uffff']));
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  }));
}

export function getById(id) {
  return tx('plots', 'readonly', (s) => s.get(id));
}

/** bbox = { minLat, maxLat, minLng, maxLng }; plots overlapping the bbox. */
export function queryByBBox(bbox) {
  return open().then((db) => new Promise((resolve, reject) => {
    const out = [];
    const t = db.transaction('plots', 'readonly');
    // bbox overlap test: NOT (maxLat < bbox.minLat OR minLat > bbox.maxLat OR ...)
    const req = t.objectStore('plots').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        const p = cursor.value;
        if (p.maxLat >= bbox.minLat && p.minLat <= bbox.maxLat &&
          p.maxLng >= bbox.minLng && p.minLng <= bbox.maxLng) out.push(p);
        cursor.continue();
      } else resolve(out);
    };
    t.onerror = () => reject(t.error);
  }));
}

export function getAll() {
  return tx('plots', 'readonly', (s) => s.getAll());
}

/** Plot ids owning any of the given S2 cell ids (overlap candidates). */
export function getCellPlots(cellIds) {
  return open().then((db) => new Promise((resolve, reject) => {
    const ids = new Set();
    const t = db.transaction('plot_cells', 'readonly');
    const req = t.objectStore('plot_cells').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        if (cellIds.includes(cursor.value.cell_id)) ids.add(cursor.value.plot_id);
        cursor.continue();
      } else resolve([...ids]);
    };
    t.onerror = () => reject(t.error);
  }));
}

export function addCertificate(cert) {
  return tx('certificates', 'readwrite', (s) => s.put(cert));
}

export function getCertificates(plotId) {
  return open().then((db) => new Promise((resolve, reject) => {
    const out = [];
    const t = db.transaction('certificates', 'readonly');
    const req = t.objectStore('certificates').index('plot').openCursor(IDBKeyRange.only(plotId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { out.push(cursor.value); cursor.continue(); } else resolve(out);
    };
    t.onerror = () => reject(t.error);
  }));
}
