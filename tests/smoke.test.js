// End-to-end smoke test: starts the real server on a temporary data folder and
// exercises every endpoint the front end uses. Run with `npm test`.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert/strict');

const PORT = 4900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finora-test-'));
const entry = process.env.SERVER_ENTRY || path.join(__dirname, '..', 'server', 'index.js');

let passed = 0;
const step = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    throw e;
  }
};
const call = async (method, url, token, body) => {
  const res = await fetch(BASE + '/api' + url, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const ok = async (...args) => {
  const r = await call(...args);
  assert.ok(r.status < 400 && r.body.success, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data;
};

(async () => {
  const srv = spawn(process.execPath, [entry, '--no-open'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NO_OPEN: '1' }, stdio: 'pipe' });
  let log = '';
  srv.stdout.on('data', (d) => (log += d));
  srv.stderr.on('data', (d) => (log += d));
  const stop = () => { srv.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); };

  try {
    for (let i = 0; i < 100 && !log.includes('running'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(log.includes('running'), 'server did not start:\n' + log);
    let token, admin, cats;
    const month = new Date().toISOString().slice(0, 7);

    await step('front end is served (SPA fallback)', async () => {
      assert.match(await (await fetch(BASE + '/transactions')).text(), /Finora/);
      assert.equal((await fetch(BASE + '/assets/index-CWGgP7SZ.js')).status, 200);
    });

    await step('auth: login, refresh, register, errors', async () => {
      const l = await ok('POST', '/auth/login', null, { email: 'tameem@finora.dev', password: 'demo123' });
      assert.ok(l.access_token && l.refresh_token);
      assert.equal(l.user.display_name, 'Tameem Khan');
      token = l.access_token;
      const rf = await ok('POST', '/auth/refresh', null, { refresh_token: l.refresh_token });
      assert.ok(rf.access_token);
      assert.equal((await call('POST', '/auth/refresh', null, { refresh_token: l.access_token })).status, 401);
      assert.equal((await call('POST', '/auth/login', null, { email: 'tameem@finora.dev', password: 'x' })).status, 401);
      assert.equal((await call('GET', '/transactions')).status, 401);
      const reg = await ok('POST', '/auth/register', null, { email: 'new@finora.dev', password: 'secret1', display_name: 'New User' });
      assert.equal(reg.user.role, 'user');
      assert.equal((await call('POST', '/auth/register', null, { email: 'new@finora.dev', password: 'secret1', display_name: 'New User' })).status, 409);
      admin = (await ok('POST', '/auth/login', null, { email: 'admin@finora.dev', password: 'admin123' })).access_token;
    });

    await step('categories and transactions', async () => {
      cats = await ok('GET', '/categories', token);
      assert.ok(cats.length >= 10 && cats.every((c) => c.id && c.icon && c.type));
      const page = await ok('GET', '/transactions?page=1&limit=20', token);
      assert.equal(page.data.length, 20);
      assert.ok(page.totalPages > 3);
      assert.ok(page.data[0].category.name);
      const food = cats.find((c) => c.name === 'Food & Dining');
      const t = await ok('POST', '/transactions', token, { type: 'EXPENSE', amount: 12.5, category_id: food.id, date: new Date().toISOString().slice(0, 10), description: 'Test lunch' });
      assert.equal(t.category.name, 'Food & Dining');
      assert.equal((await call('POST', '/transactions', token, { type: 'INCOME', amount: 5, category_id: food.id, date: '2026-01-01' })).status, 400);
      assert.equal((await call('POST', '/transactions', token, { type: 'EXPENSE', amount: -5, category_id: food.id, date: '2026-01-01' })).status, 400);
      const found = await ok('GET', '/transactions?search=test%20lunch', token);
      assert.equal(found.total, 1);
      const inc = await ok('GET', '/transactions?type=INCOME&limit=100', token);
      assert.ok(inc.data.every((x) => x.type === 'INCOME'));
      await ok('DELETE', `/transactions/${t.id}`, token);
      assert.equal((await call('DELETE', `/transactions/${t.id}`, token)).status, 404);
    });

    await step('bulk CSV import', async () => {
      const g = cats.find((c) => c.name === 'Groceries');
      const res = await ok('POST', '/transactions/bulk', token, { transactions: [
        { date: '2026-11-02', description: 'Imported A', amount: 20, category_id: g.id },
        { date: 'bad', description: 'Imported B', amount: 20, category_id: g.id },
      ] });
      assert.equal(res.imported, 1);
      assert.equal(res.skipped, 1);
    });

    await step('budgets and goals', async () => {
      const b = await ok('GET', `/budgets?month=${month}`, token);
      assert.ok(b.length >= 5 && b[0].category.icon && typeof b[0].spent === 'number');
      const ent = cats.find((c) => c.name === 'Travel');
      await ok('POST', '/budgets', token, { category_id: ent.id, amount: 300, month });
      assert.equal((await ok('GET', `/budgets?month=${month}`, token)).length, b.length + 1);
      const goals = await ok('GET', '/goals', token);
      assert.ok(goals.length >= 3);
      const g = await ok('POST', '/goals', token, { name: 'Test goal', target_amount: 100, current_amount: 0 });
      const after = await ok('POST', `/goals/${g.id}/contribute`, token, { amount: 100 });
      assert.equal(after.is_completed, true);
    });

    await step('habits: health score, personality, streaks, tips, daily limit', async () => {
      const h = await ok('GET', '/habits/health-score', token);
      assert.ok(h.score >= 0 && h.score <= 100);
      assert.ok(!Number.isNaN(parseFloat(h.savings_pct)));
      const p = await ok('GET', '/habits/personality', token);
      assert.ok(['SAVER', 'BALANCED', 'SPENDER', 'IMPULSIVE', 'NEWCOMER'].includes(p.personality) && p.description);
      const s = await ok('GET', '/habits/streaks', token);
      assert.ok(Number.isInteger(s.no_spend.current) && s.no_spend.longest >= s.no_spend.current);
      assert.ok(s.saving.longest >= s.saving.current);
      const t = await ok('GET', '/habits/tips', token);
      assert.ok(t.tips.length >= 3 && typeof t.tips[0] === 'string');
      const u = await ok('PUT', '/habits/daily-limit', token, { daily_spend_limit: 75 });
      assert.equal(u.daily_spend_limit, 75);
    });

    await step('analytics: cashflow, category breakdown, trends, heatmap', async () => {
      const cf = await ok('GET', '/analytics/cashflow', token);
      assert.equal(cf.length, 12);
      assert.ok(cf.at(-1).income > 0 && 'net' in cf[0]);
      const cb = await ok('GET', `/analytics/category-breakdown?month=${month}`, token);
      assert.ok(cb.length && cb[0].icon && typeof cb[0].amount === 'number');
      assert.ok(Math.abs(cb.reduce((n, c) => n + c.percentage, 0) - 100) < 1);
      const tr = await ok('GET', '/analytics/trends', token);
      assert.ok(tr.length && tr[0].month && tr[0].category);
      const hm = await ok('GET', '/analytics/heatmap', token);
      assert.ok(hm.length && /^\d{4}-\d{2}-\d{2}$/.test(hm[0].date));
    });

    await step('badges', async () => {
      const b = await ok('GET', '/badges', token);
      assert.ok(b.length >= 8);
      const earned = b.filter((x) => x.earned);
      assert.ok(earned.length >= 5 && earned.every((x) => x.earned_at));
    });

    await step('recurring: create (due one runs immediately), pause', async () => {
      const list = await ok('GET', '/recurring', token);
      assert.equal(list.length, 3);
      const subs = cats.find((c) => c.name === 'Subscriptions');
      const before = (await ok('GET', '/transactions?search=cloud%20storage', token)).total;
      const rec = await ok('POST', '/recurring', token, { type: 'EXPENSE', description: 'Cloud storage', amount: 2.99, category_id: subs.id, frequency: 'MONTHLY', next_run_date: new Date(Date.now() - 1000).toISOString() });
      assert.equal((await ok('GET', '/transactions?search=cloud%20storage', token)).total, before + 1);
      const paused = await ok('PUT', `/recurring/${rec.id}`, token, { is_active: false });
      assert.equal(paused.is_active, false);
      assert.ok(new Date(paused.next_run_date) > new Date());
    });

    await step('net worth', async () => {
      const nw = await ok('GET', '/net-worth', token);
      assert.equal(nw.netWorth, nw.totalAssets - nw.totalLiabilities);
      const item = await ok('POST', '/net-worth', token, { type: 'ASSET', name: 'Gold', category: 'Other', value: 500 });
      await ok('PUT', `/net-worth/${item.id}`, token, { type: 'ASSET', name: 'Gold', category: 'Investments', value: 550 });
      const after = await ok('GET', '/net-worth', token);
      assert.equal(after.totalAssets, nw.totalAssets + 550);
      await ok('DELETE', `/net-worth/${item.id}`, token);
      assert.equal((await call('POST', '/net-worth', token, { type: 'ASSET', name: 'X', category: 'Credit Card', value: 1 })).status, 400);
    });

    await step('admin stats (admin only)', async () => {
      assert.equal((await call('GET', '/admin/stats', token)).status, 403);
      const s = await ok('GET', '/admin/stats', admin);
      assert.ok(s.totalUsers >= 6 && s.totalTransactions > 100 && s.userFunnel.length === 4 && s.popularCategories[0].count > 0);
    });

    await step('users cannot touch each other\'s data', async () => {
      const other = (await ok('POST', '/auth/login', null, { email: 'aisha@finora.dev', password: 'demo123' })).access_token;
      const mineTxn = (await ok('GET', '/transactions?limit=1', token)).data[0];
      assert.equal((await call('DELETE', `/transactions/${mineTxn.id}`, other)).status, 404);
      const theirs = await ok('GET', '/transactions?limit=1000', other);
      assert.ok(theirs.data.every((t) => t.user_id !== mineTxn.user_id));
    });

    console.log(`\n  All ${passed} checks passed.`);
    stop();
  } catch (e) {
    console.error('\n--- server log ---\n' + log);
    stop();
    process.exit(1);
  }
})();
