import { useState } from 'react';

/**
 * A PIN or password form.
 *  mode="set":   choose a new secret (typed twice)
 *  mode="enter": type an existing one
 */
export default function SecretForm({ mode, label = 'PIN', minLength = 4, submitText, onSubmit, onCancel, hint }) {
  const [value, setValue] = useState('');
  const [confirmValue, setConfirmValue] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isPin = /PIN/.test(label);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (value.trim().length < minLength) return setError(`The ${label} needs at least ${minLength} characters.`);
    if (mode === 'set' && value !== confirmValue) return setError(`The two ${label}s don't match.`);
    setBusy(true);
    try {
      await onSubmit(value);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="secret-form" onSubmit={submit}>
      <label>
        {mode === 'set' ? `Choose a ${label}` : `Your ${label}`}
        <input
          type={show ? 'text' : 'password'}
          inputMode={isPin ? 'numeric' : undefined}
          autoComplete={mode === 'set' ? 'new-password' : 'current-password'}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={isPin ? '••••' : ''}
        />
      </label>
      {mode === 'set' && (
        <label>
          Type it again
          <input
            type={show ? 'text' : 'password'}
            inputMode={isPin ? 'numeric' : undefined}
            autoComplete="new-password"
            value={confirmValue}
            onChange={(e) => setConfirmValue(e.target.value)}
          />
        </label>
      )}
      <label className="show-secret">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show {label}
      </label>
      {hint && <p className="small muted">{hint}</p>}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn btn-red" type="submit" disabled={busy}>
          {busy ? 'Checking…' : submitText || (mode === 'set' ? `Save ${label}` : 'Log in')}
        </button>
      </div>
    </form>
  );
}
