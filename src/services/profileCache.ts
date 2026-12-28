// Keep one account in memory. Dropping the entry also isolates late responses.
export function createUsageCache<T>(expiresAt?: (data: T) => number) {
  type Snapshot = { data: T; at: number };
  type Entry = { key: string; saved?: Snapshot; pending?: Promise<Snapshot> };
  let entry: Entry | undefined;
  function peek(key: string) {
    return entry?.key === key ? entry.saved : undefined;
  }
  function fresh(key: string) {
    const saved = peek(key);
    return !!saved && Date.now() < Math.min(saved.at + 5 * 60_000, expiresAt?.(saved.data) ?? Infinity);
  }
  function read(key: string, load: () => Promise<T>, force = false) {
    if (entry?.key !== key) entry = { key };
    const current = entry;
    if (current.pending) return current.pending;
    if (!force && fresh(key)) return Promise.resolve(current.saved!);
    current.pending = load().then(data => {
      current.saved = { data, at: Date.now() };
      return current.saved;
    }).finally(() => { current.pending = undefined; });
    return current.pending;
  }
  return { peek, fresh, read, clear: () => { entry = undefined; } };
}
