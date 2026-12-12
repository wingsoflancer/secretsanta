import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import NameSpinner from './NameSpinner.jsx';
import SecretForm from './SecretForm.jsx';
import ProductPicker from './ProductPicker.jsx';
import { useCurrency, useGroupCurrency, formatMoney, GIFT_BUDGET } from '../currency.jsx';

const isAmazon = (w) => String(w.productId || '').startsWith('amz-');

function Wishlist({ items, onRemove, emptyText }) {
  const { convert, display, original, currency } = useCurrency();
  if (items.length === 0) return <p className="muted">{emptyText}</p>;

  // Total in the viewer's currency. Unpriced items (books, toys…) are left out.
  const priced = items.filter((w) => w.price != null);
  const converted = priced.map((w) => convert(w.price, w.currency || 'USD'));
  const canTotal = priced.length > 0 && converted.every((x) => x != null);
  const total = canTotal ? converted.reduce((a, b) => a + b, 0) : null;
  const unpriced = items.length - priced.length;
  return (
    <>
      <ul className="wishlist">
        {items.map((w) => {
          const name = w.name || w.text; // older free-text items only have `text`
          return (
            <li key={w.id}>
              {w.image ? (
                <img className="wish-img" src={w.image} alt="" loading="lazy" />
              ) : (
                <span className="wish-emoji">{w.emoji || '🎁'}</span>
              )}
              <span className="wish-text">
                {name}
                {(w.brand || w.category) && (
                  <small className="muted">{[w.brand, w.category].filter(Boolean).join(' · ')}</small>
                )}
                {w.link && (
                  <a href={w.link} target="_blank" rel="noopener noreferrer sponsored" className="wish-link">
                    {isAmazon(w) ? (w.price == null ? 'See current price on Amazon.ae ↗' : 'View on Amazon.ae ↗') : 'View product ↗'}
                  </a>
                )}
              </span>
              {w.price != null && (
                <span className="wish-price" title={original(w.price, w.currency || 'USD')}>
                  {display(w.price, w.currency || 'USD')}
                  {convert(w.price, w.currency || 'USD') >= GIFT_BUDGET && (
                    <span className="over-budget" title={`The gift budget is under ${formatMoney(GIFT_BUDGET, currency, { whole: true })}`}>
                      over budget
                    </span>
                  )}
                </span>
              )}
              {onRemove && (
                <button className="icon-btn" onClick={() => onRemove(w)} aria-label={`Remove ${name}`}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {total != null && (
        <p className="muted small wish-total">
          {items.length} {items.length === 1 ? 'item' : 'items'} · about {formatMoney(total, currency, { whole: total >= 100 })} total
          {unpriced > 0 && ` (+ ${unpriced} without a price)`}
        </p>
      )}
      {items.some(isAmazon) && (
        <p className="muted small wish-total">As an Amazon Associate we earn from qualifying purchases.</p>
      )}
    </>
  );
}

export default function PersonPage({ gid, mid }) {
  const session = useSession();
  const loggedIn = session.isMe(gid, mid);
  const [group, setGroup] = useState(null);
  const [me, setMe] = useState(null);
  const [error, setError] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [skipOwnFamily, setSkipOwnFamily] = useState(false);
  useGroupCurrency(group?.currency); // prices and budget in the group's currency, if the organiser set one
  const [recipient, setRecipient] = useState(null);
  const [revealState, setRevealState] = useState('hidden'); // hidden | spinning | shown

  // The group's public info (names) is always available
  useEffect(() => {
    api.get(`/groups/${gid}`).then(setGroup).catch((e) => setError(e.message));
  }, [gid]);

  // Private info only once logged in as this person; forget it all on logout
  useEffect(() => {
    if (!loggedIn) {
      setMe(null);
      setRecipient(null);
      setRevealState('hidden');
      return;
    }
    api.get(`/groups/${gid}/members/${mid}`).then(setMe).catch((e) => setError(e.message));
  }, [gid, mid, loggedIn]);

  // Once rolled, your recipient is saved: show it straight away every time you open the page
  // (the spinning animation only plays at the moment you roll)
  const alreadyRolled = !!group?.members.find((m) => m.id === mid)?.rolled;
  useEffect(() => {
    if (!loggedIn || !alreadyRolled || revealState !== 'hidden') return;
    api
      .get(`/groups/${gid}/members/${mid}/recipient`)
      .then((r) => {
        setRecipient(r);
        setRevealState('shown');
      })
      .catch((e) => setError(e.message));
  }, [gid, mid, loggedIn, alreadyRolled, revealState]);

  const logOut = async () => {
    await session.logout(gid);
    go(`/g/${gid}/who`);
  };

  const addWish = async (product) => {
    setError('');
    try {
      const wishlist = await api.post(`/groups/${gid}/members/${mid}/wishlist`, { productId: product.id });
      setMe({ ...me, wishlist });
    } catch (err) {
      setError(err.message);
    }
  };

  const removeWish = async (w) => {
    const wishlist = await api.del(`/groups/${gid}/members/${mid}/wishlist/${w.id}`);
    setMe({ ...me, wishlist });
  };

  const roll = async () => {
    setError('');
    setRevealState('rolling');
    try {
      // Let the dice tumble for a moment while the server picks
      const [r] = await Promise.all([
        api.post(`/groups/${gid}/members/${mid}/roll`, { skipOwnFamily: skipOwnFamily && !!me.family }),
        new Promise((done) => setTimeout(done, 900)),
      ]);
      setRecipient(r);
      setGroup({ ...group, members: group.members.map((m) => (m.id === mid ? { ...m, rolled: true } : m)) });
      setRevealState('spinning');
    } catch (err) {
      setError(err.message);
      setRevealState('hidden');
    }
  };

  const refreshRecipient = async () => {
    setRecipient(await api.get(`/groups/${gid}/members/${mid}/recipient`));
  };

  if (!group || !session.loaded) {
    return <div className="card">{error ? <p className="error">{error}</p> : <p>Loading… 🎄</p>}</div>;
  }

  const person = group.members.find((m) => m.id === mid);
  if (!person) {
    return (
      <div className="card">
        <p className="error">This person isn't in the group any more.</p>
        <a href={`#/g/${gid}/who`}>← Back to Who are you?</a>
      </div>
    );
  }

  // Not logged in as this person: ask for their PIN instead of showing anything private
  if (!loggedIn) {
    return (
      <>
        <a href={`#/g/${gid}/who`} className="back">← Back to Who are you?</a>
        <div className="card login-card">
          <h2>🔒 {person.name}'s page is private</h2>
          <p className="muted">
            {person.claimed
              ? `If you're ${person.name}, enter your PIN.`
              : `If you're ${person.name}, choose a PIN to protect your page.`}
          </p>
          <SecretForm
            mode={person.claimed ? 'enter' : 'set'}
            hint={person.claimed ? 'Forgot it? Ask the organiser to reset your PIN.' : undefined}
            onSubmit={(pin) => session.loginMember(gid, mid, pin)}
          />
        </div>
      </>
    );
  }

  if (!me) {
    return <div className="card">{error ? <p className="error">{error}</p> : <p>Loading… 🎄</p>}</div>;
  }

  const myRolled = person.rolled;

  return (
    <>
      <div className="row between page-top">
        <a href={`#/g/${gid}/who`} className="back">← Back to Who are you?</a>
        <button className="btn btn-ghost logout-btn" onClick={logOut}>🔒 Log out</button>
      </div>
      <section className="hero">
        <h1>Merry Christmas, {me.name}! 🎄</h1>
        <p>{group.name} · only you can see this page</p>
      </section>

      {error && <p className="error banner">{error}</p>}

      <div className="person-stack">
        {/* My recipient (first, above my wishlist) */}
        <div className="card recipient-card">
          <h2>🎅 Your Secret Santa recipient</h2>

          {group.members.length < 2 && (
            <div className="waiting">
              <div className="big-emoji">⏳</div>
              <p>There need to be at least 2 people in the group before anyone can roll.</p>
            </div>
          )}

          {group.members.length >= 2 && !myRolled && revealState === 'hidden' && (
            <div className="waiting">
              <div className="big-emoji dice-idle">🎲</div>
              <p>Roll the dice to find out who you're buying for!</p>

              {/* "Do not include family", for this person's own roll */}
              <label className={`toggle family-choice ${group.excludeFamily || !me.family ? 'locked' : ''}`}>
                <input
                  type="checkbox"
                  checked={group.excludeFamily || (skipOwnFamily && !!me.family)}
                  disabled={group.excludeFamily || !me.family}
                  onChange={(e) => setSkipOwnFamily(e.target.checked)}
                />
                <span className="toggle-track"><span className="toggle-thumb" /></span>
                <span>
                  <strong>Don't give me anyone from my family</strong>
                  <br />
                  <small className="muted">
                    {group.excludeFamily
                      ? 'The organiser has turned this on for everyone.'
                      : me.family
                        ? `You won't get anyone from ${me.family}.`
                        : "You're not in a family in this group, so this doesn't apply to you."}
                  </small>
                </span>
              </label>

              <button className="btn btn-red btn-big" onClick={roll}>
                🎲 Roll for my Secret Santa
              </button>
              <p className="small muted">You only get one roll, so make sure nobody is peeking!</p>
            </div>
          )}

          {revealState === 'rolling' && (
            <div className="waiting">
              <div className="dice-rolling" aria-label="Rolling">
                <span>🎲</span>
                <span>🎲</span>
              </div>
              <p>Rolling…</p>
            </div>
          )}

          {myRolled && revealState === 'hidden' && (
            <div className="waiting">
              <div className="big-emoji present-wobble">🎁</div>
              <p>Loading who you're buying for…</p>
            </div>
          )}

          {revealState === 'spinning' && recipient && (
            <NameSpinner
              names={group.members.filter((m) => m.id !== mid).map((m) => m.name)}
              final={recipient.name}
              onDone={() => setTimeout(() => setRevealState('shown'), 600)}
            />
          )}

          {revealState === 'shown' && recipient && (
            <>
              <p className="recipient-intro">You're buying a gift for…</p>
              <div className="recipient-name">{recipient.name}</div>
              <p className="small muted center">🔒 Saved. This is your Secret Santa for good, and nobody else has {recipient.name}.</p>
              <h3>{recipient.name}'s wishlist</h3>
              <Wishlist
                items={recipient.wishlist}
                emptyText={`${recipient.name} hasn't added anything yet. Check back later!`}
              />
              <button className="btn btn-ghost small-btn" onClick={refreshRecipient}>
                ↻ Refresh {recipient.name}'s wishlist
              </button>
            </>
          )}
        </div>

        {/* My wishlist */}
        <div className="card">
          <h2>📜 My wishlist</h2>
          <p className="muted">Pick the gifts you'd love this year so your Secret Santa knows what to get.</p>
          <Wishlist
            items={me.wishlist}
            onRemove={removeWish}
            emptyText="Your wishlist is empty. Choose some gifts below!"
          />
          <button
            type="button"
            className="btn btn-green picker-toggle"
            onClick={() => setShowPicker(!showPicker)}
          >
            {showPicker ? 'Done choosing ✓' : '🛍️ Choose gifts'}
          </button>
          {showPicker && (
            <ProductPicker
              chosenIds={new Set(me.wishlist.map((w) => w.productId).filter(Boolean))}
              onPick={addWish}
            />
          )}
        </div>
      </div>
    </>
  );
}
