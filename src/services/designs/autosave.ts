// Each document gets its own idle window; edits in another tab do not delay it.
export function createDesignAutosave() {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  function cancel(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  return {
    schedule(id: string, save: () => void) {
      cancel(id);
      timers.set(id, setTimeout(() => { timers.delete(id); save(); }, 2000));
    },
    cancel,
    clear() { for (const id of timers.keys()) cancel(id); },
  };
}
