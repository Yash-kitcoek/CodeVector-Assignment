const { Pool } = require('pg');
require('dotenv').config();

// Most free hosted Postgres providers (Neon, Supabase, Render) require SSL
// and give you a self-signed-ish chain, so we relax cert verification rather
// than asking the user to vendor a CA bundle for a take-home task. Don't do
// rejectUnauthorized:false for anything that handles real user data.
const isLocal = /localhost|127\.0\.0\.1|\[::1\]/.test(process.env.DATABASE_URL || '');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: 10,
});

pool.on('error', (err) => {
  // Idle client errors shouldn't crash the whole server.
  console.error('Unexpected error on idle Postgres client', err);
});

module.exports = pool;
