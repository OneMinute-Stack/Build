import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { modelView } from '../../services/designs/modelView';
import type { DesignModel } from '../../services/designs/model';
import type { renderModel } from '../../services/designs/modelRenderer';
import { DesignModelContext } from './DesignModelContext';
import './DesignModel.css';

export default function ModelLayer({ model, name, selected, interactive, enter, exit }: {
  model: DesignModel; name: string; selected: boolean; interactive: boolean; enter: () => void; exit: (view?: DesignModel) => void;
}) {
  const context = useContext(DesignModelContext);
  const tools = selected && context?.tools;
  const workspace = tools && interactive ? context.workspace : null;
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<Awaited<ReturnType<typeof renderModel>>>();
  const [error, setError] = useState('');
  const [light, setLight] = useState(model.light);
  useEffect(() => {
    if (!workspace) return;
    let closed = false;
    let current: typeof view;
    setError(''); setLight(model.light);
    void import('../../services/designs/modelRenderer').then(async ({ renderModel }) => {
      if (closed) return;
      current = await renderModel(workspace, model.id, model);
      if (closed) return current.dispose();
      host.current?.append(current.canvas);
      setView(current);
    }).catch(cause => { if (!closed) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { closed = true; current?.dispose(); setView(undefined); };
  }, [workspace, model.id, model.light, model.camera.join(','), model.target?.join(','), model.rotation?.join(','), model.fov, model.ambient, model.lightPosition?.join(','), workspace ? JSON.stringify(model.edits) : undefined]);

  function escape(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') exit();
  }

  return <div className="design-model" title={view ? 'Drag to rotate · Scroll to zoom' : 'Drag to rotate · Double-click to select'}>
    <img draggable={false} src={model.poster} alt={name} hidden={!!view} />
    {workspace && <div className="design-model-controls" tabIndex={-1} ref={host}
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onKeyDown={escape} />}
    {tools && createPortal(
      <div role="group" aria-label="3D view" onPointerDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()} onKeyDown={escape}>
        {!interactive ? <button onClick={enter}>Edit 3D view</button> : view ? <>
          <label>Light <input type="range" min={0} max={6} step={.1} value={light} onChange={event => { setLight(+event.target.value); view.light(+event.target.value); }} /></label>
          <button onClick={() => { view.reset(); setLight(modelView().light); }}>Reset</button>
          <button onClick={() => exit()}>Cancel</button>
          <button onClick={() => exit(view.snapshot())}>Done</button>
        </> : <>
          <span role="status">{error || 'Loading 3D model…'}</span>
          <button onClick={() => exit()}>{error ? 'Dismiss' : 'Cancel'}</button>
        </>}
      </div>, tools)}
  </div>;
}
