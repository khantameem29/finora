// Service worker that runs the real Finora backend (server/*.js) inside the
// browser, so the hosted demo needs no server at all.
const fs = require('fs');
const express = require('express');
const { createDb } = require('../server/db');
const { loadSecret } = require('./shims/security');
const createApi = require('../server/api');
const { runRecurring } = require('../server/api');
const seed = require('../server/seed');

const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, ''); // e.g. "/finora"
const COLLECTIONS = ['users', 'categories', 'transactions', 'budgets', 'goals', 'recurring', 'net_worth'];
let app = null;

async function boot() {
  await fs.__load('finora-demo');
  const db = createDb('/data/db.json', COLLECTIONS);
  if (db.users.count() === 0) {
    seed(db);
    db.flush();
  }
  runRecurring(db);
  app = { router: createApi({ db, secret: loadSecret('/data') }), db };
}
let ready = boot();

async function reset() {
  await ready;
  app.db.flush();
  await fs.__wipe();
  ready = boot();
  await ready;
  await fs.__persist();
}

async function handleApi(request, url) {
  await ready;
  const req = {
    method: request.method,
    path: url.pathname.slice(BASE.length + 4) || '/',
    originalUrl: url.pathname.slice(BASE.length) + url.search,
    query: Object.fromEntries(url.searchParams),
    headers: Object.fromEntries([...request.headers].map(([k, v]) => [k.toLowerCase(), v])),
    params: {},
    body: {},
  };
  try {
    const text = await request.text();
    req.body = text ? JSON.parse(text) : {};
  } catch {
    return new Response(JSON.stringify({ success: false, message: 'Invalid JSON' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  const res = express.createResponse(BASE);
  const response = await app.router.handle(req, res);
  fs.__persist();
  return response;
}

async function serveShell(request) {
  const url = `${BASE}/index.html`;
  const cache = await caches.open('finora-shell');
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (res.ok) cache.put(url, res.clone());
    return res;
  } catch {
    return (await cache.match(url)) || fetch(request);
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE + '/')) return;
  const p = url.pathname;
  if (p.startsWith(BASE + '/api/')) return e.respondWith(handleApi(e.request, url));
  if (e.request.mode === 'navigate' && !/\.[a-z0-9]+$/i.test(p)) return e.respondWith(serveShell(e.request));
});

self.addEventListener('message', (e) => {
  const m = e.data || {};
  e.waitUntil(
    (async () => {
      if (m.type === 'claim') return self.clients.claim();
      if (m.type === 'reset') {
        await reset();
        if (e.source) e.source.postMessage({ type: 'reset:done' });
      }
    })()
  );
});
