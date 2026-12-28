export const creativeIds = ['liquid-metal', 'fluted-glass', 'dithered-waves', 'mesh-gradient', 'floating-dock', 'interactive-globe'] as const;
export type CreativeId = typeof creativeIds[number];
export type CodeComponent = { id: CreativeId; version: 1; colors: string[]; speed: number; intensity: number };
export const creativeColorCounts: Record<CreativeId, number> = { 'liquid-metal': 1, 'fluted-glass': 3, 'dithered-waves': 1, 'mesh-gradient': 4, 'floating-dock': 1, 'interactive-globe': 3 };
export function validateCodeComponent(value: unknown): asserts value is CodeComponent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid code component');
  const v = value as CodeComponent;
  if (!creativeIds.includes(v.id) || v.version !== 1 || Object.keys(v).some(key => !['id','version','colors','speed','intensity'].includes(key))) throw new Error('Unsupported code component implementation');
  if (!Array.isArray(v.colors) || v.colors.length !== creativeColorCounts[v.id] || !v.colors.every(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) throw new Error('Invalid component colors');
  if (!Number.isFinite(v.speed) || v.speed < 0 || v.speed > 2 || !Number.isFinite(v.intensity) || v.intensity < 0 || v.intensity > 1) throw new Error('Invalid component animation parameters');
}
