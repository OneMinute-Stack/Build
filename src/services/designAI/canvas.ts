import { readLayers } from './layers';
import { canvasDetail, canvasPage } from './pagination';
import { normalizeCanvasProperties } from './properties';
import { applyDesignOperation, flattenNodes, type DesignDocument, type DesignNode, type DesignOperation } from '../designs/model';
import { createNode, locateNode } from '../designs/tree';
import { designIconNames } from '../designs/icons';
import { creativeCatalog } from '../designs/creative/catalog';
import { record, text } from '../researchAI/artifacts';

export const canvasCapabilities = {
  presets: { iphone: { width: 390, height: 844, device: 'iphone', safeArea: { top: 59, bottom: 34 }, outerChrome: 16 }, desktop: { width: 1440, height: 900 } },
  layerKinds: ['frame', 'rectangle', 'ellipse', 'text', 'icon', 'image'], icons: designIconNames,
  coordinates: 'Child bounds are relative to their parent. Use editable native text and shapes; frame children are nested layers. Free layout uses x/y; horizontal/vertical use gap, padding, align and justify. Fill sizing requires an auto-layout parent.',
  defaults: 'Nodes require id, kind, name, bounds. Optional children, style, layout, typography, text, icon, bindings use native defaults. Text color is style.fill. Colors are hex, transparency #00000000. Typography lineHeight is a multiplier.',
  style: ['fill', 'fillGradient', 'strokeGradient', 'opacity', 'radius', 'stroke', 'strokeWidth', 'strokeOpacity', 'strokePlacement', 'clip', 'shadows'],
  referenceColors: 'Use design_sample_colors to batch exact sRGB pixels from attached references, including gradient colors. Defaults to the latest image; references lists earlier attachment IDs. Copy returned hex unchanged. radius=0 is exact; radius>0 is a patch median. Original resolution is preserved and embedded color profiles are converted. Reuse samples instead of repeated guesses.',
  gradients: {
    instructions: 'Use native gradients instead of stacks of wash rectangles or nested shapes approximating a smooth color transition. style.fillGradient paints frames, rectangles, ellipses, text glyphs and icon currentColor; on images it is an overlay (use alpha stops). style.strokeGradient paints layer borders with strokeWidth. Custom SVG paths support their own fillGradient and strokeGradient for editable shaded illustrations. Use 2–16 ordered stops with offset 0–1; hex alpha is supported. Set fillGradient/strokeGradient=null to return to solid paint. Legacy {angle,start,end} fills remain supported.',
    linear: { type: 'linear', angle: 180, stops: [{ color: '#72e3ef', offset: 0 }, { color: '#b7e1e7', offset: 1 }] },
    radial: { type: 'radial', centerX: .5, centerY: .5, radius: .5, stops: [{ color: '#ffffff80', offset: 0 }, { color: '#ffffff00', offset: 1 }] },
    geometry: 'Linear angles follow CSS: 0=up, 90=right, 180=down. Radial centerX/centerY are 0–1; radius 0.01–2 scales width and height, so 0.5 reaches each edge from center. Keep solid fill as fallback. Multiple distinct lighting effects may use a few named layers, but never one layer per color band.'
  },
  typography: ['fontFamily', 'fontStyle', 'fontSize', 'fontWeight', 'lineHeight', 'align', 'wrap', 'letterSpacing', 'verticalAlign'],
  fonts: { bundled: ['Inter'], weights: '100–900', instructions: 'Use any suitable family, and mix families within a design. If it is not installed/bundled, find a direct public WOFF2/WOFF/TTF/OTF font-file URL and call design_import_font before using it. Supply the source/license page and actual weight or variable range, plus normal/italic style. Fonts are saved inside the design for offline use. Each file may be up to 5 MB; the complete design stays within 10 MB. Prefer WOFF2. Inspection reports unavailable fonts; fix them before claiming fidelity.' },
  typographyValues: { fontStyle: ['normal', 'italic'], wrap: ['wrap', 'nowrap'], verticalAlign: ['top', 'center', 'bottom'], align: ['left', 'center', 'right'], fontSize: '1–1000', fontWeight: '100–900', lineHeight: '0.5–5 multiplier', letterSpacing: '-100–1000 pixels' },
  layout: ['mode', 'gap', 'padding', 'paddingSides', 'width', 'height', 'align', 'justify'],
  model3d: {
    usage: 'Use design_choose_3d_asset only for new models. Create a transparent rectangle leaf with model3d:{id,...settings}. For existing models read the layer then use design_edit_layers with patch.model3d and just the settings to change. No new generation or manual adjustment needed. Use bounds for placement and sizing. The interactive view and static exports share the saved settings.',
    camera: 'Use orbit:{azimuth,elevation,distance} or camera:[x,y,z] offset from target. Orbit angles are absolute degrees, 0 faces the front (+Z), 90 views from the right (+X), elevation -90 to 90, positive looks down. Distance 0.3–12 in model radii, smaller zooms in. Omitted axes stay unchanged. Read current orbit via design_inspect_screen.',
    framing: 'target:[x,y,z] focus in radii, each -2 to 2, +Y up. fov:10–100 vertical degrees. rotation:[x,y,z] rotates the model around its center in XYZ degrees, each -360 to 360.',
    lighting: 'light:0–6 directional intensity, lightPosition:[x,y,z] direction from a nonzero point, each -100 to 100. ambient:0–6 hemisphere intensity. reset:true restores all view defaults before other settings.',
    edits: 'Send model3d.edits as an array of named changes. Each needs a unique id (1–64 letters, digits, _ or -). A repeated id replaces that whole change in place. Omitted edits persist. Use {id,remove:true} to undo one or edits:[] to restore the original geometry and materials. Up to 64. Camera reset preserves edits.',
    selection: 'Read design_read_canvas with the model layer nodeId and meshOffset:0. sourceModel.parts lists original mesh indices, bounds and materials. Page with nextOffset. Set mesh to an index, omit for all source meshes. Optional region:[minX,minY,minZ,maxX,maxY,maxZ] selects inside the original model box, 0–1 per axis, +Y up, +Z front. Regions select vertices for reshaping and triangle centers for paint or hide. Always use original coordinates, even after edits.',
    inspection: 'Before regional edits, call design_read_canvas with nodeId and meshRegions:[{mesh:0,region:[0,0.4,0,1,0.6,1]}]. Batch up to 64 boxes. sourceModel.regions returns original vertices and faces counts plus vertexBounds and faceBounds in order. An empty selection has null bounds. Measure broad boxes first to find occupied depth. Never use trial writes, zero moves or hide operations to measure geometry.',
    geometry: 'Optional move:[x,y,z] in model box fractions (-4 to 4), scale:[x,y,z] (0.01–10), rotate:[x,y,z] in degrees (±360), pivot:[x,y,z] normalized (-2 to 3), default selection center. Use hide:true alone to remove selected faces. Static meshes only.',
    material: 'material:{color,texture,metalness,roughness,opacity,emissive,emissiveIntensity,flatShading,doubleSided,wireframe}. Hex #RRGGBB. Color tints existing texture unless texture:false. Metalness, roughness, opacity 0–1, emissiveIntensity 0–10. Other flags boolean.',
    additions: 'Add geometry in model coordinates with add:{shape:box|sphere|cylinder|cone,center:[x,y,z],size:[w,h,d]} or add:{shape:mesh,vertices:[x,y,z,...],triangles:[i,j,k,...]} using zero-based indices and counterclockwise faces. Centers/vertices -2 to 3, sizes 0.001–5. May include material and transforms. Update added parts by their edit id.',
    editExample: { model3d: { edits: [{ id: 'roof', mesh: 0, region: [0, .85, 0, 1, 1, 1], move: [0, .05, 0], material: { color: '#885633', roughness: .7 } }] } },
    example: { id: 'house', patch: { model3d: { orbit: { azimuth: 30, elevation: 12, distance: 3 }, light: 2 } } },
  },
  liveComponents: { layerKind: 'rectangle', catalog: creativeCatalog.map(entry => ({ id: entry.id, name: entry.name, category: entry.category, bounds: entry.node!.bounds, code: entry.node!.code })), parameters: { speed: '0–2; 0 pauses automatic motion', intensity: '0–1', colors: 'Use the exact number of six-digit hex colors in the catalog code example', version: 1 }, instructions: 'Use a rectangle leaf layer with code from the catalog. All six live canvas components are supported. Customize bounds, colors, speed and intensity. Double-click dock/globe layers to interact; Escape exits. Visible components animate automatically, except when speed=0 or reduced motion is enabled. Use edit_layers insertions to add a component to an existing screen; code patches include the complete code object. For button-driven motion use a native timeline alongside or instead of these effects.' },
  timelines: {
    instructions: 'Attach timeline to the clickable button/frame layer, targeting stable layer IDs in the same screen. Click and tap both work, plus Enter/Space. Click or tap the button directly on the canvas to play; no preview mode is required. Double-click stops playback and selects the button for editing, including clicks on its label/icon. Ctrl/Command-click and the Layers panel also select it. Escape resets playback. Prefer a button frame containing its label and icon, with timeline on that frame. Existing flat buttons also pass clicks through overlapping text/icon siblings to their background trigger. Transforms are relative to authored bounds, centered on each target; opacity is absolute. Timelines do not alter saved geometry. Patch timeline=null to remove. Each track shares duration and iterations. Restart starts from zero on every activation; toggle starts, pauses, then resumes. Reduced motion applies the final state without movement.',
    example: { trigger: 'click', duration: 10000, iterations: 6, playback: 'toggle', tracks: [{ targetId: 'breathing-orb', keyframes: [{ offset: 0, scale: 1, easing: 'ease-in-out' }, { offset: 0.4, scale: 1.15, easing: 'ease-in-out' }, { offset: 1, scale: 1 }] }] },
    exampleMeaning: 'Four-second inhale, six-second exhale, six cycles (one minute), started by a button. Use actual target IDs, not the example ID.',
    keyframes: '2–60 per track; strictly increasing offset 0–1, first 0, last 1. Optional x/y (pixel translation), scale (0.01–100), rotate (degrees), opacity (0–1). Missing transform channels default to x=0,y=0,scale=1,rotate=0. Easing linear/ease/ease-in/ease-out/ease-in-out controls the interval after that keyframe.',
    limits: '1–64 unique target tracks. Duration 1–600000ms per cycle. Iterations integer 1–1000 or infinite. No executable scripts, countdown text updates or application navigation.'
  },
  assetGroups: { instructions: 'Keep each complete icon, illustration or image composition in its own descriptively named frame with isGroup=true, free layout, transparent fill, clip=false and tight bounds. Keep artwork editable and child coordinates relative to the group. Do not mix unrelated assets into one group. Existing layers can be grouped without changing their IDs using edit_layers groups=[{id,ids,name}]. Grouping prepares assets for later export; it does not convert raster photos to vector paths or itself download an SVG.' },
  customIcons: { kind: 'icon', icon: { name: 'custom', strokeWidth: 1.5, svg: { viewBox: [0, 0, 24, 24], paths: [{ d: 'M5 12 L10 17 L19 7', fill: 'none', stroke: 'currentColor' }] } }, instruction: 'Use a matching library icon or draw simple SVG paths. Each path supports d, fill, stroke, fillRule and native fillGradient/strokeGradient. No text glyph substitutes. Color inherits style.fill; default fill=none, stroke=currentColor. strokeWidth defaults to 2 and must be 0.5–4, including filled custom icons. Up to 64 paths and 24000 path characters.' },
  images: { kind: 'image', image: { url: 'https://example.com/photo.jpg', sourceUrl: 'https://example.com/photo-page', alt: 'Describe the selected image', fit: 'cover', mode: 'link' }, instruction: 'Find a real public image in the requested category using web search; use its direct image URL and source page, never these example URLs. Default mode=link verifies the URL and renders it directly, without storing a downloaded copy. Optional mode=download saves an optimized local copy when needed. Use style.radius for rounded photos; fit is cover or contain. No empty image layers. Retry a different relevant source if loading fails. Up to 12 distinct images per write.' },
  edits: 'Use kind=image or kind=icon plus image/icon properties to replace an existing leaf placeholder while preserving its ID and bounds. Frames cannot change kind. When editing image metadata, resend url, sourceUrl, alt, fit and optional mode (link or download).',
  unsupported: ['arbitrary SVG markup (use custom icon paths)', 'static layer rotation (timeline rotation is supported)'],
};

export function canvasContext(document: DesignDocument, args: Record<string, unknown> = {}, metadata: { references?: unknown[]; brandVariables?: unknown[] } = {}) {
  const base = { designId: document.id, revision: document.revision };
  if (args.capability !== undefined) {
    const key = text(args.capability, 64) as keyof typeof canvasCapabilities;
    if (!Object.hasOwnProperty.call(canvasCapabilities, key)) throw new Error('Unknown capability. Request section=capabilities for names.');
    return canvasDetail(base, { capabilities: { [key]: canvasCapabilities[key] } }, args);
  }
  switch (args.section) {
    case 'capabilities': return canvasPage(base, 'capabilities', Object.keys(canvasCapabilities), args, key => key);
    case 'fonts': return canvasPage(base, 'fonts', document.fonts ?? [], args, ({ dataURL: _bytes, ...font }) => font);
    case 'components': return canvasPage(base, 'components', document.components, args, item => item);
    case 'references': return canvasPage(base, 'references', metadata.references ?? [], args, item => item);
    case 'brandVariables': return canvasPage(base, 'brandVariables', metadata.brandVariables ?? [], args, item => item);
    case undefined: return readLayers(document, args);
    default: throw new Error('Unknown canvas section.');
  }
}

// Compact tool input expands into the existing persisted layer contract. No source code executes.
export function canvasNode(value: unknown, depth = 0, budget = { count: 0 }): DesignNode {
  if (depth > 32 || ++budget.count > 500) throw new Error('Use at most 500 layers and 32 nesting levels per screen.');
  const raw = normalizeCanvasProperties(record(value)), kind = text(raw.kind, 20) as DesignNode['kind'];
  if (!['frame', 'rectangle', 'ellipse', 'text', 'icon', 'image'].includes(kind)) throw new Error('Unsupported canvas layer kind.');
  const supported = ['id', 'kind', 'name', 'bounds', 'device', 'isGroup', 'children', 'layout', 'style', 'typography', 'text', 'icon', 'image', 'timeline', 'code', 'model3d', 'grid', 'bindings', 'semantics', 'appearanceMode'];
  if (Object.keys(raw).some(key => !supported.includes(key))) throw new Error('Unsupported layer property. Read canvas capabilities.');
  for (const key of ['style', 'typography', 'layout'] as const) if (raw[key] && Object.keys(record(raw[key])).some(property => !canvasCapabilities[key].includes(property))) throw new Error(`Unsupported ${key} property.`);
  const node = createNode(text(raw.id, 64), kind);
  node.name = text(raw.name, 120); node.bounds = record(raw.bounds) as DesignNode['bounds'];
  node.layout.padding = 0;
  if (raw.layout) node.layout = { ...node.layout, ...record(raw.layout) } as DesignNode['layout'];
  if (raw.style) node.style = { ...node.style, ...record(raw.style) } as DesignNode['style'];
  if (raw.typography) node.typography = { ...node.typography, ...record(raw.typography) } as DesignNode['typography'];
  for (const key of ['text', 'icon', 'image', 'timeline', 'code', 'model3d', 'grid', 'bindings', 'semantics', 'appearanceMode', 'device', 'isGroup'] as const) if (raw[key] !== undefined) Object.assign(node, { [key]: raw[key] });
  if (kind === 'image' && !node.image) throw new Error('Image layers require an image link or imported image.');
  if (raw.children !== undefined && !Array.isArray(raw.children)) throw new Error('children must be an array.');
  node.children = (raw.children as unknown[] ?? []).map(child => canvasNode(child, depth + 1, budget));
  // Keep large illustrations editable without relaxing the per-icon path limit.
  const icon = node.icon;
  if (kind === 'icon' && !node.children.length && icon?.name === 'custom' && Array.isArray(icon.svg?.paths) && icon.svg.paths.length > 64) {
    const { paths, viewBox } = icon.svg;
    const { width, height } = node.bounds;
    for (let i = 0; i < paths.length; i += 64) {
      const part = canvasNode({
        id: crypto.randomUUID(), kind: 'icon', name: 'Paths ' + (i + 1) + '–' + Math.min(i + 64, paths.length),
        bounds: { x: 0, y: 0, width, height }, style: { fill: node.style.fill },
        icon: { ...icon, svg: { viewBox, paths: paths.slice(i, i + 64) } },
      }, depth + 1, budget);
      node.children.push(part);
    }
    node.kind = 'frame';
    node.isGroup = true;
    node.style = { ...node.style, fill: '#00000000', clip: false };
    delete node.icon;
  }
  return node;
}

export function screenNode(document: DesignDocument, args: Record<string, unknown>) {
  if (args.revision !== document.revision) throw new Error('The design changed. Read the canvas again before editing.');
  const node = canvasNode(args.screen);
  if (node.kind !== 'frame' || !node.children.length) throw new Error('Create one frame containing the actual screen layers, not an empty frame or written spec.');
  if (locateNode(document.nodes, node.id)) throw new Error('This screen ID already exists. Read it and edit it; do not create a duplicate.');
  const x = document.nodes.reduce((edge, item) => Math.max(edge, item.bounds.x + item.bounds.width + 80), 0);
  node.bounds = { ...node.bounds, x, y: 0 };
  if (node.bounds.width === 390 && node.bounds.height === 844) node.device = 'iphone';
  return node;
}

export function createScreenOperation(document: DesignDocument, args: Record<string, unknown>): DesignOperation {
  const node = screenNode(document, args);
  const operation: DesignOperation = { type: 'paste', parentId: null, nodes: [node] };
  validateTimelineTargets(node);
  checkCanvasSize(applyDesignOperation(document, operation)); // Validate the entire transaction before publishing it.
  return operation;
}

export function editScreenOperations(document: DesignDocument, args: Record<string, unknown>): DesignOperation[] {
  if (args.revision !== document.revision) throw new Error('The design changed. Read it again before editing.');
  const screen = document.nodes.find(node => node.id === args.screenId);
  if (!screen) throw new Error('Choose the layer’s top-level screenId.');
  if (!Array.isArray(args.edits) || args.edits.length > 100) throw new Error('Provide up to 100 layer edits.');
  const insertions = args.insertions ?? [];
  const groups = args.groups ?? [];
  if (!Array.isArray(groups) || groups.length > 100) throw new Error("Provide up to 100 asset groups.");
  if (!Array.isArray(insertions) || insertions.length > 100 || (!args.edits.length && !insertions.length && !groups.length)) throw new Error('Provide at least one edit, insertion or group, up to 100 of each.');
  const ids = new Set(flattenNodes([screen]).map(node => node.id));
  let preview = document;
  const operations: DesignOperation[] = args.edits.map(value => {
    const edit = record(value), id = text(edit.id, 64), raw = record(edit.patch);
    const patch = normalizeCanvasProperties(raw);
    if (!ids.has(id)) throw new Error('An edit targets a different screen.');
    if (Object.keys(patch).some(key => !['timeline', 'code', 'model3d', 'grid', 'semantics', 'kind', 'image', 'name', 'text', 'bounds', 'layout', 'style', 'typography', 'icon', 'bindings', 'device', 'hidden'].includes(key))) throw new Error('Unsupported layer edit.');
    for (const key of ['style', 'typography', 'layout'] as const) if (patch[key] && Object.keys(record(patch[key])).some(property => !canvasCapabilities[key].includes(property))) throw new Error(`Unsupported ${key} property.`);
    if (!Object.keys(patch).length) throw new Error('Specify at least one property to edit.');
    if (patch.bounds && Object.keys(record(patch.bounds)).some(key => !['x', 'y', 'width', 'height'].includes(key))) throw new Error('Unsupported bounds property.');
    if (patch.icon || patch.grid || patch.semantics || patch.bindings) {
      const current = locateNode(preview.nodes, id)!.node;
      for (const key of ['semantics', 'grid'] as const) {
        if (patch[key] && current[key]) patch[key] = { ...current[key], ...record(raw[key]) };
      }
      if (patch.icon && current.icon) {
        const icon = record(raw.icon);
        if (icon.name === undefined || icon.name === current.icon.name) patch.icon = { ...current.icon, ...icon };
      }
      if (patch.bindings && current.bindings) {
        const bindings = { ...current.bindings };
        // Respect the native patch operation's removal of bindings for explicit overrides.
        for (const key of ['fill', 'stroke', 'radius'] as const) if (patch.style && key in record(patch.style)) delete bindings[key];
        for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight'] as const) if (patch.typography && key in record(patch.typography)) delete bindings[key];
        patch.bindings = { ...bindings, ...record(patch.bindings) };
      }
    }
    const operation: DesignOperation = { type: 'patch', ids: [id], patch };
    preview = applyDesignOperation(preview, operation);
    return operation;
  });
  const budget = { count: 0 };
  for (const value of insertions) {
    const insertion = record(value), parentId = text(insertion.parentId, 64);
    if (!ids.has(parentId)) throw new Error('An insertion targets a different screen.');
    if (!Array.isArray(insertion.nodes) || !insertion.nodes.length) throw new Error('Insert at least one populated layer.');
    const nodes = insertion.nodes.map(node => canvasNode(node, 0, budget));
    const operation: DesignOperation = { type: 'paste', parentId, nodes, ...(insertion.index !== undefined ? { index: insertion.index as number } : {}) };
    preview = applyDesignOperation(preview, operation);
    operations.push(operation);
    flattenNodes(nodes).forEach(node => ids.add(node.id));
  }
  for (const value of groups) {
    const group = record(value), id = text(group.id, 64);
    if (!Array.isArray(group.ids) || !group.ids.length || group.ids.some(target => target === screen.id || !ids.has(String(target)))) throw new Error('Group existing layers within the same screen, excluding the screen itself.');
    const operation: DesignOperation = { type: 'group', id, ids: group.ids as string[] };
    preview = applyDesignOperation(preview, operation); operations.push(operation); ids.add(id);
    const appearance: DesignOperation = { type: 'patch', ids: [id], patch: { style: { clip: false }, ...(group.name !== undefined ? { name: text(group.name, 120) } : {}) } };
    preview = applyDesignOperation(preview, appearance); operations.push(appearance);
  }
  validateTimelineTargets(preview.nodes.find(node => node.id === screen.id)!);
  checkCanvasSize(preview);
  return operations;
}

function checkCanvasSize(document: DesignDocument) {
  // Match the native pretty-printed storage limit before applying any edits.
  if (new TextEncoder().encode(JSON.stringify(document, null, 2)).byteLength > 10 * 1024 * 1024) throw new Error('Design exceeds 10 MB. Use image links instead of downloaded copies, or smaller images.');
}

function validateTimelineTargets(screen: DesignNode) {
  const nodes = flattenNodes([screen]), ids = new Set(nodes.map(node => node.id));
  for (const node of nodes) for (const track of node.timeline?.tracks ?? []) {
    if (!ids.has(track.targetId)) throw new Error(`Timeline on ${node.name} must target an existing layer in the same screen: ${track.targetId}`);
  }
}
