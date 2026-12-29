import { downloadsData, installsDependency } from '../../src/services/settings/agent.ts';
import { verificationOptions } from './claude-verification.mjs';
import { spawnSync } from 'node:child_process';
import { sep } from 'node:path';

// Create new options even when resuming a session. The SDK decides which Bash
// calls are actually sandboxed. Never return an unconditional tool approval.
export function codingOptions(mode, signal, denyNetwork, instructions) {
  // The SDK otherwise replays the first turn's appended role on every resume,
  // even when the host supplies a new prompt and a different set of tools.
  const systemPrompt = { type: 'preset', preset: 'claude_code', snapshot: false,
    ...(instructions ? { append: instructions } : {}) };
  return { systemPrompt, ...permissions(mode, signal, denyNetwork) };
}

const guarded = /(?:^|[\\/\s'"])\.(?:git|claude|codex|vscode|idea|husky)(?:[\\/]|$)/i;
/**
 * Whether a request only edits this project. Claude then offers its accept-edits
 * mode. It offers the same for protected files, but only those come with a reason.
 */
export function projectEdit(input, { suggestions = [], decisionReason }, cwd) {
  const inside = folder => folder === cwd || folder.startsWith(cwd + sep);
  return !decisionReason && !guarded.test(input.file_path ?? input.notebook_path ?? input.command ?? '')
    && suggestions.some(({ type, mode }) => type === 'setMode' && mode === 'acceptEdits')
    && suggestions.every(({ type, directories = [] }) => type !== 'addDirectories' || directories.every(inside));
}

// Claude Code refuses to start when a required sandbox is missing. Without one, it asks
// before each command that is not read-only. Native Windows has none. On Linux it needs
// two programs that many systems lack or block. Claude Code only checks that they are
// there, and if they are blocked every command fails, so try them.
export function canSandbox() {
  if (process.platform !== 'linux') return process.platform !== 'win32';
  const works = (program, ...args) => spawnSync(program, args, { stdio: 'ignore', timeout: 5000, windowsHide: true }).status === 0;
  return works('socat', '-V')
    && works('bwrap', '--unshare-user', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', 'true');
}

function permissions(mode, signal, denyNetwork) {
  if (mode === 'full') {
    if (denyNetwork) throw new Error('Full access conflicts with network restrictions.');
    return { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true, sandbox: { enabled: false } };
  }
  if (mode === 'verify') return verificationOptions(signal);
  if (mode === 'plan') return { permissionMode: 'plan' };
  if (mode !== 'default' && mode !== 'acceptEdits') throw new Error('Unsupported Claude permission mode.');
  const sandboxed = canSandbox();
  if (denyNetwork && !sandboxed) {
    throw new Error(process.platform === 'win32'
      ? 'Claude Code can’t block network access for commands on Windows. Set Network requests to Ask in Settings → Permissions, or use Codex.'
      : 'Claude Code can’t block network access for commands on this computer. Install bubblewrap and socat and make sure your system allows them, or set Network requests to Ask in Settings → Permissions.');
  }
  return {
    permissionMode: mode,
    ...(sandboxed ? { sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      ...(denyNetwork ? { network: { strictAllowlist: true, deniedDomains: ['*'] } } : {}),
    } } : {}),
    hooks: {
      PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [async ({ tool_input: input }) => {
        if (!input.dangerouslyDisableSandbox && !installsDependency.test(input.command) && !downloadsData.test(input.command)) return {};
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
          permissionDecisionReason: 'Build requires approval for this command.' } };
      }] }],
    },
  };
}
