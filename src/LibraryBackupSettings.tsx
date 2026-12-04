import {invoke} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {useState} from 'react';

type Operation = 'create' | 'verify' | 'restore';

export default function LibraryBackupSettings({busy, onBusy}: {busy: boolean; onBusy: (busy: boolean) => void}) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function run(operation: Operation) {
    setError('');
    setMessage('');
    onBusy(true);
    try {
      const source = operation === 'create' ? null :
        await open({directory: true, title: '3db-Sicherung auswählen'});
      if (operation !== 'create' && typeof source !== 'string') return;
      const target = operation === 'verify' ? null :
        await open({directory: true, title: 'Leeren Zielordner auswählen'});
      if (operation !== 'verify' && typeof target !== 'string') return;
      setMessage('Sicherung wird bearbeitet …');
      if (operation === 'create') {
        await invoke('create_library_backup', {target});
        setMessage(`Sicherung erstellt und geprüft: ${target}`);
      } else if (operation === 'verify') {
        await invoke('verify_library_backup', {source});
        setMessage('Dateien und Datenbank der Sicherung sind geprüft.');
      } else {
        await invoke('restore_library_backup', {source, target});
        setMessage(`Testbibliothek wiederhergestellt: ${target}`);
      }
    } catch (error) {
      setMessage('');
      setError(String(error));
    } finally {onBusy(false);}
  }

  return <section className="panel settings">
    <h2>Sicherung & Wiederherstellung</h2>
    <p>Die Sicherung enthält Projektdateien, Datenbank, Versionen, Druckhistorie und Vorschaubilder. Eine Testwiederherstellung legt eine separate Bibliothek an.</p>
    <div className="buttons">
      <button className="btn" disabled={busy} onClick={() => void run('create')}>Sicherung erstellen</button>
      <button className="btn" disabled={busy} onClick={() => void run('verify')}>Sicherung prüfen</button>
      <button className="btn" disabled={busy} onClick={() => void run('restore')}>Testweise wiederherstellen</button>
    </div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
