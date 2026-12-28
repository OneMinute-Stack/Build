import type { AgentItem, NativeEvent, Provider } from './native';
import { activityTitle, isActivityFailed, isActivityRunning, startsTask, toolPresentation } from './activity';
import { codexItem } from './codex';

export type AgentProgress = {
  phase: 'connecting' | 'waiting' | 'thinking' | 'responding' | 'tool' | 'retrying' | 'compacting';
  since: number;
  lastEventAt: number;
  label?: string;
  lastAction?: string;
};
export function startProgress(now = Date.now()): AgentProgress {
  return { phase: 'connecting', since: now, lastEventAt: now };
}

function toolLabel(name: string, input: Record<string, any> = {}) {
  const tool = name.replace(/^mcp__build__/, '');
  const design: Record<string, string> = { design_import_font: 'Importing font', design_create_screen: 'Creating design screen', design_inspect_screen: 'Inspecting design screen', design_sample_colors: 'Sampling reference colors', design_present_directions: 'Presenting design directions', design_ensure_direction_board: 'Preparing design plan' };
  if (design[tool]) return design[tool];
  if (tool === 'WebSearch') return 'Searching the web';
  if (tool === 'WebFetch') return 'Reading a web source';
  const item = name.startsWith('mcp__build__')
    ? codexItem({ id: '', type: 'dynamicToolCall', tool, arguments: input, status: 'running' })
    : { id: '', kind: 'activity' as const, text: '', status: 'running', ...toolPresentation(tool, input) };
  return item ? activityTitle(item).replace(/^design_/, '').replace(/_/g, ' ') : 'Running a tool';
}

// Retain only public phase/timing metadata, never reasoning or tool output.
export function progressEvent(previous: AgentProgress | null, event: NativeEvent, provider: Provider, items: AgentItem[], now = Date.now()): AgentProgress | null {
  const p = event.params ?? {}, method = event.method;
  if (p.parent_tool_use_id) return previous;
  if (method === 'claude/result' && p.followUpPending) return { ...startProgress(now), phase: 'waiting' };
  if (['turn/completed', 'claude/result', 'claude/idle', 'claude/error', 'build/disconnected'].includes(method)) return null;
  if (!previous) return previous;
  const move = (phase: AgentProgress['phase'], label?: string, lastAction = previous.lastAction): AgentProgress => ({
    phase, label, lastAction, since: previous.phase === phase && previous.label === label ? previous.since : now, lastEventAt: now,
  });
  const complete = (item: AgentItem | undefined, failed = false) => move('waiting', undefined,
    item && item.kind === 'activity' && !['thinking', 'compaction'].includes(item.activity ?? '')
      ? `${activityTitle({ ...item, status: failed ? 'failed' : 'completed' }).replace(/^design_/, '').replace(/_/g, ' ')}${failed ? ' · failed' : ''}` : previous.lastAction);
  if (provider === 'codex') {
    if (method === 'turn/started') return move('waiting');
    if (method.startsWith('item/reasoning/')) return move('thinking');
    if (['item/agentMessage/delta', 'item/plan/delta'].includes(method)) return move('responding');
    if (method === 'error' && p.willRetry === true) return move('retrying', 'Retrying connection');
    if (method === 'item/started' || method === 'item/completed') {
      if (p.item?.type === 'reasoning') return move(method === 'item/started' ? 'thinking' : 'waiting');
      if (p.item?.type === 'contextCompaction') return move(method === 'item/started' ? 'compacting' : 'waiting');
      const item = p.item && codexItem(p.item);
      if (!item || item.kind === 'user') return previous;
      if (item.kind === 'assistant') return move(method === 'item/started' ? 'responding' : 'waiting');
      return method === 'item/completed' ? complete(item, isActivityFailed(item)) : move('tool', activityTitle({ ...item, status: 'running' }));
    }
    if (['item/commandExecution/outputDelta', 'item/mcpToolCall/progress'].includes(method)) return { ...previous, lastEventAt: now };
  } else {
    if (method === 'claude/system') {
      if (p.subtype === 'api_retry') return move('retrying', `Retrying connection${Number.isInteger(p.attempt) && p.attempt > 0 ? ` · attempt ${p.attempt}` : ''}`);
      if (p.subtype === 'status' && p.status === 'compacting') return move('compacting');
      if (p.subtype === 'init' || p.subtype === 'compact_boundary' || (p.subtype === 'status' && p.status === null)) return move('waiting');
    }
    if (method === 'claude/stream_event') {
      const stream = p.event ?? {}, block = stream.content_block, delta = stream.delta;
      if (stream.type === 'content_block_start') {
        if (['thinking', 'redacted_thinking'].includes(block?.type)) return move('thinking');
        if (block?.type === 'text') return move('responding');
        if (block?.type === 'tool_use') return move('tool', `Preparing tool: ${toolLabel(block.name ?? 'Tool')}`);
      }
      if (stream.type === 'content_block_delta') {
        if (['thinking_delta', 'signature_delta'].includes(delta?.type)) return move('thinking');
        if (delta?.type === 'text_delta') return move('responding');
        if (delta?.type === 'input_json_delta') return { ...previous, lastEventAt: now };
      }
      if (stream.type === 'message_start') return move('waiting');
      if (['content_block_stop', 'message_stop'].includes(stream.type) && previous.phase !== 'tool') return move('waiting');
    }
    if (method === 'claude/tool_progress') return move('tool', toolLabel(p.tool_name ?? 'Tool'));
    if (method === 'claude/assistant' || method === 'claude/user') {
      const content = p.message?.content;
      if (!Array.isArray(content)) return previous;
      let next = previous;
      for (const block of content) {
        if (block.type === 'tool_use') next = move('tool', toolLabel(block.name ?? 'Tool', block.input));
        if (block.type === 'tool_result') {
          const item = items.find(item => item.id === block.tool_use_id);
          next = complete(item, block.is_error === true);
        }
      }
      return next;
    }
  }
  return previous;
}

export function progressView(progress: AgentProgress | null | undefined, provider: string, now: number, waiting: boolean, preparing: boolean, items: AgentItem[]) {
  const quiet = progress ? Math.max(0, now - progress.lastEventAt) : 0;
  const stale = !waiting && quiet >= 30_000;
  const phase = preparing ? 'connecting' : progress?.phase ?? 'waiting';
  const labels = { connecting: `Connecting to ${provider}…`, waiting: `Waiting for ${provider}…`, thinking: `${provider} is thinking…`, responding: `${provider} is responding…`, tool: 'Running a tool…', retrying: 'Retrying connection…', compacting: 'Summarizing earlier context…' };
  const label = waiting ? 'Waiting for your response' : stale ? `Waiting for ${provider}’s next update…` : progress?.label ?? labels[phase];
  const start = stale ? progress!.lastEventAt : progress?.since ?? now;
  // For a reattached runtime, avoid claiming an old transcript item is live work.
  let startIndex = items.length - 1;
  while (startIndex >= 0 && !startsTask(items[startIndex])) startIndex--;
  const recent = items.slice(startIndex + 1);
  const running = recent.filter(item => item.kind === 'activity' && isActivityRunning(item) && !['thinking', 'compaction'].includes(item.activity ?? ''));
  return { label: !stale && !waiting && ['tool', 'waiting'].includes(phase) && running.length
      ? running.length > 1 ? `Running ${running.length} tools…` : phase === 'tool' ? label : activityTitle(running[0]) : label,
    elapsed: Math.floor(Math.max(0, now - start) / 1000), lastAction: progress?.lastAction, waiting, stale };
}
