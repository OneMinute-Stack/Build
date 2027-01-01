// Calls one tool of a server from Codex's configuration, as the real Codex does.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export async function callServer({ command, args }, name, input) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const waiting = new Map();
  const fail = () => { for (const { reject } of waiting.values()) reject(new Error('The tool server ended.')); };
  child.once('exit', fail).once('error', fail);
  createInterface({ input: child.stdout }).on('line', line => { const { id, result, error } = JSON.parse(line); if (error) waiting.get(id)?.reject(new Error(error.message)); else waiting.get(id)?.resolve(result); });
  const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const call = (method, params, id) => new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); write({ id, method, params }); });
  try {
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } }, 1);
    write({ method: 'notifications/initialized' });
    const { tools } = await call('tools/list', {}, 2);
    if (!tools.some(tool => tool.name === name)) throw new Error('The server has no tool ' + name);
    return await call('tools/call', { name, arguments: input }, 3);
  } finally { child.kill(); }
}
