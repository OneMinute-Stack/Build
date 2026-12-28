---
name: build-components
description: Generate batches of visually polished, editable Build design components from visual references or briefs; validate JSON and render previews through Build's existing engine. Use for Components library production, not TSX conversion or engine development.
---

# Build components

Produce ordinary editable Build layer trees, using the existing catalog shape. Work from the repository root and follow AGENTS.md. This skill is repository-local: its scripts import the live engine, not a separate schema implementation.

1. Read [format.md](references/format.md) and [visual-standards.md](references/visual-standards.md). Inspect the relevant types in [schema.ts](references/schema.ts). The authoritative contract is `src/services/designs/model.ts`, including `parseDesign`; check it when a field is uncertain.
2. Inspect only the relevant entry in [successful-components.json](examples/successful-components.json): Essential Buttons demonstrates separate light/dark trees and editable icons; Status badge demonstrates semantic bindings; Project overview demonstrates nested flow and intrinsic height. These are exported working designs, not invented examples. Refresh stale snapshots with `node --experimental-strip-types .agents/skills/build-components/scripts/batch.mjs examples`.
3. For a batch, briefly define each design's purpose, hierarchy, silhouette and distinguishing feature. Generate distinct compositions, not a matrix of size/color permutations. Put related styles in one `items` collection; separate genuinely distinct designs. Start with a manageable batch (e.g. 3–6), validate once per batch and refine only failing items. Reuse shared palettes/typographic decisions while authoring, then emit plain JSON. Do not add a conversion framework, dependencies or engine fields to satisfy a reference.
4. Produce an array matching existing `ComponentExample` entries. Preserve source/license metadata for adaptations. Keep unresolved provenance and unsupported visual/behavioral features in a companion review note; never invent licenses. References from Linear, Stripe and Vercel guide visual quality, not a claim that their assets or code can be redistributed. Prefer original compositions unless reuse rights are established.
5. Run the batch validator below, then preview through Build's existing design editor. Inspect screenshots in both appearances at both widths; schema success is not visual approval. Compare against supplied references and correct spacing, icon weight, clipping and contrast. Keep text and icons as layers, never flatten an entire component into an image. Record remaining differences honestly.
6. Verify representative insertion, text editing and resize/undo through the existing editor workflow before publishing a new component family. The batch validator checks ID regeneration and editable operations too. Do not claim an interaction test was run unless it was.
7. Deliver JSON, previews, validation results and a short coverage/limitations note. Only wire approved entries into `src/services/designs/componentCatalog.ts` when catalog integration is in scope. Preserve attribution metadata and applicable license files even if attribution isn't displayed in the modal.

## Batch commands

Requires the project's current Node with TypeScript stripping and existing installed project dependencies. No new dependencies.

```sh
node --experimental-strip-types .agents/skills/build-components/scripts/batch.mjs validate path/to/components.json /tmp/build-component-review
```

The standalone browser fixture was removed during release cleanup. Use the existing Build editor for visual and interaction checks; do not start or restart the app unless authorized. The optional `scripts/render.mjs` helper requires a separately supplied compatible batch-preview page and is not a bundled preview server. No screenshot result guarantees pixel identity or accessibility compliance.

Example batch request: “Use $build-components to create four distinct editable project/status cards from these references. Keep neutral light/dark appearances, preserve source attribution, validate and render previews, and leave catalog integration for review.”
