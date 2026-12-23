import {invoke} from '@tauri-apps/api/core';
import {useEffect, useState} from 'react';
import {prerenderProject} from './projectThumbnails';

export default function ProjectPreviewSettings({id, fileRevision, busy, onUpdate}: {
  id: string;
  fileRevision: string;
  busy: boolean;
  onUpdate: () => void;
}) {
  const [files, setFiles] = useState<string[]>([]);
  const [selection, setSelection] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      invoke<string[]>('list_model_preview_candidates', {id}),
      invoke<string | null>('get_project_preview_selection', {id}),
    ]).then(([paths, selected]) => {
      if (!active) return;
      setFiles(paths);
      setSelection(selected ?? '');
      setLoading(false);
    }).catch(error => {
      if (active) setMessage(String(error));
    });
    return () => {active = false;};
  }, [id, fileRevision]);

  async function update(next?: string) {
    setWorking(true);
    setMessage('');
    let changed = false;
    try {
      if (next !== undefined) {
        await invoke('set_project_preview_selection', {id, relativePath: next || null});
        setSelection(next);
        changed = true;
      }
      if (await prerenderProject(id)) {
        changed = true;
        setMessage('Vorschaubild aktualisiert.');
      } else {
        setMessage('Keine darstellbare Modelldatei gefunden.');
      }
    } catch (error) {
      setMessage(changed ? `Dateiauswahl gespeichert. Vorschau konnte nicht erzeugt werden: ${error}` : String(error));
    } finally {
      if (changed) onUpdate();
      setWorking(false);
    }
  }

  const disabled = loading || working || busy;
  return <div className="project-preview-settings">
    <label htmlFor="project-preview-file">Vorschaudatei für die Projektkachel</label>
    <div className="buttons">
      <select id="project-preview-file" value={selection} disabled={disabled}
        onChange={event => void update(event.target.value)}>
        <option value="">Automatisch (3MF, STL, OBJ)</option>
        {selection && !files.includes(selection) && <option value={selection} disabled>{selection} (fehlt)</option>}
        {files.map(file => <option key={file} value={file}>{file}</option>)}
      </select>
      <button className="btn" disabled={disabled || !files.length} onClick={() => void update()}>
        {working ? 'Vorschau wird erstellt …' : 'Vorschau aktualisieren'}
      </button>
    </div>
    {message && <p role="status">{message}</p>}
  </div>;
}
