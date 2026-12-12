// One-time copy of your local groups into the Postgres database used on Render.
//
//   npm run db:import
//
// It asks for the database's connection string (so it never has to be saved in a file; putting it
// in .env would make your local dev server use the live database too).
// Copies server/data.json (groups, wishlists, rolls, PINs) into the database. Login sessions are
// NOT copied, so everyone logs in again on the live site. The product/exchange-rate caches are
// copied too if present, so the live site starts fast.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

if (!process.env.DATABASE_URL) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const url = (await rl.question('Paste the database connection string (postgresql://…): ')).trim();
  rl.close();
  if (!/^postgres(ql)?:\/\//.test(url)) {
    console.error('That doesn\'t look like a Postgres connection string.');
    process.exit(1);
  }
  process.env.DATABASE_URL = url;
}

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};

const data = read('data.json');
if (!data?.groups) {
  console.error('No server/data.json with groups found to import.');
  process.exit(1);
}

const { getDoc, putDoc, flush } = await import('./storage.js'); // connects to DATABASE_URL

const existing = getDoc('data');
if (existing?.groups?.length && !process.argv.includes('--replace')) {
  console.error(
    `The database already has ${existing.groups.length} group(s): ${existing.groups.map((g) => g.name).join(', ')}.\n` +
      'Run "npm run db:import -- --replace" to overwrite them with your local data.'
  );
  process.exit(1);
}

putDoc('data', { ...data, sessions: {} });
for (const key of ['product-cache', 'rates-cache']) {
  const value = read(`${key}.json`);
  if (value) putDoc(key, value);
}
await flush();
console.log(`✅ Imported ${data.groups.length} group(s): ${data.groups.map((g) => g.name).join(', ')}`);
process.exit(0);
