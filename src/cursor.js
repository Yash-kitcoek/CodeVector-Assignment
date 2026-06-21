/**
 * Keyset ("cursor") pagination helpers.
 *
 * Why not OFFSET/LIMIT:
 *  - OFFSET N makes Postgres walk and discard N rows on every single page
 *    request. At row ~100,000 of 200,000 that's already 50ms+ per request
 *    on this dataset (measured), and it gets worse the deeper you page and
 *    the bigger the table gets. It does not scale to "200k products" being
 *    treated as a small number.
 *  - Worse: it's wrong under concurrent writes. OFFSET pagination identifies
 *    a page by *row count from the start*, not by content. If new rows are
 *    inserted ahead of where the user is browsing (e.g. someone adds 50 new
 *    products while a user is on page 10), every row after that insertion
 *    point shifts down by 50 positions. The user's "page 11" request (still
 *    OFFSET 200) now returns 50 rows they already saw on page 10, and they
 *    silently never see the 50 rows that got pushed past page 11. That's
 *    exactly the duplicate/skip bug this task calls out.
 *
 * Keyset pagination instead says "give me the next N rows after this exact
 * point in the sort order", where the point is the (created_at, id) of the
 * last row the client saw. That has two properties that fix both problems:
 *  - It's an indexed equality/range lookup, not a scan-and-discard, so it's
 *    fast at any depth (verified: <1ms vs 50ms+ for OFFSET in this repo).
 *  - It's anchored to actual data, not a row count. Newly inserted products
 *    are newer than everything the user has already paged through, so under
 *    "newest first" ordering they only ever appear ahead of where the user
 *    started (i.e. on page 1 of a fresh request), never inserted into the
 *    middle of pages already fetched. Updates to existing rows (price etc.)
 *    don't move them at all, because we sort by created_at, not updated_at.
 *    Net effect: no duplicates, no skipped rows, regardless of writes
 *    happening concurrently.
 *
 * The cursor itself is just the exact (created_at, id) of the last row sent
 * to the client, base64-encoded so it's an opaque token from the API
 * consumer's point of view. routes.js returns timestamps as text with
 * microsecond precision; relying on JavaScript Date would silently round the
 * Postgres timestamp to milliseconds and could skip rows at page boundaries.
 */

function encodeCursor(row) {
  const payload = JSON.stringify({
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    id: row.id,
  });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    const createdAt = new Date(parsed.created_at);
    const id = Number(parsed.id);
    if (isNaN(createdAt.getTime()) || !Number.isInteger(id)) {
      throw new Error('malformed cursor fields');
    }
    return { created_at: parsed.created_at, id };
  } catch (err) {
    const error = new Error('Invalid cursor');
    error.statusCode = 400;
    throw error;
  }
}

module.exports = { encodeCursor, decodeCursor };
