import { flattenNodes, parseDesign, type DesignDocument, type DesignNode } from '../designs/model';
import { screenNode } from './canvas';

type Preview = { document: DesignDocument; signal: AbortSignal; node: DesignNode; layers: number };

// Only the canvas subscribes. Drafts never enter the editable document, history,
// autosave, inspection or the context returned to the agent.
export function createScreenPreviews() {
  const drafts = new Map<string, Preview>();
  const listeners = new Set<() => void>();
  function notify() { for (const listener of listeners) listener(); }
  function show(document: DesignDocument, args: Record<string, unknown>, signal: AbortSignal) {
    if (signal.aborted || args.designId !== document.id || args.revision !== document.revision) return;
    const node = screenNode(document, args);
    const layers = flattenNodes(node.children);
    // Reserve layout space without loading unverified URLs, models or effects.
    for (const layer of layers) {
      if (layer.kind === 'image' || layer.model3d || layer.code) {
        layer.kind = 'rectangle';
        layer.style.opacity = 0;
        delete layer.image;
        delete layer.model3d;
        delete layer.code;
      }
    }
    // Validate just the proposed tree, avoiding copies of existing fonts and media.
    parseDesign({ ...document, nodes: [node], fonts: [], components: [], assets: [] });
    const id = document.id;
    if (drafts.get(id)?.signal !== signal) {
      signal.addEventListener('abort', () => {
        if (drafts.get(id)?.signal === signal) { drafts.delete(id); notify(); }
      }, { once: true });
    }
    drafts.set(id, { document, signal, node, layers: layers.length });
    notify();
  }
  return {
    show,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get(document: DesignDocument) {
      const draft = drafts.get(document.id);
      return draft?.document === document ? draft : undefined;
    },
  };
}
export type ScreenPreviews = ReturnType<typeof createScreenPreviews>;
