import {invoke} from '@tauri-apps/api/core';
import {useEffect, useState} from 'react';
import {compareSnapshots} from './versionDiff';
import type {FileDifference, SnapshotFile} from './versionDiff';

const labels = {added: 'Neu', modified: 'Geändert', removed: 'Entfernt'};

export default function ProjectVersionComparison({versions}: {
  versions: {id: string; label: string}[];
}) {
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [opened, setOpened] = useState(false);
  const [result, setResult] = useState<FileDifference[]>();
  const [error, setError] = useState('');
  const older = versions.some(version => version.id === before) ? before : versions[1]?.id;
  const newer = versions.some(version => version.id === after) ? after : versions[0]?.id;

  useEffect(() => {
    setResult(undefined);
    setError('');
    if (!opened || !older || !newer || older === newer) return;
    let active = true;
    void Promise.all([older, newer].map(versionId => invoke<SnapshotFile[]>('list_version_files', {versionId})))
      .then(([source, destination]) => { if (active) setResult(compareSnapshots(source, destination)); })
      .catch(error => { if (active) setError(String(error)); });
    return () => {active = false;};
  }, [opened, older, newer]);

  if (versions.length < 2) return null;
  return <section className="project-preview-settings">
    <button className="btn" aria-expanded={opened} onClick={() => setOpened(!opened)}>Versionen vergleichen</button>
    {opened && <>
      <div className="buttons">
        <label>Ausgangsversion <select value={older} onChange={e => setBefore(e.target.value)}>
          {versions.map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
        </select></label>
        <label>Zielversion <select value={newer} onChange={e => setAfter(e.target.value)}>
          {versions.map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
        </select></label>
      </div>
      {error ? <p role="alert">{error}</p> : older === newer ? <p>Wähle zwei verschiedene Versionen.</p>
        : !result ? <p role="status">Vergleich läuft …</p> : !result.length ? <p>Keine Dateiunterschiede.</p>
        : <ul>{result.map(file => <li key={file.path}><strong>{labels[file.kind]}</strong> · {file.path}</li>)}</ul>}
    </>}
  </section>;
}
