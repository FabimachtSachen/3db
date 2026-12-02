import {invoke} from '@tauri-apps/api/core';
import {useEffect, useRef, useState} from 'react';
import type {PointerEvent, ReactNode} from 'react';
import type {PreviewSource} from './modelGeometry';
import type {createModelRenderer} from './modelRenderer';

export default function ProjectModelCover({projectId, children}: {
  projectId: string;
  children: ReactNode;
}) {
  const [hovering, setHovering] = useState(false);
  const [thumbnail, setThumbnail] = useState<string>();
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createModelRenderer> | null>(null);
  const horizontalPosition = useRef(0);
  const hasThumbnail = useRef(false);

  useEffect(() => {
    if (!hovering) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const [{parseModel}, renderer] = await Promise.all([
          import('./modelGeometry'),
          import('./modelRenderer'),
        ]);
        if (cancelled) return;
        const source = await invoke<PreviewSource>('read_model_preview', {id: projectId, relativePath: null});
        const element = canvas.current;
        if (cancelled || !element) return;
        viewer.current = renderer.createModelRenderer(element, parseModel(source), () => setReady(false), {
          interactive: false,
          onFirstFrame: () => {
            if (!hasThumbnail.current) {
              setThumbnail(element.toDataURL('image/webp', 0.8));
              hasThumbnail.current = true;
            }
            viewer.current?.setHorizontalOrbit(horizontalPosition.current);
            setReady(true);
          },
        });
      } catch {
        // Projects without previewable geometry keep their regular cover.
        if (!cancelled) setReady(false);
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [hovering, projectId]);

  function followPointer(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType !== 'mouse') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return;
    horizontalPosition.current = 2 * (event.clientX - bounds.left) / bounds.width - 1;
    viewer.current?.setHorizontalOrbit(horizontalPosition.current);
    setHovering(true);
  }

  return <span className="cover" onPointerEnter={followPointer} onPointerMove={followPointer}
    onPointerLeave={() => {setHovering(false); setReady(false)}}>
    {children}
    {thumbnail && <img className="cover-model-image" src={thumbnail} alt="" draggable={false}/>}
    {hovering && <canvas ref={canvas} className={'cover-model-image' + (ready ? '' : ' cover-model-pending')} aria-hidden="true"/>}
  </span>;
}
