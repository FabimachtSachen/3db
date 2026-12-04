import {invoke} from '@tauri-apps/api/core';
import {useEffect, useRef, useState} from 'react';
import type {PointerEvent, ReactNode} from 'react';
import {loadProjectModel} from './projectThumbnails';
import type {createModelRenderer} from './modelRenderer';

export default function ProjectModelCover({projectId, children}: {
  projectId: string;
  children: ReactNode;
}) {
  const [hovering, setHovering] = useState(false);
  const [visible, setVisible] = useState(false);
  const [cacheChecked, setCacheChecked] = useState(false);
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
  const renderModel = visible && cacheChecked && (!initialRenderDone || hovering);

  useEffect(() => {
    if (!visible || cacheChecked) return;
    let active = true;
    void invoke<number[] | null>('read_project_thumbnail', {id: projectId}).then(bytes => {
      if (!bytes || !active) return;
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      setThumbnail('data:image/png;base64,' + btoa(binary));
      hasThumbnail.current = true;
      setInitialRenderDone(true);
    }).catch(() => {}).finally(() => { if (active) setCacheChecked(true); });
    return () => {active = false;};
  }, [visible, cacheChecked, projectId]);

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
        const [source, renderer] = await Promise.all([
          loadProjectModel(projectId, () => cancelled, cachedModelPath.current),
          import('./modelRenderer'),
        ]);
        if (cancelled) return;
        if (!source) {
          setUnavailable(true);
          setInitialRenderDone(true);
          return;
        }
        cachedModelPath.current = source.relativePath;
        setUnavailable(false);
        viewer.current = renderer.createModelRenderer(element, source.model, () => {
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
