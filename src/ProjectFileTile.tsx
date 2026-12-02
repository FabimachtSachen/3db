import {invoke} from '@tauri-apps/api/core';
import {Box, File, Image as ImageIcon} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {PreviewSource} from './modelGeometry';
import {renderModelThumbnail} from './projectThumbnails';

const modelColors: Record<string, readonly [number, number, number]> = {
  '3mf': [0.28, 0.79, 0.64],
  stl: [0.30, 0.64, 0.91],
  obj: [0.70, 0.55, 0.94],
};
const imageFormats = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const thumbnails = new Map<string, string>();
let renderQueue: Promise<void> = Promise.resolve();

async function rasterThumbnail(bytes: ArrayBuffer) {
  const image = await createImageBitmap(new Blob([bytes]));
  try {
    const scale = Math.min(1, 200 / image.width, 125 / image.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw Error('Bildvorschau nicht verfügbar.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {image.close();}
}

async function createThumbnail(id: string, path: string, format: string, isActive: () => boolean) {
  if (imageFormats.has(format)) {
    const bytes = await invoke<ArrayBuffer>('read_project_tile_image', {id, relativePath: path});
    return isActive() ? rasterThumbnail(bytes) : undefined;
  }
  const {parseModel} = await import('./modelGeometry');
  if (!isActive()) return;
  const source = await invoke<PreviewSource>('read_model_preview', {id, relativePath: path});
  if (!isActive()) return;
  return renderModelThumbnail(parseModel(source), 200, 125, modelColors[format]);
}

export default function ProjectFileTile({id, path, extension, revision, sizeLabel, selected, onSelect}: {
  id: string;
  path: string;
  extension: string;
  revision: string;
  sizeLabel: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const tile = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [image, setImage] = useState<string>();
  const format = extension.toLowerCase();
  const model = Object.hasOwn(modelColors, format);
  const raster = imageFormats.has(format);
  const cacheKey = JSON.stringify([id, path, revision]);

  useEffect(() => {
    if (!tile.current || !(model || raster)) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, [model, raster]);

  useEffect(() => {
    if (!visible || !(model || raster)) {
      setImage(undefined);
      return;
    }
    let active = true;
    const cached = thumbnails.get(cacheKey);
    if (cached) {
      thumbnails.delete(cacheKey);
      thumbnails.set(cacheKey, cached);
      setImage(cached);
    } else {
      setImage(undefined);
      // Only one hidden WebGL canvas and one model load at a time.
      renderQueue = renderQueue.then(async () => {
        if (!active) return;
        const url = await createThumbnail(id, path, format, () => active);
        if (!url || !active) return;
        if (thumbnails.size >= 96) {
          const oldest = thumbnails.keys().next().value;
          if (oldest) thumbnails.delete(oldest);
        }
        thumbnails.set(cacheKey, url);
        setImage(url);
      }).catch(() => { /* Unsupported or oversized files keep their type icon. */ });
    }
    return () => {active = false;};
  }, [visible, model, raster, id, path, cacheKey, format]);

  const color = model ? format : raster ? 'image' : format === 'pdf' ? 'pdf'
    : ['step', 'stp', 'f3d', '3ds', 'blend', 'fcstd'].includes(format) ? 'cad'
    : format === 'gcode' ? 'gcode' : 'other';
  return <button ref={tile} type="button" className="project-file-tile" data-format={color}
    title={path} aria-label={path + ' · ' + (format.toUpperCase() || 'Datei')} aria-pressed={selected} onClick={onSelect}>
    <span className="file-tile-cover">
      {image ? <img src={image} alt="" draggable={false}/> :
        model || color === 'cad' ? <Box aria-hidden="true" size={27}/> :
          raster ? <ImageIcon aria-hidden="true" size={27}/> : <File aria-hidden="true" size={27}/>}
      <span className="file-tile-badge">{format.toUpperCase() || 'Datei'}</span>
    </span>
    <span className="file-tile-name">{path.split('/').pop()}</span>
    <small>{sizeLabel}</small>
  </button>;
}
