import { useEffect, useRef, useState } from 'react';
import { modelAnswer, modelQuestion, prepareModelCrop, type ModelChoice } from '../services/designAI/modelChoice';
import { rememberModel } from '../services/designAI/modelRetry';
import { generateApprovedModel } from '../services/designAI/meshy';
import type { ResearchToolContext } from '../services/researchAI/artifacts';

export function useDesignModelQuestions() {
  const [questions, setQuestions] = useState<ModelChoice[]>([]);
  const pending = useRef(new Set<AbortController>());
  useEffect(() => () => { for (const controller of pending.current) controller.abort(); }, []);

  async function ask(args: Record<string, unknown>, context: ResearchToolContext) {
    const question = modelQuestion(args, context);
    const { id, threadId, name, reference, crop, outline } = question;
    context.signal.throwIfAborted();
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort(context.signal.reason);
    pending.current.add(controller);
    context.signal.addEventListener('abort', abort, { once: true });
    try {
      const { image } = await prepareModelCrop(reference, crop, signal, outline);
      const clear = await rememberModel(question, context.designPrompt ?? '');
      signal.throwIfAborted();
      const decision = await new Promise<ReturnType<typeof modelAnswer>>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        let running = false;
        function update(status?: string, error?: string) {
          if (!signal.aborted) setQuestions(list => list.map(item => item.id === id ? { ...item, status, error } : item));
        }
        async function approve(workspace: string, connect: boolean) {
          if (running || signal.aborted) return;
          running = true;
          try {
            const modelId = await generateApprovedModel(workspace, threadId, image, signal, update, connect);
            signal.throwIfAborted();
            resolve(modelAnswer(name, modelId));
          } catch (cause) {
            running = false;
            update(undefined, cause instanceof Error ? cause.message : String(cause));
          }
        }
        function useSvg() {
          if (!running && !signal.aborted) resolve(modelAnswer(name));
        }
        setQuestions(list => [...list, { id, threadId, turnId: context.turnId, name, image, approve, useSvg }]);
      });
      clear();
      return decision;
    } finally {
      context.signal.removeEventListener('abort', abort);
      pending.current.delete(controller);
      setQuestions(list => list.filter(item => item.id !== id));
    }
  }
  return { questions, ask };
}
