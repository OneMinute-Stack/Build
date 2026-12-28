import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { buildTools } from './claude-tools.mjs';

// Claude's Bash permission cannot make a command read-only. Provide a separate
// argv-only tool backed by the installed Codex OS sandbox. Never retry outside it.
export async function runCheck({ argv }, signal, cwd = process.cwd()) {
  const binary = process.env.BUILD_TEST_SANDBOX;
  if (!binary || !isAbsolute(binary)) throw Error('Read-only test runner unavailable. Report the check as blocked.');
  if (!Array.isArray(argv) || !argv.length || !argv.every(arg => typeof arg === 'string' && !arg.includes('\0')))
    throw Error('Expected an executable and arguments.');
  const home = await mkdtemp(join(tmpdir(), 'build-check-'));
  try {
    const env = { CODEX_HOME: home, CI: 'true' };
    for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'PATHEXT', 'HOME', 'USERPROFILE', 'LANG', 'TMPDIR', 'TEMP', 'TMP']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const result = await promisify(execFile)(binary, ['sandbox', '-P', ':read-only', '--', ...argv], {
      cwd, env, signal, timeout: 120000, maxBuffer: 512 * 1024, windowsHide: true,
    }).then(output => ({ ...output, code: 0 }), error => ({
      code: error.code || 'blocked', stdout: error.stdout, stderr: error.stderr || error.message,
    }));
    signal.throwIfAborted();
    return { success: result.code === 0, contentItems: [{ type: 'inputText', text:
      'Exit ' + result.code + '\n' + [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-24000) }] };
  } finally { await rm(home, { recursive: true, force: true }); }
}

const inspect = ['Read', 'Glob', 'Grep'];
const allowed = [...inspect, 'mcp__build__run_check'];
export function verificationOptions(signal) {
  const runner = buildTools([{
    name: 'run_check', description: 'Run an existing test or diagnostic under an OS read-only sandbox. Pass argv, e.g. ["npm","test"]. No network or writes.',
    inputSchema: { type: 'object', properties: { argv: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['argv'] },
  }], (_, args) => runCheck(args, signal), signal);
  return {
    tools: inspect, allowedTools: allowed, mcpServers: { build: runner }, strictMcpConfig: true,
    permissionMode: 'dontAsk', settingSources: [], settings: { disableAllHooks: true, includeGitInstructions: false },
    env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' },
    canUseTool: async (name, input) => allowed.includes(name)
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: 'Read-only verification cannot edit files or request more access.' },
  };
}
