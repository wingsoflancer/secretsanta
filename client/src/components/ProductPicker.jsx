import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useCurrency, formatMoney, GIFT_BUDGET } from '../currency.jsx';

const DEPARTMENT_ICONS = {
  All: '🎁', 'Toys & Games': '🧸', 'Sensory Toys': '🌈', 'Video Games': '🎮', 'Music & Movies': '🎬', Fashion: '👗', Tech: '💻', 'Home & Kitchen': '🏠',
  Beauty: '💄', Food: '🍫', Sports: '⚽', Books: '📚',
};

// Every gift is under GIFT_BUDGET (100) in the viewer's currency; these bands split that up
function priceRanges(currency) {
  const f = (n) => formatMoney(n, currency, { whole: true });
  const has = (p) => p != null;
  return [
    { label: `Any price (under ${f(GIFT_BUDGET)})`, test: () => true },
    { label: `Under ${f(20)}`, test: (p) => has(p) && p < 20 },
    { label: `${f(20)} – ${f(50)}`, test: (p) => has(p) && p >= 20 && p < 50 },
    { label: `${f(50)} – ${f(GIFT_BUDGET)}`, test: (p) => has(p) && p >= 50 },
    { label: 'Price varies', test: (p) => !has(p) },
  ];
}

const PAGE = 48;

// Mix departments together so "All" doesn't start with 100 of one thing
function interleave(products) {
  const buckets = new Map();
  for (const p of products) {
    if (!buckets.has(p.department)) buckets.set(p.department, []);
    buckets.get(p.department).push(p);
  }
  const lists = [...buckets.values()];
  const out = [];
  for (let i = 0; out.length < products.length; i++) {
    for (const list of lists) if (list[i]) out.push(list[i]);
  }
  return out;
}

export default function ProductPicker({ chosenIds, onPick }) {
  const { convert, display, original, currency } = useCurrency();
  const ranges = useMemo(() => priceRanges(currency), [currency]);
  // Price in the viewer's currency (or as-is if it can't be converted)
  const localPrice = (p) => (p.price == null ? null : convert(p.price, p.currency || 'USD') ?? p.price);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('All');
  const [category, setCategory] = useState('All');
  const [range, setRange] = useState(0);
  const [limit, setLimit] = useState(PAGE);

  const load = () => {
    setLoading(true);
    setError('');
    api
      .get('/products')
      .then((list) => setProducts(interleave(list)))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  // Reset paging whenever the filters change
  useEffect(() => setLimit(PAGE), [query, department, category, range]);

  // Only gifts under the budget in the viewer's currency. Items without a known
  // price (books, many toys) can't be checked, so they stay, marked "Price varies".
  const affordable = useMemo(
    () => products.filter((p) => p.price == null || localPrice(p) < GIFT_BUDGET),
    [products, convert] // localPrice is derived from convert
  );
  const hiddenOverBudget = products.length - affordable.length;

  const departments = useMemo(() => {
    const counts = {};
    for (const p of affordable) counts[p.department] = (counts[p.department] || 0) + 1;
    // Toys & Games and Sensory Toys first, then alphabetical
    const PINNED = ['Toys & Games', 'Sensory Toys'];
    const rank = (d) => (PINNED.includes(d) ? String(PINNED.indexOf(d)) : '9' + d);
    return [['All', affordable.length], ...Object.entries(counts).sort((a, b) => rank(a[0]).localeCompare(rank(b[0])))];
  }, [affordable]);

  // If switching currency empties the chosen department, fall back to All
  useEffect(() => {
    if (department !== 'All' && !departments.some(([d]) => d === department)) {
      setDepartment('All');
      setCategory('All');
    }
  }, [departments, department]);

  const categories = useMemo(() => {
    if (department === 'All') return [];
    const set = new Set(affordable.filter((p) => p.department === department).map((p) => p.category));
    return ['All', ...[...set].sort()];
  }, [affordable, department]);

  const q = query.trim().toLowerCase();
  const shown = affordable.filter(
    (p) =>
      (department === 'All' || p.department === department) &&
      (category === 'All' || p.category === category) &&
      ranges[range].test(localPrice(p)) &&
      (!q ||
        p.name.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q))
  );

  const pickDepartment = (d) => {
    setDepartment(d);
    setCategory('All');
  };

  return (
    <div className="picker">
      <p className="budget-banner">
        🎁 Gifts under <strong>{formatMoney(GIFT_BUDGET, currency, { whole: true })}</strong>
        {!loading && hiddenOverBudget > 0 && (
          <span className="muted small"> · {hiddenOverBudget.toLocaleString()} pricier items hidden</span>
        )}
      </p>
      <div className="picker-controls">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="🔍 Search gifts, brands, authors…" />
        <select value={range} onChange={(e) => setRange(Number(e.target.value))} aria-label="Price range">
          {ranges.map((r, i) => (
            <option key={i} value={i}>{r.label}</option>
          ))}
        </select>
      </div>

      <div className="category-chips">
        {departments.map(([d, n]) => (
          <button
            key={d}
            type="button"
            className={`cat-chip dept ${department === d ? 'on' : ''}`}
            onClick={() => pickDepartment(d)}
          >
            {DEPARTMENT_ICONS[d] || '🎁'} {d} <span className="chip-count">{n}</span>
          </button>
        ))}
      </div>

      {categories.length > 2 && (
        <div className="category-chips sub">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className={`cat-chip small-chip ${category === c ? 'on' : ''}`}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="error">
          {error}{' '}
          <button type="button" className="btn btn-ghost small-btn" onClick={load}>Try again</button>
        </p>
      )}
      {loading && <p className="muted">Fetching gifts from the catalog… 🎅 (the first load can take a few seconds)</p>}
      {!loading && products.length > 0 && (
        <p className="muted small result-count">{shown.length} gifts</p>
      )}

      <div className="product-grid">
        {shown.slice(0, limit).map((p) => {
          const chosen = chosenIds.has(p.id);
          return (
            <button
              key={p.id}
              type="button"
              className={`product-card ${chosen ? 'chosen' : ''}`}
              onClick={() => !chosen && onPick(p)}
              disabled={chosen}
              title={chosen ? 'Already on your wishlist' : p.description || `Add ${p.name}`}
            >
              <img
                className="product-img"
                src={p.image}
                alt=""
                loading="lazy"
                onError={(e) => e.currentTarget.classList.add('broken')}
              />
              <span className="product-name">{p.name}</span>
              {p.brand && <span className="product-brand">{p.brand}</span>}
              <span className="product-price" title={original(p.price, p.currency || 'USD')}>
                {p.price != null ? display(p.price, p.currency || 'USD') : 'Price varies'}
                {p.rating != null && <span className="product-rating"> · ★ {Number(p.rating).toFixed(1)}</span>}
              </span>
              <span className="product-add">{chosen ? '✓ Added' : '+ Add'}</span>
            </button>
          );
        })}
        {!loading && products.length > 0 && shown.length === 0 && (
          <p className="muted">No gifts match. Try another search or category.</p>
        )}
      </div>

      {shown.length > limit && (
        <button type="button" className="btn btn-ghost show-more" onClick={() => setLimit(limit + PAGE)}>
          Show more ({shown.length - limit} left)
        </button>
      )}

      {products.some((p) => p.source === 'Amazon.ae') && (
        <p className="muted small credit amazon-disclosure">
          🛒 Includes products from <strong>Amazon.ae</strong>. As an Amazon Associate we earn from qualifying purchases.
          Amazon prices are checked hourly and may change.
        </p>
      )}
      <p className="muted small credit">
        Products from{' '}
        <a href="https://dummyjson.com" target="_blank" rel="noopener noreferrer">DummyJSON</a>,{' '}
        <a href="https://fakestoreapi.com" target="_blank" rel="noopener noreferrer">Fake Store</a>,{' '}
        <a href="https://makeup-api.herokuapp.com" target="_blank" rel="noopener noreferrer">Makeup API</a>,{' '}
        <a href="https://openlibrary.org" target="_blank" rel="noopener noreferrer">Open Library</a>,{' '}
        <a href="https://www.wikidata.org" target="_blank" rel="noopener noreferrer">Wikidata</a>,{' '}
        <a href="https://openproductsfacts.org" target="_blank" rel="noopener noreferrer">Open Products Facts</a>,{' '}
        <a href="https://openfoodfacts.org" target="_blank" rel="noopener noreferrer">Open Food Facts</a>,{' '}
        <a href="https://openbeautyfacts.org" target="_blank" rel="noopener noreferrer">Open Beauty Facts</a>,{' '}
        <a href="https://www.apple.com/itunes/" target="_blank" rel="noopener noreferrer">iTunes</a>,{' '}
        <a href="https://store.steampowered.com" target="_blank" rel="noopener noreferrer">Steam</a>,{' '}
        <a href="https://www.cheapshark.com" target="_blank" rel="noopener noreferrer">CheapShark</a>,{' '}
        <a href="https://scryfall.com" target="_blank" rel="noopener noreferrer">Scryfall</a> &{' '}
        <a href="https://en.wikipedia.org" target="_blank" rel="noopener noreferrer">Wikipedia</a>
      </p>
    </div>
  );
}
