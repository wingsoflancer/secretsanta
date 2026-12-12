import { useRef, useState } from 'react';
import { api } from '../api.js';
import SecretForm from './SecretForm.jsx';

const PROBLEM_LABELS = {
  self: 'has themselves',
  duplicate: 'shares a recipient with another Santa',
  family: 'got someone from their own family (rule was on)',
  choice: 'got someone from their own family (they asked not to)',
  unknown: 'matched with someone no longer in the group',
};

const icon = (ok) => (ok === true ? '✅' : ok === false ? '⚠️' : '➖');

/**
 * Organiser-only: check every match is correct without showing anyone's real name.
 * Needs the organiser password each time it runs.
 */
export default function DrawCheck({ gid, onGroupChanged }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const password = useRef(''); // kept only while the report is open, for "Run again" / "Re-roll"

  const run = async (pw) => {
    const r = await api.post(`/groups/${gid}/check`, { password: pw });
    password.current = pw;
    setReport(r);
    setError('');
  };

  const close = () => {
    password.current = '';
    setReport(null);
    setMessage('');
    setError('');
    setOpen(false);
  };

  const fix = async () => {
    const n = report.problemCount;
    if (!confirm(`Clear the ${n} problem ${n === 1 ? 'match' : 'matches'}? Those people will need to roll again. Nobody's name is shown.`)) return;
    setBusy(true);
    try {
      const r = await api.post(`/groups/${gid}/check/fix`, { password: password.current });
      setReport(r.report);
      setMessage(`Cleared ${r.cleared} ${r.cleared === 1 ? 'match' : 'matches'}. Those people will see the Roll button again on their page.`);
      onGroupChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const again = async () => {
    setBusy(true);
    setMessage('');
    try {
      await run(password.current);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card draw-check">
      <h2>🔍 Check the draw</h2>
      <p className="muted">
        Checks every match is correct (nobody has themselves, nobody has two Santas, and the family rules were followed)
        <strong> without showing anyone's real name</strong>. Each person gets a secret code name, reshuffled every
        time, so nobody, not even you, can tell who is who.
      </p>

      {!open && !report && (
        <button className="btn btn-green" onClick={() => setOpen(true)}>🔍 Check the draw</button>
      )}

      {open && !report && (
        <div className="check-login">
          <SecretForm
            label="organiser password"
            minLength={1}
            mode="enter"
            submitText="Run check"
            hint="For safety, the organiser password is needed every time."
            onCancel={close}
            onSubmit={run}
          />
        </div>
      )}

      {report && (
        <div className="check-report">
          <div className={`check-summary ${report.problemCount ? 'bad' : 'good'}`}>
            {report.problemCount
              ? `⚠️ ${report.problemCount} ${report.problemCount === 1 ? 'match needs' : 'matches need'} fixing`
              : report.rolled === report.total
                ? '🎉 All good! Every match is correct.'
                : `✅ No problems so far (${report.rolled} of ${report.total} have rolled)`}
          </div>

          <ul className="check-list">
            {report.checks.map((c) => (
              <li key={c.key} className={c.ok === false ? 'bad' : ''}>
                <span className="check-icon">{icon(c.ok)}</span>
                <span>
                  <strong>{c.label}</strong>
                  <br />
                  <small className="muted">{c.detail}</small>
                </span>
              </li>
            ))}
          </ul>

          <h3>Secret code names</h3>
          <p className="small muted">
            Each code name should appear <strong>once</strong> in each column: everyone gives one gift and gets one gift.
          </p>
          <div className="code-table-wrap">
            <table className="code-table">
              <thead>
                <tr>
                  <th>Secret Santa</th>
                  <th aria-hidden="true"></th>
                  <th>Buying for</th>
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.santa} className={r.status !== 'ok' && r.status !== 'waiting' ? 'bad' : ''}>
                    <td>{r.santa}</td>
                    <td aria-hidden="true">→</td>
                    <td>{r.giftFor || <span className="muted">not rolled yet</span>}</td>
                    <td>
                      {r.status === 'ok' && '✅'}
                      {r.status === 'waiting' && '⏳'}
                      {r.problems.length > 0 && (
                        <span className="row-problem">⚠️ {r.problems.map((p) => PROBLEM_LABELS[p] || p).join('; ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {message && <p className="success">{message}</p>}
          {error && <p className="error">{error}</p>}

          <div className="row check-actions">
            {report.problemCount > 0 && (
              <button className="btn btn-red" onClick={fix} disabled={busy}>
                🔄 Re-roll the affected people ({report.problemCount})
              </button>
            )}
            <button className="btn btn-ghost" onClick={again} disabled={busy}>↻ Run again</button>
            <button className="btn btn-ghost" onClick={close}>Hide</button>
          </div>
          <p className="small muted">Checked {new Date(report.checkedAt).toLocaleString()}.</p>
        </div>
      )}
    </div>
  );
}
