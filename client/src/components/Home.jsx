import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import JoinForm from './JoinForm.jsx';
import { useCurrency, CurrencySelect, formatMoney, GIFT_BUDGET } from '../currency.jsx';

export default function Home() {
  const { refresh } = useSession();
  const [groups, setGroups] = useState([]);
  const [groupName, setGroupName] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [names, setNames] = useState([]);
  const [organizerPassword, setOrganizerPassword] = useState('');
  const [organizerPassword2, setOrganizerPassword2] = useState('');
  const { personalCurrency } = useCurrency();
  const [groupCurrency, setGroupCurrency] = useState(null); // null until changed = organiser's own currency
  const [groupPin, setGroupPin] = useState('');
  const [groupPin2, setGroupPin2] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/groups').then(setGroups).catch((e) => setError(e.message));
  }, []);

  const addName = () => {
    const n = nameInput.trim();
    if (!n) return;
    if (names.some((x) => x.toLowerCase() === n.toLowerCase())) {
      setError(`${n} is already on the list`);
      return;
    }
    setNames([...names, n]);
    setNameInput('');
    setError('');
  };

  const create = async (e) => {
    e.preventDefault();
    if (organizerPassword.trim().length < 6) return setError('The organiser password needs at least 6 characters.');
    if (organizerPassword !== organizerPassword2) return setError("The two organiser passwords don't match.");
    if (groupPin.trim().length < 4) return setError('The group PIN needs at least 4 characters.');
    if (groupPin !== groupPin2) return setError("The two group PINs don't match.");
    if (groupPin === organizerPassword) return setError('Use a different group PIN from your organiser password; everyone will know the group PIN.');
    try {
      // include a name still sitting in the input box
      const all = nameInput.trim() ? [...names, nameInput.trim()] : names;
      const g = await api.post('/groups', {
        name: groupName,
        members: all,
        organizerPassword,
        groupPin,
        currency: groupCurrency || personalCurrency,
      });
      await refresh(); // you're now logged in as this group's organiser
      go(`/g/${g.id}`);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <section className="hero">
        <h1>Let the gifting begin!</h1>
        <p>Open the invite link from your organiser, or start a new group of your own. 🎁</p>
      </section>

      <div className="grid-2">
        <div className="stack">
          <div className="card">
            <h2>🔑 Join a group</h2>
            <p className="muted">
              Got an invite link? Just open it. Otherwise enter the group code and group PIN from your organiser.
            </p>
            <JoinForm onJoined={(g) => go(`/g/${g.id}/who`)} />
          </div>

          <div className="card">
            <h2>🎁 Your groups</h2>
            {groups.length === 0 ? (
              <p className="muted">Groups you join or create on this device will show up here.</p>
            ) : (
              <ul className="group-list">
                {groups.map((g) => (
                  <li key={g.id}>
                    <a href={`#/g/${g.id}`}>
                      <strong>{g.name}</strong>
                      <span className="muted">
                        {g.memberCount} {g.memberCount === 1 ? 'person' : 'people'}
                        {g.drawn ? ' · names drawn ✔' : ''}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <form className="card" onSubmit={create}>
          <h2>🎄 Start a new group</h2>
          <label>
            Group name
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="e.g. The Smiths' Christmas 2026"
            />
          </label>

          <label>
            Add names
            <div className="row">
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addName();
                  }
                }}
                placeholder="Type a name and press Enter"
              />
              <button type="button" className="btn btn-green" onClick={addName}>
                Add
              </button>
            </div>
          </label>

          {names.length > 0 && (
            <ul className="chips">
              {names.map((n) => (
                <li key={n} className="chip">
                  {n}
                  <button type="button" onClick={() => setNames(names.filter((x) => x !== n))} aria-label={`Remove ${n}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}

          <label className="currency-select-field">
            💱 Group currency
            <CurrencySelect value={groupCurrency || personalCurrency} onChange={(c) => c && setGroupCurrency(c)} />
            <small className="muted" style={{ fontWeight: 400 }}>
              Everyone in the group sees prices in this currency, and gifts must be under{' '}
              {formatMoney(GIFT_BUDGET, groupCurrency || personalCurrency, { whole: true })}. You can change it later.
            </small>
          </label>

          <fieldset className="organizer-fields">
            <legend>🔑 Organiser password</legend>
            <p className="small muted">
              Only the organiser can add or remove people, set families, run the draw and see the group code.
              Keep this to yourself.
            </p>
            <div className="row">
              <input
                type="password"
                autoComplete="new-password"
                value={organizerPassword}
                onChange={(e) => setOrganizerPassword(e.target.value)}
                placeholder="At least 6 characters"
                aria-label="Organiser password"
              />
              <input
                type="password"
                autoComplete="new-password"
                value={organizerPassword2}
                onChange={(e) => setOrganizerPassword2(e.target.value)}
                placeholder="Type it again"
                aria-label="Organiser password again"
              />
            </div>
          </fieldset>

          <fieldset className="organizer-fields">
            <legend>🔢 Group PIN</legend>
            <p className="small muted">
              Everyone types this to join after opening your invite link. Tell people separately from the link
              (say it out loud, or send it in a different message).
            </p>
            <div className="row">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={groupPin}
                onChange={(e) => setGroupPin(e.target.value)}
                placeholder="At least 4 characters"
                aria-label="Group PIN"
              />
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={groupPin2}
                onChange={(e) => setGroupPin2(e.target.value)}
                placeholder="Type it again"
                aria-label="Group PIN again"
              />
            </div>
          </fieldset>

          {error && <p className="error">{error}</p>}
          <button className="btn btn-red btn-big" type="submit">
            🎅 Create group
          </button>
          <p className="small muted center">You'll get an invite link to send to everyone.</p>
        </form>
      </div>
    </>
  );
}
