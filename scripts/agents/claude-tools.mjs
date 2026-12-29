import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk/core';
import { fromJSONSchema } from 'zod';

export const assistantTools = ['WebSearch', 'WebFetch', 'AskUserQuestion'];

export function buildTools(definitions, invoke, signal) {
  return createSdkMcpServer({
    name: 'build', version: '1.0.0', alwaysLoad: true, timeout: 3600000,
    tools: definitions.map(definition => {
      const schema = fromJSONSchema(definition.inputSchema);
      if (!schema.shape) throw new Error('Build tools must have object input schemas.');
      return tool(definition.name, definition.description, schema.shape, async (args) => {
        signal.throwIfAborted();
        const result = await invoke(definition.name, args, signal);
        if (signal.aborted) return { isError: true, content: [{ type: 'text', text: 'Tool cancelled.' }] };
        const content = result?.contentItems?.flatMap(item => {
          if (item.type === 'inputText') return [{ type: 'text', text: item.text }];
          if (['build_browser', 'build_device'].includes(definition.name) && item.type === 'inputImage' && item.imageUrl?.startsWith('data:image/png;base64,')) {
            return [{ type: 'image', mimeType: 'image/png', data: item.imageUrl.slice('data:image/png;base64,'.length) }];
          }
          return [];
        });
        return { isError: result?.success !== true, content: content?.length ? content : [{ type: 'text', text: 'Build tool did not complete.' }] };
      });
    }),
  });
}

export function assistantOptions(systemPrompt, definitions, invoke, signal, turnContext) {
  const names = definitions.map(tool => `mcp__build__${tool.name}`);
  const allowed = new Set([...assistantTools, ...names]);
  return {
    systemPrompt, tools: assistantTools, allowedTools: ['WebSearch', 'WebFetch', ...names],
    permissionMode: 'default', settingSources: [], strictMcpConfig: true,
    settings: { disableAllHooks: true, includeGitInstructions: false },
    env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' },
    mcpServers: { build: buildTools(definitions, invoke, signal) },
    // An exclusive tools list scopes built-ins; this hook also rejects any
    // unexpected managed/inherited tool. allowedTools alone is not a sandbox.
    hooks: {
      ...(turnContext ? { UserPromptSubmit: [{ hooks: [async () => ({
        hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: turnContext },
      })] }] } : {}),
      PreToolUse: [{ hooks: [async input => allowed.has(input.tool_name) ? {} : {
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'This tool is outside the Build workflow.' },
    }] }] },
  };
}
