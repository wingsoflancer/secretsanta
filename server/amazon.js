// Amazon.ae products via Amazon's Creators API (the replacement for the retired
// Product Advertising API 5.0). Docs: https://affiliate-program.amazon.com/creatorsapi/docs/en-us/
//
// Needs an Amazon Associates account with Creators API credentials. Put these in a
// `.env` file in the project root (see .env.example):
//   AMAZON_CREDENTIAL_ID, AMAZON_CREDENTIAL_SECRET, AMAZON_PARTNER_TAG
// Without them this source is switched off and the rest of the catalog works as normal.
//
// Amazon's rules this module follows:
//   - prices (offers) may be cached for at most 1 hour, other item data for 1 day
//   - product links must be used exactly as returned (they carry the partner tag)
//   - the account starts at 1 request/second and 8,640 requests/day

const env = process.env;

// Credential "Version" decides which Login with Amazon token endpoint to use.
// Amazon.ae belongs to the EU group (version 3.2).
const TOKEN_URLS = {
  '3.1': 'https://api.amazon.com/auth/o2/token', // US, CA, MX, BR
  '3.2': 'https://api.amazon.co.uk/auth/o2/token', // UK, DE, FR, IT, ES, NL, BE, EG, IN, IE, PL, SA, SE, TR, AE
  '3.3': 'https://api.amazon.co.jp/auth/o2/token', // JP, SG, AU
};

const config = {
  credentialId: env.AMAZON_CREDENTIAL_ID,
  credentialSecret: env.AMAZON_CREDENTIAL_SECRET,
  partnerTag: env.AMAZON_PARTNER_TAG,
  marketplace: env.AMAZON_MARKETPLACE || 'www.amazon.ae',
  version: env.AMAZON_CREDENTIAL_VERSION || '3.2',
  apiHost: env.AMAZON_API_HOST || 'https://creatorsapi.amazon',
  language: env.AMAZON_LANGUAGE || 'en_AE',
  currency: env.AMAZON_CURRENCY || 'AED',
};
config.tokenUrl = env.AMAZON_TOKEN_URL || TOKEN_URLS[config.version] || TOKEN_URLS['3.2'];

export const amazonConfigured = () =>
  Boolean(config.credentialId && config.credentialSecret && config.partnerTag);

export const AMAZON_SOURCE = 'Amazon.ae';
export const AMAZON_PRICE_TTL_MS = 60 * 60 * 1000; // Amazon: offers at most 1 hour
export const AMAZON_ITEM_TTL_MS = 24 * 60 * 60 * 1000; // Amazon: other item data at most 1 day

// What to search for, and where results go in our catalog. Every search is one
// request per page, so keep this list modest (the source refreshes hourly).
const SEARCHES = [
  ['toys for kids', 'Toys & Games', 'Toys'],
  ['board games', 'Toys & Games', 'Board Games'],
  ['lego', 'Toys & Games', 'Building Sets'],
  ['jigsaw puzzle', 'Toys & Games', 'Puzzles'],
  ['fidget toys', 'Sensory Toys', 'Fidget'],
  ['sensory toys', 'Sensory Toys', 'Sensory Play'],
  ['kinetic sand', 'Sensory Toys', 'Squishy & Tactile'],
  ['perfume gift set', 'Beauty', 'Perfume'],
  ['skincare gift set', 'Beauty', 'Skin Care'],
  ['wireless earbuds', 'Tech', 'Audio'],
  ['smart watch', 'Tech', 'Wearables'],
  ['bluetooth speaker', 'Tech', 'Audio'],
  ['scented candle', 'Home & Kitchen', 'Candles'],
  ['coffee gift', 'Food', 'Coffee & Tea'],
  ['chocolate gift box', 'Food', 'Chocolates'],
  ['dates gift box', 'Food', 'Dates'],
  ['bestseller books', 'Books', 'Bestsellers'],
  ['nintendo switch games', 'Video Games', 'Nintendo Switch'],
  ['playstation 5 games', 'Video Games', 'PlayStation'],
  ['leather wallet', 'Fashion', 'Accessories'],
];
const PAGES_PER_SEARCH = 1; // up to 10 items per page
const MIN_GAP_MS = 1100; // stay under 1 request per second

const RESOURCES = [
  'images.primary.medium',
  'itemInfo.title',
  'itemInfo.byLineInfo',
  'offersV2.listings.price',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- auth: OAuth 2.0 client credentials, token cached until near expiry ----------
let token = null; // { value, expiresAt }

async function getToken() {
  if (token && Date.now() < token.expiresAt) return token.value;
  const res = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: config.credentialId,
      client_secret: config.credentialSecret,
      scope: 'creatorsapi::default',
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    // Never log the secret; the error description is safe to show
    throw new Error(`Amazon sign-in failed (${res.status}): ${data.error_description || data.error || 'no token returned'}`);
  }
  const ttl = (Number(data.expires_in) || 3600) * 1000;
  token = { value: data.access_token, expiresAt: Date.now() + ttl - 60_000 };
  return token.value;
}

// ---------- API calls ----------
let lastCall = 0;

async function searchItems(keywords, itemPage = 1, retried = false) {
  const wait = lastCall + MIN_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();

  const res = await fetch(`${config.apiHost}/catalog/v1/searchItems`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await getToken()}`,
      'Content-Type': 'application/json',
      'x-marketplace': config.marketplace,
    },
    body: JSON.stringify({
      partnerTag: config.partnerTag,
      marketplace: config.marketplace,
      keywords,
      itemCount: 10,
      itemPage,
      resources: RESOURCES,
      languagesOfPreference: [config.language],
      currencyOfPreference: config.currency,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (res.status === 401 && !retried) {
    token = null; // token expired or revoked: get a new one once
    return searchItems(keywords, itemPage, true);
  }
  if (res.status === 429 && !retried) {
    await sleep(3000); // throttled: back off once
    return searchItems(keywords, itemPage, true);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.errors?.[0]?.message || data.Errors?.[0]?.Message || '';
    throw new Error(`Amazon searchItems "${keywords}" failed (${res.status})${msg ? ': ' + msg : ''}`);
  }
  // The docs show results under `searchResult`; accept `itemsResult` too
  return (data.searchResult || data.itemsResult)?.items || [];
}

function toProduct(item, department, category) {
  const title = item.itemInfo?.title?.displayValue;
  const image = item.images?.primary?.medium?.url || item.images?.primary?.large?.url;
  if (!item.asin || !title || !image || !item.detailPageURL) return null;
  const listings = item.offersV2?.listings || [];
  const money = (listings.find((l) => l.isBuyBoxWinner) || listings[0])?.price?.money;
  const brand = item.itemInfo?.byLineInfo?.brand?.displayValue || null;
  return {
    id: `amz-${item.asin}`,
    name: title.length > 70 ? title.slice(0, 69) + '…' : title,
    price: money?.amount != null ? Number(money.amount) : null,
    currency: money?.currency || config.currency,
    image,
    department,
    category,
    brand,
    rating: null,
    description: title,
    link: item.detailPageURL, // used exactly as returned (carries the partner tag)
    source: AMAZON_SOURCE,
  };
}

/** Fetch the Amazon.ae part of the catalog. */
export async function fromAmazon() {
  const out = [];
  const seen = new Set();
  let failures = 0;
  for (const [keywords, department, category] of SEARCHES) {
    for (let page = 1; page <= PAGES_PER_SEARCH; page++) {
      try {
        for (const item of await searchItems(keywords, page)) {
          const p = toProduct(item, department, category);
          if (p && !seen.has(p.id)) {
            seen.add(p.id);
            out.push(p);
          }
        }
      } catch (err) {
        failures++;
        console.warn(`   ${err.message}`);
        // Sign-in problems affect every request: stop early
        if (/sign-in failed|\(40[13]\)/.test(err.message)) throw err;
      }
    }
  }
  if (out.length === 0) throw new Error(`no products returned (${failures} searches failed)`);
  return out;
}

/**
 * Apply Amazon's caching limits to cached products, based on when they were fetched:
 * hide prices after 1 hour, drop items entirely after 1 day.
 */
export function applyAmazonCacheRules(products, fetchedAt, now = Date.now()) {
  const age = now - fetchedAt;
  if (age > AMAZON_ITEM_TTL_MS) return [];
  if (age > AMAZON_PRICE_TTL_MS) return products.map((p) => ({ ...p, price: null }));
  return products;
}
