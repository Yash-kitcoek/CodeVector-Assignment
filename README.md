# Product Catalog - CodeVector take-home

Browse about 200,000 products, newest first, filter by category, paginate fast,
and stay correct while data is changing underneath the browse session.

## Stack

Node.js + Express + PostgreSQL (`pg`, no ORM). The frontend is plain HTML/CSS/JS
served by Express, so there is no build step.

I chose Postgres because this task is really about query shape. Composite
indexes and row-constructor comparisons make the important part easy to see and
easy to explain. I kept the backend thin for the same reason: the pagination
query is visible in `src/routes.js` instead of being hidden behind an ORM.

## Requirement checklist

- Browse 200,000 products: `seed/seed.sql` creates 200,000 rows.
- Newest first: `/api/products` orders by `created_at DESC, id DESC`.
- Filter by category: `/api/products?category=Electronics`.
- Paginate: `/api/products?limit=40&cursor=...`.
- Fast deep pagination: keyset pagination, no `OFFSET`.
- Correct while data changes: cursors are anchored to the last row seen, so new
  rows inserted ahead of the cursor do not shift the user's next page.
- Bonus UI: `/` serves a small catalog browser with category filters and
  infinite scroll.

## Why pagination stays fast

The API uses keyset pagination:

```sql
WHERE (created_at, id) < ($cursor_created_at, $cursor_id)
ORDER BY created_at DESC, id DESC
LIMIT $limit
```

The cursor is an opaque base64url token containing the last product's
`created_at` and `id`.

There are two matching indexes:

```sql
CREATE INDEX idx_products_created_id
  ON products (created_at DESC, id DESC);

CREATE INDEX idx_products_category_created_id
  ON products (category, created_at DESC, id DESC);
```

`OFFSET` gets slower as the user pages deeper because Postgres must walk and
discard skipped rows. Keyset pagination says "continue after this exact row,"
which lets Postgres walk the index from the cursor position.

The `id` tie-breaker matters. Many products can share the same timestamp,
especially after a bulk seed. Sorting only by timestamp can produce unstable
page boundaries; sorting by `(created_at, id)` gives every row a deterministic
position.

The API returns timestamp columns as UTC text with microsecond precision before
encoding the cursor. That avoids a subtle JavaScript `Date` problem: Postgres
stores microseconds, but JavaScript dates only preserve milliseconds. Losing
those extra digits at a cursor boundary can skip rows.

## Why browsing stays correct while writes happen

`OFFSET` identifies a page by row count from the start. If 50 new products are
inserted while a user is on page 10, every later row shifts, and page 11 can
repeat products or skip products.

This API identifies the next page by the last row the user actually saw. New
products are newer than the cursor and belong on page 1 of a fresh browse
session, not retroactively in the middle of the current one. Updates to fields
like price or `updated_at` do not move a product because the feed order is
based on creation time.

`seed/simulate-writes.js` tests this against the real running API. It starts a
browse session, inserts 50 products and updates 50 existing products while the
browse is in progress, then verifies:

- no duplicate products were returned;
- every product that existed before the browse started was seen;
- concurrently updated products were still seen exactly once.

## Seed script

`seed/seed.sql` uses one set-based `INSERT ... SELECT` driven by
`generate_series(1, 200000)`.

That is intentional. A row-by-row loop would do 200,000 individual statements
or network round trips. Here Postgres generates and inserts the whole dataset
in one bulk operation, then runs `ANALYZE products` so the planner has fresh
statistics.

Run it with:

```bash
npm run seed
```

## API

```http
GET /api/health
GET /api/categories
GET /api/products?limit=40
GET /api/products?category=Electronics&limit=40
GET /api/products?cursor=<nextCursor>
```

Example response:

```json
{
  "products": [
    {
      "id": "123",
      "name": "Compact Steel Water Bottle",
      "category": "Home & Kitchen",
      "price": 24.99,
      "created_at": "2026-06-22T10:20:30.456Z",
      "updated_at": "2026-06-22T10:20:30.456Z"
    }
  ],
  "nextCursor": "eyJjcmVhdGVkX2F0IjoiLi4uIiwiaWQiOjEyM30",
  "hasMore": true
}
```

## Project layout

```text
seed/schema.sql          table and indexes
seed/seed.sql            200k set-based bulk insert
seed/seed.js             runs schema.sql and seed.sql
seed/simulate-writes.js  correctness check against the live API
src/server.js            Express app, API + static UI
src/routes.js            /api/products and /api/categories
src/cursor.js            cursor encode/decode helpers
src/db.js                pg Pool
public/index.html        bonus UI
test/cursor.test.js      small cursor unit test
```

## Run locally

```bash
npm install
cp .env.example .env
npm run seed
npm start
```

Then open:

```text
http://localhost:3000
```

Optional checks:

```bash
npm run check
node seed/simulate-writes.js
```

Run `seed/simulate-writes.js` in a second terminal while `npm start` is already
running.

## Deploying

Recommended free path:

1. Create a free Postgres database on Neon or Supabase.
2. Put the connection string in `.env` as `DATABASE_URL=...`.
3. Run `npm run seed` once against that database.
4. Push the repo to GitHub.
5. Create a Render Web Service.
6. Build command: `npm install`.
7. Start command: `npm start`.
8. Add the same `DATABASE_URL` environment variable in Render.

Render will serve both the API and the UI from the public service URL.

## What I would improve with more time

- Cache `/api/categories`; it is fine for a take-home, but it does scan and
  group the table.
- Sign cursors with an HMAC. The current cursor is opaque but not tamper-proof.
- Add rate limiting and request logging for a public production API.
- Add bidirectional pagination. This submission only needs "next page."
- Add a real integration test that spins up disposable Postgres in CI.

## How I used AI

I used AI as a coding accelerator for boilerplate, UI styling, and test-harness
shape. I kept the key engineering decisions small enough to explain live:
Postgres, keyset pagination, the `(created_at, id)` ordering, and the matching
indexes.

One thing AI is easy to get wrong here is reaching for `OFFSET` because it is
simple. I avoided that because it is both slower at deep pages and incorrect
when rows are inserted ahead of the user's current position.
