import { createReferenceColorSampler, referenceMetadata } from "../services/designAI/referenceColors";
import { useRef, useState } from 'react';
import { createScreenPreviews } from '../services/designAI/screenPreviews';
import type { useDesignDocuments } from './useDesignDocuments';
import { canvasContext, createScreenOperation, editScreenOperations } from '../services/designAI/canvas';
import { canvasDetail } from '../services/designAI/pagination';
import { modelProbe } from '../services/designAI/modelSettings';
import { validateMeshRegions } from '../services/designs/modelEdits';
import { locateNode } from '../services/designs/tree';
import { record, text, type ResearchToolHandler } from '../services/researchAI/artifacts';

type Designs = Pick<ReturnType<typeof useDesignDocuments>, 'ready' | 'getDocuments' | 'applyBatch' | 'save' | 'open' | 'reveal'>;
export function useDesignCanvasTools(workspace: string, designs: Designs) {
  const [previews] = useState(createScreenPreviews);
  const sampler = useRef<ReturnType<typeof createReferenceColorSampler> | null>(null);
  if (!sampler.current) sampler.current = createReferenceColorSampler();
  const current = useRef(designs); current.current = designs;
  const tool: ResearchToolHandler = async (name, value, context) => {
    context.signal.throwIfAborted();
    const store = current.current, args = record(value);
    if (name === 'design_sample_colors') return sampler.current!(args, context.referenceImages ?? [], context.signal);
    if (!store.ready) throw new Error('Design canvas is still loading.');
    const designId = args.designId === undefined ? context.designId : text(args.designId, 64);
    const document = store.getDocuments().find(item => item.id === designId);
    if (!document) throw new Error('Open a Design canvas before designing a screen.');
    if (name === '__design_preview') return previews.show(document, args, context.signal);
    const target = name === 'design_edit_layers' && args.revision === document.revision && Array.isArray(args.edits) && args.edits.length === 1
      ? locateNode(document.nodes, text(record(args.edits[0]).id, 64))?.node : undefined;
    const probe = target?.model3d && modelProbe(args, target.model3d);
    if (name === 'design_read_canvas' || probe) {
      const nodeId = probe ? target!.id : args.nodeId ? text(args.nodeId, 64) : undefined;
      let sourceModel;
      if (probe || args.meshOffset !== undefined || args.meshRegions !== undefined) {
        const offset = args.meshOffset === undefined ? 0 : args.meshOffset;
        const regions = probe ?? args.meshRegions;
        if (regions !== undefined) validateMeshRegions(regions);
        const model = nodeId && locateNode(document.nodes, nodeId)?.node.model3d;
        if (!model || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Provide a 3D layer nodeId and a nonnegative meshOffset.');
        const { inspectModel } = await import('../services/designs/modelRenderer');
        context.signal.throwIfAborted();
        sourceModel = await inspectModel(workspace, model.id, offset, regions);
        context.signal.throwIfAborted();
        if (current.current.getDocuments().find(item => item.id === designId) !== document) throw new Error('Model changed during inspection. Read it again.');
      }
      if (sourceModel) {
        return canvasDetail({ designId, nodeId, revision: document.revision }, { sourceModel,
          ...(probe ? { saved: false, measuredOnly: true, instruction: 'No changes made. Use design_read_canvas meshRegions for further checks.' } : {}) }, args);
      }
      let brandVariables: unknown[] = [];
      if (args.section === 'brandVariables') {
        try {
          const stored = JSON.parse(localStorage.getItem(`oms.brand-kit.variables:${workspace}`) ?? '{}').variables;
          if (Array.isArray(stored)) brandVariables = stored;
        } catch { /* Preserve invalid stored data. */ }
      }
      return canvasContext(document, args, { brandVariables, references: referenceMetadata(context.referenceImages) });
    }
    if (name === 'design_inspect_screen') {
      store.open(designId!);
      const { inspectScreen } = await import('../services/designAI/inspect');
      const result = await inspectScreen(document, text(args.screenId, 64), context.signal, args);
      if (current.current.getDocuments().find(item => item.id === designId) !== document) throw new Error('Design changed during inspection. Inspect the current revision again.');
      return result;
    }
    if (name === 'design_import_font') {
      const { importFontOperation } = await import('../services/designAI/fontImport');
      const operation = await importFontOperation(document, args, context.signal);
      context.signal.throwIfAborted();
      if (!current.current.applyBatch(document.id, [operation], document.revision)) throw new Error('The design changed during font download. Read it again before retrying.');
      if (!await current.current.save(document.id)) throw new Error('Font imported locally, but saving failed. Read the design before retrying.');
      const updated = current.current.getDocuments().find(item => item.id === document.id)!;
      return { saved: true, designId: document.id, revision: updated.revision, family: args.family, instruction: 'Use this family in typography.fontFamily on any text layers. The font is embedded for offline use; multiple imported families can coexist. Inspect after applying it.' };
    }
    if (!['design_create_screen', 'design_edit_layers'].includes(name)) throw new Error('Unknown Design canvas tool.');
    if (args.revision !== document.revision) throw new Error('The design changed. Read the canvas again before editing.');
    const creating = name === 'design_create_screen';
    const screenId = creating ? record(args.screen).id : args.screenId;
    // Some providers deliver only complete calls. Show the native layout if
    // preparing its media takes time, without delaying ordinary writes.
    const draft = new AbortController();
    const clearDraft = () => draft.abort();
    const timer = creating ? setTimeout(() => {
      if (context.signal.aborted) return;
      try { previews.show(document, args, draft.signal); } catch { /* The write validates and reports errors. */ }
    }, 150) : undefined;
    context.signal.addEventListener('abort', clearDraft, { once: true });
    try {
      const { prepareCanvasMedia } = await import('../services/designAI/media');
      const prepared = await prepareCanvasMedia(name, args, context.signal, workspace, document);
      const operations = creating ? [createScreenOperation(document, prepared)] : editScreenOperations(document, prepared);
      context.signal.throwIfAborted();
      if (!current.current.applyBatch(document.id, operations, document.revision)) throw new Error('The canvas edit failed. Read the current design before retrying.');
      current.current.reveal(document.id, String(screenId));
    } finally {
      clearTimeout(timer);
      context.signal.removeEventListener('abort', clearDraft);
      clearDraft();
    }
    // A manual edit during the save must invalidate the next section's revision.
    const updated = current.current.getDocuments().find(item => item.id === document.id)!;
    if (!await store.save(document.id)) throw new Error('The screen is visible locally but saving failed. Read the canvas before retrying; do not create another screen.');
    return { saved: true, designId: document.id, screenId, revision: updated.revision, instruction: 'The editable screen is visible. If sections remain, add them to this screen with design_edit_layers insertions using the returned revision. When complete, inspect with design_inspect_screen and fix problems before reporting completion. Do not create another screen without user authorization.' };
  };
  return { tool, previews };
}
