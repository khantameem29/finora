// Finora's "intelligence" layer: pure functions that turn a user's transactions,
// budgets and goals into scores, streaks, a spending personality, tips and badges.
// No external AI service, so it works offline and every number can be explained.

const money = (n) => Math.round(Number(n || 0) * 100) / 100;
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const monthKey = (d) => new Date(d).toISOString().slice(0, 7);
const sum = (list) => money(list.reduce((n, t) => n + Number(t.amount), 0));

function lastMonths(count, from = new Date()) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

// ---------- analytics ----------
function cashflow(txns, months = 12) {
  return lastMonths(months).map((month) => {
    const inMonth = txns.filter((t) => monthKey(t.date) === month);
    const income = sum(inMonth.filter((t) => t.type === 'INCOME'));
    const expense = sum(inMonth.filter((t) => t.type === 'EXPENSE'));
    return { month, income, expense, net: money(income - expense) };
  });
}

function categoryBreakdown(txns, categories, month) {
  const exp = txns.filter((t) => t.type === 'EXPENSE' && monthKey(t.date) === month);
  const total = sum(exp);
  const by = new Map();
  for (const t of exp) by.set(t.category_id, (by.get(t.category_id) || 0) + Number(t.amount));
  return [...by.entries()]
    .map(([id, amount]) => {
      const c = categories.find((x) => x.id === id) || { name: 'Other', icon: '📦' };
      return { category_id: id, name: c.name, icon: c.icon, amount: money(amount), percentage: total ? Math.round((amount / total) * 1000) / 10 : 0 };
    })
    .sort((a, b) => b.amount - a.amount);
}

function trends(txns, categories, months = 6) {
  const out = [];
  for (const month of lastMonths(months))
    for (const row of categoryBreakdown(txns, categories, month)) out.push({ month, category: row.name, amount: row.amount });
  return out;
}

function heatmap(txns, year = new Date().getUTCFullYear()) {
  const by = new Map();
  for (const t of txns)
    if (t.type === 'EXPENSE' && new Date(t.date).getUTCFullYear() === year) by.set(dayKey(t.date), (by.get(dayKey(t.date)) || 0) + Number(t.amount));
  return [...by.entries()].sort().map(([date, amount]) => ({ date, amount: money(amount) }));
}

// ---------- habits ----------
function savingsRate(txns, days = 30) {
  const since = Date.now() - days * 864e5;
  const recent = txns.filter((t) => new Date(t.date).getTime() >= since);
  const income = sum(recent.filter((t) => t.type === 'INCOME'));
  const expense = sum(recent.filter((t) => t.type === 'EXPENSE'));
  return { income, expense, rate: income > 0 ? (income - expense) / income : 0 };
}

function budgetAdherence(txns, budgets, month = monthKey(new Date())) {
  const active = budgets.filter((b) => b.month === month);
  if (!active.length) return null;
  const within = active.filter((b) => {
    const spent = sum(txns.filter((t) => t.type === 'EXPENSE' && t.category_id === b.category_id && monthKey(t.date) === month));
    return spent <= Number(b.amount);
  });
  return within.length / active.length;
}

// Health score out of 100:
//   50 points  savings rate (saving 30% or more of income earns all 50)
//   25 points  budgets kept this month (no budgets yet: 12.5, neutral)
//   25 points  spending discipline (share of the last 30 days within the daily limit)
function healthScore(txns, budgets, dailyLimit) {
  const { income, expense, rate } = savingsRate(txns);
  const savingsPts = Math.max(0, Math.min(1, rate / 0.3)) * 50;
  const adherence = budgetAdherence(txns, budgets);
  const budgetPts = adherence == null ? 12.5 : adherence * 25;
  const daily = dailyExpenses(txns);
  let ok = 0;
  for (let i = 0; i < 30; i++) if ((daily.get(dayKey(Date.now() - i * 864e5)) || 0) <= dailyLimit) ok++;
  const disciplinePts = (ok / 30) * 25;
  const score = Math.round(savingsPts + budgetPts + disciplinePts);
  return {
    score,
    grade: score >= 80 ? 'Excellent' : score >= 60 ? 'Good' : score >= 40 ? 'Fair' : 'Needs work',
    savings_pct: (Math.round(rate * 1000) / 1000).toFixed(3),
    income_30d: income,
    expense_30d: expense,
    budget_adherence: adherence,
    breakdown: { savings: Math.round(savingsPts), budgets: Math.round(budgetPts), discipline: Math.round(disciplinePts) },
  };
}

function dailyExpenses(txns) {
  const m = new Map();
  for (const t of txns) if (t.type === 'EXPENSE') m.set(dayKey(t.date), (m.get(dayKey(t.date)) || 0) + Number(t.amount));
  return m;
}

// Walk day by day from the first transaction to today and count runs of days
// that meet a condition. "current" is the run that ends today.
function streak(txns, test) {
  if (!txns.length) return { current: 0, longest: 0 };
  const daily = dailyExpenses(txns);
  const first = new Date(Math.min(...txns.map((t) => new Date(t.date).getTime())));
  let run = 0;
  let longest = 0;
  for (let d = new Date(dayKey(first)); d <= new Date(); d = new Date(d.getTime() + 864e5)) {
    run = test(daily.get(dayKey(d)) || 0) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return { current: run, longest };
}

function streaks(txns, dailyLimit) {
  return {
    no_spend: streak(txns, (spent) => spent === 0),
    saving: streak(txns, (spent) => spent <= dailyLimit),
    daily_spend_limit: dailyLimit,
  };
}

const PERSONALITIES = {
  SAVER: 'You consistently keep a large share of your income. Consider putting idle savings to work in investments.',
  BALANCED: 'You balance enjoying today with saving for tomorrow. Small cuts in your top category could push you further.',
  SPENDER: 'Most of your income goes out each month. Setting budgets for your top categories is the quickest win.',
  IMPULSIVE: 'Many small, frequent purchases add up for you. Try a daily limit and a 24-hour rule for non-essentials.',
  NEWCOMER: 'Add a few weeks of transactions and Finora will work out your spending style.',
};

function personality(txns) {
  const { income, rate } = savingsRate(txns, 90);
  const exp = txns.filter((t) => t.type === 'EXPENSE' && Date.now() - new Date(t.date).getTime() < 90 * 864e5);
  let type = 'NEWCOMER';
  if (exp.length >= 5 && income > 0) {
    const small = exp.filter((t) => Number(t.amount) < 15).length / exp.length;
    if (rate >= 0.3) type = 'SAVER';
    else if (small > 0.5 && rate < 0.2) type = 'IMPULSIVE';
    else if (rate >= 0.1) type = 'BALANCED';
    else type = 'SPENDER';
  }
  return { personality: type, description: PERSONALITIES[type], savings_rate_90d: Math.round(rate * 1000) / 10 };
}

function tips(txns, categories, budgets, goals, dailyLimit) {
  const out = [];
  const { rate, income } = savingsRate(txns);
  const month = monthKey(new Date());
  const top = categoryBreakdown(txns, categories, month)[0];
  if (!txns.length) return { tips: ['Add your first transaction to start getting personalised insights.'] };
  if (income === 0) out.push('No income recorded in the last 30 days. Add your salary so your savings rate is accurate.');
  else if (rate < 0.2) out.push(`You saved ${(rate * 100).toFixed(0)}% of your income this month. Aim for 20% by trimming one category.`);
  else out.push(`Great job: you saved ${(rate * 100).toFixed(0)}% of your income over the last 30 days.`);
  if (top) out.push(`${top.icon} ${top.name} is your biggest expense this month (${top.percentage}%). A 10% cut there saves $${(top.amount * 0.1).toFixed(2)}.`);
  const over = budgets.filter((b) => b.month === month).filter((b) => sum(txns.filter((t) => t.type === 'EXPENSE' && t.category_id === b.category_id && monthKey(t.date) === month)) > Number(b.amount));
  if (over.length) out.push(`You are over budget in ${over.length} categor${over.length === 1 ? 'y' : 'ies'} this month. Review them before month end.`);
  else if (!budgets.some((b) => b.month === month)) out.push('Set a monthly budget for your top categories to stay in control.');
  const open = goals.filter((g) => Number(g.current_amount) < Number(g.target_amount));
  if (open.length) {
    const g = open[0];
    out.push(`You are ${Math.round((Number(g.current_amount) / Number(g.target_amount)) * 100)}% of the way to "${g.name}". Automate a small weekly contribution.`);
  }
  out.push(`Your daily spending limit is $${dailyLimit}. Days under it build your saving streak.`);
  return { tips: out };
}

// ---------- badges ----------
const BADGES = [
  { id: 'first-step', name: 'First Step', icon: '🌱', description: 'Recorded your first transaction', check: (c) => c.txns.length >= 1 },
  { id: 'tracker', name: 'Consistent Tracker', icon: '📒', description: 'Recorded 50 transactions', check: (c) => c.txns.length >= 50 },
  { id: 'budgeter', name: 'Budget Boss', icon: '🎯', description: 'Created your first budget', check: (c) => c.budgets.length >= 1 },
  { id: 'goal-setter', name: 'Dream Big', icon: '🌟', description: 'Set a savings goal', check: (c) => c.goals.length >= 1 },
  { id: 'goal-crusher', name: 'Goal Crusher', icon: '🏆', description: 'Completed a savings goal', check: (c) => c.goals.some((g) => Number(g.current_amount) >= Number(g.target_amount)) },
  { id: 'super-saver', name: 'Super Saver', icon: '💰', description: 'Saved 30% or more of your income in 30 days', check: (c) => savingsRate(c.txns).rate >= 0.3 },
  { id: 'no-spend-3', name: 'Frugal Streak', icon: '🔥', description: 'Three no-spend days in a row', check: (c) => streak(c.txns, (s) => s === 0).longest >= 3 },
  { id: 'automator', name: 'Automator', icon: '⚡', description: 'Set up a recurring transaction', check: (c) => c.recurring.length >= 1 },
  { id: 'net-worth', name: 'Big Picture', icon: '🧭', description: 'Tracked your net worth', check: (c) => c.netWorth.length >= 1 },
  { id: 'importer', name: 'Power User', icon: '📥', description: 'Imported transactions from a bank CSV', check: (c) => c.txns.some((t) => t.source === 'import') },
];

module.exports = { money, monthKey, cashflow, categoryBreakdown, trends, heatmap, healthScore, streaks, personality, tips, BADGES, sum };
