import type { AgentItem } from '../chat/native';
import { isActivityRunning } from '../chat/activity';
import type { DirectionDecision } from './direction';
import type { ModelChoice } from './modelChoice';

// Update one live tool row. A resumed crop can run before the provider starts a turn.
export function modelActivityItems(items: AgentItem[], question?: Pick<ModelChoice, 'id' | 'name' | 'turnId' | 'status'>): AgentItem[] {
  if (!question?.status) return items;
  const title = question.status;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind === 'user') break;
    if (item.activity !== 'model' || !isActivityRunning(item) || (question.turnId && item.turnId !== question.turnId)) continue;
    const updated = items.slice();
    updated[index] = { ...item, title, text: question.name };
    return updated;
  }
  return [...items, { id: 'model:' + question.id, turnId: question.turnId, kind: 'activity', activity: 'model', status: 'running', title, text: question.name }];
}

type DesignResponseGroup = { id: string; kind: 'user' | 'response'; items: AgentItem[] };
// An interactive answer is part of the ongoing response. Only an actual visible
// user message starts another response, including for older saved conversations.
export function designResponseGroups(items: AgentItem[], hiddenMessageIds: ReadonlySet<string>) {
  const groups: DesignResponseGroup[] = [];
  let response: DesignResponseGroup | undefined;
  let promptId = 'initial';
  for (const item of items) {
    if (item.kind === 'user' && !hiddenMessageIds.has(item.id)) {
      groups.push({ id: item.id, kind: 'user', items: [item] });
      promptId = item.id;
      response = undefined;
    } else {
      if (!response) { response = { id: `response:${promptId}`, kind: 'response', items: [] }; groups.push(response); }
      response.items.push(item);
    }
  }
  return groups;
}

export function directionAnswer(decision: DirectionDecision) {
  const option = decision.options.find(option => option.id === decision.approval?.optionId);
  if (!option || !decision.approval) return undefined;
  const notes = (decision.approval.notes ?? '').trim();
  return `I selected "${option.title}".${notes ? `\n\n${notes}` : ''}\n\nContinue planning with this direction.`;
}

// Saved choices stay at their question, including after reload. Legacy answers
// remain in model history but are represented by the selected controls in the UI.
export function directionTranscript(decisions: DirectionDecision[], items: AgentItem[], busy: boolean, waiting: ReadonlySet<string> = new Set()) {
  const placements = new Map<string, DirectionDecision[]>(), boardLinkIds = new Set<string>(), hiddenMessageIds = new Set<string>();
  const lastUser = items.map(item => item.kind).lastIndexOf('user');
  const responses = items.map((item, index) => ({ item, index })).filter(({ item }) => item.kind !== 'user' && (item.kind !== 'assistant' || item.text));
  const researchedTurns = new Set(items.filter(item => item.kind === 'activity' && (item.webSearch || item.sources?.length || /search|web source|image|evidence/i.test(item.title ?? ''))).map(item => item.turnId).filter(Boolean));
  for (const decision of decisions) {
    const answer = directionAnswer(decision);
    if (answer) for (const item of items) if (item.kind === 'user' && item.text === answer) hiddenMessageIds.add(item.id);
    let response;
    if (decision.anchorItemId) { const index = items.findIndex(item => item.id === decision.anchorItemId); if (index >= 0) response = { item: items[index], index }; }
    else if (decision.turnId) response = responses.filter(({ item }) => item.turnId === decision.turnId).slice(-1)[0];
    else {
      const proposal = responses.find(({ item }) => item.kind === 'activity' && new RegExp(`"decisionId"\\s*:\\s*"${decision.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(item.text));
      if (proposal?.item.turnId) response = responses.filter(({ item }) => item.turnId === proposal.item.turnId).slice(-1)[0];
      else {
        const selection = answer ? items.findIndex(item => item.kind === 'user' && item.text === answer) : -1;
        const approvedAt = decision.approval ? Date.parse(decision.approval.approvedAt) : undefined;
        response = responses.filter(({ item, index }) => selection >= 0 ? index < selection : approvedAt ? (item.timestamp ?? Infinity) <= approvedAt : true).slice(-1)[0];
      }
    }
    if (!response || (busy && response.index > lastUser && !waiting.has(decision.id) && !decision.approval)) continue;
    placements.set(response.item.id, [...(placements.get(response.item.id) ?? []), decision]);
    if (response.item.turnId) researchedTurns.add(response.item.turnId);
  }
  const finalResponses = new Map<string, typeof responses[number]>();
  for (const response of responses) {
    if (response.item.kind === 'assistant' && response.item.phase !== 'commentary') finalResponses.set(response.item.turnId ?? response.item.id, response);
  }
  for (const { item, index } of finalResponses.values()) {
    if (!(busy && index > lastUser) && ((item.turnId && researchedTurns.has(item.turnId)) || placements.has(item.id))) boardLinkIds.add(item.id);
  }
  return { placements, boardLinkIds, hiddenMessageIds };
}
