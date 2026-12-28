import { useEffect, useRef, useState } from 'react';
import type { DesignDocument, DesignModel, DesignOperation } from '../services/designs/model';
import { dragCamera, modelView } from '../services/designs/modelView';
import type { renderModel } from '../services/designs/modelRenderer';

type View = Awaited<ReturnType<typeof renderModel>>;
type Drag = { host: HTMLElement; id: string; document: DesignDocument; start: number[]; camera: number[]; released: boolean };

export function useModelOrbit(workspace: string, document: DesignDocument, onApply: (operation: DesignOperation) => boolean) {
  const latest = useRef(document);
  latest.current = document;
  const drag = useRef<Drag | null>(null);
  const renderer = useRef<{ key: string; view?: View } | null>(null);
  const frame = useRef<number | null>(null);
  const idle = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState('');

  function dispose() {
    window.clearTimeout(idle.current);
    renderer.current?.view?.dispose();
    renderer.current = null;
  }

  function clear(reuse = true) {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    if (!reuse) return dispose();
    renderer.current?.view?.canvas.remove();
    // Reuse the last GLB between successive drags, then release its GPU resources.
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(dispose, 10000);
  }

  useEffect(() => () => clear(false), [workspace, document.id]);

  function cancel() {
    if (drag.current) clear();
    setStatus('');
  }

  function draw() {
    frame.current = null;
    const current = drag.current, view = renderer.current?.view;
    if (!current || !view) return;
    if (current.document !== latest.current || !current.host.isConnected) return cancel();
    try {
      if (!current.released && !view.canvas.isConnected) current.host.append(view.canvas);
      view.orbit(current.camera);
      if (current.released) {
        const model3d = view.snapshot();
        clear();
        onApply({ type: 'patch', ids: [current.id], patch: { model3d } });
      }
    } catch (cause) {
      clear(false);
      setStatus(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function load(key: string, model: DesignModel) {
    dispose();
    const entry = { key };
    renderer.current = entry;
    setStatus('Loading 3D model…');
    try {
      const { renderModel } = await import('../services/designs/modelRenderer');
      if (renderer.current !== entry) return;
      const view = await renderModel(workspace, model.id, model);
      if (renderer.current !== entry) return view.dispose();
      renderer.current.view = view;
      setStatus('');
      draw();
    } catch (cause) {
      if (renderer.current !== entry) return;
      clear(false);
      setStatus(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function move(host: HTMLElement, id: string, model: DesignModel, size: number, dx: number, dy: number) {
    if (!drag.current || drag.current.released) {
      window.clearTimeout(idle.current);
      // Consecutive short drags can both finish before the first load resolves.
      const start = drag.current?.host === host && drag.current.document === document ? drag.current.camera : model.camera;
      drag.current = { host, id, document, start, camera: start, released: false };
      const key = JSON.stringify([workspace, model.id, { ...modelView(model), camera: undefined }]);
      if (renderer.current?.key !== key) void load(key, model);
    }
    drag.current.camera = dragCamera(drag.current.start, dx, dy, size);
    if (renderer.current?.view && frame.current === null) frame.current = requestAnimationFrame(draw);
  }

  function finish() {
    if (!drag.current) return;
    // A quick drag may end before the GLB has loaded. Apply its final angle on load.
    drag.current.released = true;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    draw();
  }

  return { move, finish, cancel, status };
}
