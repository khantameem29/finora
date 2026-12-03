# Finora — Smart Spending. Stronger Saving.

A personal finance **habit tracker**. Beyond logging transactions, Finora scores your
financial health, works out your spending personality, tracks no-spend and saving
streaks, gives personalised tips and rewards good habits with badges.

**Runs anywhere, offline, in one click.** No cloud database, no paid hosting, nothing
that expires. Double-click `start.bat` (or run `./start.sh`) and it opens in the browser
with six months of demo data.

**▶ Live demo: [khantameem29.github.io/finora/](https://khantameem29.github.io/finora/)**: log in with `tameem@finora.dev` / `demo123`.

---

## Quick start

| | |
|---|---|
| Windows | double-click **`start.bat`** |
| macOS / Linux | `./start.sh` |
| Any OS | `node dist/server.cjs` |

The only requirement is **Node.js 18+**. No `npm install` is needed to run it: the server
is pre-bundled into `dist/server.cjs`. The default port is 4000; if it's busy, the server
moves to the next free one.

### Demo logins

| Role | Email | Password |
|---|---|---|
| User (six months of history) | `tameem@finora.dev` | `demo123` |
| Admin (platform analytics) | `admin@finora.dev` | `admin123` |

Reset to fresh demo data, with dates relative to today: `reset-demo.bat` or `./start.sh --reset`.
**Do this the day before an interview**, so "this month" on the charts is full of data.

---

## Features

| Area | What it does |
|---|---|
| **Dashboard** | Health score, personality, streaks, savings rate, salary breakdown, recent activity |
| **Transactions** | Add, search, filter and paginate; **bank CSV import** with column auto-detection and category suggestions |
| **Budgets** | Monthly budget per category, with spend against the limit |
| **Goals** | Savings goals with contributions, progress and days left |
| **Recurring** | Salary, rent, subscriptions and so on: a background job creates each one when it's due |
| **Analytics** | Monthly cash flow, savings-rate trend, category breakdown, six-month category trends, a daily spending heat map |
| **Habits** | Health score, personality, streaks, tips and an adjustable daily spending limit |
| **Badges** | Ten achievements, each storing the date it was earned |
| **Net worth** | Assets and liabilities by category |
| **Admin** | Users, activity, adoption funnel, popular categories |

---

## How the insights work (`server/insights.js`)

All insights are **pure functions** over the user's data: no external AI service, so the
app works offline and every number can be explained.

- **Health score (0–100)**
  - **50 points, savings rate** over the last 30 days. Saving 30% or more earns all 50.
  - **25 points, budget adherence**: the share of this month's budgets not exceeded. With no budgets, it gives a neutral 12.5.
  - **25 points, discipline**: the share of the last 30 days spent under the daily limit.
- **Personality**, from 90 days of data:
  - **Saver**: saves 30% or more of income.
  - **Impulsive**: more than half of purchases are under $15 and it saves less than 20%.
  - **Balanced**: saves 10% or more.
  - **Spender**: saves less than 10%.
  - **Newcomer**: not enough data yet.
- **Streaks**: walks day by day from the first transaction. *No-spend* counts days with zero expenses; *saving* counts days under the daily limit. It returns the current and the longest streak.
- **Tips** are generated from the same numbers. For example: your biggest category this month and what a 10% cut would save, budgets you've gone over, progress on your goals.

---

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React 18 + Vite SPA] -- REST /api<br/>access + refresh JWT --> E[Express API]
  E --> I[insights.js<br/>pure functions]
  E --> D[(JSON store<br/>data/db.json)]
  R[Recurring engine<br/>start-up + hourly] --> D
  subgraph "One Node.js process · one port"
    E
    I
    R
    St[Static files: React build]
  end
  B -- GET / --> St
```

| Layer | Tech | Where |
|---|---|---|
| Front end | React 18, Vite, Tailwind, Recharts, React Hook Form, Zod, Axios | `public/` (production build) |
| API | Node.js, Express | `server/api.js` |
| Insights | Pure functions | `server/insights.js` |
| Auth | Access token (1 day) and refresh token (30 days), JWT HS256; scrypt password hashing | `server/security.js` |
| Storage | In-memory collections, written atomically to `data/db.json` | `server/db.js` |
| Tests | End-to-end smoke test | `tests/smoke.test.js` |

**Token refresh flow:** every request carries the access token. On a `401`, an Axios
interceptor calls `POST /auth/refresh` with the refresh token, stores the new access token
and retries the original request once. If the refresh fails, the user is sent to `/login`.

**Response format:** every success is `{ "success": true, "data": … }` and every error is
`{ "success": false, "message": "…" }`. That gives the front end one helper per HTTP verb.

**Data isolation:** every query filters by `user_id` from the verified token. Accessing
someone else's record returns `404`, not `403`, so the response doesn't reveal that the record exists. The end-to-end test covers this.

---

## Design decisions

| Decision | Why | How it scales |
|---|---|---|
| JSON-file store, not PostgreSQL | Zero setup and works offline. The previous hosted database on a free tier expired. | All access goes through `db.js`, a small repository layer. Moving to PostgreSQL means re-implementing that module; the routes stay the same. |
| Insights as pure functions | Easy to test, explain and change; no network calls. | Could be precomputed nightly per user, or moved to a worker. |
| Recurring engine catches up | If the laptop was off for three months, the next start creates the three missed monthly entries, each with its real date. | In production this would be a cron or queue job. |
| Amounts rounded to cents at write time | Avoids floating-point drift in totals. | Production should store integer cents or `NUMERIC`. |
| Bundled server | No `npm install` and no internet needed at demo time. | `npm run build` after any server change. |

---

## API reference (all under `/api`)

<details><summary>Show all endpoints</summary>

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `GET /auth/me` |
| Transactions | `GET /transactions?page&limit&type&search&month&category_id` · `POST /transactions` · `POST /transactions/bulk` · `PUT/DELETE /transactions/:id` |
| Categories | `GET /categories` |
| Budgets | `GET /budgets?month=YYYY-MM` · `POST /budgets` (upsert) · `DELETE /budgets/:id` |
| Goals | `GET/POST /goals` · `PUT/DELETE /goals/:id` · `POST /goals/:id/contribute` |
| Habits | `GET /habits/health-score` · `GET /habits/personality` · `GET /habits/streaks` · `GET /habits/tips` · `PUT /habits/daily-limit` |
| Analytics | `GET /analytics/cashflow` · `GET /analytics/category-breakdown?month=` · `GET /analytics/trends` · `GET /analytics/heatmap` |
| Badges | `GET /badges` |
| Recurring | `GET/POST /recurring` · `PUT/DELETE /recurring/:id` |
| Net worth | `GET/POST /net-worth` · `PUT/DELETE /net-worth/:id` |
| Admin | `GET /admin/stats` |
</details>

---

## How the live demo works (no server to expire)

The hosted demo is static files on GitHub Pages, but it runs **this repo's real backend code**:

1. `demo/build.js` bundles `server/api.js`, `server/seed.js` and the rest of `server/` into a **service worker** with esbuild. Small stand-ins replace the Node-only parts: an Express-style router, an `fs` kept in memory and saved to IndexedDB, and a pure-JS SHA-256 for password hashing and JWTs.
2. The service worker intercepts the front end's `/finora/api/*` requests and answers them locally, so the React app can't tell it isn't talking to a server.
3. Each visitor gets their own demo data in their browser, and it survives reloads. After one visit the demo also **works offline**, and it can be added to a phone's home screen like an app (iPhone: Safari → Share → *Add to Home Screen*). The **reset data** link in the demo badge restores the original demo data.

Rebuild it with `npm run build:demo`. Output goes to `demo-dist/finora/`; copy that folder to any static host.

---

## Optional: host the full server (Render)

To run the real Node server online instead of the in-browser demo, the repo includes `render.yaml`:

1. Sign in at [render.com](https://render.com) with GitHub.
2. Click **New → Blueprint**, pick this repository, then click **Apply**.
3. Wait about 2 minutes. Render gives you a URL like `https://finora-xxxx.onrender.com`.

It's the same single bundled file you run locally: no database to provision, nothing to
expire. On the free plan the service sleeps after 15 idle minutes; the first visit after
that takes about 50 seconds while it wakes, and it reloads the demo data. Demo login: `tameem@finora.dev` / `demo123`.

---

## Development

```bash
npm install     # only needed to change the server code
npm run dev     # restarts on changes
npm test        # end-to-end test, 12 scenarios
npm run build   # re-bundle into dist/server.cjs
```

Optional environment variables: `PORT` (default 4000), `DATA_DIR`, `JWT_SECRET`, `NO_OPEN=1`.

### Project history
The front end was first deployed on Netlify, with the API and database on a free Railway
tier. When that tier expired, the hosted API was lost, along with the original source
code. `public/` holds the original production build of the front end, recovered from the
live Netlify site. The backend here was **rebuilt in December 2026** to match that front
end's API contract exactly, and redesigned to run self-contained and offline.

---
Tameem Khan · [Portfolio](https://khantameem29.github.io) · [GitHub](https://github.com/khantameem29)
