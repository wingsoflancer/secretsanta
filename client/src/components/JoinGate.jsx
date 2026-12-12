import { useEffect, useRef, useState } from 'react';
import { go } from '../router.js';
import { useSession } from '../session.jsx';
import JoinForm from './JoinForm.jsx';

/** Shows its children only once this browser has joined the group; otherwise asks to join. */
export function GroupGate({ gid, children }) {
  const { loaded, hasAccess } = useSession();
  if (!loaded) return <div className="card"><p>Loading… 🎄</p></div>;
  if (hasAccess(gid)) return children;
  return (
    <div className="card login-card">
      <h2>🔒 This group is private</h2>
      <p className="muted">
        Open the invite link your organiser sent you, or enter the group code and group PIN here.
      </p>
      <JoinForm onJoined={(g) => g.id !== gid && go(`/g/${g.id}/who`)} />
    </div>
  );
}

/** Invite links (#/join/CODE): "You're invited to …", then just the group PIN. */
export function JoinLink({ code }) {
  const { join } = useSession();
  const [state, setState] = useState({ step: 'checking' }); // checking | pin | error
  const asked = useRef(false); // only ask once (React may run effects twice in development)

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    // Ask without a PIN: groups that have one tell us their name and ask for it
    join(code)
      .then((g) => go(`/g/${g.id}/who`)) // older group without a group PIN
      .catch((e) =>
        setState(e.data?.needPin ? { step: 'pin', groupName: e.data.groupName } : { step: 'error', error: e.message })
      );
  }, [code, join]);

  if (state.step === 'checking') return <div className="card"><p>Opening your invite… 🎄</p></div>;

  if (state.step === 'error') {
    return (
      <div className="card login-card">
        <h2>🔒 This invite link doesn't work</h2>
        <p className="error">{state.error}</p>
        <p className="muted">Ask your organiser for a new link, or enter the group code and PIN:</p>
        <JoinForm onJoined={(g) => go(`/g/${g.id}/who`)} />
      </div>
    );
  }

  return (
    <div className="card login-card invite-card">
      <div className="invite-emoji">🎁</div>
      <h2>You're invited to<br /><span className="invite-group">{state.groupName}</span></h2>
      <p className="muted">
        Enter the <strong>group PIN</strong> your organiser gave you. Then you'll pick your name and set your own PIN.
      </p>
      <JoinForm fixedCode={code} submitText="Join the group" onJoined={(g) => go(`/g/${g.id}/who`)} />
    </div>
  );
}
