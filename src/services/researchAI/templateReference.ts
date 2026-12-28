import type { ResearchBoard } from '../research';
import { canvasDisplayColor } from './canvasColors.ts';

// Summarize the complete template, independently of the requested object page.
// Geometry and styles come from the template itself, not a prescribed layout.
export function templateReference(board: ResearchBoard) {
  const elements = (board.canvas?.elements ?? []).filter(element => !element.isDeleted);
  const bounds = (items: typeof elements) => {
    if (!items.length) return null;
    const x = Math.min(...items.map(e => e.x)), y = Math.min(...items.map(e => e.y));
    return { x: Math.round(x), y: Math.round(y), width: Math.round(Math.max(...items.map(e => e.x + e.width)) - x), height: Math.round(Math.max(...items.map(e => e.y + e.height)) - y) };
  };
  const groups = new Map<string, typeof elements>();
  for (const element of elements) {
    const id = element.groupIds[element.groupIds.length - 1];
    if (id) groups.set(id, [...(groups.get(id) ?? []), element]);
  }
  const text = elements.filter(e => e.type === 'text');
  const common = (values: number[]) => {
    const counts = new Map<number, number>();
    for (const value of values) counts.set(Math.round(value), (counts.get(Math.round(value)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const surfaces = [...new Set(elements.filter(e => e.type === 'rectangle' && e.backgroundColor !== 'transparent').map(e => e.backgroundColor))].slice(0, 6).map(canvasDisplayColor);
  return {
    purpose: 'Design reference only. Adapt composition and hierarchy to the current research; example claims are not evidence. Colors are reference values, not a required palette.',
    bounds: bounds(elements),
    typography: { largest: text.length ? Math.round(Math.max(...text.map(e => e.fontSize))) : null,
      commonHeading: common(text.filter(e => e.customData?.omsFontWeight === 700).map(e => e.fontSize)),
      commonBody: common(text.filter(e => e.customData?.omsFontWeight !== 700).map(e => e.fontSize)),
      smallest: text.length ? Math.round(Math.min(...text.map(e => e.fontSize))) : null },
    surfaces,
    sections: [...groups].map(([groupId, items]) => ({ groupId, bounds: bounds(items),
      headings: items.filter(e => e.type === 'text').sort((a, b) => b.fontSize - a.fontSize).slice(0, 2).map(e => e.text.slice(0, 120)),
      types: Object.fromEntries([...new Set(items.map(e => e.type))].map(type => [type, items.filter(e => e.type === type).length])),
    })).sort((a, b) => a.bounds!.y - b.bounds!.y || a.bounds!.x - b.bounds!.x).slice(0, 12),
    sectionCount: groups.size,
  };
}
