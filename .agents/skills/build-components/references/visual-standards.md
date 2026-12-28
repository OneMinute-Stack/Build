# Visual production standards

Aim for the restraint associated with Linear, Stripe and Vercel: clear hierarchy, deliberate density, precise alignment, balanced typography and subtle depth. These are art-direction principles, not copies of proprietary brand assets or a requirement to browse those sites for every batch. Study the user's actual reference first.

- Establish a coherent palette per design. Use neutral surfaces/edges and a purposeful accent; retain the reference's identity. Never auto-tint everything OMS green. Reuse project tokens when suitable; authored palettes are valid component content when preserving a reference.
- Build a clear silhouette and hierarchy before decoration. Distinct designs differ in composition, content and purpose; different padding or button sizes aren't separate catalog designs.
- Choose a compact spacing rhythm (commonly 4/8px increments), with smaller optical corrections where the reference calls for them. Typical controls use 8–12px internal gaps; cards 16–24px padding. These are starting points, not schema constraints. Avoid unused wrapper layers.
- Use a small type scale and consistent font family. Ordinary labels/body often 13–16px, weight400–500; headings weight500–600. Preserve readable line height, baseline alignment, and longer-label wrapping. Avoid excessive uppercase, heavy letter spacing or decorative labels.
- Use one consistent vector icon style and stroke weight (existing buttons use 14px icons at 1.5 stroke). Match optical size to text. Never substitute arrows/trash/download with font symbols.
- Border: generally 1px neutral; shadows restrained, local and low-opacity. Avoid blanket glow, thick outlines or gradients on every surface. Use larger radii only when the reference warrants them.
- Light mode is not an all-white flood: layer soft neutral surfaces with modest separation. Dark mode needs distinct surface levels and legible edges without bright outlines. Design both explicitly, including text, icons, dividers, shadows and destructive actions. Preserve chosen appearance on insertion.
- Aim for at least 4.5:1 normal text contrast and 3:1 large text/meaningful control boundaries/icons against their actual backgrounds. Check both appearances; alpha/gradient surfaces need actual composited inspection. Do not claim compliance based on a screenshot alone.
- Preview at native size and 320/640px host widths. Look for clipped labels, broken rows, accidental overflow, awkward fills and inconsistent optical alignment. Fixed-size components need not expand merely because their host does. Test longer copy for content-heavy designs.
- Keep text, icon, surface and nested sections individually editable. No screenshot-as-component shortcuts. Use flow layout for ordinary content; free placement only for intentional overlays/decorative positioning.

For reference adaptations, keep a record of source URL or user-provided reference, author/license when known, and any retained notice. Unknown reuse rights should be reported; do not label an original inspired composition as copied shadcn code. The shadcn example fixtures, MIT notice and provenance live together in `examples/shadcn/` inside this skill.
