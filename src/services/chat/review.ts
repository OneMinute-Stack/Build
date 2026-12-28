import type { AgentItem } from "./native";
import { startsTask } from "./activity";

export type AgentReview = { diff: string; changes: { id: string; path: string; diff: string; status?: string }[] };

export function agentReview(diff: string, items: AgentItem[]): AgentReview {
  let start = items.length - 1;
  while (start >= 0 && !startsTask(items[start])) start--;
  return {
    diff,
    // Native file-change patches also survive session resumption. Keep successive
    // patches separate: concatenating them would misrepresent a cumulative diff.
    changes: items.slice(start + 1).flatMap(item => (item.changes ?? []).map((change, index) => ({ ...change, id: `${item.id}:${index}`, status: item.status }))),
  };
}
