import type { ResearchToolHandler } from '../researchAI/artifacts';

// Claude streams JSON before the real MCP call. Only close open containers
// after a complete array element, never guess a partial string or number.
export function createScreenStream() {
  let active: { index: number; push: (chunk: string) => void; clear: () => void } | undefined;
  function clear() {
    active?.clear();
    active = undefined;
  }
  function start(index: number, turn: AbortSignal, publish: (args: unknown, signal: AbortSignal) => Promise<unknown>) {
    clear();
    if (turn.aborted) return;
    const controller = new AbortController();
    const stack: string[] = [];
    let json = '', quoted = false, escaped = false, end = 0, suffix = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    function preview() {
      timer = undefined;
      try {
        const args = JSON.parse(json.slice(0, end) + suffix);
        void publish(args, controller.signal).catch(() => {});
      } catch { /* Invalid prefixes are skipped. Only the real tool reports errors. */ }
    }
    function push(chunk: string) {
      if (json.length + chunk.length > 1_000_000) return clear();
      const offset = json.length;
      json += chunk;
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === '"') quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === '{' || c === '[') {
          if (stack.length >= 80) return clear();
          stack.push(c === '{' ? '}' : ']');
        } else if (c === '}' || c === ']') {
          if (stack.pop() !== c) return clear();
          if (c === '}' && (stack[stack.length - 1] === ']' || !stack.length)) {
            end = offset + i + 1;
            suffix = stack.slice().reverse().join('');
            timer ??= setTimeout(preview, 150);
          }
        }
      }
    }
    active = { index, push, clear() {
      clearTimeout(timer);
      turn.removeEventListener('abort', clear);
      controller.abort();
    } };
    turn.addEventListener('abort', clear, { once: true });
  }
  function receive(event: Record<string, any>, turn: AbortSignal, handler: ResearchToolHandler, threadId: string, designId?: string) {
    if (event.type === 'message_start') clear();
    if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use' &&
        event.content_block.name === 'mcp__build__design_create_screen') {
      start(event.index, turn, (args, signal) => handler('__design_preview', args, { signal, threadId, designId }));
    }
    if (active && event.index === active.index && event.type === 'content_block_delta' &&
        event.delta?.type === 'input_json_delta' && typeof event.delta.partial_json === 'string') {
      active.push(event.delta.partial_json);
    }
  }
  return { receive, clear };
}
