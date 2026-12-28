import { restoreElements } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';

// Keep a single-line link's clickable bounds close to its rendered text rather
// than extending the target across otherwise empty card space.
export function fitCanvasLinks(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  return elements.map(element => {
    if (element.type !== 'text' || !element.link || element.containerId || element.angle ||
        element.isDeleted || element.text.includes('\n') || !element.text.trim()) return element;
    const [measured] = restoreElements([{ ...element, autoResize: true }], null, { repairBindings: true, refreshDimensions: true });
    if (!measured || measured.width >= element.width - 1) return element;
    const alignment = element.textAlign === 'center' ? 0.5 : element.textAlign === 'right' ? 1 : 0;
    return { ...element, x: element.x + (element.width - measured.width) * alignment, width: measured.width };
  });
}
