// In-memory file system persisted to IndexedDB, so server code that uses `fs`
// (the JSON database, uploads, the JWT secret) runs unchanged in a service worker.
const files = new Map();
const dirty = new Set();
let dbPromise;
let timer;
let DB_NAME = 'demo-vfs';

const norm = (p) => '/' + String(p).replace(/\\/g, '/').split('/').filter(Boolean).join('/');
const idb = () =>
  (dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });

async function load(name) {
  if (name) DB_NAME = name;
  const db = await idb();
  const tx = db.transaction('files');
  const req = tx.objectStore('files').openCursor();
  req.onsuccess = () => {
    const c = req.result;
    if (c) { files.set(c.key, c.value); c.continue(); }
  };
  await done(tx);
}

async function persist() {
  clearTimeout(timer);
  if (!dirty.size) return;
  const keys = [...dirty];
  dirty.clear();
  const db = await idb();
  const tx = db.transaction('files', 'readwrite');
  const st = tx.objectStore('files');
  for (const k of keys) (files.has(k) ? st.put(files.get(k), k) : st.delete(k));
  await done(tx);
}
const touch = (k) => { dirty.add(k); clearTimeout(timer); timer = setTimeout(persist, 40); };

async function wipe() {
  files.clear();
  dirty.clear();
  const db = await idb();
  const tx = db.transaction('files', 'readwrite');
  tx.objectStore('files').clear();
  await done(tx);
}

const enoent = (p) => Object.assign(new Error(`ENOENT: no such file, '${p}'`), { code: 'ENOENT' });

const fs = {
  existsSync: (p) => {
    const k = norm(p);
    if (files.has(k)) return true;
    for (const key of files.keys()) if (key.startsWith(k + '/')) return true;
    return false;
  },
  mkdirSync: () => {},
  readFileSync(p, enc) {
    const k = norm(p);
    if (!files.has(k)) throw enoent(p);
    const v = files.get(k);
    if (typeof v === 'string') return enc ? v : new TextEncoder().encode(v);
    return enc ? new TextDecoder().decode(v) : v;
  },
  writeFileSync(p, data) {
    const k = norm(p);
    files.set(k, typeof data === 'string' ? data : new Uint8Array(data));
    touch(k);
  },
  renameSync(a, b) {
    const ka = norm(a);
    const kb = norm(b);
    if (!files.has(ka)) throw enoent(a);
    files.set(kb, files.get(ka));
    files.delete(ka);
    touch(ka);
    touch(kb);
  },
  statSync(p) {
    const v = fs.readFileSync(p);
    return { size: v.byteLength, isFile: () => true };
  },
  rmSync(p) {
    const k = norm(p);
    files.delete(k);
    touch(k);
  },
  rm(p, _opts, cb) {
    fs.rmSync(p);
    if (typeof cb === 'function') cb(null);
  },
  // used by the service worker
  __load: load,
  __persist: persist,
  __wipe: wipe,
  __get: (p) => files.get(norm(p)),
};

module.exports = fs;
