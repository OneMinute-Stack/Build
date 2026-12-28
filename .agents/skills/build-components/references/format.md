# Actual Build contract

Authoritative source: `src/services/designs/model.ts` (`DesignNode`, `DesignDocument`, `parseDesign`, `designDiagnostics`). `schema.ts` is an exported snapshot of those types, not an alternative validator. Resolve `DesignIconName` against `src/services/designs/icons.ts` (currently arrow-right, plus, download, play, chevron-down, trash-2, command).

## Catalog batch envelope

Use the existing `ComponentExample` shape from `src/services/designs/componentCatalog.ts`:

```json
[{"id":"unique-design-id","name":"Display name","category":"Cards","description":"","newest":1,"trending":false,"items":[{"id":"starting-design","name":"Starting design","node":"REPLACE_WITH_DARK_DESIGN_NODE","lightNode":"REPLACE_WITH_LIGHT_DESIGN_NODE"}]}]
```

The strings above indicate insertion points, not valid nodes. See the real examples for runnable JSON. A single design with theme bindings can use `node` instead of `items`. Separate authored light trees belong on collection items (`lightNode`), not on a top-level catalog entry. `source` uses `{name,url,license,licenseUrl}`. No additional manifest/schema architecture is required.

## Layer properties and constraints

Every node requires `id`, `name`, `kind`, `children`, `bounds`, `layout`, `style`, `hidden`, `locked`. IDs are 1–64 alphanumeric/hyphen characters, unique across each document; names 1–120 characters. Use meaningful names, including actual text content. Width/height >=1; x/y are relative to parent. Only frames have children and horizontal/vertical layout. All other nodes use free layout.

- Kinds: frame, rectangle, ellipse, text, image, icon. Image exists in the schema but importing/rendering is unavailable: do not generate image-dependent library entries.
- Layout: horizontal/vertical flow with gap, padding or paddingSides; align start/center/end; justify start/center/end/space-between. Each axis fixed/fill/hug. `bounds` supplies fixed/fallback dimensions. Flow children do not use their x/y for layout. Use fixed icon sizes, hug labels and fill body content where appropriate.
- Fill/stroke: hex RGB/RGBA (#RGB/#RRGGBB/#RRGGBBAA); transparent is #00000000. `style.fill` is foreground color for text/icons. Opacity and strokeOpacity are 0–1. Radius, strokeWidth, clip; strokePlacement inset (default, does not affect box size) or border (participates in box size).
- Gradients: one linear fillGradient {angle:0–360,start,end}. Shadows: up to eight {x,y,blur,spread,color}; no inset shadow flag. Use supported values, not arbitrary CSS strings.
- Typography: text layers only, fontSize (1–1000), fontFamily string, fontWeight100–900, lineHeight **unitless multiplier** 0.5–5; align left/center/right; optional wrap/nowrap, letterSpacing in px, verticalAlign top/center/bottom. Choose installed fonts or available fallbacks; a fontFamily name doesn't load a font.
- Icon: {name,strokeWidth:0.5–4}; current whitelist only. Actual SVG paths come from DesignIcon/Lucide, not Unicode glyphs. Bounds control icon size; fill controls icon color. Missing icons are a coverage limitation, not permission to extend the engine or use fake glyphs.
- Semantics: {tag:button/span/div/section/p/h3,slot?:string}. Describes intent, not working form/runtime behavior. Semantic frames also support content scaling on handle resize. Keep intended editable controls as coherent semantic roots.
- Groups use a frame with isGroup; no new component kind is needed. Do not invent componentId values: these are document-local definitions, not catalog IDs.
- Grid is an editor overlay, **not CSS grid layout**. Prototype supports click/tap navigate/open-overlay/back/close-overlay with instant/fade; these require valid document references and are unnecessary for static library samples.

## Appearance and insertion

`bindings` supports fill, stroke, radius, fontFamily, fontSize, fontWeight, lineHeight. Each binding stores `{token,darkToken?,light,dark}`. The resolver uses authored mode values; token names preserve semantic intent, not automatic live Brand Kit synchronization. Reuse appropriate existing design/Brand Kit tokens; never apply OMS green to authored references by default.

Use bindings when structure and unsupported-by-bindings properties are the same. Use `items[].lightNode` when gradients/shadows/stroke width or other values must differ. Review children too: opaque unbound frames can infer their own mode; use explicit appearanceMode on subtrees when needed. Catalog insertion pins the chosen mode and clones IDs through `instantiateDesignTree`; preview and insertion must use the same tree.

## Unsupported: report, don't fake

No breakpoint rules, flex wrapping, CSS grid, min/max constraints, pseudo-selectors, hover/pressed state system, runtime forms, animation/3D behavior, arbitrary vector paths or executable code. Flow sizing can adapt within existing constraints; separate mobile compositions are acceptable when requested, but do not claim breakpoint behavior. Preserve layout intent through nested frames rather than absolute positioning every child. A visual form is editable design content, not a working HTML form.

Validation uses the live parser plus diagnostics, serialization roundtrip and insertion/edit checks. The parser does not reject all unknown properties: never use a field solely because parsing succeeds. Consult this contract and renderer. Visual review remains required for typography, contrast, overflow and fidelity.
