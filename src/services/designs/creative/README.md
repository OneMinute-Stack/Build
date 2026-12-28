# Creative components v1

Saved layers are ordinary resizable rectangle nodes with `code: { id, version: 1, colors, speed, intensity }`. Only the six built-in IDs and bounded properties are accepted. No document-supplied scripts, markup, URLs or imports execute. Native components remain unchanged.

`catalog.ts` maps each stable ID to its design and provenance. `runtime.ts` is the implementation reference for future code generation. Paper Shaders **0.0.84** powers Liquid Metal, Fluted Glass, Dithered Waves and Mesh Gradient. Floating Dock uses original DOM/SVG artwork and native animation; Interactive Globe uses **COBE 2.2.0** with original interaction/composition code. Fluted Glass's input artwork is generated locally.

- Dimensions: existing canvas handles / inspector. Colors, speed (0–2) and intensity (0–1): Live component inspector. Speed 0 freezes automatic motion.
- Intensity controls distortion (metal/glass/mesh), pixel size (dithering), magnification (dock), or arc elevation (globe).
- Preview dock/globe interactions in the modal, or double-click an inserted layer. Escape returns to canvas editing.
- Implementation JS is lazy-loaded, then executed in an opaque-origin `sandbox="allow-scripts"` frame. Its CSP denies networking, nested frames, forms and external scripts. Messages accept only validated visual parameters; the parent exposes no privileged commands.
- IntersectionObserver and page visibility unmount inactive frames, releasing rendering resources. The gallery pauses behind its modal. Motion is capped at 30fps, shader pixels are capped, and reduced-motion preferences stop automatic animation. Offscreen previews restart when visible.
- WebGL is required for shaders/globe; unavailable contexts show a fallback. These are parameter-editable code components, not editable shader geometry or working app routes.

Rebuild the isolated, offline IIFE with `pnpm creative:build` (also runs before app dev/build). Distributed notices are in `public/licenses/paper-shaders/{LICENSE,NOTICE}` and `public/licenses/cobe/LICENSE`; retain them with generated code. The preview has no Tauri imports or network dependency.
