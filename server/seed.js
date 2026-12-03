// Demo data: six months of realistic history so every chart, streak and badge
// has something to show. `npm run reset` wipes everything and reloads this.
const { hashPassword } = require('./security');

const CATEGORIES = [
  ['Salary', '💼', 'INCOME'], ['Freelance', '💻', 'INCOME'], ['Investments', '📈', 'INCOME'], ['Gifts', '🎁', 'BOTH'],
  ['Food & Dining', '🍔', 'EXPENSE'], ['Groceries', '🛒', 'EXPENSE'], ['Transport', '🚗', 'EXPENSE'], ['Rent & Housing', '🏠', 'EXPENSE'],
  ['Utilities', '💡', 'EXPENSE'], ['Shopping', '🛍️', 'EXPENSE'], ['Entertainment', '🎬', 'EXPENSE'], ['Health', '💊', 'EXPENSE'],
  ['Education', '📚', 'EXPENSE'], ['Travel', '✈️', 'EXPENSE'], ['Subscriptions', '📱', 'EXPENSE'], ['Other', '📦', 'BOTH'],
];

// small deterministic random generator so the demo looks the same every reset
function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

module.exports = function seed(db) {
  for (const c of ['users', 'categories', 'transactions', 'budgets', 'goals', 'recurring', 'net_worth']) db[c].remove(() => true);

  const cat = {};
  for (const [name, icon, type] of CATEGORIES) cat[name] = db.categories.insert({ name, icon, type, user_id: null }).id;

  const user = (email, password, display_name, role, daysAgo) =>
    db.users.insert({ email, password: hashPassword(password), display_name, role, daily_spend_limit: 60, is_active: true, badges: {}, created_at: new Date(Date.now() - daysAgo * 864e5).toISOString() });

  const demo = user('tameem@finora.dev', 'demo123', 'Tameem Khan', 'user', 190);
  user('admin@finora.dev', 'admin123', 'Finora Admin', 'admin', 200);

  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const txn = (u, type, amount, category, date, description, created_at) =>
    db.transactions.insert({ user_id: u.id, type, amount: Math.round(amount * 100) / 100, category_id: cat[category], date: iso(date), description, source: 'manual', created_at: created_at || `${iso(date)}T12:00:00.000Z` });

  // ---- six months of history for the demo user ----
  const rand = rng(42);
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1));
  const spends = [
    ['Food & Dining', 0.45, 6, 28, ['Lunch with team', 'Coffee', 'Pizza night', 'Dinner out', 'Breakfast']],
    ['Groceries', 0.25, 20, 65, ['Weekly groceries', 'Supermarket', 'Fresh produce']],
    ['Transport', 0.35, 3, 18, ['Metro card top-up', 'Cab to office', 'Fuel']],
    ['Shopping', 0.07, 25, 120, ['New headphones', 'Clothes', 'Books order']],
    ['Entertainment', 0.08, 10, 40, ['Movie tickets', 'Concert', 'Game purchase']],
    ['Health', 0.03, 15, 60, ['Pharmacy', 'Gym day pass']],
  ];
  // today and yesterday stay spend-free so the no-spend streak shows; a bill due in
  // that window is recorded as paid a few days early
  const recent = (d) => (today - d) / 864e5 < 2;
  const bill = (amount, category, d, note) => {
    const early = new Date(today.getTime() - 2 * 864e5);
    const moveIt = recent(d) && early.getUTCMonth() === d.getUTCMonth(); // never push a bill into last month
    txn(demo, 'EXPENSE', amount, category, moveIt ? early : d, note);
  };
  for (let d = new Date(start); d <= today; d = new Date(d.getTime() + 864e5)) {
    const dom = d.getUTCDate();
    if (dom === 1) {
      txn(demo, 'INCOME', 4200, 'Salary', d, 'Monthly salary');
      bill(1100, 'Rent & Housing', d, 'Apartment rent');
    }
    if (dom === 5) bill(85 + rand() * 30, 'Utilities', d, 'Electricity & internet');
    if (dom === 8) bill(15.99, 'Subscriptions', d, 'Music + video streaming');
    if (dom === 15 && rand() < 0.7) txn(demo, 'INCOME', 300 + rand() * 600, 'Freelance', d, 'Freelance API project');
    if (dom === 20) bill(49, 'Education', d, 'Online course');
    if (dom === 25 && rand() < 0.5) txn(demo, 'INCOME', 40 + rand() * 80, 'Investments', d, 'Dividend payout');
    if (recent(d)) continue;
    for (const [category, p, lo, hi, notes] of spends)
      if (rand() < p) txn(demo, 'EXPENSE', lo + rand() * (hi - lo), category, d, notes[Math.floor(rand() * notes.length)]);
  }
  const trip = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 12));
  txn(demo, 'EXPENSE', 640, 'Travel', trip, 'Weekend trip to Goa');
  txn(demo, 'INCOME', 150, 'Gifts', new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 18)), 'Birthday gift');

  // ---- budgets for this month and last ----
  const month = (offset) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
  for (const m of [month(-1), month(0)])
    for (const [category, amount] of [['Food & Dining', 220], ['Groceries', 260], ['Transport', 120], ['Shopping', 150], ['Entertainment', 80]])
      db.budgets.insert({ user_id: demo.id, category_id: cat[category], amount, month: m });

  // ---- goals ----
  const inDays = (n) => iso(new Date(Date.now() + n * 864e5));
  db.goals.insert({ user_id: demo.id, name: 'Emergency fund', target_amount: 5000, current_amount: 3150, deadline: inDays(150) });
  db.goals.insert({ user_id: demo.id, name: 'New laptop', target_amount: 1400, current_amount: 1400, deadline: inDays(-10) });
  db.goals.insert({ user_id: demo.id, name: 'Japan trip', target_amount: 3000, current_amount: 650, deadline: inDays(300) });

  // ---- recurring (next run in the future, so nothing is double-booked) ----
  const firstOfNext = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1, 9)).toISOString();
  db.recurring.insert({ user_id: demo.id, type: 'INCOME', description: 'Monthly salary', amount: 4200, category_id: cat.Salary, frequency: 'MONTHLY', next_run_date: firstOfNext, is_active: true });
  db.recurring.insert({ user_id: demo.id, type: 'EXPENSE', description: 'Apartment rent', amount: 1100, category_id: cat['Rent & Housing'], frequency: 'MONTHLY', next_run_date: firstOfNext, is_active: true });
  db.recurring.insert({ user_id: demo.id, type: 'EXPENSE', description: 'Gym membership', amount: 30, category_id: cat.Health, frequency: 'MONTHLY', next_run_date: firstOfNext, is_active: false });

  // ---- net worth ----
  for (const [type, name, category, value] of [
    ['ASSET', 'Savings account', 'Cash & Bank', 6200], ['ASSET', 'Index fund', 'Investments', 4800], ['ASSET', 'Retirement fund', 'Retirement', 2100],
    ['ASSET', 'Bike', 'Vehicle', 900], ['LIABILITY', 'Credit card', 'Credit Card', 420], ['LIABILITY', 'Education loan', 'Student Loan', 3500],
  ]) db.net_worth.insert({ user_id: demo.id, type, name, category, value });

  // ---- a few other users so the admin dashboard has numbers ----
  const r2 = rng(7);
  ['Aisha Patel', 'Rahul Nair', 'Sneha Gupta', 'Dev Malhotra', 'Zara Khan'].forEach((name, i) => {
    const u = user(`${name.split(' ')[0].toLowerCase()}@finora.dev`, 'demo123', name, 'user', 20 + i * 15);
    if (i === 4) return; // signed up but never added anything
    for (let k = 0; k < 8 + i * 3; k++) {
      const d = new Date(Date.now() - Math.floor(r2() * 40) * 864e5);
      const [category] = spends[Math.floor(r2() * spends.length)];
      txn(u, 'EXPENSE', 5 + r2() * 60, category, d, 'Expense');
    }
    txn(u, 'INCOME', 2500 + i * 300, 'Salary', new Date(Date.now() - 10 * 864e5), 'Salary');
    if (i < 3) db.budgets.insert({ user_id: u.id, category_id: cat['Food & Dining'], amount: 200, month: month(0) });
    if (i < 2) db.goals.insert({ user_id: u.id, name: 'Savings', target_amount: 2000, current_amount: 300, deadline: null });
  });
};
