// Pins the official packages that Build installs: node scripts/agents/pin-providers.mjs codex@1.2.3 claude@1.2.3
// Without versions it checks the current pins. Every pin needs the npm registry's
// signature and the checksum that OpenAI or Anthropic publishes on its own site.
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('providers.json', import.meta.url);
const platforms = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64', 'win32-arm64'];
const get = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  assert.ok(response.ok, `${url} answered ${response.status}`);
  return response.json();
};
const sources = {
  codex: {
    published: version => get(`https://releases.openai.com/codex/releases/${version}/release.json`),
    vendor: ({ assets }, version, platform) => ({ archive: assets.find(({ name }) => name === `codex-npm-${platform}-${version}.tgz`)?.digest.replace('sha256:', '') }),
    npm: (version, platform) => ['@openai/codex', `${version}-${platform}`],
  },
  claude: {
    published: version => get(`https://downloads.claude.ai/claude-code-releases/${version}/manifest.json`),
    vendor: (manifest, _, platform) => ({ program: manifest.platforms[platform]?.checksum }),
    npm: (version, platform) => [`@anthropic-ai/claude-code-${platform}`, version],
  },
};

const pinned = JSON.parse(readFileSync(file, 'utf8')), wanted = Object.fromEntries(process.argv.slice(2).map(name => name.split('@')));
assert.ok(Object.entries(wanted).every(([name, version]) => sources[name] && /^\d+\.\d+\.\d+$/.test(version)), 'Use codex@1.2.3 or claude@1.2.3.');
const { keys } = await get('https://registry.npmjs.org/-/npm/v1/keys');

async function pin(name, version) {
  const { published, vendor, npm } = sources[name], release = await published(version);
  const packages = await Promise.all(platforms.map(async platform => {
    const [id, tag] = npm(version, platform), { dist } = await get(`https://registry.npmjs.org/${id}/${tag}`);
    const signed = dist.signatures.some(({ keyid, sig }) => {
      const key = keys.find(key => key.keyid === keyid && (!key.expires || Date.parse(key.expires) > Date.now()));
      return key && verify('sha256', Buffer.from(`${id}@${tag}:${dist.integrity}`), createPublicKey({ key: Buffer.from(key.key, 'base64'), format: 'der', type: 'spki' }), Buffer.from(sig, 'base64'));
    });
    assert.ok(signed, `npm did not sign ${id}@${tag}.`);
    const checksum = vendor(release, version, platform);
    assert.match(Object.values(checksum)[0] ?? '', /^[0-9a-f]{64}$/, `No checksum from the vendor for ${name} on ${platform}.`);
    return [platform, { url: dist.tarball, integrity: dist.integrity, vendor: checksum }];
  }));
  return { version, packages: Object.fromEntries(packages) };
}

const result = Object.fromEntries(await Promise.all(Object.keys(sources).map(async name => [name, await pin(name, wanted[name] ?? pinned[name].version)])));
if (Object.keys(wanted).length) {
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  console.log('Pinned ' + Object.entries(result).map(([name, { version }]) => `${name} ${version}`).join(' and ') + '.');
} else {
  for (const name of Object.keys(sources)) assert.deepEqual(pinned[name], result[name], `The pins of ${name} differ from what is published.`);
  console.log('The pins match the signed npm packages and the vendors’ checksums.');
}
