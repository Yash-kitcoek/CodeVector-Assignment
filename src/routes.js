const express = require('express');
const pool = require('./db');
const { encodeCursor, decodeCursor } = require('./cursor');

const router = express.Router();

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * GET /api/products
 * Query params:
 *   category  - optional, exact match
 *   limit     - optional, default 20, max 100
 *   cursor    - optional, opaque token from a previous response's nextCursor
 *
 * Always sorted newest-first (created_at DESC, id DESC). See src/cursor.js
 * for why keyset pagination is used instead of OFFSET/LIMIT.
 */
router.get('/products', async (req, res, next) => {
  try {
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, parseInt(req.query.limit, 10) || DEFAULT_LIMIT)
    );
    const category = req.query.category && req.query.category.trim();
    const cursor = decodeCursor(req.query.cursor);

    const conditions = [];
    const params = [];

    if (category) {
      params.push(category);
      conditions.push(`category = $${params.length}`);
    }

    if (cursor) {
      // Row-constructor comparison: matches (created_at DESC, id DESC) sort
      // order exactly, including the tie-break on id when two rows share a
      // timestamp, and Postgres can push this straight into an index scan
      // (verified with EXPLAIN ANALYZE - no sort node, no seq scan).
      params.push(cursor.created_at);
      params.push(cursor.id);
      conditions.push(
        `(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::bigint)`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    // Fetch one extra row beyond the page size purely to answer "is there a
    // next page?" without a separate COUNT(*) query (COUNT(*) over 200k rows
    // with a filter is itself a non-trivial scan - cheaper to just ask for
    // one more row than we need).
    params.push(limit + 1);
    const sql = `
      SELECT
        id,
        name,
        category,
        price,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
      FROM products
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${params.length}
    `;

    const { rows } = await pool.query(sql, params);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    res.json({
      products: page.map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        price: Number(r.price),
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
      hasMore,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/categories - distinct categories for the filter dropdown. */
router.get('/categories', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT category, count(*)::int AS count
       FROM products
       GROUP BY category
       ORDER BY category ASC`
    );
    res.json({ categories: rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
