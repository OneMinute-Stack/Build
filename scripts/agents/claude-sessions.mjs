// Build-owned routing metadata only. Native transcripts stay owned by the SDK.
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export function sessionScope(directory, cwd, profile) {
  // Earlier versions kept one conversation per board and still expect the field.
  const scope = { cwd, profile, board: null };
  const file = id => {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid Claude session ID.');
    return join(directory, `${id}.json`);
  };
  const read = async id => {
    try {
      const value = JSON.parse(await readFile(file(id), 'utf8'));
      if (!value || typeof value.cwd !== 'string' || !['coding', 'research', 'design'].includes(value.profile) || !(value.board === null || typeof value.board === 'string')) throw new Error('Invalid Build session metadata.');
      return value;
    }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const matches = async id => {
    const saved = await read(id);
    // Existing Build coding sessions predate profile metadata.
    return saved ? saved.cwd === cwd && saved.profile === profile : profile === 'coding';
  };
  return {
    matches,
    registered: async id => !!await read(id),
    async require(id) { if (!await matches(id)) throw new Error('Open this conversation in its original workspace and workflow.'); },
    async bind(id) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try { await writeFile(file(id), JSON.stringify(scope), { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; await this.require(id); }
    },
    async remove(id) { await unlink(file(id)).catch(error => { if (error.code !== 'ENOENT') throw error; }); },

  };
}
