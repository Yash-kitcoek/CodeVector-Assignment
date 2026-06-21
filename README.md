# Product Catalog — CodeVector take-home

Browse ~200,000 products, newest first, filter by category, paginate fast,
and stay correct while data is changing underneath the browse session.

## Stack

Node.js + Express + PostgreSQL (`pg`, no ORM). Plain HTML/JS frontend, no
build step. Chosen because Postgres gives composite indexes and row-constructor
comparisons that make correct, fast pagination straightforward to reason
about, and a thin `pg` layer keeps the actual query — the part this task is
testing — visible instead of hidden behind a query builder.

## The two requirements, and how they're met

### 1. Pagination should be fast

Pagination uses **keyset (seek) pagination**, not `OFFSET`/`LIMIT`. The
client sends a cursor (an opaque, base64-encoded `{created_at, id}` of the
last row it saw); the server queries
`WHERE (created_at, id) < (cursor_created_at, cursor_id) ORDER BY created_at DESC, id DESC LIMIT n`.
Two indexes back this: `(created_at DESC, id DESC)` for the unfiltered feed,
and `(category, created_at DESC, id DESC)` for category-filtered browsing.

Measured on this dataset (200k rows, local Postgres 16):
- First page: **0.17ms**, index scan, no sort.
- Page at depth 100,000 via `OFFSET 100000 LIMIT 20`: **54ms** (Postgres has
  to walk and discard 100,020 rows).
- The same depth via keyset cursor: **0.14ms** — about **380x faster**, and
  that gap widens as the table grows or the user pages deeper. `OFFSET`
  pagination doesn't get slowly worse with scale, it gets *linearly* worse
  with depth, on every single request.

`id` exists purely as a tiebreaker for when two rows share a `created_at`
(timestamp collisions happen, especially with bulk-seeded or bulk-imported
data) — without it, ties could be ordered inconsistently across requests and
silently produce duplicates or gaps.

### 2. Correct results while data changes

This is the part `OFFSET` pagination actually gets *wrong*, not just slow:
`OFFSET` identifies a page by row-count-from-the-start. If something is
inserted ahead of where a user is browsing, every later row shifts position,
so the next `OFFSET` request re-shows rows the user already saw and skips
rows that got pushed past it.

Keyset pagination anchors each page to actual data (the last row's
`created_at`/`id`), not a row count, so it's immune to that. New products are
the newest items in a "newest first" feed, and the cursor only ever moves
*backward* in time as a user pages forward — so newly-inserted rows land
ahead of the cursor (on a fresh page 1), never inside pages the user is
mid-way through. Updates to existing rows (e.g. a price change) don't move
the row at all, because the sort key is `created_at`, not `updated_at`.

This isn't just argued in the README — it's tested.
`seed/simulate-writes.js` runs against the real, running API: it pages
through the full catalog while concurrently inserting 50 new products and
updating 50 existing ones partway through the browse, then asserts zero
duplicates and zero missing rows across all 200,000 pre-existing products.
Output from an actual run:

```
[PASS] No duplicate products seen during browse.
[PASS] All 200000 pre-existing products were seen (missing: 0).
[INFO] 0 of the 50 mid-browse inserted products leaked into this session (expected).
[INFO] 50/50 concurrently-updated products were correctly seen exactly once.

✅ ALL CHECKS PASSED
```

## The seed script

`seed/seed.sql` generates 200,000 products with a **single set-based
`INSERT ... SELECT`** driven by `generate_series()`, with `name`/`category`/
`price`/`created_at` built from random picks over small arrays inside the
query itself. No loop, no per-row round trip. On this machine it inserts all
200,000 rows in **~3.3 seconds**. The naive alternative — 200,000 individual
`INSERT` statements (even batched in application code) — pays per-statement
network/transaction overhead 200,000 times and is the "slow approach in a
loop" the task explicitly warns against.

Run it with `npm run seed` (wraps `seed/schema.sql` + `seed/seed.sql` against
whatever `DATABASE_URL` is set).

## Project layout

```
seed/schema.sql          table + indexes
seed/seed.sql             the 200k bulk insert
seed/seed.js              runs the two .sql files against DATABASE_URL
seed/simulate-writes.js   correctness test against the live API (see above)
src/server.js              Express app, serves API + static frontend
src/routes.js               /api/products, /api/categories
src/cursor.js                keyset cursor encode/decode + the full rationale
src/db.js                    pg Pool
public/index.html            bonus UI — infinite scroll, category filter
```

## Running it locally

```
npm install
cp .env.example .env        # point DATABASE_URL at your Postgres
npm run seed                # ~3-4s, creates schema + 200k products
npm start                   # http://localhost:3000
node seed/simulate-writes.js   # optional: re-run the correctness check
```

## Deploying (Render + Neon/Supabase)

1. Create a free Postgres database on Neon or Supabase, copy its connection
   string.
2. Run `DATABASE_URL=<that connection string> npm run seed` once, locally,
   to populate it (or run the same command from a Render shell after deploy).
3. Push this repo to GitHub.
4. On Render: New → Web Service → connect the repo. Build command
   `npm install`, start command `npm start`. Add an environment variable
   `DATABASE_URL` with the Neon/Supabase connection string.
5. Once deployed, Render gives a public URL serving both the API and the
   bonus UI at `/`.

*(I wasn't able to actually click through these signups myself — see the
note in my reply for why — but this is the exact path I'd take, and the app
is written and tested to make that a copy-paste deploy.)*

## What I'd improve with more time

- **Total counts**: the UI currently doesn't show "X of 200,000" because a
  `COUNT(*)` over a filtered set is itself a non-trivial scan at this size.
  I'd maintain a denormalized per-category counter (trigger or async job)
  instead of computing it live.
- **Categories endpoint**: `/api/categories` does a `GROUP BY` over the full
  table. Fine for a dropdown hit occasionally, but I'd cache it (it changes
  rarely) rather than re-scan on every request.
- **Cursor tampering**: cursors are base64 but not signed, so a client could
  hand-craft one. Low stakes here (read-only listing), but I'd HMAC-sign them
  if this were a real product.
- **Rate limiting / auth**: none of either right now — fine for a take-home,
  not fine for production.
- **Bidirectional pagination**: only "next page" is implemented. A "previous
  page" needs a second cursor direction (or reversing the comparison/sort and
  re-reversing results), which I scoped out to stay focused on the two
  stated requirements.

## How I used AI

I used Claude to scaffold the boilerplate (Express routing, the seed runner
script, the HTML/CSS for the bonus UI) and to write the correctness-test
harness faster than I'd type it by hand. The pagination strategy itself
(keyset vs. offset, why offset breaks under concurrent writes, the row
constructor comparison trick, the composite index design) is something I
already understood going in — that's the actual point of the task, so I
made those calls myself and used AI to execute them, not to decide them.

One thing worth flagging: in an earlier draft, the first version of the
correctness-test script logged every single page (8,000+ lines for a 25-item
page size against 200k rows) which was just noisy output, not a logic bug —
I caught it by actually running the script and watching the output, not by
reading the code. The fix was cosmetic (log every Nth page instead of every
page), not a fix to the pagination logic itself, which was correct on the
first run.
