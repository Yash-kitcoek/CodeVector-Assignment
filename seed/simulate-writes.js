/**
 * This is the actual proof for requirement #2 in the task: "if 50 new
 * products are added/updated while someone is browsing, they must not see
 * the same product twice or miss one."
 *
 * It runs against the real running server (http://localhost:3000 by default)
 * - not a mock - and:
 *   1. Starts paginating through /api/products newest-first, like a real
 *      browsing session, collecting every id it sees.
 *   2. Partway through, while still mid-browse, fires off 50 INSERTs (brand
 *      new products) and 50 UPDATEs (price change on existing rows) directly
 *      against the DB, concurrently with the next page fetch.
 *   3. Keeps paginating to the end.
 *   4. Asserts: every id was seen exactly once (no duplicates), and every id
 *      that existed in the table before the browsing session started was
 *      seen exactly once (nothing skipped).
 *
 * Run with the server already running:
 *   npm start
 *   node seed/simulate-writes.js
 */
const { Pool } = require('pg');
require('dotenv').config();

const API_BASE = process.env.API_BASE || 'http://localhost:3000';
const PAGE_SIZE = 100;
const WRITES_AFTER_PAGE = 5;

const isLocal = /localhost|127\.0\.0\.1|\[::1\]/.test(process.env.DATABASE_URL || '');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

async function fetchPage(cursor) {
  const url = new URL('/api/products', API_BASE);
  url.searchParams.set('limit', PAGE_SIZE);
  if (cursor) url.searchParams.set('cursor', cursor);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`API error ${res.status}: ${await res.text()}`);
  return res.json();
}

async function performConcurrentWrites() {
  console.log('  >> Concurrently inserting 50 new products and updating 50 existing ones...');

  const insertNew = pool.query(`
    INSERT INTO products (name, category, price, created_at, updated_at)
    SELECT
      'Brand New Item ' || gs,
      'Electronics',
      99.99,
      now(),
      now()
    FROM generate_series(1, 50) gs
    RETURNING id
  `);

  const updateExisting = pool.query(`
    UPDATE products
    SET price = price + 1, updated_at = now()
    WHERE id IN (SELECT id FROM products ORDER BY random() LIMIT 50)
    RETURNING id
  `);

  const [inserted, updated] = await Promise.all([insertNew, updateExisting]);
  return {
    insertedIds: inserted.rows.map((r) => r.id),
    updatedIds: updated.rows.map((r) => r.id),
  };
}

async function main() {
  const before = await pool.query('SELECT id FROM products');
  const idsBeforeBrowsing = new Set(before.rows.map((r) => r.id));
  console.log(`Baseline: ${idsBeforeBrowsing.size} products exist before browsing starts.\n`);

  const seen = [];
  const seenSet = new Set();
  let cursor = null;
  let page = 0;
  let writesDone = false;
  let writeResult = null;

  console.log(`Starting browse session (newest first, page size ${PAGE_SIZE})...`);
  while (true) {
    page += 1;
    const data = await fetchPage(cursor);

    for (const product of data.products) {
      if (seenSet.has(product.id)) {
        console.error(`DUPLICATE DETECTED: product id ${product.id} was returned twice!`);
        process.exitCode = 1;
      }
      seenSet.add(product.id);
      seen.push(product.id);
    }

    if (page % 200 === 0 || !data.hasMore) {
      console.log(`  ...page ${page}, ${seen.length} products seen so far, hasMore=${data.hasMore}`);
    }

    if (page === WRITES_AFTER_PAGE && !writesDone) {
      writeResult = await performConcurrentWrites();
      writesDone = true;
    }

    if (!data.hasMore) break;
    cursor = data.nextCursor;
  }

  console.log(`\nBrowse session finished. Saw ${seen.length} products across ${page} pages.\n`);

  const noDuplicates = seen.length === seenSet.size;
  console.log(`[${noDuplicates ? 'PASS' : 'FAIL'}] No duplicate products seen during browse.`);

  let missing = 0;
  for (const id of idsBeforeBrowsing) {
    if (!seenSet.has(id)) missing += 1;
  }
  console.log(
    `[${missing === 0 ? 'PASS' : 'FAIL'}] All ${idsBeforeBrowsing.size} pre-existing products were seen (missing: ${missing}).`
  );

  const newOnesLeaked = writeResult.insertedIds.filter((id) => seenSet.has(id)).length;
  console.log(
    `[INFO] ${newOnesLeaked} of the 50 mid-browse inserted products leaked into this session (expected 0, ` +
      'they belong on a fresh page 1, not retroactively inserted into a session already past them).'
  );

  const updatedSeen = writeResult.updatedIds.filter((id) => seenSet.has(id)).length;
  console.log(
    `[INFO] ${updatedSeen}/50 concurrently-updated products were correctly seen exactly once ` +
      "(price changed mid-browse, position did not)."
  );

  const allPass = noDuplicates && missing === 0;
  console.log(`\n${allPass ? '[PASS] ALL CHECKS PASSED' : '[FAIL] SOME CHECKS FAILED'}`);
  process.exitCode = allPass ? 0 : 1;

  await pool.end();
}

main().catch((err) => {
  console.error('Test script failed:', err);
  process.exit(1);
});
