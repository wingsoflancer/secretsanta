import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import SecretForm from './SecretForm.jsx';
import { useGroupCurrency } from '../currency.jsx';

const COLORS = ['red', 'green', 'gold'];

export default function WhoAreYou({ gid }) {
  const { isMe, memberIn, loginMember, logout } = useSession();
  const [group, setGroup] = useState(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(null); // member waiting for their PIN
  useGroupCurrency(group?.currency);

  useEffect(() => {
    api.get(`/groups/${gid}`).then(setGroup).catch((e) => setError(e.message));
  }, [gid]);

  if (!group) {
    return <div className="card">{error ? <p className="error">{error}</p> : <p>Loading… 🎄</p>}</div>;
  }

  const current = group.members.find((m) => m.id === memberIn(gid));
  const openPage = (m) => go(`/g/${gid}/me/${m.id}`);
  const pick = (m) => (isMe(gid, m.id) ? openPage(m) : setPicked(m));

  return (
    <>
      <a href={`#/g/${gid}`} className="back">← Back to {group.name}</a>
      <section className="hero">
        <h1>Who are you?</h1>
        <p>Tap your gift tag and enter your PIN. Your page, and who you're buying for, is only for you. 🤫</p>
      </section>

      {current && (
        <div className="card logged-in-bar">
          <span>
            You're logged in as <strong>{current.name}</strong> on this device.
          </span>
          <span className="row" style={{ margin: 0 }}>
            <button className="btn btn-green" onClick={() => openPage(current)}>Go to my page</button>
            <button className="btn btn-ghost" onClick={() => logout(gid)}>Log out</button>
          </span>
        </div>
      )}

      {group.members.length === 0 ? (
        <div className="card">
          <p className="muted">This group has no one in it yet.</p>
        </div>
      ) : (
        <div className="tag-grid">
          {group.members.map((m, i) => (
            <button key={m.id} className={`gift-tag ${COLORS[i % COLORS.length]}`} onClick={() => pick(m)}>
              <span className="gift-tag-hole" />
              <span className="gift-tag-to">To:</span>
              <span className="gift-tag-name">{m.name}</span>
              {m.family && <span className="gift-tag-family">{m.family}</span>}
              <span className="gift-tag-status">
                {isMe(gid, m.id) ? '⭐ you' : m.claimed ? '🔒 PIN set' : '✨ new: set a PIN'}
              </span>
            </button>
          ))}
        </div>
      )}

      {picked && (
        <div className="modal-backdrop" onClick={() => setPicked(null)}>
          <div className="card modal" onClick={(e) => e.stopPropagation()}>
            <h2>{picked.claimed ? `Hi ${picked.name}! 🎅` : `Welcome, ${picked.name}! 🎄`}</h2>
            <p className="muted">
              {picked.claimed
                ? 'Enter your PIN to open your page.'
                : "Choose a PIN so nobody else can open your page. You'll need it every time you log in on a new device, so pick something you'll remember."}
            </p>
            <SecretForm
              mode={picked.claimed ? 'enter' : 'set'}
              hint={
                picked.claimed
                  ? 'Forgot it? Ask the organiser to reset your PIN.'
                  : 'Not you? Close this and pick your own name. Whoever sets the PIN first owns the name.'
              }
              submitText={picked.claimed ? 'Open my page' : 'Save PIN & open my page'}
              onCancel={() => setPicked(null)}
              onSubmit={async (pin) => {
                await loginMember(gid, picked.id, pin);
                openPage(picked);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
