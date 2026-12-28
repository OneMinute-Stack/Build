import type { DesignNode } from "../../services/designs/model";
import { useComponentPreviewScale } from "../../hooks/useComponentPreviewScale";
import DesignPlacementPreview from "./DesignPlacementPreview";
export default function EditableComponentPreview({ node, mode = "dark", interactive = false }: { node: DesignNode; mode?: "light" | "dark"; interactive?: boolean }) {
  const { ref, scale } = useComponentPreviewScale(node.bounds.width, node.bounds.height);
  return <div className="component-art component-design-art" data-mode={mode} aria-hidden={interactive ? undefined : true}><div ref={ref} className="component-design-space"><div style={{ width: node.bounds.width * scale, height: node.bounds.height * scale }}><div className="component-design-root" style={{ width: node.bounds.width, height: node.bounds.height, transform: `scale(${scale})` }}><DesignPlacementPreview node={node} mode={mode} placement={false} interactive={interactive} /></div></div></div></div>;
}
