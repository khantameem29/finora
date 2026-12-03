// Finora REST API. Every response is { success, data } (errors: { success: false, message }),
// matching what the original front end expects.
const express = require('express');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./security');
const I = require('./insights');

const FREQUENCIES = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'YEARLY'];
const ASSET_CATEGORIES = ['Cash & Bank', 'Investments', 'Real Estate', 'Vehicle', 'Retirement', 'Crypto', 'Other'];
const LIABILITY_CATEGORIES = ['Credit Card', 'Student Loan', 'Home Loan', 'Car Loan', 'Personal Loan', 'Other'];

module.exports = function createApi({ db, secret }) {
  const r = express.Router();
  const ACCESS_TTL = 60 * 60 * 24; // 1 day
  const REFRESH_TTL = 60 * 60 * 24 * 30; // 30 days

  // ---------- helpers ----------
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
  const fail = (res, status, message) => res.status(status).json({ success: false, message });
  const wrap = (fn) => (req, res, next) => {
    try {
      fn(req, res, next);
    } catch (e) {
      next(e);
    }
  };
  const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;
  const isDate = (v) => typeof v === 'string' && !Number.isNaN(new Date(v).getTime());
  const pubUser = (u) => u && { id: u.id, email: u.email, display_name: u.display_name, role: u.role, daily_spend_limit: u.daily_spend_limit, created_at: u.created_at };
  const catLite = (id) => {
    const c = db.categories.byId(id);
    return c ? { id: c.id, name: c.name, icon: c.icon, type: c.type } : null;
  };
  const withCategory = (x) => ({ ...x, category: catLite(x.category_id) });
  const mine = (coll, uid) => db[coll].find((x) => x.user_id === uid);
  const ownedOr404 = (coll, req, res, label) => {
    const x = db[coll].byId(req.params.id);
    if (!x || x.user_id !== req.user.id) return fail(res, 404, `${label} not found`), null;
    return x;
  };
  const categoryFor = (id, type) => {
    const c = db.categories.byId(id);
    if (!c) return null;
    return c.type === 'BOTH' || !type || c.type === type ? c : null;
  };

  // ---------- auth ----------
  const tokens = (u) => ({
    access_token: signToken({ sub: u.id, kind: 'access' }, secret, ACCESS_TTL),
    refresh_token: signToken({ sub: u.id, kind: 'refresh' }, secret, REFRESH_TTL),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL,
  });
  const auth = (req, res, next) => {
    const h = req.headers.authorization || '';
    const body = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : null, secret);
    const u = body && body.kind === 'access' && db.users.byId(body.sub);
    if (!u || u.is_active === false) return fail(res, 401, 'Not authenticated');
    req.user = u;
    next();
  };
  const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : fail(res, 403, 'Admin access required'));

  r.post('/auth/register', wrap((req, res) => {
    const { email, password, display_name } = req.body || {};
    const em = String(email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(em)) return fail(res, 400, 'Please enter a valid email');
    if (!password || String(password).length < 6) return fail(res, 400, 'Password must be at least 6 characters');
    if (!display_name || String(display_name).trim().length < 2) return fail(res, 400, 'Name must be at least 2 characters');
    if (db.users.findOne((u) => u.email === em)) return fail(res, 409, 'An account with this email already exists');
    const u = db.users.insert({ email: em, password: hashPassword(password), display_name: String(display_name).trim(), role: 'user', daily_spend_limit: 50, is_active: true, badges: {} });
    send(res, { ...tokens(u), user: pubUser(u) }, 201);
  }));

  r.post('/auth/login', wrap((req, res) => {
    const { email, password } = req.body || {};
    const u = db.users.findOne((x) => x.email === String(email || '').trim().toLowerCase());
    if (!u || !verifyPassword(password, u.password)) return fail(res, 401, 'Invalid email or password');
    if (u.is_active === false) return fail(res, 403, 'This account has been disabled');
    db.users.update(u, { last_login_at: new Date().toISOString() });
    send(res, { ...tokens(u), user: pubUser(u) });
  }));

  r.post('/auth/refresh', wrap((req, res) => {
    const body = verifyToken(req.body?.refresh_token, secret);
    const u = body && body.kind === 'refresh' && db.users.byId(body.sub);
    if (!u || u.is_active === false) return fail(res, 401, 'Invalid refresh token');
    send(res, tokens(u));
  }));

  r.get('/auth/me', auth, (req, res) => send(res, pubUser(req.user)));

  // ---------- categories ----------
  r.get('/categories', auth, (req, res) => {
    send(res, db.categories.find((c) => !c.user_id || c.user_id === req.user.id).map((c) => ({ id: c.id, name: c.name, icon: c.icon, type: c.type })));
  });

  // ---------- transactions ----------
  const txnInput = (b, existing = {}) => {
    const type = b.type ?? existing.type;
    if (!['INCOME', 'EXPENSE'].includes(type)) return { error: 'Type must be INCOME or EXPENSE' };
    const amount = b.amount ?? existing.amount;
    if (!positive(amount)) return { error: 'Amount must be positive' };
    const cid = b.category_id ?? existing.category_id;
    if (!categoryFor(cid, type)) return { error: 'Please choose a valid category for this type' };
    const date = b.date ?? existing.date;
    if (!isDate(date)) return { error: 'Please enter a valid date' };
    return { value: { type, amount: I.money(amount), category_id: cid, date: new Date(date).toISOString().slice(0, 10), description: String(b.description ?? existing.description ?? '').slice(0, 200) } };
  };

  r.get('/transactions', auth, (req, res) => {
    const q = req.query;
    let list = mine('transactions', req.user.id);
    if (q.type) list = list.filter((t) => t.type === String(q.type).toUpperCase());
    if (q.category_id) list = list.filter((t) => t.category_id === q.category_id);
    if (q.month) list = list.filter((t) => t.date.startsWith(q.month));
    if (q.search) {
      const s = String(q.search).toLowerCase();
      list = list.filter((t) => t.description.toLowerCase().includes(s) || (catLite(t.category_id)?.name || '').toLowerCase().includes(s));
    }
    list.sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? 1 : -1) : a.date < b.date ? 1 : -1));
    const limit = Math.min(1000, Math.max(1, parseInt(q.limit, 10) || 20));
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const total = list.length;
    send(res, { data: list.slice((page - 1) * limit, page * limit).map(withCategory), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
  });

  r.post('/transactions', auth, wrap((req, res) => {
    const { value, error } = txnInput(req.body || {});
    if (error) return fail(res, 400, error);
    send(res, withCategory(db.transactions.insert({ user_id: req.user.id, ...value, source: 'manual' })), 201);
  }));

  r.post('/transactions/bulk', auth, wrap((req, res) => {
    const rows = Array.isArray(req.body?.transactions) ? req.body.transactions.slice(0, 5000) : [];
    let imported = 0;
    const errors = [];
    rows.forEach((row, i) => {
      const cat = db.categories.byId(row.category_id);
      const type = row.type || (cat && cat.type !== 'BOTH' ? cat.type : 'EXPENSE');
      const { value, error } = txnInput({ ...row, type });
      if (error) return errors.push({ row: i + 1, error });
      db.transactions.insert({ user_id: req.user.id, ...value, source: 'import' });
      imported++;
    });
    send(res, { imported, skipped: rows.length - imported, errors: errors.slice(0, 50) }, 201);
  }));

  r.put('/transactions/:id', auth, wrap((req, res) => {
    const t = ownedOr404('transactions', req, res, 'Transaction');
    if (!t) return;
    const { value, error } = txnInput(req.body || {}, t);
    if (error) return fail(res, 400, error);
    send(res, withCategory(db.transactions.update(t, value)));
  }));

  r.delete('/transactions/:id', auth, wrap((req, res) => {
    const t = ownedOr404('transactions', req, res, 'Transaction');
    if (!t) return;
    db.transactions.remove((x) => x.id === t.id);
    send(res, { id: t.id });
  }));

  // ---------- budgets ----------
  r.get('/budgets', auth, (req, res) => {
    const month = req.query.month || I.monthKey(new Date());
    const txns = mine('transactions', req.user.id);
    send(res, mine('budgets', req.user.id).filter((b) => b.month === month).map((b) => {
      const spent = I.sum(txns.filter((t) => t.type === 'EXPENSE' && t.category_id === b.category_id && t.date.startsWith(month)));
      return { ...withCategory(b), spent, remaining: I.money(b.amount - spent) };
    }));
  });

  r.post('/budgets', auth, wrap((req, res) => {
    const { category_id, amount, month } = req.body || {};
    if (!categoryFor(category_id, 'EXPENSE')) return fail(res, 400, 'Please choose an expense category');
    if (!positive(amount)) return fail(res, 400, 'Amount must be positive');
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) return fail(res, 400, 'Month must look like 2026-12');
    const existing = db.budgets.findOne((b) => b.user_id === req.user.id && b.category_id === category_id && b.month === month);
    const b = existing ? db.budgets.update(existing, { amount: I.money(amount) }) : db.budgets.insert({ user_id: req.user.id, category_id, amount: I.money(amount), month });
    send(res, withCategory(b), existing ? 200 : 201);
  }));

  r.delete('/budgets/:id', auth, wrap((req, res) => {
    const b = ownedOr404('budgets', req, res, 'Budget');
    if (!b) return;
    db.budgets.remove((x) => x.id === b.id);
    send(res, { id: b.id });
  }));

  // ---------- goals ----------
  const goalView = (g) => {
    const done = g.current_amount >= g.target_amount;
    return { ...g, progress: Math.min(100, Math.round((g.current_amount / g.target_amount) * 100)), is_completed: done, status: done ? 'COMPLETED' : 'ACTIVE' };
  };

  r.get('/goals', auth, (req, res) => send(res, mine('goals', req.user.id).map(goalView)));

  r.post('/goals', auth, wrap((req, res) => {
    const { name, target_amount, current_amount = 0, deadline } = req.body || {};
    if (!name || !String(name).trim()) return fail(res, 400, 'Goal name is required');
    if (!positive(target_amount)) return fail(res, 400, 'Target must be positive');
    if (deadline && !isDate(deadline)) return fail(res, 400, 'Invalid deadline');
    const g = db.goals.insert({ user_id: req.user.id, name: String(name).trim(), target_amount: I.money(target_amount), current_amount: I.money(Math.max(0, Number(current_amount) || 0)), deadline: deadline || null });
    send(res, goalView(g), 201);
  }));

  r.post('/goals/:id/contribute', auth, wrap((req, res) => {
    const g = ownedOr404('goals', req, res, 'Goal');
    if (!g) return;
    if (!positive(req.body?.amount)) return fail(res, 400, 'Amount must be positive');
    send(res, goalView(db.goals.update(g, { current_amount: I.money(g.current_amount + Number(req.body.amount)) })));
  }));

  r.put('/goals/:id', auth, wrap((req, res) => {
    const g = ownedOr404('goals', req, res, 'Goal');
    if (!g) return;
    const b = req.body || {};
    const patch = {};
    if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim();
    if (positive(b.target_amount)) patch.target_amount = I.money(b.target_amount);
    if (b.deadline === null || isDate(b.deadline)) patch.deadline = b.deadline;
    send(res, goalView(db.goals.update(g, patch)));
  }));

  r.delete('/goals/:id', auth, wrap((req, res) => {
    const g = ownedOr404('goals', req, res, 'Goal');
    if (!g) return;
    db.goals.remove((x) => x.id === g.id);
    send(res, { id: g.id });
  }));

  // ---------- habits & analytics ----------
  const ctx = (u) => ({
    txns: mine('transactions', u.id),
    budgets: mine('budgets', u.id),
    goals: mine('goals', u.id),
    recurring: mine('recurring', u.id),
    netWorth: mine('net_worth', u.id),
  });
  const cats = () => db.categories.all();

  r.get('/habits/health-score', auth, (req, res) => {
    const c = ctx(req.user);
    send(res, I.healthScore(c.txns, c.budgets, req.user.daily_spend_limit));
  });
  r.get('/habits/personality', auth, (req, res) => send(res, I.personality(ctx(req.user).txns)));
  r.get('/habits/streaks', auth, (req, res) => send(res, I.streaks(ctx(req.user).txns, req.user.daily_spend_limit)));
  r.get('/habits/tips', auth, (req, res) => {
    const c = ctx(req.user);
    send(res, I.tips(c.txns, cats(), c.budgets, c.goals, req.user.daily_spend_limit));
  });
  r.put('/habits/daily-limit', auth, wrap((req, res) => {
    const v = req.body?.daily_spend_limit;
    if (!Number.isFinite(Number(v)) || Number(v) < 0) return fail(res, 400, 'Daily limit must be zero or more');
    send(res, pubUser(db.users.update(req.user, { daily_spend_limit: I.money(v) })));
  }));

  r.get('/analytics/cashflow', auth, (req, res) => send(res, I.cashflow(ctx(req.user).txns, parseInt(req.query.months, 10) || 12)));
  r.get('/analytics/category-breakdown', auth, (req, res) =>
    send(res, I.categoryBreakdown(ctx(req.user).txns, cats(), req.query.month || I.monthKey(new Date()))));
  r.get('/analytics/trends', auth, (req, res) => send(res, I.trends(ctx(req.user).txns, cats())));
  r.get('/analytics/heatmap', auth, (req, res) => send(res, I.heatmap(ctx(req.user).txns)));

  // badges: the earned date is remembered the first time a badge is unlocked
  r.get('/badges', auth, (req, res) => {
    const c = ctx(req.user);
    const earned = { ...(req.user.badges || {}) };
    let changed = false;
    const list = I.BADGES.map(({ check, ...b }) => {
      const has = check(c);
      if (has && !earned[b.id]) (earned[b.id] = new Date().toISOString()), (changed = true);
      return { ...b, earned: has, earned_at: has ? earned[b.id] : null };
    });
    if (changed) db.users.update(req.user, { badges: earned });
    send(res, list);
  });

  // ---------- recurring ----------
  r.get('/recurring', auth, (req, res) => send(res, mine('recurring', req.user.id).map(withCategory)));

  const recurringInput = (b, existing = {}) => {
    const out = {};
    const type = b.type ?? existing.type;
    if (!['INCOME', 'EXPENSE'].includes(type)) return { error: 'Type must be INCOME or EXPENSE' };
    out.type = type;
    if ('description' in b || !existing.id) out.description = String(b.description || '').trim();
    if (!out.description && !existing.description) return { error: 'Description is required' };
    if ('amount' in b || !existing.id) {
      if (!positive(b.amount)) return { error: 'Amount must be positive' };
      out.amount = I.money(b.amount);
    }
    if ('category_id' in b || !existing.id) {
      if (!categoryFor(b.category_id, type)) return { error: 'Please choose a valid category' };
      out.category_id = b.category_id;
    }
    if ('frequency' in b || !existing.id) {
      if (!FREQUENCIES.includes(b.frequency)) return { error: 'Invalid frequency' };
      out.frequency = b.frequency;
    }
    if ('next_run_date' in b || !existing.id) {
      if (!isDate(b.next_run_date)) return { error: 'Invalid next run date' };
      out.next_run_date = new Date(b.next_run_date).toISOString();
    }
    if (typeof b.is_active === 'boolean') out.is_active = b.is_active;
    return { value: out };
  };

  r.post('/recurring', auth, wrap((req, res) => {
    const { value, error } = recurringInput(req.body || {});
    if (error) return fail(res, 400, error);
    const rec = db.recurring.insert({ user_id: req.user.id, is_active: true, ...value });
    runRecurring(db);
    send(res, withCategory(rec), 201);
  }));

  r.put('/recurring/:id', auth, wrap((req, res) => {
    const rec = ownedOr404('recurring', req, res, 'Recurring transaction');
    if (!rec) return;
    const { value, error } = recurringInput(req.body || {}, rec);
    if (error) return fail(res, 400, error);
    send(res, withCategory(db.recurring.update(rec, value)));
  }));

  r.delete('/recurring/:id', auth, wrap((req, res) => {
    const rec = ownedOr404('recurring', req, res, 'Recurring transaction');
    if (!rec) return;
    db.recurring.remove((x) => x.id === rec.id);
    send(res, { id: rec.id });
  }));

  // ---------- net worth ----------
  const netWorthInput = (b) => {
    if (!['ASSET', 'LIABILITY'].includes(b.type)) return { error: 'Type must be ASSET or LIABILITY' };
    if (!b.name || !String(b.name).trim()) return { error: 'Name is required' };
    const allowed = b.type === 'ASSET' ? ASSET_CATEGORIES : LIABILITY_CATEGORIES;
    if (!allowed.includes(b.category)) return { error: 'Invalid category' };
    if (!positive(b.value)) return { error: 'Value must be positive' };
    return { value: { type: b.type, name: String(b.name).trim(), category: b.category, value: I.money(b.value) } };
  };

  r.get('/net-worth', auth, (req, res) => {
    const items = mine('net_worth', req.user.id).sort((a, b) => b.value - a.value);
    const totalAssets = I.money(items.filter((i) => i.type === 'ASSET').reduce((n, i) => n + i.value, 0));
    const totalLiabilities = I.money(items.filter((i) => i.type === 'LIABILITY').reduce((n, i) => n + i.value, 0));
    send(res, { items, totalAssets, totalLiabilities, netWorth: I.money(totalAssets - totalLiabilities) });
  });

  r.post('/net-worth', auth, wrap((req, res) => {
    const { value, error } = netWorthInput(req.body || {});
    if (error) return fail(res, 400, error);
    send(res, db.net_worth.insert({ user_id: req.user.id, ...value }), 201);
  }));

  r.put('/net-worth/:id', auth, wrap((req, res) => {
    const item = ownedOr404('net_worth', req, res, 'Item');
    if (!item) return;
    const { value, error } = netWorthInput({ ...item, ...(req.body || {}) });
    if (error) return fail(res, 400, error);
    send(res, db.net_worth.update(item, value));
  }));

  r.delete('/net-worth/:id', auth, wrap((req, res) => {
    const item = ownedOr404('net_worth', req, res, 'Item');
    if (!item) return;
    db.net_worth.remove((x) => x.id === item.id);
    send(res, { id: item.id });
  }));

  // ---------- admin ----------
  r.get('/admin/stats', auth, adminOnly, (_req, res) => {
    const users = db.users.find((u) => u.role !== 'admin');
    const txns = db.transactions.all();
    const since = Date.now() - 30 * 864e5;
    const has = (coll) => new Set(db[coll].all().map((x) => x.user_id));
    const withTxn = has('transactions');
    const withBudget = has('budgets');
    const withGoal = has('goals');
    const counts = new Map();
    for (const t of txns) counts.set(t.category_id, (counts.get(t.category_id) || 0) + 1);
    send(res, {
      totalUsers: users.length,
      totalTransactions: txns.length,
      activeUsers: new Set(txns.filter((t) => new Date(t.created_at).getTime() >= since).map((t) => t.user_id)).size,
      totalRevenue: I.sum(txns.filter((t) => t.type === 'INCOME')),
      userFunnel: [
        { stage: 'Signed up', count: users.length },
        { stage: 'Added a transaction', count: users.filter((u) => withTxn.has(u.id)).length },
        { stage: 'Created a budget', count: users.filter((u) => withBudget.has(u.id)).length },
        { stage: 'Set a savings goal', count: users.filter((u) => withGoal.has(u.id)).length },
      ],
      popularCategories: [...counts.entries()]
        .map(([id, count]) => ({ category: `${catLite(id)?.icon || ''} ${catLite(id)?.name || 'Other'}`.trim(), count }))
        .sort((a, b) => b.count - a.count),
    });
  });

  r.get('/health', (_req, res) => send(res, { status: 'ok', app: 'finora' }));
  r.use((req, res) => fail(res, 404, `Route not found: ${req.method} ${req.originalUrl}`));
  // eslint-disable-next-line no-unused-vars
  r.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return fail(res, 400, 'Invalid JSON');
    console.error(err);
    fail(res, 500, 'Server error');
  });

  return r;
};

// Recurring engine: turns every due recurring item into a real transaction and moves
// its next run date forward. Runs at start-up, after changes, and every hour.
function runRecurring(db) {
  const now = new Date();
  let created = 0;
  for (const rec of db.recurring.all()) {
    if (!rec.is_active) continue;
    let next = new Date(rec.next_run_date);
    let guard = 0;
    while (next <= now && guard++ < 400) {
      db.transactions.insert({ user_id: rec.user_id, type: rec.type, amount: rec.amount, category_id: rec.category_id, date: next.toISOString().slice(0, 10), description: rec.description, source: 'recurring', recurring_id: rec.id });
      created++;
      next = advance(next, rec.frequency);
    }
    if (guard) db.recurring.update(rec, { next_run_date: next.toISOString(), last_run_at: now.toISOString() });
  }
  return created;
}

function advance(d, frequency) {
  const n = new Date(d);
  if (frequency === 'DAILY') n.setUTCDate(n.getUTCDate() + 1);
  else if (frequency === 'WEEKLY') n.setUTCDate(n.getUTCDate() + 7);
  else if (frequency === 'BIWEEKLY') n.setUTCDate(n.getUTCDate() + 14);
  else if (frequency === 'YEARLY') n.setUTCFullYear(n.getUTCFullYear() + 1);
  else n.setUTCMonth(n.getUTCMonth() + 1);
  return n;
}

module.exports.runRecurring = runRecurring;
module.exports.advance = advance;
