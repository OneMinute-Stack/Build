export function adjacentTabIndex(index: number, count: number, step: -1 | 1) {
  if (!count) return -1;
  if (index < 0) return step === 1 ? 0 : count - 1;
  return (index + step + count) % count;
}

export function moveTabBefore<T extends { id: string }>(current: T[], id: string, before: string | null): T[] {
  if (id === before) return current;
  const tab = current.find(tab => tab.id === id);
  if (!tab) return current;
  const next = current.filter(tab => tab.id !== id);
  const index = before === null ? -1 : next.findIndex(tab => tab.id === before);
  next.splice(index < 0 ? next.length : index, 0, tab);
  return next.every((tab, index) => tab === current[index]) ? current : next;
}
