// Real folders and repositories for the tests to work in.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const shop = {
  'README.md': '# Shop\n\nA small **test** project.\n\n- [ ] Ship it\n',
  'package.json': '{\n  "name": "shop",\n  "version": "1.0.0"\n}\n',
  'src/cart.ts': 'export function total(prices: number[]) {\n  return prices.reduce((sum, price) => sum + price, 0);\n}\n',
  'src/index.ts': 'import { total } from "./cart";\n\nconsole.log(total([1, 2, 3]));\n',
  'src/styles/main.css': 'body {\n  color: teal;\n}\n',
  'docs/notes.txt': 'remember the milk\n',
};
// The smallest valid picture: one red pixel.
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

export class Project {
  constructor(path) { this.path = path; }
  file(name) { return join(this.path, name); }
  read(name) { return readFileSync(this.file(name), 'utf8'); }
  has(name) { return existsSync(this.file(name)); }
  async write(name, content) { await mkdir(dirname(this.file(name)), { recursive: true }); await writeFile(this.file(name), content); }
  git(...args) {
    return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: this.path, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_CONFIG_GLOBAL: join(dirname(this.path), 'none'), GIT_CONFIG_NOSYSTEM: '1' },
    }).trim();
  }
  repository() {
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'user.name', 'Test'); this.git('config', 'user.email', 'test@example.com'); this.git('config', 'commit.gpgsign', 'false'); this.git('config', 'core.autocrlf', 'false');
    this.git('add', '-A'); this.git('commit', '-q', '-m', 'First commit');
    return this;
  }
}
export async function createProject(parent, name = 'shop', files = shop) {
  const project = new Project(join(parent, name));
  await mkdir(project.path, { recursive: true });
  for (const [path, content] of Object.entries(files)) await project.write(path, content);
  return project;
}
