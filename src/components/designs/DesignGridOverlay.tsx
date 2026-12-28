import type { DesignNode } from "../../services/designs/model";
export default function DesignGridOverlay({node}: {node:DesignNode}) {
  const grid=node.grid;
  if(!grid?.visible) return null;
  const mode=grid.mode??"grid";
  return <div className={`design-alignment-grid ${mode}`} aria-hidden="true" style={{backgroundSize:mode === "grid" ? `${grid.size}px ${grid.size}px` : undefined,opacity:grid.opacity,borderRadius:node.kind === "ellipse"?"50%":node.style.radius}}>
    {mode !== "grid" && <div className="design-grid-bands" style={{inset:mode === "columns" ? `0 ${grid.margin??24}px` : `${grid.margin??24}px 0`,display:"grid",gap:grid.gutter??16,...(mode === "columns"?{gridTemplateColumns:`repeat(${grid.count??12},minmax(0,1fr))`}:{gridTemplateRows:`repeat(${grid.count??12},minmax(0,1fr))`})}}>{Array.from({length:grid.count??12},(_,index)=><span key={index}/>)}</div>}
  </div>;
}
