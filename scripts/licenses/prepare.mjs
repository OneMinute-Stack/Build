// Collects the license of everything the installers contain into one notice, which ships with
// the app. Stops at a license that is not approved below, so a new package cannot slip in.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const approved = new Set(['0BSD', 'Apache-2.0', 'Apache-2.0 WITH LLVM-exception', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'CC0-1.0', 'ISC', 'MIT', 'MIT-0', 'MPL-2.0', 'Unicode-3.0', 'Unlicense', 'Zlib']);
// Packages that state their license outside their package data.
const stated = { '@anthropic-ai/claude-agent-sdk': 'Anthropic Commercial Terms, not open source', fuzzy: 'MIT', khroma: 'MIT' };
// Packages without a license file whose authors publish it in a sibling package.
const siblings = { 'alloc-stdlib': 'alloc-no-stdlib', 'clipboard-win': 'error-code', selectors: 'cssparser' };
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();
const packages = new Map();

function add(name, version, license, author, source, folder) {
  const names = license?.replace(/[()]/g, '').split(/ OR | AND | ?\/ ?/) ?? [];
  if (!stated[name] && (!names.length || !names.every(id => approved.has(id)))) throw new Error(`Check the license of ${name} ${version}: ${license ?? 'none stated'}. Approve it in scripts/licenses/prepare.mjs or remove the package.`);
  const texts = readdirSync(folder, { withFileTypes: true })
    .filter(file => file.isFile() && /^(licen[sc]e|copying|notice|unlicense|copyright)/i.test(file.name) && !/\.(js|json|html)$/i.test(file.name))
    .map(file => read(join(folder, file.name)));
  packages.set(`${name} ${version}`, { name, license: stated[name] ?? license, author, source, texts });
}

// The packages in the interface and in the scripts that run next to it.
function npm(name, from) {
  let folder = from;
  while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
    if (folder === dirname(folder)) return;
    folder = dirname(folder);
  }
  folder = realpathSync(join(folder, 'node_modules', name));
  const info = JSON.parse(read(join(folder, 'package.json')));
  if (packages.has(`${info.name} ${info.version}`)) return;
  add(info.name, info.version, info.license, info.author?.name ?? info.author, info.repository?.url ?? info.repository ?? info.homepage, folder);
  const peers = Object.keys(info.peerDependencies ?? {}).filter(peer => !info.peerDependenciesMeta?.[peer]?.optional);
  for (const next of [...Object.keys(info.dependencies ?? {}), ...peers]) npm(next, folder);
}
const { dependencies } = JSON.parse(read(join(root, 'package.json')));
for (const name of [...Object.keys(dependencies), '@anthropic-ai/claude-agent-sdk', 'youtube-transcript', 'zod']) npm(name, root);

// The Rust packages compiled into the app for this system.
const env = { ...process.env, PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(delimiter) };
const run = (command, ...args) => execFileSync(command, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'inherit'] });
const target = process.env.TAURI_ENV_TARGET_TRIPLE || run('rustc', '-vV').match(/^host: (.+)$/m)[1];
const cargo = JSON.parse(run('cargo', 'metadata', '--locked', '--format-version', '1', '--filter-platform', target, '--manifest-path', 'src-tauri/Cargo.toml'));
const crates = new Map(cargo.packages.map(crate => [crate.id, crate]));
const links = new Map(cargo.resolve.nodes.map(node => [node.id, node.deps.filter(dep => dep.dep_kinds.some(({ kind }) => !kind)).map(dep => dep.pkg)]));
const used = new Set([cargo.resolve.root]);
for (const id of used) for (const next of links.get(id)) used.add(next);
used.delete(cargo.resolve.root);
for (const id of used) {
  const crate = crates.get(id);
  add(crate.name, crate.version, crate.license, crate.authors.join(', '), crate.repository ?? crate.homepage, dirname(crate.manifest_path));
}

const mit = read(join(root, 'LICENSE')).split('\n').slice(4).join('\n');
const texts = new Map();
const all = [...packages].sort(([a], [b]) => a.localeCompare(b, 'en'));
for (const [id, item] of all) {
  if (!item.texts.length) {
    const sibling = all.find(([, other]) => other.name === siblings[item.name])?.[1];
    if (!sibling && !/\bMIT\b/.test(item.license)) throw new Error(`Add the license text of ${id}.`);
    item.texts = sibling?.texts ?? [`MIT License\n\nCopyright (c) ${item.author || `the ${item.name} authors`}\n\n${mit}`];
  }
  for (const text of item.texts) texts.set(text, [...texts.get(text) ?? [], id]);
}
const section = (title, text) => `${'='.repeat(80)}\n${title}\n${'='.repeat(80)}\n\n${text}\n`;
const out = join(root, 'src-tauri/agents/THIRD-PARTY-NOTICE.md');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, [
  section('OneMinute Build', read(join(root, 'LICENSE'))),
  section('Third-party software in OneMinute Build', `Each package keeps its own license. The source code is at the address next to it.\n\n${all.map(([id, item]) => `- ${id} (${item.license})${item.source ? ` ${item.source}` : ''}`).join('\n')}`),
  section('Inter', read(join(root, 'src/assets/Inter-LICENSE.txt'))),
  section('Canvas fonts', read(join(import.meta.dirname, 'FONTS.txt'))),
  section('Emoji names', read(join(root, 'src/data/UNICODE-LICENSE.txt'))),
  ...[...texts].map(([text, ids]) => section(ids.join(', '), text)),
].join('\n'));
console.log(`Prepared the notices of ${all.length} packages for ${target}.`);
