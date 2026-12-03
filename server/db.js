// Tiny JSON-file database (records use UUID ids and snake_case timestamps).
// No database server needed: data is kept in memory and written atomically to data/db.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const newId = () => crypto.randomUUID();

function createDb(file, collections) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let data = {};
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      const bad = `${file}.corrupt-${Date.now()}`;
      fs.renameSync(file, bad);
      console.warn(`! Could not read ${file}; moved it to ${bad} and started fresh.`);
      data = {};
    }
  }
  for (const c of collections) if (!Array.isArray(data[c])) data[c] = [];

  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  };
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
  };
  const shutdown = () => {
    if (timer) flush();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => timer && flush());

  const collection = (name) => ({
    all: () => data[name],
    find: (fn) => data[name].filter(fn),
    findOne: (fn) => data[name].find(fn),
    byId: (id) => (id == null ? undefined : data[name].find((d) => d.id === String(id))),
    insert(doc) {
      const now = new Date().toISOString();
      const d = { id: newId(), ...doc, created_at: doc.created_at || now, updated_at: now };
      data[name].push(d);
      save();
      return d;
    },
    update(doc, patch = {}) {
      Object.assign(doc, patch, { updated_at: new Date().toISOString() });
      save();
      return doc;
    },
    remove(fn) {
      const before = data[name].length;
      data[name] = data[name].filter((d) => !fn(d));
      save();
      return before - data[name].length;
    },
    count: (fn) => (fn ? data[name].filter(fn).length : data[name].length),
  });

  const db = { save, flush, newId };
  for (const c of collections) db[c] = collection(c);
  return db;
}

module.exports = { createDb, newId };
