import { useRoute } from './router.js';
import Snow from './components/Snow.jsx';
import Home from './components/Home.jsx';
import GroupPage from './components/GroupPage.jsx';
import WhoAreYou from './components/WhoAreYou.jsx';
import PersonPage from './components/PersonPage.jsx';
import { GroupGate, JoinLink } from './components/JoinGate.jsx';
import { CurrencyPicker, useCurrency } from './currency.jsx';

function RatesCredit() {
  const { ratesSources, ratesDate } = useCurrency();
  if (!ratesSources.length) return null;
  return (
    <div className="rates-credit">
      Exchange rates from{' '}
      {ratesSources.map((s, i) => (
        <span key={s.name}>
          {i > 0 && ' + '}
          <a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a>
        </span>
      ))}
      {ratesDate && `, ${ratesDate}`}. Converted prices (≈) are approximate.
    </div>
  );
}

export default function App() {
  const route = useRoute();

  return (
    <>
      <Snow />
      <div className="lights" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <span key={i} style={{ animationDelay: `${(i % 4) * 0.35}s` }} />
        ))}
      </div>
      <main className="container">
        <header className="site-header">
          <a href="#/" className="logo">
            <span className="logo-emoji">🎅</span> Secret Santa
          </a>
          <CurrencyPicker />
        </header>

        {route.page === 'home' && <Home />}
        {route.page === 'join' && <JoinLink key={route.code} code={route.code} />}
        {route.gid && (
          // Every group page needs the group code first
          <GroupGate gid={route.gid}>
            {route.page === 'group' && <GroupPage key={route.gid} gid={route.gid} />}
            {route.page === 'who' && <WhoAreYou key={route.gid} gid={route.gid} />}
            {route.page === 'person' && (
              <PersonPage key={route.gid + route.mid} gid={route.gid} mid={route.mid} />
            )}
          </GroupGate>
        )}

        <footer className="footer">
          🎄 Ho ho ho! Made with festive cheer 🎄
          <RatesCredit />
        </footer>
      </main>
    </>
  );
}
