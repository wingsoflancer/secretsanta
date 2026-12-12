// Exchange rates (base USD) for showing prices in the viewer's currency.
// Two sources are merged:
//   Frankfurter (European Central Bank rates)  https://frankfurter.dev           ~30 major currencies
//   ExchangeRate-API open access endpoint      https://www.exchangerate-api.com  ~160 currencies
// ECB rates win where both have a currency; ExchangeRate-API fills in the rest.
// Cached in memory and on disk; stale rates are served if both sources are down.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CACHE_FILE =
  process.env.RATES_CACHE_FILE ||
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'rates-cache.json');
const CACHE_MS = 12 * 60 * 60 * 1000;
const PARTIAL_CACHE_MS = 60 * 60 * 1000; // if one source failed, try again sooner
const RETRY_FAILED_MS = 10 * 60 * 1000;
const HEADERS = { 'User-Agent': 'SecretSantaApp/1.0 (hobby project)', Accept: 'application/json' };

// Codes nobody pays with: accounting units, a duplicate offshore yuan, and retired currencies
const EXCLUDED = new Set(['XDR', 'CLF', 'CNH', 'HRK', 'SLL', 'ZWL']);
const isCurrencyCode = (c) => /^[A-Z]{3}$/.test(c) && !EXCLUDED.has(c);

async function getJSON(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} responded with ${res.status}`);
  return res.json();
}

const SOURCES = [
  {
    name: 'Frankfurter (European Central Bank)',
    url: 'https://frankfurter.dev',
    load: async () => {
      const d = await getJSON('https://api.frankfurter.dev/v1/latest?base=USD');
      return { date: d.date, rates: { USD: 1, ...d.rates } };
    },
  },
  {
    name: 'ExchangeRate-API',
    url: 'https://www.exchangerate-api.com',
    load: async () => {
      const d = await getJSON('https://open.er-api.com/v6/latest/USD');
      if (d.result !== 'success') throw new Error('ExchangeRate-API returned an error');
      return { date: d.time_last_update_utc?.slice(5, 16) || null, rates: d.rates };
    },
  },
];

let cache = loadDisk(); // { fetchedAt, date, source, sourceUrl, rates }
let lastAttempt = 0;
let inflight = null;

function loadDisk() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

async function refresh() {
  lastAttempt = Date.now();
  const results = await Promise.allSettled(SOURCES.map((s) => s.load()));

  // Merge in reverse priority order so the first (ECB) source wins on overlaps
  const rates = {};
  const used = [];
  for (let i = SOURCES.length - 1; i >= 0; i--) {
    const r = results[i];
    if (r.status !== 'fulfilled') {
      console.warn(`⚠️  Exchange rates from ${SOURCES[i].name} failed: ${r.reason?.message}`);
      continue;
    }
    for (const [code, rate] of Object.entries(r.value.rates)) {
      if (isCurrencyCode(code) && rate > 0) rates[code] = rate;
    }
    used.unshift({ ...SOURCES[i], date: r.value.date });
  }

  if (Object.keys(rates).length < 5) {
    if (!cache) throw new Error('Exchange rates are unavailable right now');
    return; // keep serving the older rates
  }
  rates.USD = 1;
  cache = {
    fetchedAt: Date.now(),
    partial: used.length < SOURCES.length,
    date: used[0].date,
    sources: used.map(({ name, url, date }) => ({ name, url, date })),
    rates,
  };
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
  } catch (err) {
    console.warn('Could not write rates cache:', err.message);
  }
  console.log(`💱 Exchange rates: ${Object.keys(rates).length} currencies from ${used.map((s) => s.name).join(' + ')}`);
}

/** Returns { base: 'USD', date, sources: [{ name, url, date }], rates } */
export async function getRates() {
  // Caches from before rates were merged have a single `source`: refresh those
  const maxAge = !cache?.sources ? 0 : cache.partial ? PARTIAL_CACHE_MS : CACHE_MS;
  const stale = !cache || Date.now() - cache.fetchedAt > maxAge;
  if (stale && Date.now() - lastAttempt > RETRY_FAILED_MS) {
    inflight ??= refresh().finally(() => {
      inflight = null;
    });
    if (!cache) await inflight; // nothing to serve yet
    else inflight.catch(() => {}); // refresh in the background
  }
  if (!cache) throw new Error('Exchange rates are unavailable right now');
  const { date, rates } = cache;
  const sources = cache.sources || [{ name: cache.source, url: cache.sourceUrl, date }];
  return { base: 'USD', date, sources, rates };
}
