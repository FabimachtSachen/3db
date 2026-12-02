import {invoke} from '@tauri-apps/api/core';
import {useEffect, useRef, useState} from 'react';
import type {PointerEvent, ReactNode} from 'react';
import type {Model, PreviewSource} from './modelGeometry';
import type {createModelRenderer} from './modelRenderer';

export default function ProjectModelCover({projectId, children}: {
  projectId: string;
  children: ReactNode;
}) {
  const [hovering, setHovering] = useState(false);
  const [visible, setVisible] = useState(false);
  const [initialRenderDone, setInitialRenderDone] = useState(false);
  const [thumbnail, setThumbnail] = useState<string>();
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = useRef<HTMLSpanElement>(null);
  const viewer = useRef<ReturnType<typeof createModelRenderer> | null>(null);
  const horizontalPosition = useRef(0);
  const hasThumbnail = useRef(false);
  const cachedModelPath = useRef<string | undefined>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const pointerInside = useRef(false);
  const renderModel = visible && (!initialRenderDone || hovering);

  useEffect(() => {
    const element = cover.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!renderModel) return;
    const element = canvas.current;
    if (!element) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const [{parseModel}, renderer] = await Promise.all([
          import('./modelGeometry'),
          import('./modelRenderer'),
        ]);
        if (cancelled) return;
        const candidates = await invoke<string[]>('list_model_preview_candidates', {id: projectId});
        const preferred = cachedModelPath.current;
        if (preferred && candidates.includes(preferred)) {
          candidates.splice(candidates.indexOf(preferred), 1);
          candidates.unshift(preferred);
        }
        let model: Model | undefined;
        for (const relativePath of candidates) {
          if (cancelled) return;
          try {
            const source = await invoke<PreviewSource>('read_model_preview', {id: projectId, relativePath});
            if (cancelled) return;
            model = parseModel(source);
            cachedModelPath.current = relativePath;
            break;
          } catch {
            // A readable file can still exceed the geometry limit or fail to parse.
          }
        }
        if (cancelled) return;
        if (!model) {
          setUnavailable(candidates.length > 0);
          setInitialRenderDone(true);
          return;
        }
        setUnavailable(false);
        viewer.current = renderer.createModelRenderer(element, model, () => {
          setUnavailable(true);
          setReady(false);
          setInitialRenderDone(true);
        }, {
          interactive: false,
          onFirstFrame: () => {
            try {
              if (!hasThumbnail.current) {
                setThumbnail(element.toDataURL('image/webp', 0.8));
                hasThumbnail.current = true;
              }
            } finally {
              if (pointerInside.current) viewer.current?.setHorizontalOrbit(horizontalPosition.current);
              setReady(true);
              setInitialRenderDone(true);
            }
          },
        });
      } catch {
        // Projects without previewable geometry keep their regular cover.
        if (!cancelled) {
          setUnavailable(true);
          setReady(false);
          setInitialRenderDone(true);
        }
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (viewer.current) {
        viewer.current.dispose();
        element.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
      }
      viewer.current = null;
      setReady(false);
    };
  }, [renderModel, projectId]);

  function followPointer(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType !== 'mouse') return;
    pointerInside.current = true;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return;
    horizontalPosition.current = 2 * (event.clientX - bounds.left) / bounds.width - 1;
    viewer.current?.setHorizontalOrbit(horizontalPosition.current);
    setHovering(true);
  }

  return <span ref={cover} className="cover" title={unavailable ? 'Keine darstellbare 3D-Vorschau verfügbar' : undefined}
    onPointerEnter={followPointer} onPointerMove={followPointer}
    onPointerLeave={() => {pointerInside.current = false; setHovering(false)}}>
    {children}
    {thumbnail && <img className="cover-model-image" src={thumbnail} alt="" draggable={false}/>}
    {renderModel && <canvas ref={canvas} className={'cover-model-image' + (ready && hovering ? '' : ' cover-model-pending')} aria-hidden="true"/>}
  </span>;
}
