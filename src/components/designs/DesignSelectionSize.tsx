import type { RefObject } from "react";
import type { DesignNode } from "../../services/designs/model";
import { useDesignSelectionBounds } from "../../hooks/useDesignSelectionBounds";
import type { BoundsPreview } from "./DesignLayer";

export default function DesignSelectionSize({ canvas, node, revision, preview, zoom, x, y }: { canvas: RefObject<HTMLDivElement | null>; node?: DesignNode; revision: number; preview: BoundsPreview; zoom: number; x: number; y: number }) {
  const bounds = useDesignSelectionBounds(canvas, node?.id, revision, preview, zoom, x, y);
  if (!node || !bounds) return null;
  const sizing = (axis: "width" | "height") => node.layout[axis] === "fixed" ? "" : node.layout[axis] === "fill" ? " Fill" : " Hug";
  return <div className="design-selection-size" aria-label="Selection size" style={{ left: bounds.left, top: bounds.bottom + 6 }}>{bounds.width}{sizing("width")} × {bounds.height}{sizing("height")}</div>;
}
