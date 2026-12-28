// A Codex or Claude Code from before Build needed what it asks for.
import { createInterface } from 'node:readline';
import { note } from './play.mjs';

note('outdated', 'started', { args: process.argv.slice(2) });
if (process.argv.includes('app-server')) {
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method } = JSON.parse(line);
    if (id === undefined) return;
    console.log(JSON.stringify({ id, ...(method === 'initialize' ? { result: { userAgent: 'old' } } : { error: { code: -32600, message: `Invalid request: unknown variant \`${method}\`` } }) }));
  });
} else {
  console.error('error: unknown command');
  process.exitCode = 1;
}
