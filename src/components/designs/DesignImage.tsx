import { gradientCss } from "../../services/designs/gradients";
import type { DesignNode } from '../../services/designs/model';

export default function DesignImage({ node }: { node: DesignNode }) {
  if (!node.image) return <span className="design-image-placeholder">Image unavailable</span>;
  return <><img src={node.image.dataURL ?? node.image.url} alt={node.image.alt} referrerPolicy="no-referrer" draggable={false} style={{ display: 'block', width: '100%', height: '100%', objectFit: node.image.fit, borderRadius: 'inherit', pointerEvents: 'none' }} />{node.style.fillGradient && <span aria-hidden="true" style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', pointerEvents: 'none', background: gradientCss(node.style.fillGradient) }} />}</>;
}
