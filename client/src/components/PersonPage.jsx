import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import NameSpinner from './NameSpinner.jsx';
import SecretForm from './SecretForm.jsx';
import ProductPicker from './ProductPicker.jsx';
import { useCurrency, useGroupCurrency, formatMoney, GIFT_BUDGET } from '../currency.jsx';

const isAmazon = (w) => String(w.productId || '').startsWith('amz-');
const linkHost = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'link';
  }
};

/** Add a wishlist item by hand (something that isn't in the catalog). */
function CustomItemForm({ onAdd, onCancel }) {
  const { currency } = useCurrency(); // the group's currency, or the person's own
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Give your item a name.');
    if (price.trim() && !(Number(price.replace(/,/g, '')) >= 0)) return setError('Enter the price as a number, like 45 or 19.99.');
    setBusy(true);
    try {
      await onAdd({ name, link, price: price.trim() || null, currency });
      setName('');
      setLink('');
      setPrice('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="custom-item-form" onSubmit={submit}>
      <h3>✍️ Add your own item</h3>
      <label>
        What would you like?
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          placeholder="e.g. Blue wool scarf, size M"
          autoFocus
        />
      </label>
      <label>
        Link <span className="muted small">(optional)</span>
        <input
          type="url"
          inputMode="url"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="https://…"
        />
      </label>
      <label>
        Price in {currency} <span className="muted small">(optional)</span>
        <input
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="e.g. 45"
        />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-green" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add to wishlist'}</button>
      </div>
    </form>
  );
}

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
                <span className="wish-emoji">{w.custom ? '✍️' : w.emoji || '🎁'}</span>
              )}
              <span className="wish-text">
                {name}
                {w.custom ? (
                  <small className="muted">your own idea{w.link ? ` · ${linkHost(w.link)}` : ''}</small>
                ) : (
                  (w.brand || w.category) && (
                    <small className="muted">{[w.brand, w.category].filter(Boolean).join(' · ')}</small>
                  )
                )}
                {w.link && (
                  <a
                    href={w.link}
                    target="_blank"
                    rel={isAmazon(w) ? 'noopener noreferrer sponsored' : 'noopener noreferrer nofollow'}
                    className="wish-link"
                  >
                    {isAmazon(w)
                      ? w.price == null ? 'See current price on Amazon.ae ↗' : 'View on Amazon.ae ↗'
                      : w.custom ? 'Open link ↗' : 'View product ↗'}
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
  const [showCustom, setShowCustom] = useState(false);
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
    // Once rolled, the recipient comes with your page, so it shows straight away
    // (the spinning animation only plays at the moment you roll)
    api
      .get(`/groups/${gid}/members/${mid}`)
      .then((m) => {
        setMe(m);
        if (m.recipient) {
          setRecipient(m.recipient);
          setRevealState('shown');
        }
      })
      .catch((e) => setError(e.message));
  }, [gid, mid, loggedIn]);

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

  // Throws on error so the form can show the message next to the fields
  const addCustom = async (custom) => {
    const wishlist = await api.post(`/groups/${gid}/members/${mid}/wishlist`, { custom });
    setMe({ ...me, wishlist });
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
        <a href={`#/g/${gid}/who`} className="back">← Back</a>
        <button className="btn btn-ghost logout-btn" onClick={logOut}>🔒 Log out</button>
      </div>
      {/* Small greeting so the recipient is the first thing you see, even on a phone */}
      <p className="person-greeting">
        <strong>Merry Christmas, {me.name}! 🎄</strong>
        <span>{group.name} · only you can see this page</span>
      </p>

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
          <p className="muted">
            Pick gifts from the catalog, or add your own ideas, so your Secret Santa knows what to get.
          </p>
          <Wishlist
            items={me.wishlist}
            onRemove={removeWish}
            emptyText="Your wishlist is empty. Choose some gifts or add your own below!"
          />
          <div className="row wish-actions">
            <button
              type="button"
              className="btn btn-green picker-toggle"
              onClick={() => {
                setShowPicker(!showPicker);
                setShowCustom(false);
              }}
            >
              {showPicker ? 'Done choosing ✓' : '🛍️ Choose gifts'}
            </button>
            {!showCustom && (
              <button
                type="button"
                className="btn btn-ghost picker-toggle"
                onClick={() => {
                  setShowCustom(true);
                  setShowPicker(false);
                }}
              >
                ✍️ Add your own item
              </button>
            )}
          </div>
          {showCustom && <CustomItemForm onAdd={addCustom} onCancel={() => setShowCustom(false)} />}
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
