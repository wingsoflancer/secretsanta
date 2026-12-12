// Where the app keeps its data.
//
// - With DATABASE_URL set (e.g. a free Neon Postgres database, used on Render):
//   everything is stored in one Postgres table, so it survives restarts and redeploys.
// - Without it (local development): plain JSON files in the server folder, as before.
//
// The app keeps its data in memory and calls putDoc() after changes; writes are queued
// so only the latest version of each document is written, in order.
// Documents: 'data' (groups, sessions), 'product-cache', 'rates-cache'.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
  data: process.env.DATA_FILE || path.join(SERVER_DIR, 'data.json'),
  'product-cache': process.env.PRODUCT_CACHE_FILE || path.join(SERVER_DIR, 'product-cache.json'),
  'rates-cache': process.env.RATES_CACHE_FILE || path.join(SERVER_DIR, 'rates-cache.json'),
};

const DATABASE_URL = process.env.DATABASE_URL;
export const storageKind = DATABASE_URL ? 'postgres' : 'files';

let pool = null;
const docs = new Map(); // key -> parsed value (loaded at startup)

// ---------- Postgres ----------
function sslOption(url) {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  })();
  if (['localhost', '127.0.0.1', '::1'].includes(host) || process.env.DATABASE_SSL === 'off') return false;
  // Hosted databases (Neon, Supabase, Render…) need TLS. Certificates are verified unless
  // DATABASE_SSL=no-verify is set (only for providers with self-signed certificates).
  return { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' };
}

async function initPostgres() {
  const { default: pg } = await import('pg');
  // Let our ssl option decide (drop sslmode from the URL so the two don't conflict)
  const url = new URL(DATABASE_URL);
  url.searchParams.delete('sslmode');
  url.searchParams.delete('channel_binding');
  pool = new pg.Pool({ connectionString: url.toString(), ssl: sslOption(DATABASE_URL), max: 3 });
  pool.on('error', (err) => console.warn('Database connection error:', err.message));
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      key        text PRIMARY KEY,
      value      jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
  const { rows } = await pool.query('SELECT key, value FROM app_state');
  for (const r of rows) docs.set(r.key, r.value);
  console.log(`🗄️  Using Postgres database (${rows.length} saved document${rows.length === 1 ? '' : 's'})`);
}

// ---------- files ----------
function initFiles() {
  for (const [key, file] of Object.entries(FILES)) {
    if (!fs.existsSync(file)) continue;
    try {
      docs.set(key, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      console.warn(`Could not read ${path.basename(file)}, starting that part fresh.`);
    }
  }
}

// Load everything before the rest of the app starts (top-level await)
try {
  if (DATABASE_URL) await initPostgres();
  else initFiles();
} catch (err) {
  console.error(`❌ Could not open the database: ${err.message}`);
  console.error('   Check DATABASE_URL (copy the full connection string from your database provider).');
  process.exit(1);
}

/** The saved value for a document, or undefined. */
export const getDoc = (key) => docs.get(key);

// ---------- writes (queued per document; only the newest pending version is written) ----------
const pending = new Map(); // key -> JSON string waiting to be written
const writing = new Map(); // key -> promise of the write in progress

async function writeOne(key, json) {
  if (pool) {
    await pool.query(
      `INSERT INTO app_state (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, json]
    );
  } else {
    // Write to a temp file then rename, so a crash mid-write can't corrupt the file
    const file = FILES[key];
    fs.writeFileSync(file + '.tmp', json);
    fs.renameSync(file + '.tmp', file);
  }
}

function pump(key) {
  if (writing.has(key) || !pending.has(key)) return;
  const json = pending.get(key);
  pending.delete(key);
  const p = writeOne(key, json)
    .catch((err) => {
      console.warn(`⚠️  Could not save ${key}: ${err.message}. Retrying shortly.`);
      if (!pending.has(key)) pending.set(key, json); // keep it unless something newer is waiting
      return new Promise((r) => setTimeout(r, 3000));
    })
    .finally(() => {
      writing.delete(key);
      pump(key);
    });
  writing.set(key, p);
}

/** Save a document (asynchronously). Call after every change. */
export function putDoc(key, value, { pretty = false } = {}) {
  docs.set(key, value);
  pending.set(key, JSON.stringify(value, null, pretty && !pool ? 2 : 0));
  pump(key);
}

/** Wait for all queued writes to finish (used on shutdown). */
export async function flush() {
  while (writing.size || pending.size) {
    for (const key of pending.keys()) pump(key);
    await Promise.allSettled([...writing.values()]);
  }
}

// Render (and most hosts) send SIGTERM before stopping the server: save first
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, async () => {
    await flush().catch(() => {});
    await pool?.end().catch(() => {});
    process.exit(0);
  });
}
