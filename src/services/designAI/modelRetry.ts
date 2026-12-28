import { appStorage } from "../appStorage.ts";
import type { Attachment, Provider } from '../chat/native';
import type { ResearchToolContext, ResearchToolHandler } from '../researchAI/artifacts';
import { modelQuestion } from './modelChoice';

// Keep only the detected region while a choice is outstanding. A repeated prompt
// must match both the original pixels and the exact request in the same thread.
function slot(threadId: string) { return 'oms.design.pendingModel.' + threadId; }

async function fingerprint(prompt: string, url: string) {
  const bytes = new TextEncoder().encode(prompt.trim() + '\0' + url);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function rememberModel(question: ReturnType<typeof modelQuestion>, prompt: string) {
  const key = slot(question.threadId);
  const { name, crop, outline } = question;
  const value = JSON.stringify({ fingerprint: await fingerprint(prompt, question.reference), name, crop, outline });
  appStorage.setItem(key, value);
  return () => { if (localStorage.getItem(key) === value) appStorage.removeItem(key); };
}

export async function designTurnContext(handler: ResearchToolHandler, context: ResearchToolContext, prompt: string, files: Attachment[], provider: Provider) {
  const plan = {
    ...await handler('__design_context', {}, context) as Record<string, unknown>,
    canvasUpdates: provider === 'claude'
      ? 'For authorized new screens, stream design_create_screen with designId, revision, then screen. Put frame id, kind, name, bounds and styling before children at each level so completed layers appear live.'
      : 'For an authorized large screen, show work early. Call design_create_screen with final frame dimensions, background and the first real section as soon as ready. Then use design_edit_layers with edits=[] and insertions on that screen for the remaining sections in coherent batches. Use each returned revision. Finish all sections before inspection. Small screens need only one call.',
  };
  const images = files.filter(file => file.url);
  if (!images.length || !context.threadId) return plan;
  const current = {
    ...plan,
    referenceInstruction: 'Inspect this new attachment. A previous error, interruption or cached tool result is not a 3D decision. For a custom 3D subject, call design_choose_3d_asset for this reference and await the answer before drawing it. Only a successful SVG answer authorizes an SVG substitute.',
  };
  const raw = localStorage.getItem(slot(context.threadId));
  if (!raw) return current;
  let pending;
  try { pending = JSON.parse(raw); } catch { return current; }
  for (const file of images) {
    if (pending?.fingerprint !== await fingerprint(prompt, file.url!)) continue;
    context.signal.throwIfAborted();
    const { name, crop, outline } = pending;
    const decision = await handler('design_choose_3d_asset', { name, crop, outline }, {
      ...context, referenceImages: [{ id: file.id, name: file.name, url: file.url!, message: prompt.slice(0, 100) }],
    });
    return { ...current, referenceInstruction: 'Apply this fresh 3D decision for the resubmitted reference. Do not ask again or reuse earlier failures.', modelDecision: decision };
  }
  return current;
}
