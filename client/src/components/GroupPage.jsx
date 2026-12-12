import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import FamilyModal from './FamilyModal.jsx';
import NameSpinner from './NameSpinner.jsx';
import SecretForm from './SecretForm.jsx';
import DrawCheck from './DrawCheck.jsx';
import { useGroupCurrency, useCurrency, CurrencySelect, currencyName, formatMoney, GIFT_BUDGET } from '../currency.jsx';

export default function GroupPage({ gid }) {
  const session = useSession();
  const org = session.isOrganizer(gid);
  const [showOrgLogin, setShowOrgLogin] = useState(false);
  const [group, setGroup] = useState(null);
  useGroupCurrency(group?.currency);
  const { personalCurrency } = useCurrency();
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [showFamily, setShowFamily] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [justDrawn, setJustDrawn] = useState(false);

  useEffect(() => {
    api
      .get(`/groups/${gid}`)
      .then(setGroup)
      .catch((e) => setError(e.message));
  }, [gid]);

  const families = useMemo(() => {
    if (!group) return [];
    const map = new Map();
    for (const m of group.members) {
      if (!m.family) continue;
      const key = m.family.toLowerCase();
      if (!map.has(key)) map.set(key, { name: m.family, members: [] });
      map.get(key).members.push(m.name);
    }
    return [...map.values()];
  }, [group]);

  // Run an API call that returns the updated group
  const run = async (fn) => {
    setError('');
    try {
      setGroup(await fn());
      return true;
    } catch (e) {
      setError(e.message);
      if (e.needLogin) session.refresh(); // organiser login may have expired
      return false;
    }
  };

  const [copied, setCopied] = useState('');
  const [showPinForm, setShowPinForm] = useState(false);
  const canShare = typeof navigator.share === 'function';
  const copy = async (text, message) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(message);
    } catch {
      setCopied(`Copy this: ${text}`);
    }
    setTimeout(() => setCopied(''), 4000);
  };

  const newCode = () => {
    if (confirm("Make a new invite link and code? The current link and code will stop working. People who've already joined stay in.")) {
      run(() => api.post(`/groups/${gid}/join-code`));
    }
  };

  const forgetGroup = async () => {
    if (!confirm('Forget this group on this device? You can join again later with the group code.')) return;
    await session.logout(gid, 'leave');
    go('/');
  };

  const resetPin = (m) => {
    if (confirm(`Reset ${m.name}'s PIN? They'll be logged out and can choose a new PIN next time they open their page. Their wishlist and roll are kept.`)) {
      run(() => api.post(`/groups/${gid}/members/${m.id}/reset-pin`));
    }
  };

  const addMember = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (group.started && !confirm('People have already rolled. Adding someone will reset everyone\'s rolls. Continue?')) return;
    if (await run(() => api.post(`/groups/${gid}/members`, { name: newName }))) setNewName('');
  };

  const removeMember = (m) => {
    const msg = group.started
      ? `Remove ${m.name}? This will also reset everyone's rolls.`
      : `Remove ${m.name} from the group?`;
    if (confirm(msg)) run(() => api.del(`/groups/${gid}/members/${m.id}`));
  };

  const setExcludeFamily = (value) => run(() => api.put(`/groups/${gid}/settings`, { excludeFamily: value }));

  const draw = async () => {
    const left = group.members.length - group.rolledCount;
    const msg = group.started
      ? `Draw names for the ${left} ${left === 1 ? 'person' : 'people'} who haven't rolled yet?`
      : "Draw everyone's names now? Nobody will need to roll.";
    if (!confirm(msg)) return;
    setError('');
    setJustDrawn(false);
    try {
      const g = await api.post(`/groups/${gid}/draw`, {});
      setDrawing(true); // show the spinner, then the success message
      setGroup(g);
    } catch (e) {
      setError(e.message);
    }
  };

  const deleteGroup = async () => {
    if (!confirm(`Delete "${group.name}" forever?`)) return;
    await api.del(`/groups/${gid}`);
    go('/');
  };

  if (!group) {
    return <div className="card">{error ? <p className="error">{error}</p> : <p>Loading… 🎄</p>}</div>;
  }

  const names = group.members.map((m) => m.name);
  const inviteLink = group.joinCode
    ? `${window.location.origin}${window.location.pathname}#/join/${group.joinCode}`
    : '';
  // The group PIN is deliberately NOT in the message: it should travel separately
  const inviteMessage =
    `🎅 You're invited to our Secret Santa "${group.name}"!\n\n` +
    `Open this link to join: ${inviteLink}\n\n` +
    `I'll tell you the group PIN separately.`;
  const shareLink = () =>
    navigator.share({ title: `Secret Santa: ${group.name}`, text: inviteMessage }).catch(() => {});
  const total = group.members.length;

  return (
    <>
      <a href="#/" className="back">← All groups</a>
      <section className="hero">
        <h1>{group.name}</h1>
        <p>
          {total} {total === 1 ? 'person' : 'people'} ·{' '}
          {group.drawn
            ? 'everyone has their Secret Santa ✔'
            : group.started
              ? `${group.rolledCount} of ${total} have rolled 🎲`
              : 'nobody has rolled yet'}
        </p>
        <button className="btn btn-gold btn-big" onClick={() => go(`/g/${gid}/who`)}>
          🎅 Who are you?
        </button>
      </section>

      {error && <p className="error banner">{error}</p>}

      {/* Organiser login / status */}
      {org ? (
        <div className="card invite-box">
          <div className="row between">
            <h2>📨 Invite people</h2>
            <span className="organizer-status">
              <span className="small">🔑 You're the <strong>organiser</strong></span>
              <button className="link-btn" onClick={() => session.logout(gid, 'organizer')}>log out as organiser</button>
            </span>
          </div>

          <ol className="invite-steps">
            <li>
              <strong>Send everyone the invite link</strong>
              <input className="invite-link" readOnly value={inviteLink} onFocus={(e) => e.target.select()} aria-label="Invite link" />
              <span className="row share-actions">
                {canShare && (
                  <button className="btn btn-red small-btn" onClick={shareLink}>📤 Share…</button>
                )}
                <a className="btn btn-green small-btn" href={`https://wa.me/?text=${encodeURIComponent(inviteMessage)}`} target="_blank" rel="noopener noreferrer">
                  💬 WhatsApp
                </a>
                <a className="btn btn-green small-btn" href={`mailto:?subject=${encodeURIComponent(`Secret Santa: ${group.name}`)}&body=${encodeURIComponent(inviteMessage)}`}>
                  ✉️ Email
                </a>
                <button className="btn btn-green small-btn" onClick={() => copy(inviteLink, 'Invite link copied!')}>
                  🔗 Copy link
                </button>
              </span>
            </li>
            <li>
              <strong>Tell them the group PIN separately</strong>
              {group.hasGroupPin ? (
                <span className="small muted">
                  {' '}(say it, or send it in a different message). They type it after opening the link. For safety
                  it's stored scrambled, so it can't be shown here. If you forget it, set a new one.
                </span>
              ) : (
                <p className="hint">⚠️ No group PIN yet, so anyone with the link can join. Set one now.</p>
              )}
              {!showPinForm ? (
                <button className="btn btn-ghost small-btn" onClick={() => setShowPinForm(true)}>
                  🔢 {group.hasGroupPin ? 'Change group PIN' : 'Set group PIN'}
                </button>
              ) : (
                <div className="group-pin-form">
                  <SecretForm
                    label="group PIN"
                    mode="set"
                    submitText="Save group PIN"
                    hint={group.hasGroupPin ? "The old group PIN stops working. People who've already joined stay in." : undefined}
                    onCancel={() => setShowPinForm(false)}
                    onSubmit={async (pin) => {
                      setGroup(await api.post(`/groups/${gid}/group-pin`, { pin }));
                      setShowPinForm(false);
                      setCopied('Group PIN saved ✓');
                      setTimeout(() => setCopied(''), 4000);
                    }}
                  />
                </div>
              )}
            </li>
          </ol>
          {copied && <p className="small copied">{copied}</p>}

          <details className="code-details">
            <summary>Group code (for typing in instead of using the link)</summary>
            <span className="join-code" aria-label="Group code">{group.joinCode}</span>
            <span className="row share-actions">
              <button className="btn btn-ghost small-btn" onClick={() => copy(group.joinCode, 'Code copied!')}>📋 Copy code</button>
              <button className="btn btn-ghost small-btn" onClick={newCode} title="The old link and code stop working">
                🔄 New link &amp; code
              </button>
            </span>
          </details>
        </div>
      ) : (
        <div className="card organizer-bar">
          {!showOrgLogin ? (
            <>
              <span className="muted">
                {group.hasOrganizer
                  ? 'Organiser? Log in to add people, set families and run the draw.'
                  : 'This group has no organiser password yet. The organiser should set one now.'}
              </span>
              <button className="btn btn-ghost small-btn" onClick={() => setShowOrgLogin(true)}>
                🔑 {group.hasOrganizer ? 'Organiser login' : 'Set organiser password'}
              </button>
            </>
          ) : (
            <div className="organizer-login">
              <h3>{group.hasOrganizer ? '🔑 Organiser login' : '🔑 Set the organiser password'}</h3>
              <SecretForm
                label="password"
                minLength={6}
                mode={group.hasOrganizer ? 'enter' : 'set'}
                submitText={group.hasOrganizer ? 'Log in' : 'Save password'}
                onCancel={() => setShowOrgLogin(false)}
                onSubmit={async (password) => {
                  await session.loginOrganizer(gid, password);
                  setShowOrgLogin(false);
                  setGroup(await api.get(`/groups/${gid}`));
                }}
              />
            </div>
          )}
        </div>
      )}

      <div className="grid-2">
        {/* Members */}
        <div className="card">
          <div className="row between">
            <h2>🧑‍🎄 The group</h2>
            {org && (
              <button
                className="btn btn-green"
                onClick={() => setShowFamily(true)}
                disabled={group.members.length === 0}
              >
                👪 Enter family
              </button>
            )}
          </div>

          {org && (
            <form className="row" onSubmit={addMember}>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Add a name" />
              <button className="btn btn-red" type="submit">Add</button>
            </form>
          )}

          {group.members.length === 0 ? (
            <p className="muted">No one here yet. Add some names!</p>
          ) : (
            <ul className="member-list">
              {group.members.map((m) => (
                <li key={m.id}>
                  <span className="member-name">{m.name}</span>
                  {m.family && <span className="tag">{m.family}</span>}
                  {m.rolled && <span className="tag rolled-tag" title="Has their Secret Santa">🎲 rolled</span>}
                  {m.claimed && <span className="muted small" title="Has set a PIN">🔒</span>}
                  <span className="muted small" title="Wishlist items">🎁 {m.wishlistCount}</span>
                  {org && m.claimed && (
                    <button className="link-btn" onClick={() => resetPin(m)} title={`Clear ${m.name}'s PIN so they can set a new one`}>
                      reset PIN
                    </button>
                  )}
                  {org && (
                    <button className="icon-btn" onClick={() => removeMember(m)} aria-label={`Remove ${m.name}`}>
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {families.length > 0 && (
            <>
              <h3>Families</h3>
              <ul className="family-list">
                {families.map((f) => (
                  <li key={f.name}>
                    <span>
                      <strong>{f.name}:</strong> {f.members.join(', ')}
                    </span>
                    {org && (
                      <button
                        className="icon-btn"
                        aria-label={`Remove family ${f.name}`}
                        onClick={() => run(() => api.del(`/groups/${gid}/families/${encodeURIComponent(f.name)}`))}
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* Draw */}
        <div className="card draw-card">
          <h2>🎲 Roll names</h2>
          <p className="muted">
            Everyone rolls for their own Secret Santa: tap <strong>"Who are you?"</strong>, pick your name and
            hit <strong>Roll</strong>. Nobody gets themselves, and nobody can get stuck at the end.
          </p>

          {total >= 2 && (
            <div className="roll-progress" aria-label={`${group.rolledCount} of ${total} have rolled`}>
              <div className="roll-progress-bar" style={{ width: `${(group.rolledCount / total) * 100}%` }} />
              <span>{group.rolledCount} of {total} rolled</span>
            </div>
          )}

          <label className={`toggle ${!org ? 'locked' : ''}`}>
            <input
              type="checkbox"
              checked={group.excludeFamily}
              disabled={!org}
              onChange={(e) => setExcludeFamily(e.target.checked)}
            />
            <span className="toggle-track"><span className="toggle-thumb" /></span>
            <span>
              <strong>Do not include family {group.excludeFamily ? '(on for everyone)' : ''}</strong>
              <br />
              <small className="muted">
                {!org
                  ? group.excludeFamily
                    ? 'Turned on by the organiser: nobody rolls someone from their own family.'
                    : 'Off for the group, but anyone can tick "Don\'t give me anyone from my family" on their own page when they roll.'
                  : group.started
                    ? "You can change this any time. It applies to people who haven't rolled yet; anyone who already rolled keeps their match."
                    : "People won't roll someone from their own family. Members can also choose this just for themselves."}
              </small>
            </span>
          </label>
          {org && group.excludeFamily && families.length === 0 && (
            <p className="hint">Tip: use "Enter family" to set up families first.</p>
          )}

          {/* Group currency: prices, totals and the gift budget for everyone */}
          <div className="currency-setting">
            <strong>💱 Currency &amp; gift budget</strong>
            {org ? (
              <>
                <CurrencySelect
                  includeNone
                  value={group.currency}
                  onChange={(c) => run(() => api.put(`/groups/${gid}/currency`, { currency: c }))}
                  aria-label="Group currency"
                />
                <small className="muted">
                  {group.currency
                    ? `Everyone sees prices in ${currencyName(group.currency)}, and gifts must be under ${formatMoney(GIFT_BUDGET, group.currency, { whole: true })}.`
                    : 'Right now each person sees prices in their own currency, with a budget of 100 of it. Pick a currency so everyone has the same budget.'}
                </small>
              </>
            ) : (
              <small className="muted">
                {group.currency
                  ? `The organiser set the group currency to ${currencyName(group.currency)}: gifts are under ${formatMoney(GIFT_BUDGET, group.currency, { whole: true })}.`
                  : `Prices show in your own currency (${personalCurrency}), with gifts under ${formatMoney(GIFT_BUDGET, personalCurrency, { whole: true })}.`}
              </small>
            )}
          </div>

          {drawing && (
            <NameSpinner
              names={names}
              final="🎉 Names drawn! 🎉"
              onDone={() => {
                setDrawing(false);
                setJustDrawn(true);
              }}
            />
          )}

          {org && !drawing && !group.drawn && (
            <div className="organiser-draw">
              <p className="small muted">As organiser you can also draw for people instead:</p>
              <button className="btn btn-ghost" onClick={draw} disabled={total < 2}>
                {group.started
                  ? `🎁 Draw the remaining ${total - group.rolledCount}`
                  : "🎁 Draw everyone's names now"}
              </button>
            </div>
          )}

          {group.drawn && !drawing && (
            <div className="success">
              {justDrawn ? '🎉 Names drawn! ' : '✔ Everyone has their Secret Santa! '}
              Tap <strong>"Who are you?"</strong> to see who you're buying for.
              {group.excludeFamily && <div className="small">Family members were kept apart.</div>}
            </div>
          )}

          {org && group.started && !drawing && (
            <button
              className="btn btn-ghost small-btn"
              onClick={() =>
                confirm("Reset the draw? Everyone's rolls will be cleared and they'll need to roll again.") &&
                run(() => api.del(`/groups/${gid}/draw`))
              }
            >
              Reset draw
            </button>
          )}
        </div>
      </div>

      {/* Organiser only: check the draw without seeing names (needs the password each time) */}
      {org && <DrawCheck gid={gid} onGroupChanged={async () => setGroup(await api.get(`/groups/${gid}`))} />}

      <div className="danger-zone">
        <button className="btn btn-ghost" onClick={forgetGroup}>Forget this group on this device</button>
        {org && <button className="btn btn-ghost" onClick={deleteGroup}>🗑 Delete group</button>}
      </div>

      {showFamily && (
        <FamilyModal
          members={group.members}
          families={families.map((f) => f.name)}
          onClose={() => setShowFamily(false)}
          onSave={async (name, memberIds) =>
            setGroup(await api.post(`/groups/${gid}/families`, { name, memberIds }))
          }
        />
      )}
    </>
  );
}
