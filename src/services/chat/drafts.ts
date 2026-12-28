import { otherProvider, type CodingThread } from "./codingThreads";
import type { Workflow } from "./delegation";
import type { Attachment, Provider } from "./native";

type Draft = { text: string; attachments: Attachment[]; routing?: Workflow | "single" };

// A handoff changes the last speaker and the native session ID. Both halves
// still belong to the same conversation, identified by its original speaker.
export function draftKey(scope: string, provider: Provider, id: string | null, thread?: CodingThread) {
  const root = thread ? otherProvider(thread.switches[0].provider) : provider;
  const identity = thread?.[root] ?? id;
  return JSON.stringify([scope, identity && root, identity]);
}

// Only inactive drafts are cached. Never persist input or include it in history.
export function chatDrafts() {
  const saved = new Map<string, Draft>();
  let active: { key: string; owner: object; isNew: boolean } | undefined;
  return {
    select(key: string, owner: object, isNew: boolean, value: Draft): Draft | undefined {
      const previous = active;
      active = { key, owner, isNew };
      if (!previous || previous.key === key) return;
      // A first send assigns an ID in place. Preserve any follow-up already being typed.
      if (previous.isNew && !isNew && previous.owner === owner) return;
      if (value.text || value.attachments.length || value.routing) saved.set(previous.key, value);
      const next = saved.get(key);
      saved.delete(key);
      return next ?? { text: "", attachments: [] };
    },
    forget(key: string) { saved.delete(key); },
  };
}
