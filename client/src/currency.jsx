import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const STORAGE_KEY = 'santa-currency';

/** Gifts must cost less than this, in whatever currency the viewer has picked */
export const GIFT_BUDGET = 100;

// Best guess at the viewer's currency from their browser's language/region
const REGION_CURRENCY = {
  US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', IN: 'INR', JP: 'JPY', CN: 'CNY', HK: 'HKD',
  SG: 'SGD', KR: 'KRW', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF',
  RO: 'RON', TR: 'TRY', IL: 'ILS', ZA: 'ZAR', MX: 'MXN', BR: 'BRL', MY: 'MYR', TH: 'THB', PH: 'PHP',
  ID: 'IDR', IS: 'ISK',
  AE: 'AED', SA: 'SAR', QA: 'QAR', KW: 'KWD', BH: 'BHD', OM: 'OMR', JO: 'JOD', EG: 'EGP', MA: 'MAD',
  NG: 'NGN', KE: 'KES', GH: 'GHS', TZ: 'TZS', UG: 'UGX', ET: 'ETB', PK: 'PKR', BD: 'BDT', LK: 'LKR',
  NP: 'NPR', VN: 'VND', TW: 'TWD', KZ: 'KZT', UA: 'UAH', RU: 'RUB', GE: 'GEL', AR: 'ARS', CL: 'CLP',
  CO: 'COP', PE: 'PEN', UY: 'UYU', DO: 'DOP', JM: 'JMD', TT: 'TTD', CR: 'CRC', GT: 'GTQ', BG: 'BGN',
  RS: 'RSD', FJ: 'FJD', MU: 'MUR',
  ...Object.fromEntries(
    ['DE', 'FR', 'ES', 'IT', 'NL', 'IE', 'BE', 'AT', 'PT', 'FI', 'GR', 'LU', 'SK', 'SI', 'EE', 'LV', 'LT', 'MT', 'CY', 'HR']
      .map((c) => [c, 'EUR'])
  ),
};

function guessCurrency() {
  for (const lang of navigator.languages || [navigator.language]) {
    const region = lang?.split('-')[1]?.toUpperCase();
    if (REGION_CURRENCY[region]) return REGION_CURRENCY[region];
  }
  return 'USD';
}

const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'currency' }) : null;
// Local currencies that browsers don't have names for
const EXTRA_NAMES = {
  FOK: 'Faroese Króna', GGP: 'Guernsey Pound', IMP: 'Manx Pound', JEP: 'Jersey Pound',
  KID: 'Kiribati Dollar', TVD: 'Tuvaluan Dollar', XCG: 'Caribbean Guilder',
};
export const currencyName = (code) => {
  const n = EXTRA_NAMES[code] || names?.of(code) || code;
  return n === code ? code : n.charAt(0).toUpperCase() + n.slice(1);
};

// Shown at the top of the currency menu
const POPULAR = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'JPY', 'CNY', 'MXN', 'BRL', 'ZAR', 'AED'];

/** Format an amount in a currency, e.g. £7.66, ¥1,600, ₹1,850 */
export function formatMoney(amount, currency = 'USD', { whole = false } = {}) {
  if (amount == null || Number.isNaN(amount)) return '';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      // Whole numbers for labels and big amounts keep things tidy (₹1,850 rather than ₹1,849.67)
      ...(whole || amount >= 1000 ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(amount);
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
}

/** Round to a "nice" number for labels: 18.3 → 20, 1534 → 1500, 3197 → 3000 */
export function niceNumber(x) {
  if (!(x > 0)) return x;
  const p = 10 ** Math.floor(Math.log10(x));
  const step = x / p < 3 ? p / 2 : p;
  return Math.max(step, Math.round(x / step) * step);
}

const CurrencyContext = createContext(null);

export function CurrencyProvider({ children }) {
  const [currency, setCurrencyState] = useState(() => localStorage.getItem(STORAGE_KEY) || guessCurrency());
  const [info, setInfo] = useState({ rates: { USD: 1 }, date: null, sources: [], loaded: false });

  useEffect(() => {
    api
      .get('/rates')
      .then((d) => setInfo({ ...d, loaded: true }))
      .catch(() => setInfo((i) => ({ ...i, loaded: true }))); // fall back to original prices
  }, []);

  const value = useMemo(() => {
    const { rates } = info;
    // Can't convert into a currency we have no rate for yet: show prices as they are
    const target = rates[currency] ? currency : null;

    /** Convert an amount from one currency into the selected one (null if impossible) */
    const convert = (amount, from = 'USD') => {
      if (amount == null || !target) return null;
      if (from === target) return Number(amount);
      if (!rates[from]) return null;
      return (Number(amount) / rates[from]) * rates[target];
    };

    /** Price for display; "≈" marks a converted amount */
    const display = (amount, from = 'USD') => {
      if (amount == null) return '';
      const converted = convert(amount, from);
      if (converted == null) return formatMoney(amount, from);
      return (from === target ? '' : '≈ ') + formatMoney(converted, target);
    };

    /** Tooltip text with the original price, when it was converted */
    const original = (amount, from = 'USD') =>
      amount != null && from !== target && convert(amount, from) != null
        ? `Originally ${formatMoney(amount, from)}`
        : undefined;

    const setCurrency = (code) => {
      localStorage.setItem(STORAGE_KEY, code);
      setCurrencyState(code);
    };

    return {
      currency,
      setCurrency,
      currencies: Object.keys(rates),
      ratesLoaded: info.loaded,
      ratesDate: info.date,
      ratesSources: info.sources || [],
      convert,
      display,
      original,
    };
  }, [currency, info]);

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export const useCurrency = () => useContext(CurrencyContext);

/** Header dropdown for choosing a currency */
export function CurrencyPicker() {
  const { currency, setCurrency, currencies, ratesDate, ratesSources } = useCurrency();
  // Until rates load, still offer the saved/guessed currency
  const all = currencies.includes(currency) ? currencies : [...currencies, currency];
  const popular = POPULAR.filter((c) => all.includes(c));
  const rest = all
    .filter((c) => !popular.includes(c))
    .sort((a, b) => currencyName(a).localeCompare(currencyName(b)));
  const option = (c) => (
    <option key={c} value={c}>
      {c} – {currencyName(c)}
    </option>
  );
  const title = ratesSources.length
    ? `${all.length} currencies · rates from ${ratesSources.map((s) => s.name).join(' + ')}, ${ratesDate}`
    : undefined;
  return (
    <label className="currency-picker" title={title}>
      <span aria-hidden="true">💱</span>
      <span className="sr-only">Currency</span>
      <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
        {rest.length > 0 ? (
          <>
            <optgroup label="Popular">{popular.map(option)}</optgroup>
            <optgroup label={`All currencies (A–Z)`}>{rest.map(option)}</optgroup>
          </>
        ) : (
          all.map(option)
        )}
      </select>
    </label>
  );
}
