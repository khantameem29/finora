// Finora server entry point: serves the React front end and the REST API under /api
// on one port, with a local JSON database and an hourly recurring-transaction job.
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { createDb } = require('./db');
const { loadSecret } = require('./security');
const createApi = require('./api');
const { runRecurring } = require('./api');
const seed = require('./seed');
const { openBrowser, listenWithFallback } = require('./launch');

const ROOT = path.resolve(__dirname, '..'); // same for server/ and the bundled dist/
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 4000;

const db = createDb(path.join(DATA_DIR, 'db.json'), ['users', 'categories', 'transactions', 'budgets', 'goals', 'recurring', 'net_worth']);
if (process.argv.includes('--reset') || db.users.count() === 0) {
  seed(db);
  db.flush();
  console.log('  Demo data loaded.');
}

const created = runRecurring(db);
if (created) console.log(`  Recurring engine added ${created} due transaction(s).`);
setInterval(() => runRecurring(db), 60 * 60 * 1000).unref();

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  // allow the front end to be hosted elsewhere (e.g. Netlify) and still call this API
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '5mb' }));
app.use('/api', createApi({ db, secret: loadSecret(DATA_DIR) }));
app.use(express.static(PUBLIC_DIR, { index: false, maxAge: '1h' }));
// single-page app: every other route returns index.html and React Router takes over
app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) {
  console.error(`Front end not found in ${PUBLIC_DIR}`);
  process.exit(1);
}

listenWithFallback(http.createServer(app), PORT, (port) => {
  const url = `http://localhost:${port}`;
  console.log(`
  ┌──────────────────────────────────────────────┐
  │  Finora is running:  ${url.padEnd(24)}│
  ├──────────────────────────────────────────────┤
  │  Demo logins                                 │
  │   user   tameem@finora.dev  / demo123        │
  │   admin  admin@finora.dev   / admin123       │
  │                                              │
  │  Press Ctrl+C to stop.                       │
  └──────────────────────────────────────────────┘`);
  if (!process.env.NO_OPEN && !process.argv.includes('--no-open')) openBrowser(url);
});
