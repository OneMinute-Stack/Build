import { DesignGradientStroke, textGradientStyle } from "./DesignGradient";
import "./DesignFonts.css";
import { useContext } from "react";
import { DesignFontContext } from "./DesignFontContext";
import DesignDeviceFrame from "./DesignDeviceFrame";
import CreativePreview from "./creative/CreativePreview";
import DesignIcon from "./DesignIcon";
import DesignImage from "./DesignImage";
import type { DesignNode } from "../../services/designs/model";
import { nodeAppearanceMode, resolveNodeAppearance } from "../../services/designs/appearance";
import { nodeStyle } from "./nodeStyle";
export default function DesignPlacementPreview({ node, parent = null, mode = "light", placement = true, interactive = false }: { node: DesignNode; parent?: DesignNode | null; mode?: "light" | "dark"; placement?: boolean; interactive?: boolean }) {
  const fonts = useContext(DesignFontContext);
  mode = nodeAppearanceMode(node, mode);
  const style = nodeStyle(resolveNodeAppearance(node, mode), parent, node.bounds, fonts);
  const children = node.children.map(child => <DesignPlacementPreview key={child.id} node={child} parent={node} mode={mode} />);
  return <div aria-hidden={interactive ? undefined : true} className={!parent && placement ? "design-placement-preview" : undefined} style={style}>{node.code ? <CreativePreview code={node.code} background={resolveNodeAppearance(node, mode).style.fill} mode={mode} interactive={interactive} /> : node.kind === "text" ? <span style={textGradientStyle(node)}>{node.text}</span> : node.kind === "icon" ? <DesignIcon node={node} /> : node.kind === "image" ? <DesignImage node={node} /> : node.device ? <DesignDeviceFrame mode={mode} background={String(style.background ?? "transparent")}>{children}</DesignDeviceFrame> : children}<DesignGradientStroke node={node} /></div>;
}
