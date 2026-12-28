import type { ComponentExample } from '../componentCatalog.ts';
import type { CodeComponent } from './model.ts';
export const creativeImplementations = {
  'liquid-metal': { name: 'Liquid Metal', colors: ['#c4cad8'], speed: .35, intensity: .5 },
  'fluted-glass': { name: 'Fluted Glass', colors: ['#4053ba','#f2ae8c','#99c7d3'], speed: .3, intensity: .55 },
  'dithered-waves': { name: 'Dithered Waves', colors: ['#9cafff'], speed: .25, intensity: .6 },
  'mesh-gradient': { name: 'Mesh Gradient', colors: ['#293674','#7866ac','#e6aa9c','#9dcaca'], speed: .2, intensity: .6 },
  'floating-dock': { name: 'Floating Dock', colors: ['#8fa7ef'], speed: .5, intensity: .55 },
  'interactive-globe': { name: 'Interactive Globe', colors: ['#68758c','#b6c7ff','#25304b'], speed: .3, intensity: .6 },
} as const;
export const creativeCatalog: ComponentExample[] = Object.entries(creativeImplementations).map(([id, spec], index) => ({
  id, name: spec.name, category: id === 'interactive-globe' ? '3D' : 'Animated', description: '', newest: 70 + index, trending: false,
  source: index < 4 ? { name: 'Paper Shaders', url: 'https://github.com/paper-design/shaders', license: 'Apache-2.0', licenseUrl: 'https://github.com/paper-design/shaders/blob/main/LICENSE' } : id === 'interactive-globe' ? { name: 'COBE', url: 'https://github.com/shuding/cobe', license: 'MIT', licenseUrl: 'https://github.com/shuding/cobe/blob/main/LICENSE' } : undefined,
  node: { id: `creative-${id}`, name: spec.name, kind: 'rectangle', children: [], bounds: { x: 0, y: 0, width: 480, height: 320 }, layout: { mode: 'free', gap: 0, padding: 0, width: 'fixed', height: 'fixed' }, style: { fill: '#101116', opacity: 1, radius: 12 }, bindings: { fill: { token: 'creative.surface', light: '#eef0f4', dark: '#101116' } }, hidden: false, locked: false,
    code: { id: id as CodeComponent['id'], version: 1, colors: [...spec.colors], speed: spec.speed, intensity: spec.intensity } },
}));
