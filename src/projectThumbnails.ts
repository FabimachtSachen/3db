import {invoke} from '@tauri-apps/api/core';
import type {Model, PreviewSource} from './modelGeometry';

export async function loadProjectModel(id: string, cancelled = () => false, preferred?: string) {
  const {parseModel} = await import('./modelGeometry');
  const [selection, candidates] = await Promise.all([
    invoke<string | null>('get_project_preview_selection', {id}),
    invoke<string[]>('list_model_preview_candidates', {id}),
  ]);
  if (selection && !candidates.includes(selection)) {
    throw Error('Die gewählte Vorschaudatei fehlt. Wähle eine andere Datei oder die automatische Auswahl.');
  }
  const paths = preferred && candidates.includes(preferred)
    ? [preferred, ...candidates.filter(path => path !== preferred)] : candidates;
  for (const relativePath of selection ? [selection] : paths) {
    if (cancelled()) return;
    try {
      const source = await invoke<PreviewSource>('read_model_preview', {id, relativePath});
      if (cancelled()) return;
      return {model: parseModel(source), relativePath, selection};
    } catch (error) {
      if (selection) throw error;
      console.debug('Project preview candidate skipped', error);
    }
  }
}

export async function prerenderProject(id: string) {
  const source = await loadProjectModel(id);
  if (!source) return false;
  const dataUrl = await renderModelThumbnail(source.model, 320, 200);
  const image = Array.from(atob(dataUrl.slice('data:image/png;base64,'.length)), char => char.charCodeAt(0));
  await invoke('save_project_thumbnail', {id, image, selection: source.selection});
  return true;
}

export async function renderModelThumbnail(
  model: Model, width: number, height: number, tint?: readonly [number, number, number],
) {
  const {createModelRenderer} = await import('./modelRenderer');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed', left: '-1000px', top: '0', width: width + 'px', height: height + 'px',
  });
  document.body.append(canvas);
  let renderer: ReturnType<typeof createModelRenderer> | undefined;
  let timeout: number | undefined;
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      timeout = window.setTimeout(() => reject(Error('Zeitlimit beim Rendern erreicht')), 10000);
      renderer = createModelRenderer(canvas, model, reject, {
        interactive: false,
        tint,
        onFirstFrame: () => {
          try { resolve(canvas.toDataURL('image/png')); } catch (error) { reject(error); }
        },
      });
    });
    if (!dataUrl.startsWith('data:image/png;base64,')) throw Error('Vorschaubild konnte nicht erzeugt werden');
    return dataUrl;
  } finally {
    window.clearTimeout(timeout);
    renderer?.dispose();
    if (renderer) canvas.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  }
}
