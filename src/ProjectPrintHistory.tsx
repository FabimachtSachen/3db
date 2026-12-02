import {invoke} from '@tauri-apps/api/core';
import {useEffect, useState} from 'react';

const outcomes = {success: 'Erfolgreich', partial: 'Teilweise gelungen', failed: 'Fehlgeschlagen'};
type Outcome = keyof typeof outcomes;
type PrintEntry = {id: string; variantName: string; material: string; profile: string; notes: string; outcome: Outcome; createdAt: string};

export default function ProjectPrintHistory({id, variants}: {id: string; variants: {id: string; name: string}[]}) {
  const [opened, setOpened] = useState(false);
  const [entries, setEntries] = useState<PrintEntry[]>([]);
  const [variantId, setVariantId] = useState('');
  const [material, setMaterial] = useState('');
  const [profile, setProfile] = useState('');
  const [notes, setNotes] = useState('');
  const [outcome, setOutcome] = useState<Outcome>('success');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    setLoading(true);
    void invoke<PrintEntry[]>('list_print_entries', {id}).then(rows => {
      if (active) setEntries(rows);
    }).catch(error => { if (active) setError(String(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => {active = false;};
  }, [id, opened]);

  async function save() {
    setBusy(true);
    setError('');
    try {
      setEntries(await invoke<PrintEntry[]>('append_print_entry', {
        id, input: {variantId: variantId || null, material, profile, outcome, notes},
      }));
      setNotes('');
    } catch (error) {
      setError(String(error));
    } finally {setBusy(false);}
  }

  return <section className="project-print-history">
    <button type="button" className="project-section-toggle" aria-expanded={opened} disabled={busy}
      onClick={() => setOpened(!opened)}>
      <span className="project-disclosure-icon" aria-hidden="true">›</span> Druckhistorie
    </button>
    {opened && <>
      <form className="project-editor project-editor-print" onSubmit={event => {event.preventDefault(); void save();}}>
        <label>Variante <select value={variantId} onChange={e => setVariantId(e.target.value)}>
          <option value="">Allgemein</option>
          {variants.map(variant => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
        </select></label>
        <label>Material <input value={material} required maxLength={120} onChange={e => setMaterial(e.target.value)} placeholder="z. B. PETG" /></label>
        <label>Druckprofil <input value={profile} maxLength={200} onChange={e => setProfile(e.target.value)} placeholder="z. B. P1S · 0,20 mm" /></label>
        <label>Ergebnis <select value={outcome} onChange={e => setOutcome(e.target.value as Outcome)}>
          {Object.entries(outcomes).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>
        <label className="project-editor-wide">Notizen <textarea rows={2} value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} /></label>
        <div className="project-editor-actions">
          <button type="submit" className="btn primary" disabled={loading || busy || !material.trim()}>Druck eintragen</button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {entries.length ? <ul>{entries.map(entry => <li key={entry.id}>
        <strong>{entry.variantName || 'Allgemein'} · {entry.material} · {outcomes[entry.outcome]}</strong>
        <p>{new Date(entry.createdAt).toLocaleString('de-DE')}{entry.profile && ' · ' + entry.profile}</p>
        {entry.notes && <p>{entry.notes}</p>}
      </li>)}</ul> : <p>{loading ? 'Druckhistorie wird geladen …' : 'Noch keine Drucke eingetragen.'}</p>}
    </>}
  </section>;
}
