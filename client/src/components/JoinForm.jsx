import { useState } from 'react';
import { useSession } from '../session.jsx';

// Shows typed codes as XXXX-XXXX (no look-alike characters are used in codes)
export const formatCode = (s) => {
  const raw = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
};

/**
 * Join a group with its code and group PIN.
 * With `fixedCode` (from an invite link) only the group PIN is asked for.
 * Calls onJoined({ id, name }) when it works.
 */
export default function JoinForm({ fixedCode, onJoined, submitText = 'Join group' }) {
  const { join } = useSession();
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const useCode = fixedCode || code;
    if (!fixedCode && useCode.replace('-', '').length < 8) return setError('Group codes have 8 characters, like SNOW-4K7P.');
    if (fixedCode && !pin.trim()) return setError('Enter the group PIN your organiser gave you.');
    setBusy(true);
    try {
      // An empty PIN is sent as "none": the server says if this group needs one
      onJoined(await join(useCode, pin.trim() ? pin : undefined));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="join-form" onSubmit={submit}>
      {!fixedCode && (
        <label>
          Group code
          <input
            className="code-input"
            value={code}
            onChange={(e) => setCode(formatCode(e.target.value))}
            placeholder="XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
        </label>
      )}
      <label>
        Group PIN
        <input
          className="pin-input"
          type={show ? 'text' : 'password'}
          inputMode="numeric"
          autoComplete="off"
          autoFocus={!!fixedCode}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="••••"
        />
      </label>
      <label className="show-secret">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show PIN
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn btn-red btn-big" type="submit" disabled={busy}>
        {busy ? 'Checking…' : `🎄 ${submitText}`}
      </button>
    </form>
  );
}
