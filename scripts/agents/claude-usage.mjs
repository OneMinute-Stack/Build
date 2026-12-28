import { isClaudePrompt } from "../../src/services/chat/claudePrompt.ts";

const count = value => Number.isSafeInteger(value) && value >= 0;

// Claude reports cache reads and writes separately from ordinary input tokens.
export function claudeUsage(model, calls) {
  const missing = { model, usage: null };
  if (!calls.length) return missing;
  let input = 0, output = 0, reads = 0, writes = 0;
  for (const usage of calls) {
    if (!count(usage?.input_tokens) || !count(usage.output_tokens)) return missing;
    input += usage.input_tokens;
    output += usage.output_tokens;
    if (count(usage.cache_read_input_tokens)) reads += usage.cache_read_input_tokens;
    if (count(usage.cache_creation_input_tokens)) writes += usage.cache_creation_input_tokens;
  }
  input += reads + writes;
  return { model, usage: {
    input_tokens: input, output_tokens: output, total_tokens: input + output,
    cached_input_tokens: calls.every(u => count(u.cache_read_input_tokens)) ? reads : null,
    cache_write_input_tokens: calls.every(u => count(u.cache_creation_input_tokens)) ? writes : null,
    reasoning_output_tokens: null,
  } };
}

export function savedClaudeUsage(messages, messageId) {
  const calls = new Map();
  let selected = false, model = null;
  for (const event of messages) {
    const { type, uuid, message, parent_tool_use_id } = event;
    if (parent_tool_use_id) continue;
    if (isClaudePrompt(event)) {
      if (selected) break;
      calls.clear();
      model = null;
    }
    if (uuid === messageId) selected = true;
    if (type === 'assistant') {
      // One API response can produce several SDK messages with the same model message ID.
      const id = message.id ?? uuid;
      if (message.usage || !calls.has(id)) calls.set(id, message.usage);
      if (typeof message.model === 'string') model = message.model;
    }
  }
  return selected ? claudeUsage(model, [...calls.values()]) : { model: null, usage: null };
}
