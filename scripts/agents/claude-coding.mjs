import { downloadsData, installsDependency } from '../../src/services/settings/agent.ts';
import { verificationOptions } from './claude-verification.mjs';

// Create new options even when resuming a session. The SDK decides which Bash
// calls are actually sandboxed. Never return an unconditional tool approval.
export function codingOptions(mode, signal, denyNetwork, instructions) {
  // The SDK otherwise replays the first turn's appended role on every resume,
  // even when the host supplies a new prompt and a different set of tools.
  const systemPrompt = { type: 'preset', preset: 'claude_code', snapshot: false,
    ...(instructions ? { append: instructions } : {}) };
  return { systemPrompt, ...permissions(mode, signal, denyNetwork) };
}

function permissions(mode, signal, denyNetwork) {
  if (mode === 'full') {
    if (denyNetwork) throw new Error('Full access conflicts with network restrictions.');
    return { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true, sandbox: { enabled: false } };
  }
  if (mode === 'verify') return verificationOptions(signal);
  if (mode === 'plan') return { permissionMode: 'plan' };
  if (mode !== 'default' && mode !== 'acceptEdits') throw new Error('Unsupported Claude permission mode.');
  return {
    permissionMode: mode,
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      ...(denyNetwork ? { network: { strictAllowlist: true, deniedDomains: ['*'] } } : {}),
    },
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [async ({ tool_input: input }) => {
        if (!input.dangerouslyDisableSandbox && !installsDependency.test(input.command) && !downloadsData.test(input.command)) return {};
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
          permissionDecisionReason: 'Build requires approval for this command.' } };
      }] }],
    },
  };
}
