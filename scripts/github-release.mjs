// The publish job receives write access only after this OS passes its tests and signing.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseVersion } from './release-updates.mjs';

const repository = 'OneMinute-Stack/Build';
const targets = {
  windows: { label: 'Windows', id: 'windows-x86_64', kinds: { nsis: '.exe' } },
  linux: { label: 'Linux', id: 'linux-x86_64', kinds: { appimage: '.AppImage', deb: '.deb' } },
  macos: { label: 'macOS', id: 'darwin-aarch64', kinds: { app: '.app.tar.gz' } },
};

function target(os) {
  if (!Object.hasOwn(targets, os)) throw new Error('Choose windows, linux or macos.');
  return targets[os];
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' }).trim();
}

function api(method, path, body) {
  return JSON.parse(execFileSync('gh', ['api', '--method', method, 'repos/{owner}/{repo}/' + path, '--input', '-'],
    { input: JSON.stringify(body), encoding: 'utf8' }));
}

function checkedVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new Error('Expected a stable X.Y.Z release version.');
  }
  return value;
}

// Manual releases change only the runner checkout. Frontend, Rust and updater
// must agree on the selected version in both the test and packaging jobs.
export function setVersion(root, version) {
  checkedVersion(version);
  if (releaseVersion(root) === version) return;
  for (const [name, pattern] of [
    ['package.json', /("version"\s*:\s*")[^"]+"/],
    ['src-tauri/tauri.conf.json', /("version"\s*:\s*")[^"]+"/],
    ['src-tauri/Cargo.toml', /^(version = ")[^"]+"/m],
    ['src-tauri/Cargo.lock', /^(name = "oneminute-build"\r?\nversion = ")[^"]+"/m],
  ]) {
    const path = join(root, name);
    writeFileSync(path, readFileSync(path, 'utf8').replace(pattern, (_, prefix) => prefix + version + '"'));
  }
  if (releaseVersion(root) !== version) throw new Error('Version mismatch after preparing the build.');
}

const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export function newest(os, tags) {
  target(os);
  const prefix = os + '-v';
  return tags.filter(tag => tag.startsWith(prefix) && /^\d+\.\d+\.\d+$/.test(tag.slice(prefix.length)))
    .map(tag => tag.slice(prefix.length)).sort(compare).at(-1);
}

function publishedTags() {
  return gh('api', '--paginate', 'repos/{owner}/{repo}/releases?per_page=100', '--jq',
    '.[] | select(.draft == false and .prerelease == false) | .tag_name').split('\n');
}

export function releaseMode({ os, version, tags, manual, publish }) {
  checkedVersion(version);
  const previous = newest(os, tags);
  if (!manual && (!publish || os === 'macos')) return 'skip';
  if (manual && !publish) return 'signed';
  if (previous && compare(version, previous) <= 0) {
    if (manual) throw new Error(`${os} already has ${previous}. Choose a higher version.`);
    return 'skip';
  }
  return 'publish';
}

function plan(os, version) {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_NAME, PUBLISH } = process.env;
  if (GITHUB_REPOSITORY !== repository) return 'test';
  if (GITHUB_REF !== 'refs/heads/master') return 'test';
  const manual = GITHUB_EVENT_NAME === 'workflow_dispatch';
  return releaseMode({ os, version, tags: publishedTags(), manual, publish: PUBLISH === 'true' });
}

export function releaseFiles(dir, os, version) {
  const { id, kinds } = target(os);
  const filename = `latest-${id}.json`;
  const manifest = JSON.parse(readFileSync(join(dir, filename), 'utf8'));
  if (manifest.version !== version) throw new Error(`Wrong version in ${filename}`);
  const files = [filename];
  for (const [kind, suffix] of Object.entries(kinds)) {
    const name = `OneMinute-Build-${id}${suffix}`;
    const entry = manifest.platforms[`${id}-${kind}`];
    const url = `https://github.com/${repository}/releases/download/${os}-v${version}/${name}`;
    if (!entry?.signature || entry.url !== url) throw new Error(`Missing or mismatched update for ${name}`);
    files.push(name);
  }
  if (os === 'macos') files.push(`OneMinute-Build-${id}.dmg`);
  for (const name of files) {
    const file = statSync(join(dir, name));
    if (!file.isFile() || !file.size) throw new Error(`Missing or empty file ${name}`);
  }
  return files;
}

// Each feed branch contains just its own manifest. A single fast-forward moves
// the feed only after all immutable release assets are available.
function advanceFeed(os, tag, file) {
  const branch = 'updates-' + target(os).id.split('-')[0];
  const ref = 'refs/heads/' + branch;
  const refs = JSON.parse(gh('api', 'repos/{owner}/{repo}/git/matching-refs/heads/' + branch));
  const head = refs.find(item => item.ref === ref)?.object.sha;
  const content = readFileSync(file, 'utf8');
  const tree = api('POST', 'git/trees', { tree: [
    { path: file.split('/').at(-1), mode: '100644', type: 'blob', content },
  ] });
  const commit = api('POST', 'git/commits', { message: 'Publish ' + tag, tree: tree.sha, parents: head ? [head] : [] });
  if (head) api('PATCH', 'git/refs/heads/' + branch, { sha: commit.sha, force: false });
  else api('POST', 'git/refs', { ref, sha: commit.sha });
}

function publish(os, version) {
  const tag = `${os}-v${version}`;
  const files = releaseFiles('packages', os, version);
  const sums = execFileSync('sha256sum', files, { cwd: 'packages' });
  writeFileSync('packages/SHA256SUMS', sums);
  const notes = JSON.parse(readFileSync('src/services/settings/releaseNotes.json', 'utf8'));
  let options = ['--generate-notes'];
  if (notes.version === version) {
    const body = [...notes.highlights, ...notes.details].map(item => `- **${item.title}** — ${item.description}`);
    writeFileSync('release-notes.md', body.join('\n') + '\n');
    options = ['--notes-file', 'release-notes.md'];
  }
  const previous = newest(os, publishedTags());
  if (previous && compare(version, previous) < 0) throw new Error(`A newer ${os} release already exists.`);
  if (previous === version) {
    // Retry only the feed write if a previous run published but lost connectivity.
    const published = JSON.parse(gh('api', 'repos/{owner}/{repo}/releases/tags/' + tag));
    if (published.target_commitish !== process.env.GITHUB_SHA) throw new Error('Tag belongs to another build.');
    gh('release', 'download', tag, '--pattern', files[0], '--dir', 'packages', '--clobber');
    releaseFiles('packages', os, version);
  } else {
    const refs = JSON.parse(gh('api', `repos/{owner}/{repo}/git/matching-refs/tags/${tag}`));
    if (refs.some(ref => ref.ref === `refs/tags/${tag}`)) throw new Error(`Tag ${tag} already exists.`);
    console.log(gh('release', 'create', tag, '--target', process.env.GITHUB_SHA, '--latest',
      '--title', `OneMinute Build ${version} for ${target(os).label}`, ...options,
      ...[...files, 'SHA256SUMS'].map(name => join('packages', name))));
  }
  advanceFeed(os, tag, 'packages/' + files[0]);
}

if (process.argv[1] === import.meta.filename) {
  const { PLATFORM: os, RELEASE_VERSION } = process.env;
  const version = checkedVersion(RELEASE_VERSION || releaseVersion());
  if (process.argv[2] === 'bump') {
    const previous = checkedVersion(process.argv[3]);
    const increased = compare(version, previous) > 0;
    console.log(`Desktop version ${previous} → ${version}. Release requested: ${increased}.`);
    appendFileSync(process.env.GITHUB_OUTPUT, `increased=${increased}\n`);
  } else if (process.argv[2] === 'version') setVersion(process.cwd(), version);
  else if (process.argv[2] === 'plan') {
    target(os);
    const mode = plan(os, version);
    console.log(`${os} ${version}: ${mode}`);
    appendFileSync(process.env.GITHUB_OUTPUT, `mode=${mode}\nversion=${version}\n`);
  } else if (process.argv[2] === 'publish') publish(os, version);
  else throw new Error('Expected bump, version, plan or publish.');
}
