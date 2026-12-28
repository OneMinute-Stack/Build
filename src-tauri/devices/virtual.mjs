// Models share the platform's runtime and tools, never its writable device data.
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { present } from './runtime.mjs';

const file = 'virtual-devices.json';
const legacy = { id: 'pixel_9_pro', name: 'Pixel 9 Pro', version: '16' };

export function avdName(id) {
  // Older versions of Build had a single Pixel. Keep its installed apps.
  if (id === legacy.id) return 'Build_Pixel_9_Pro';
  return 'Build_' + createHash('sha256').update(id).digest('hex').slice(0, 24);
}

export async function savedModels() {
  const data = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (data !== undefined) return JSON.parse(data);
  return await present('home/.android/avd/' + avdName(legacy.id) + '.ini') ? [legacy] : [];
}

export async function updateModel(id, model) {
  const devices = (await savedModels()).filter(entry => entry.id !== id);
  if (model) devices.push(model);
  await writeFile(file + '.tmp', JSON.stringify(devices), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

export async function inventory() {
  const models = (await savedModels()).map(({ id, name, version }) => ({ id, name, version }));
  return { state: 'list', models };
}
