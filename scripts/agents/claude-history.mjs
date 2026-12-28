const conversations = 20;
const messages = 15;

function position(cursor) {
  const value = Number(cursor);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid history cursor.');
  return value;
}

export async function sessionPage(list, cwd, cursor, matches = async () => true) {
  let offset = position(cursor ?? 0);
  const sessions = [];
  while (sessions.length < conversations) {
    const limit = conversations - sessions.length + 1;
    const rows = await list({ dir: cwd, includeWorktrees: false, offset, limit });
    for (const row of rows) {
      if (sessions.length === conversations) return { sessions, nextCursor: String(offset) };
      offset++;
      if (row.cwd === cwd && await matches(row.sessionId)) sessions.push(row);
    }
    if (rows.length < limit) return { sessions, nextCursor: null };
  }
  return { sessions, nextCursor: String(offset) };
}

export async function messagePage(read, dir, id, cursor, limit) {
  const size = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), 200) : messages;
  // The SDK exposes chronological offsets but no total or reverse iterator.
  // Establish the tail once, then use exclusive end offsets for older pages.
  if (cursor == null) {
    const transcript = await read(id, { dir });
    const start = Math.max(0, transcript.length - size);
    return { messages: transcript.slice(start), nextCursor: start ? String(start) : null };
  }
  const end = position(cursor);
  const offset = Math.max(0, end - size);
  const page = end ? await read(id, { dir, offset, limit: end - offset }) : [];
  return { messages: page, nextCursor: offset && page.length ? String(offset) : null };
}
