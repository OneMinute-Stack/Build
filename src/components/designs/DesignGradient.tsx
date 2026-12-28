import type { CSSProperties } from 'react';
import type { DesignNode } from '../../services/designs/model';
import { gradientCss, gradientStops, gradientVector, type DesignGradient } from '../../services/designs/gradients';

export function SvgGradient({ id, gradient, width, height, x = 0, y = 0 }: { id: string; gradient: DesignGradient; width: number; height: number; x?: number; y?: number }) {
  const stops = gradientStops(gradient).map((stop, index) => <stop key={index} offset={stop.offset} stopColor={stop.color} />);
  if (gradient.type === 'radial') return <radialGradient id={id} gradientUnits="userSpaceOnUse" gradientTransform={`translate(${x} ${y}) scale(${width} ${height})`} cx={gradient.centerX} cy={gradient.centerY} r={gradient.radius}>{stops}</radialGradient>;
  const vector = gradientVector(gradient.angle, width, height);
  return <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x + vector.x1 * width} y1={y + vector.y1 * height} x2={x + vector.x2 * width} y2={y + vector.y2 * height}>{stops}</linearGradient>;
}
export function textGradientStyle(node: DesignNode): CSSProperties | undefined {
  return node.style.fillGradient ? { backgroundImage: gradientCss(node.style.fillGradient), backgroundClip: 'text', WebkitBackgroundClip: 'text', color: 'transparent' } : undefined;
}
/** Inset stroke paint stays independent of fill and works with rounded corners. */
export function DesignGradientStroke({ node }: { node: DesignNode }) {
  const { strokeGradient, strokeWidth = 0, strokePlacement, strokeOpacity = 1 } = node.style;
  if (!strokeGradient || !strokeWidth) return null;
  return <span aria-hidden="true" style={{ position: 'absolute', inset: strokePlacement === 'border' ? -strokeWidth : 0, padding: strokeWidth, boxSizing: 'border-box', borderRadius: 'inherit', background: gradientCss(strokeGradient), opacity: strokeOpacity, pointerEvents: 'none', zIndex: 1, mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)', maskComposite: 'exclude', WebkitMaskComposite: 'xor' }} />;
}
