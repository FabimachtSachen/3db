import {invoke} from '@tauri-apps/api/core';
import {useEffect, useState} from 'react';

type PrintInfo = {fields: Record<string, string>; sources: string[]; warnings: string[]};

export default function SelectedFilePrintInfo({id, path, revision}: {
  id: string;
  path: string;
  revision: string;
}) {
  const [info, setInfo] = useState<PrintInfo>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setInfo(undefined);
    setError('');
    void invoke<PrintInfo>('inspect_3mf', {id, relativePath: path})
      .then(result => {if (active) setInfo(result);})
      .catch(error => {if (active) setError(String(error));});
    return () => {active = false;};
  }, [id, path, revision]);

  return <section className="selected-print-info">
    <h3>3MF-Druckinformationen</h3>
    {error ? <p role="alert">{error}</p> : !info ? <p role="status">3MF-Datei wird gelesen …</p> : <>
      {Object.keys(info.fields).length ? Object.entries(info.fields).map(([field, value]) =>
        <div className="info" key={field}><span>{field}</span><strong>{value}</strong></div>)
        : <p>Keine Druckinformationen in dieser Datei gefunden.</p>}
      {!!(info.sources.length || info.warnings.length) && <details>
        <summary>Quellen und Hinweise</summary>
        {!!info.sources.length && <p>{info.sources.join(', ')}</p>}
        {info.warnings.map((warning, index) => <p key={index}>{warning}</p>)}
      </details>}
    </>}
  </section>;
}
