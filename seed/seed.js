/**
 * Runs schema.sql then seed.sql against DATABASE_URL.
 * The actual bulk-insert work happens inside seed.sql as a single set-based
 * statement (see that file for why) - this script just wires it up so
 * `npm run seed` works against any Postgres (local, Neon, Supabase, Render).
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config();

async function main() {
  const isLocal = /localhost|127\.0\.0\.1|\[::1\]/.test(process.env.DATABASE_URL || '');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const seedSql = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');

  console.log('Creating schema...');
  await pool.query(schemaSql);

  console.log('Seeding 200,000 products (single set-based INSERT)...');
  const start = Date.now();
  await pool.query(seedSql);
  const seconds = ((Date.now() - start) / 1000).toFixed(2);

  const { rows } = await pool.query('SELECT count(*)::int AS count FROM products');
  console.log(`Done. ${rows[0].count} rows inserted in ${seconds}s.`);

  await pool.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
