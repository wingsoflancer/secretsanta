// The gift catalog is assembled from several free, key-less product APIs and
// cached (see bottom of file). If one source is down, the others are still served.
//
//   DummyJSON    https://dummyjson.com          general shop items
//   Fake Store   https://fakestoreapi.com       clothing, jewellery, electronics
//   Makeup API   http://makeup-api.herokuapp.com real makeup products with store links
//   Open Library https://openlibrary.org        books by genre (no prices)
//   Wikidata     https://www.wikidata.org       board games, card games and toys
//   Open Products Facts https://openproductsfacts.org  toys
//   Open Food Facts     https://openfoodfacts.org      chocolates, sweets, biscuits

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amazonConfigured, fromAmazon, applyAmazonCacheRules, AMAZON_SOURCE, AMAZON_PRICE_TTL_MS,
} from './amazon.js';

const CACHE_FILE =
  process.env.PRODUCT_CACHE_FILE ||
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'product-cache.json');
const CACHE_MS = 6 * 60 * 60 * 1000; // refresh every 6 hours
const TIMEOUT_MS = 45_000;
const MAKEUP_PER_TYPE = 60;
const BOOKS_PER_GENRE = 40;
const BOOK_GENRES = [
  'fantasy', 'mystery', 'romance', 'science_fiction', 'thriller',
  'biography', 'cooking', 'history', 'humor', 'children',
  'horror', 'poetry', 'art', 'travel', 'sports',
];
// Wikidata and the Open*Facts projects ask API clients to identify themselves
const HEADERS = { 'User-Agent': 'SecretSantaApp/1.0 (hobby project)', Accept: 'application/json' };

const titleCase = (s) =>
  String(s)
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const trim = (s, n = 220) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fetch JSON, retrying once on temporary failures (timeouts, 429, 5xx)
async function getJSON(url, retries = 1) {
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      const err = new Error(`${new URL(url).host} responded with ${res.status}`);
      err.retryable = res.status === 429 || res.status >= 500;
      throw err;
    }
    return await res.json();
  } catch (err) {
    const retryable = err.retryable ?? true; // network errors and timeouts
    if (retries > 0 && retryable) {
      await sleep(4000);
      return getJSON(url, retries - 1);
    }
    throw err;
  }
}

// Strip catalogue codes like "Swim ring [#36057]"; skip names with no Latin letters
const cleanName = (s) => String(s).replace(/\s*\[#?[^\]]*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
const readable = (s) => /[A-Za-z]/.test(s);
// Placeholder entries that open databases sometimes contain
const isJunk = (name) => !name || name.length < 3 || /^(test|sample|unknown|todo|xxx)\b/i.test(name.trim());

// ---------- sources ----------
const DUMMY_DEPARTMENTS = {
  Fashion: ['mens-shirts', 'mens-shoes', 'mens-watches', 'tops', 'sunglasses',
    'womens-bags', 'womens-dresses', 'womens-jewellery', 'womens-shoes', 'womens-watches'],
  Tech: ['laptops', 'smartphones', 'tablets', 'mobile-accessories'],
  'Home & Kitchen': ['furniture', 'home-decoration', 'kitchen-accessories'],
  Beauty: ['beauty', 'fragrances', 'skin-care'],
  Food: ['groceries'],
  Sports: ['sports-accessories'],
};
const dummyDept = Object.fromEntries(
  Object.entries(DUMMY_DEPARTMENTS).flatMap(([dept, cats]) => cats.map((c) => [c, dept]))
);

async function fromDummyJSON() {
  const data = await getJSON(
    'https://dummyjson.com/products?limit=0&select=title,price,thumbnail,category,brand,rating,description'
  );
  return data.products
    .filter((p) => dummyDept[p.category]) // skips vehicles & motorcycles
    .map((p) => ({
      id: `dj-${p.id}`,
      name: p.title,
      price: p.price,
      currency: 'USD',
      image: p.thumbnail,
      department: dummyDept[p.category],
      category: titleCase(p.category),
      brand: p.brand || null,
      rating: p.rating ?? null,
      description: trim(p.description),
      link: null,
      source: 'DummyJSON',
    }));
}

const FAKESTORE_MAP = {
  "men's clothing": ['Fashion', "Men's Clothing"],
  "women's clothing": ['Fashion', "Women's Clothing"],
  jewelery: ['Fashion', 'Jewellery'],
  electronics: ['Tech', 'Electronics'],
};

async function fromFakeStore() {
  const data = await getJSON('https://fakestoreapi.com/products');
  return data
    .filter((p) => FAKESTORE_MAP[p.category])
    .map((p) => ({
      id: `fs-${p.id}`,
      name: trim(p.title, 70),
      price: p.price,
      currency: 'USD',
      image: p.image,
      department: FAKESTORE_MAP[p.category][0],
      category: FAKESTORE_MAP[p.category][1],
      brand: null,
      rating: p.rating?.rate ?? null,
      description: trim(p.description),
      link: null,
      source: 'Fake Store',
    }));
}

async function fromMakeupAPI() {
  const data = await getJSON('http://makeup-api.herokuapp.com/api/v1/products.json');
  const perType = {};
  const seen = new Set();
  const out = [];
  for (const p of data) {
    const price = Number(p.price);
    const image = p.api_featured_image ? `https:${p.api_featured_image}` : p.image_link;
    const key = `${p.brand}|${p.name}`.toLowerCase();
    if (!(price > 0) || !image || !p.product_type || seen.has(key)) continue;
    if ((perType[p.product_type] = (perType[p.product_type] || 0) + 1) > MAKEUP_PER_TYPE) continue;
    seen.add(key);
    out.push({
      id: `mu-${p.id}`,
      name: trim(p.name, 70),
      price,
      currency: p.currency || 'USD',
      image,
      department: 'Beauty',
      category: titleCase(p.product_type),
      brand: p.brand ? titleCase(p.brand) : null,
      rating: p.rating ?? null,
      description: trim(p.description),
      link: /^https?:\/\//i.test(p.product_link || '') ? p.product_link.replace(/^http:/i, 'https:') : null,
      source: 'Makeup API',
    });
  }
  return out;
}

async function fromOpenLibrary() {
  const genres = await Promise.allSettled(
    BOOK_GENRES.map((g) => getJSON(`https://openlibrary.org/subjects/${g}.json?limit=${BOOKS_PER_GENRE}`))
  );
  const out = [];
  const seen = new Set();
  genres.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    for (const w of r.value.works || []) {
      if (!w.cover_id || seen.has(w.key)) continue;
      seen.add(w.key);
      const author = w.authors?.[0]?.name || null;
      out.push({
        id: `ol-${w.key.split('/').pop()}`,
        name: trim(w.title, 70),
        price: null, // Open Library doesn't sell books
        currency: null,
        image: `https://covers.openlibrary.org/b/id/${w.cover_id}-M.jpg`,
        department: 'Books',
        category: titleCase(BOOK_GENRES[i]),
        brand: author,
        rating: null,
        description: author ? `${w.title} by ${author}` : w.title,
        link: `https://openlibrary.org${w.key}`,
        source: 'Open Library',
      });
    }
  });
  if (out.length === 0) throw new Error('Open Library returned no books');
  return out;
}
// ---------- Wikidata: board games, card games, toys ----------
const sparql = async (query) =>
  (await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query))).results
    .bindings;

const commonsThumb = (url) => url.replace(/^http:/, 'https:') + '?width=320';
const isUnlabelled = (label) => /^Q\d+$/.test(label);

async function fromWikidataGames() {
  // Published board/card games that have a picture. One query per kind keeps them fast.
  const out = [];
  for (const [qid, category] of [['Q131436', 'Board Games'], ['Q142714', 'Card Games']]) {
    const rows = await sparql(`
      SELECT ?item ?itemLabel (SAMPLE(?image) AS ?img) (SAMPLE(?pubLabel) AS ?publisher) WHERE {
        ?item wdt:P31/wdt:P279* wd:${qid}; wdt:P18 ?image; wdt:P123 ?pub.
        ?pub rdfs:label ?pubLabel FILTER(LANG(?pubLabel) = "en")
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      } GROUP BY ?item ?itemLabel`);
    for (const b of rows) {
      const name = b.itemLabel.value;
      if (isUnlabelled(name) || !readable(name)) continue;
      const id = b.item.value.split('/').pop();
      out.push({
        id: `wd-${id}`,
        name: trim(name, 70),
        price: null,
        currency: null,
        image: commonsThumb(b.img.value),
        department: 'Toys & Games',
        category,
        brand: b.publisher.value,
        rating: null,
        description: `${name}, published by ${b.publisher.value}`,
        link: `https://www.wikidata.org/wiki/${id}`,
        source: 'Wikidata',
      });
    }
  }
  return out;
}

const TOY_CLASSES = {
  Q11422: 'Toys', Q682582: 'Plush & Teddies', Q213477: 'Plush & Teddies', Q343566: 'Action Figures',
  Q1335161: 'Model Vehicles', Q23856: 'Toys', Q200199: 'Toys', Q42861: 'Outdoor Toys',
  Q15654425: 'Electronic Toys', Q5341305: 'Educational Toys', Q22937791: 'Plush & Teddies',
  Q673218: 'Dolls', Q1355866: 'Dolls', Q1501436: 'Puzzles',
};

async function fromWikidataToys() {
  // Toys well-known enough to have an English Wikipedia article
  const rows = await sparql(`
    SELECT ?item ?itemLabel ?cls (SAMPLE(?image) AS ?img) (SAMPLE(?makerLabel) AS ?maker)
           (SAMPLE(?article) AS ?wiki) WHERE {
      VALUES ?cls { ${Object.keys(TOY_CLASSES).map((q) => 'wd:' + q).join(' ')} }
      ?item wdt:P31 ?cls; wdt:P18 ?image.
      ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>.
      OPTIONAL { ?item wdt:P176 ?m. ?m rdfs:label ?makerLabel FILTER(LANG(?makerLabel) = "en") }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } GROUP BY ?item ?itemLabel ?cls`);
  const seen = new Set();
  return rows
    .filter((b) => !isUnlabelled(b.itemLabel.value) && readable(b.itemLabel.value))
    .filter((b) => !seen.has(b.item.value) && seen.add(b.item.value))
    .map((b) => {
      const qid = b.item.value.split('/').pop();
      return {
        id: `wd-${qid}`,
        name: titleCase(trim(b.itemLabel.value, 70)),
        price: null,
        currency: null,
        image: commonsThumb(b.img.value),
        department: 'Toys & Games',
        category: TOY_CLASSES[b.cls.value.split('/').pop()] || 'Toys',
        brand: b.maker?.value || null,
        rating: null,
        description: b.itemLabel.value,
        link: b.wiki.value,
        source: 'Wikidata',
      };
    });
}

// ---------- Open Products Facts / Open Food Facts ----------
async function searchFacts(host, tag, page = 1, pageSize = 100) {
  const fields = 'code,product_name,product_name_en,brands,image_front_url';
  const url =
    `https://${host}/cgi/search.pl?action=process&json=1&sort_by=unique_scans_n` +
    `&tagtype_0=categories&tag_contains_0=contains&tag_0=${tag}` +
    `&page=${page}&page_size=${pageSize}&fields=${fields}`;
  const data = await getJSON(url);
  return (data.products || []).filter((p) => {
    const name = p.product_name_en || p.product_name;
    return name && readable(name) && p.image_front_url && p.code;
  });
}

const factsProduct = (p, prefix, department, category, source, host) => {
  const name = cleanName(p.product_name_en || p.product_name);
  const brand = p.brands ? p.brands.split(',')[0].trim() : null;
  return {
    id: `${prefix}-${p.code}`,
    name: trim(name, 70),
    price: null,
    currency: null,
    image: p.image_front_url,
    department,
    category,
    brand,
    rating: null,
    description: brand ? `${name} by ${brand}` : name,
    link: `https://${host}/product/${p.code}`,
    source,
  };
};

// [category tag, pages to fetch, our category name]
const OPF_SEARCHES = [
  ['toys-games', 3, 'Toys'],
  ['video-games', 2, 'Console Games'],
];

async function fromOpenProductsFacts() {
  const host = 'world.openproductsfacts.org';
  const out = [];
  // Sequential on purpose: these projects limit how fast searches can be made
  for (const [tag, pages, category] of OPF_SEARCHES) {
    const department = tag === 'video-games' ? 'Video Games' : 'Toys & Games';
    for (let page = 1; page <= pages; page++) {
      const items = await searchFacts(host, tag, page);
      out.push(...items.map((p) => factsProduct(p, 'opf', department, category, 'Open Products Facts', host)));
      if (items.length === 0) break;
    }
  }
  return out;
}

const TREAT_TAGS = { chocolates: 'Chocolates', candies: 'Sweets & Candy', biscuits: 'Biscuits & Cookies' };

async function fromOpenFoodFacts() {
  const host = 'world.openfoodfacts.org';
  const out = [];
  // One request at a time: Open Food Facts limits how fast searches can be made
  for (const [tag, category] of Object.entries(TREAT_TAGS)) {
    try {
      const items = await searchFacts(host, tag);
      out.push(...items.map((p) => factsProduct(p, 'off', 'Food', category, 'Open Food Facts', host)));
    } catch (err) {
      console.warn(`   Open Food Facts "${tag}" failed: ${err.message}`);
    }
  }
  if (out.length === 0) throw new Error('No treats returned');
  return out;
}

// ---------- iTunes: albums & movies (real prices + Apple links) ----------
const ITUNES_ALBUM_SEARCHES = {
  christmas: 'Christmas Music', pop: 'Pop', rock: 'Rock', 'hip hop': 'Hip-Hop', jazz: 'Jazz',
  classical: 'Classical', country: 'Country', 'k-pop': 'K-Pop', soundtrack: 'Soundtracks', kids: 'Kids Music',
};
const ITUNES_PER_SEARCH = 50;

// Apple artwork URLs encode their size, e.g. ".../100x100bb.jpg"; ask for a bigger one
const appleArt = (url, size) => url.replace(/\/\d+x\d+bb\.\w+$/, `/${size}bb.jpg`);

async function fromITunesAlbums() {
  const out = [];
  const seen = new Set();
  // Sequential: the iTunes Search API allows roughly 20 requests a minute
  for (const [term, category] of Object.entries(ITUNES_ALBUM_SEARCHES)) {
    const data = await getJSON(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=album` +
        `&limit=${ITUNES_PER_SEARCH}&country=US`
    );
    for (const a of data.results || []) {
      // Skip singles/EPs-priced items and anything without a price
      if (!a.collectionPrice || a.collectionPrice < 3 || / - Single$/.test(a.collectionName)) continue;
      if (seen.has(a.collectionId)) continue;
      seen.add(a.collectionId);
      out.push({
        id: `it-${a.collectionId}`,
        name: trim(a.collectionName, 70),
        price: a.collectionPrice,
        currency: a.currency || 'USD',
        image: appleArt(a.artworkUrl100, '300x300'),
        department: 'Music & Movies',
        category,
        brand: a.artistName,
        rating: null,
        description: `${a.collectionName} by ${a.artistName} (${a.primaryGenreName})`,
        link: a.collectionViewUrl,
        source: 'iTunes',
      });
    }
  }
  return out;
}

async function fromITunesMovies() {
  const data = await getJSON('https://itunes.apple.com/us/rss/topmovies/limit=100/json');
  return (data.feed?.entry || [])
    .filter((m) => m['im:price']?.attributes?.amount)
    .map((m) => ({
      id: `itm-${m.id.attributes['im:id']}`,
      name: trim(m['im:name'].label, 70),
      price: Number(m['im:price'].attributes.amount),
      currency: m['im:price'].attributes.currency || 'USD',
      image: appleArt(m['im:image'].at(-1).label, '300x450'),
      department: 'Music & Movies',
      category: `Movies: ${m.category?.attributes?.label || 'Other'}`,
      brand: m['im:artist']?.label || null,
      rating: null,
      description: trim(m.summary?.label),
      link: m.id.label,
      source: 'iTunes',
    }));
}

// ---------- Steam & CheapShark: PC games (real prices + store links) ----------
async function fromSteam() {
  const data = await getJSON('https://store.steampowered.com/api/featuredcategories?cc=us&l=en');
  const out = [];
  const seen = new Set();
  const sections = { top_sellers: 'Top Sellers', new_releases: 'New Releases', specials: 'On Sale', coming_soon: null };
  for (const [key, category] of Object.entries(sections)) {
    if (!category) continue; // can't gift unreleased games
    for (const g of data[key]?.items || []) {
      if (seen.has(g.id) || !g.final_price) continue;
      seen.add(g.id);
      out.push({
        id: `st-${g.id}`,
        name: trim(g.name, 70),
        price: g.final_price / 100,
        currency: g.currency || 'USD',
        image: g.large_capsule_image || g.header_image,
        department: 'Video Games',
        category: `Steam ${category}`,
        brand: null,
        rating: null,
        description: g.discounted ? `${g.name} – ${g.discount_percent}% off on Steam` : `${g.name} on Steam`,
        link: `https://store.steampowered.com/${g.type === 1 ? 'sub' : 'app'}/${g.id}`,
        source: 'Steam',
      });
    }
  }
  return out;
}

async function fromCheapShark() {
  const out = [];
  const seen = new Set();
  for (let page = 0; page < 3; page++) {
    const deals = await getJSON(
      `https://www.cheapshark.com/api/1.0/deals?pageSize=60&pageNumber=${page}&sortBy=Deal%20Rating&steamRating=70`
    );
    for (const d of deals) {
      if (seen.has(d.gameID)) continue;
      seen.add(d.gameID);
      out.push({
        id: `cs-${d.gameID}`,
        name: trim(d.title, 70),
        price: Number(d.salePrice),
        currency: 'USD',
        image: d.thumb,
        department: 'Video Games',
        category: 'PC Game Deals',
        brand: null,
        rating: d.steamRatingPercent ? Math.round(Number(d.steamRatingPercent) / 2) / 10 : null, // % → /5
        description: `${d.title}: $${d.salePrice} (normally $${d.normalPrice})`,
        link: `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
        source: 'CheapShark',
      });
    }
  }
  return out;
}

// ---------- Scryfall: Magic: The Gathering cards (market prices) ----------
async function fromScryfall() {
  const q = 'usd>=2 usd<=80 (rarity:mythic OR rarity:rare) game:paper';
  let url = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(q)}&order=edhrec&unique=cards`;
  const out = [];
  for (let page = 0; page < 2 && url; page++) {
    const data = await getJSON(url);
    for (const c of data.data || []) {
      const image = c.image_uris?.normal || c.card_faces?.[0]?.image_uris?.normal;
      if (!image || !c.prices?.usd) continue;
      out.push({
        id: `sf-${c.id}`,
        name: trim(c.name, 70),
        price: Number(c.prices.usd),
        currency: 'USD',
        image,
        department: 'Toys & Games',
        category: 'Trading Cards',
        brand: 'Magic: The Gathering',
        rating: null,
        description: `${c.name} – ${c.rarity} ${c.type_line} from ${c.set_name}`,
        link: c.scryfall_uri,
        source: 'Scryfall',
      });
    }
    url = data.has_more ? data.next_page : null;
    await sleep(150); // Scryfall asks for a short pause between requests
  }
  return out;
}

// ---------- Open Beauty Facts: perfumes ----------
async function fromOpenBeautyFacts() {
  const host = 'world.openbeautyfacts.org';
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const items = await searchFacts(host, 'perfumes', page);
    out.push(...items.map((p) => factsProduct(p, 'obf', 'Beauty', 'Perfume', 'Open Beauty Facts', host)));
    if (items.length === 0) break;
  }
  return out;
}

// ---------- Wikipedia: sensory toys ----------
// Free product databases have almost no sensory toys, so we keep a curated list
// of Wikipedia articles and pull each one's photo, description and link live.
// Deliberately excluded: water beads and small high-powered magnets, which carry
// serious swallowing-hazard warnings for children.
const SENSORY_TOYS = {
  Fidget: [
    ['Fidget spinner', 'Fidget spinner'],
    ['Fidget Cube', 'Fidget cube'],
    ['Fidget toy', 'Pop-it & fidget toy set'],
    ['Infinity cube', 'Infinity cube'],
    ["Rubik's Cube", "Rubik's Cube"],
    ["Rubik's Snake", "Rubik's Snake"],
    ['Spinning top', 'Spinning top'],
    ['Yo-yo', 'Yo-yo'],
    ['Tangram', 'Wooden tangram puzzle'],
    ['Mood ring', 'Mood ring'],
    ['Worry stone', 'Worry stone'],
  ],
  'Squishy & Tactile': [
    ['Squishy', 'Squishy toy'],
    ['Stress ball', 'Stress ball'],
    ['Koosh ball', 'Koosh ball'],
    ['Silly Putty', 'Thinking putty'],
    ['Slime (toy)', 'Slime'],
    ['Hydrophobic sand', 'Kinetic sand'],
    ['Play-Doh', 'Play-Doh'],
    ['Slinky', 'Slinky'],
    ['Squishmallows', 'Squishmallow plush'],
    ['Stuffed toy', 'Soft plush toy'],
    ['Teddy bear', 'Teddy bear'],
    ['Squeaky toy', 'Squeeze toy'],
    ['Pin art', 'Pin art board'],
    ['Rubber duck', 'Rubber duck'],
    ['Magna-Tiles', 'Magnetic building tiles'],
  ],
  'Visual & Light': [
    ['Lava lamp', 'Lava lamp'],
    ['Plasma globe', 'Plasma ball'],
    ['Kaleidoscope', 'Kaleidoscope'],
    ['Glow stick', 'Glow sticks'],
    ['Snow globe', 'Snow globe'],
    ['Lite-Brite', 'Lite-Brite'],
    ['Light table', 'Light-up drawing table'],
    ['Ferrofluid', 'Ferrofluid desk display'],
    ['Spirograph', 'Spirograph'],
    ['Etch A Sketch', 'Etch A Sketch'],
    ['Hoberman sphere', 'Hoberman sphere'],
    ['Pinwheel (toy)', 'Pinwheel'],
    ["Newton's cradle", "Newton's cradle"],
    ['Rolling ball sculpture', 'Marble run'],
    ['Drinking bird', 'Drinking bird'],
    ['Soap bubble', 'Bubble wand set'],
    ['Gyroscope', 'Gyroscope toy'],
  ],
  Calming: [
    ['Weighted blanket', 'Weighted blanket'],
    ['Japanese dry garden', 'Mini zen garden'],
    ['Bean bag chair', 'Bean bag chair'],
    ['Hammock', 'Hammock / sensory swing'],
    ['Music box', 'Music box'],
  ],
  Movement: [
    ['Trampoline', 'Mini trampoline'],
    ['Pogo stick', 'Pogo stick'],
    ['Hula hoop', 'Hula hoop'],
    ['Ball pit', 'Ball pit'],
  ],
  'Sound & Music': [
    ['Rainstick', 'Rainstick'],
    ['Wind chime', 'Wind chimes'],
    ['Xylophone', 'Xylophone'],
    ['Rattle (percussion instrument)', 'Baby rattle'],
    ['Bop It', 'Bop It'],
  ],
};

async function fromWikipediaSensory() {
  const wanted = Object.entries(SENSORY_TOYS).flatMap(([category, items]) =>
    items.map(([title, name]) => ({ title, name, category }))
  );
  const out = [];
  // The query API looks up to 50 articles per request
  for (let i = 0; i < wanted.length; i += 50) {
    const batch = wanted.slice(i, i + 50);
    const data = await getJSON(
      'https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1' +
        '&prop=pageimages|description|info&inprop=url&piprop=thumbnail&pithumbsize=320' +
        '&titles=' + encodeURIComponent(batch.map((w) => w.title).join('|'))
    );
    // Follow title normalisation/redirects back to what we asked for
    const resolve = {};
    for (const x of data.query?.normalized || []) resolve[x.from] = x.to;
    for (const x of data.query?.redirects || []) resolve[x.from] = x.to;
    const pages = new Map((data.query?.pages || []).map((p) => [p.title, p]));
    for (const w of batch) {
      let t = w.title;
      for (let hops = 0; resolve[t] && hops < 3; hops++) t = resolve[t];
      const p = pages.get(t);
      if (!p || p.missing || !p.thumbnail) continue;
      out.push({
        id: `wps-${p.pageid}`,
        name: w.name,
        price: null,
        currency: null,
        image: p.thumbnail.source,
        department: 'Sensory Toys',
        category: w.category,
        brand: null,
        rating: null,
        description: p.description ? `${w.name}: ${p.description}` : w.name,
        link: p.fullurl,
        source: 'Wikipedia',
      });
    }
  }
  return out;
}

const SOURCES = {
  DummyJSON: fromDummyJSON,
  'Fake Store': fromFakeStore,
  'Makeup API': fromMakeupAPI,
  'Open Library': fromOpenLibrary,
  'Wikidata games': fromWikidataGames,
  'Wikidata toys': fromWikidataToys,
  'Open Products Facts': fromOpenProductsFacts,
  'Open Food Facts': fromOpenFoodFacts,
  'iTunes albums': fromITunesAlbums,
  'iTunes movies': fromITunesMovies,
  Steam: fromSteam,
  CheapShark: fromCheapShark,
  Scryfall: fromScryfall,
  'Open Beauty Facts': fromOpenBeautyFacts,
  'Wikipedia sensory toys': fromWikipediaSensory,
  // Only when Amazon Creators API credentials are set in .env (see server/amazon.js)
  ...(amazonConfigured() ? { [AMAZON_SOURCE]: fromAmazon } : {}),
};
if (!amazonConfigured()) console.log('🛒 Amazon.ae source is off (add Creators API credentials to .env to turn it on)');

// ---------- cache ----------
// Each source is cached separately, in memory and on disk, so server restarts
// don't re-download everything and one failing source doesn't affect the rest.
// Stale data keeps being served while a refresh happens in the background.
const RETRY_FAILED_MS = 10 * 60 * 1000; // wait before retrying a source that failed
// Bump a source's version when its mapping changes, so its cached copy is re-fetched
const SOURCE_VERSIONS = { 'Open Products Facts': 2, 'Makeup API': 2, Steam: 2 };
const versionOf = (name) => SOURCE_VERSIONS[name] || 1;

let sources = loadDiskCache(); // { [name]: { fetchedAt, products } }
const lastAttempt = {};
let combined = null; // { list, byId, builtAt }
const REBUILD_EVERY_MS = 5 * 60 * 1000; // re-apply time-based rules (Amazon price expiry)
// How long each source's data counts as fresh (Amazon only allows 1 hour for prices)
const maxAgeOf = (name) => (name === AMAZON_SOURCE ? AMAZON_PRICE_TTL_MS : CACHE_MS);

// Products of one source, with any time-based rules applied
function sourceProducts(name) {
  const s = sources[name];
  if (!s?.products) return [];
  return name === AMAZON_SOURCE ? applyAmazonCacheRules(s.products, s.fetchedAt) : s.products;
}
let inflight = null;

function loadDiskCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')).sources || {};
  } catch {
    return {};
  }
}

function saveDiskCache() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify({ sources }));
  } catch (err) {
    console.warn('Could not write product cache:', err.message);
  }
}

function rebuild() {
  const seen = new Set();
  // Same item from two sources: match by id, and by name for games (Steam vs CheapShark)
  const keys = (p) => [p.id, ...(p.department === 'Video Games' ? ['vg:' + p.name.toLowerCase()] : [])];
  const list = Object.keys(SOURCES)
    .flatMap(sourceProducts)
    .filter((p) => !isJunk(p.name))
    .filter((p) => {
      const k = keys(p);
      if (k.some((x) => seen.has(x))) return false;
      k.forEach((x) => seen.add(x));
      return true;
    });
  combined = list.length ? { list, byId: new Map(list.map((p) => [p.id, p])), builtAt: Date.now() } : null;
}

const needsFetch = (name, now = Date.now()) =>
  (!sources[name] || now - sources[name].fetchedAt > maxAgeOf(name) || (sources[name].v || 1) !== versionOf(name)) &&
  now - (lastAttempt[name] || 0) > RETRY_FAILED_MS;

function refresh() {
  const due = Object.keys(SOURCES).filter((n) => needsFetch(n));
  if (due.length === 0) return Promise.resolve();
  inflight ??= (async () => {
    const results = await Promise.allSettled(
      due.map((name) => {
        lastAttempt[name] = Date.now();
        return SOURCES[name]();
      })
    );
    results.forEach((r, i) => {
      const name = due[i];
      if (r.status === 'fulfilled' && r.value.length) {
        sources[name] = { fetchedAt: Date.now(), v: versionOf(name), products: r.value };
        console.log(`🛍️  ${name}: ${r.value.length} products`);
      } else {
        const why = r.reason?.message || 'no products';
        console.warn(`⚠️  ${name} failed: ${why}${sources[name] ? ' (keeping older copy)' : ''}`);
      }
    });
    saveDiskCache();
    rebuild();
    console.log(`🎁 Catalog ready: ${combined?.list.length ?? 0} products`);
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

rebuild(); // from the disk cache, if any

/** Returns the combined product list. */
export async function getProducts() {
  if (combined && Date.now() - combined.builtAt > REBUILD_EVERY_MS) rebuild();
  if (combined) {
    refresh().catch(() => {}); // update stale sources in the background
    return combined.list;
  }
  await refresh(); // nothing cached yet: wait for the first download
  if (!combined) throw new Error('All product sources failed');
  return combined.list;
}

export async function getProduct(id) {
  await getProducts();
  return combined.byId.get(String(id)) || null;
}

// Sources whose prices must not be stored long-term in wishlists (Amazon: 1 hour max)
export const isLivePriced = (productId) => String(productId || '').startsWith('amz-');

/**
 * Fill in current prices for live-priced wishlist items (they're saved without one).
 * Uses only what's in the catalog right now, so an expired price shows as no price.
 */
export function withLivePrices(wishlist) {
  if (!wishlist.some((w) => isLivePriced(w.productId))) return wishlist;
  if (combined && Date.now() - combined.builtAt > REBUILD_EVERY_MS) rebuild();
  return wishlist.map((w) => {
    if (!isLivePriced(w.productId)) return w;
    const p = combined?.byId.get(w.productId);
    return { ...w, price: p?.price ?? null, currency: p?.currency ?? w.currency, link: p?.link || w.link };
  });
}
