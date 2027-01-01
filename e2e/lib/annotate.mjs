// Shows why a test failed on the page of the GitHub run, without opening the logs.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const escaped = text => text.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A');
const end = (file, length) => existsSync(file) ? readFileSync(file, 'utf8').trim().slice(-length) : '';

export function annotate(file, output) {
  // GitHub shows ten errors per step. Steps that only ended with their journey would hide the reason.
  const failures = output.split('failing tests:').at(-1).split(/\n(?=test at )/).slice(1).filter(failure => !failure.includes('test did not finish before its parent'));
  for (const failure of failures.slice(0, 10)) {
    const [, ...lines] = failure.split('\n').filter(line => !/^\s+at .*(node:|\/lib\/)/.test(line));
    const evidence = /(Screenshot and logs|Startup logs): (.+)/.exec(failure);
    const files = evidence?.[1] === 'Startup logs' ? ['startup.json', 'app.log'] : ['main.txt', 'app.log'];
    const more = evidence ? files.map(name => `--- ${name}\n${end(join(evidence[2].trim(), name), 1200)}`) : [];
    console.log(`::error title=${escaped(file)}::${escaped([lines.join('\n').trim().slice(0, 1500), ...more].join('\n'))}`);
  }
}
