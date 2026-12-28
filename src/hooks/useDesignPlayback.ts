import { useEffect, useRef, useState, type RefObject, type MouseEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { flattenNodes, type DesignDocument } from '../services/designs/model';
import { createTimelinePlayer } from '../services/designs/timelinePlayback';
import { timelineTriggerAt } from '../services/designs/timelineHitTest';

export function useDesignPlayback(design: DesignDocument, canvas: RefObject<HTMLDivElement | null>, canInteract: () => boolean, selectTrigger: (id: string) => void) {
  const [playing, setPlaying] = useState(false), [error, setError] = useState('');
  const player = useRef<ReturnType<typeof createTimelinePlayer> | null>(null);
  const pointer = useRef<{ id: number; trigger: string | undefined; x: number; y: number; moved: boolean } | null>(null);
  const nodes = useRef(design.nodes); nodes.current = design.nodes;
  useEffect(() => {
    setError(''); setPlaying(false); pointer.current = null;
    if (!canvas.current) return;
    const current = createTimelinePlayer(canvas.current); player.current = current;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const reset = () => { current.reset(); setPlaying(false); pointer.current = null; };
    const visibility = () => { if (document.hidden) reset(); };
    motion.addEventListener('change', reset);
    document.addEventListener('visibilitychange', visibility);
    return () => { current.reset(); player.current = null; motion.removeEventListener('change', reset); document.removeEventListener('visibilitychange', visibility); };
  }, [design.id, design.revision, canvas]);
  function trigger(event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>) {
    if (!canvas.current || !canInteract() || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
    return timelineTriggerAt(canvas.current, event.target, 'clientX' in event && ('pointerId' in event || event.detail > 0) ? { x: event.clientX, y: event.clientY } : undefined);
  }
  function activate(element: HTMLElement) {
    const node = flattenNodes(nodes.current).find(node => node.id === element.dataset.designNode);
    if (!node?.timeline || !player.current) return;
    try { player.current.play(node.id, node.timeline, matchMedia('(prefers-reduced-motion: reduce)').matches); setPlaying(true); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const element = event.button === 0 ? trigger(event) : null;
    pointer.current = { id: event.pointerId, trigger: element?.dataset.designNode, x: event.clientX, y: event.clientY, moved: false };
    return !!element;
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = pointer.current;
    if (!start?.trigger || start.id !== event.pointerId) return false;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 3) start.moved = true;
    return true;
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = pointer.current;
    if (!start?.trigger || start.id !== event.pointerId) return false;
    onPointerMove(event);
    if (trigger(event)?.dataset.designNode !== start.trigger) start.moved = true;
    return true;
  }
  function onClick(event: MouseEvent<HTMLDivElement>) {
    const start = pointer.current; pointer.current = null;
    const element = trigger(event);
    // A click synthesized by touch fires only once. Drags and editor gestures
    // must never fall through into playback after pointer capture is released.
    if (event.detail > 0 && (!start?.trigger || start.moved || element?.dataset.designNode !== start.trigger)) return;
    if (element) { event.preventDefault(); event.stopPropagation(); if (event.detail === 0 || event.detail % 2 === 1) activate(element); }
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    const element = trigger(event);
    if (element) { event.preventDefault(); event.stopPropagation(); activate(element); }
  }
  function onDoubleClick(event: MouseEvent<HTMLDivElement>) {
    const element = trigger(event);
    if (!element?.dataset.designNode) return;
    event.preventDefault(); event.stopPropagation();
    const selection = canvas.current?.ownerDocument.getSelection();
    if (selection?.anchorNode && canvas.current?.contains(selection.anchorNode)) selection.removeAllRanges();
    player.current?.reset(); pointer.current = null; setPlaying(false); setError('');
    selectTrigger(element.dataset.designNode);
  }
  return { playing, error, onClick, onKeyDown, onDoubleClick, onPointerDown, onPointerMove, onPointerUp,
    cancelPointer: () => { if (pointer.current) pointer.current.moved = true; },
    stop: () => { player.current?.reset(); pointer.current = null; setPlaying(false); setError(''); } };
}
