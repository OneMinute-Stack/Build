/** Accept unambiguous tool-input aliases; persisted design values stay canonical. */
export function normalizeCanvasProperties(raw: Record<string, unknown>) {
  const next = { ...raw };
  if (raw.typography && typeof raw.typography === 'object' && !Array.isArray(raw.typography)) {
    const typography = { ...raw.typography } as Record<string, unknown>;
    if (typeof typography.wrap === 'boolean') typography.wrap = typography.wrap ? 'wrap' : 'nowrap';
    if (typography.verticalAlign === 'middle') typography.verticalAlign = 'center';
    next.typography = typography;
  }
  if (raw.icon && typeof raw.icon === 'object' && !Array.isArray(raw.icon)) {
    const icon = { ...raw.icon } as Record<string, unknown>;
    if (icon.strokeWidth === undefined) icon.strokeWidth = 2;
    next.icon = icon;
  }
  if (raw.style && typeof raw.style === 'object' && !Array.isArray(raw.style)) {
    const style = { ...raw.style } as Record<string, unknown>;
    if (style.fill === 'transparent') style.fill = '#00000000';
    for (const key of ['fillGradient', 'strokeGradient']) if (style[key] === null) style[key] = undefined;
    next.style = style;
  }
  return next;
}
