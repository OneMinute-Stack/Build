/** A button may be a frame, or a background with separate text/icon siblings. */
export function timelineTriggerAt(root: HTMLElement, target: EventTarget | null, point?: { x: number; y: number }): HTMLElement | null {
  if (!(target instanceof Element) || !root.contains(target) || target.closest('input,textarea,select,[contenteditable=true],[data-resize]')) return null;
  const direct = target.closest<HTMLElement>('[data-design-timeline]');
  if (direct && root.contains(direct)) {
    const rect = direct.getBoundingClientRect();
    return !point || (point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom) ? direct : null;
  }
  const overlay = target.closest<HTMLElement>('[data-design-node]');
  if (!overlay || !['text', 'icon'].includes(overlay.dataset.kind ?? '')) return null;
  const rect = overlay.getBoundingClientRect();
  const location = point ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  // Only pass through decorative siblings. Never activate through an unrelated
  // card, image, screen or floating editor panel covering a trigger.
  const visited = new Set<Element>();
  for (const hit of root.ownerDocument.elementsFromPoint(location.x, location.y)) {
    if (!root.contains(hit)) return null;
    const layer = hit.closest<HTMLElement>('[data-design-node]');
    if (!layer || visited.has(layer)) continue;
    visited.add(layer);
    if (layer.parentElement !== overlay.parentElement) return null;
    if (layer.hasAttribute('data-design-timeline')) return layer;
    if (!['text', 'icon'].includes(layer.dataset.kind ?? '')) return null;
  }
  return null;
}
