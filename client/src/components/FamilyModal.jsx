import { useState } from 'react';

export default function FamilyModal({ members, families, onSave, onClose }) {
  const [name, setName] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState('');

  // Picking an existing family name pre-ticks its members
  const changeName = (value) => {
    setName(value);
    const match = families.find((f) => f.toLowerCase() === value.trim().toLowerCase());
    if (match) {
      setSelected(
        new Set(members.filter((m) => m.family?.toLowerCase() === match.toLowerCase()).map((m) => m.id))
      );
    }
  };

  const toggle = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError('Give the family a name');
    if (selected.size === 0) return setError('Tick at least one person');
    try {
      await onSave(name.trim(), [...selected]);
      onClose();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>👪 Enter a family</h2>
        <p className="muted">
          People in the same family can be kept from drawing each other with the
          "Do not include family" option.
        </p>
        <label>
          Family name
          <input
            autoFocus
            list="family-names"
            value={name}
            onChange={(e) => changeName(e.target.value)}
            placeholder="e.g. The Johnsons"
          />
          <datalist id="family-names">
            {families.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </label>

        <p className="label">Who is in this family?</p>
        <div className="check-grid">
          {members.map((m) => (
            <label key={m.id} className={`check ${selected.has(m.id) ? 'on' : ''}`}>
              <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
              <span>{m.name}</span>
              {m.family && !selected.has(m.id) && <small className="muted">({m.family})</small>}
            </label>
          ))}
        </div>

        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-green" type="submit">
            Save family
          </button>
        </div>
      </form>
    </div>
  );
}
