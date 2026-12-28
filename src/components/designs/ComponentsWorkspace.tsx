import { CreativePreviewEnabled } from "./creative/CreativePreview";
import DesignPlacementPreview from "./DesignPlacementPreview";
import type { DesignDocument, DesignNode } from "../../services/designs/model";
import EditableComponentPreview from "./EditableComponentPreview";
import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, Search, X } from "lucide-react";
import { componentCatalog, componentCategories, type ComponentExample } from "../../services/designs/componentCatalog";
import { useModalDialog } from "../../hooks/useModalDialog";
import ComponentPreview from "./ComponentPreview";
import "./Components.css";
type LibraryProps = { visible: boolean; designs?: Pick<DesignDocument, "id" | "name">[]; preferredDesignId?: string | null; onInsert?: (node: DesignNode, designId: string) => void };
function Preview({ item, mode = "dark", interactive = false }: { item: ComponentExample; mode?: "light" | "dark"; interactive?: boolean }) {
  if (item.items) return <div className="component-art component-design-art component-collection-art" data-mode={mode} aria-hidden="true"><div className={`component-collection-samples ${item.category === "Buttons" ? "buttons" : "badges"}`}>{(item.category === "Buttons" ? item.items.slice(0, 3) : item.items).map(member => <div key={member.id} style={{ width: member.node.bounds.width, height: member.node.bounds.height }}><DesignPlacementPreview node={mode === "light" ? member.lightNode ?? member.node : member.node} mode={mode} placement={false} /></div>)}</div></div>;
  return item.node ? <EditableComponentPreview node={item.node} mode={mode} interactive={interactive} /> : <ComponentPreview id={item.id} />;
}
function PreviewDialog({ item, designs, preferredDesignId, onInsert, onClose }: Omit<LibraryProps, "visible"> & { item: ComponentExample; onClose: () => void }) {
  const ref = useModalDialog();
  const [mode, setMode] = useState<"light" | "dark">("dark");
  const [selectedId, setSelectedId] = useState(item.items?.[0]?.id);
  const selected = item.items?.find(member => member.id === selectedId);
  const node = (mode === "light" ? selected?.lightNode : undefined) ?? selected?.node ?? item.node;
  const [destination, setDestination] = useState(preferredDesignId ?? "");
  const target = designs?.some(design => design.id === destination) ? destination : designs?.[0]?.id ?? "";
  return <dialog ref={ref} aria-label={`${item.name} preview`} className="component-preview-dialog" data-mode={mode} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><div><small>{item.category}</small><h2 tabIndex={-1}>{item.name}</h2></div><button aria-label="Close component preview" onClick={onClose}><X /></button></header>
    {node && <div className="component-preview-modes" role="group" aria-label="Preview appearance">{(["light", "dark"] as const).map(value => <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{value === "light" ? "Light" : "Dark"}</button>)}</div>}
    {item.items ? <div className="component-collection-options" data-mode={mode} role="group" aria-label="Choose a component">{item.items.map(member => <button key={member.id} aria-label={`Select ${member.name}`} aria-pressed={selectedId === member.id} onClick={() => setSelectedId(member.id)}><EditableComponentPreview node={mode === "light" ? member.lightNode ?? member.node : member.node} mode={mode} /><span>{member.name}</span></button>)}</div> : <Preview item={item} mode={mode} interactive />}
    {selected && <p className="component-selection">Selected: <strong>{selected.name}</strong>. Customize its size and appearance on the canvas.</p>}
    {node && <div className="component-insert-controls"><label>Design<span className="component-destination-select"><select aria-label="Destination design" value={target} disabled={!designs?.length} onChange={event => setDestination(event.target.value)}>{!designs?.length && <option value="">No designs yet</option>}{designs?.map(design => <option key={design.id} value={design.id}>{design.name}</option>)}</select><ChevronDown aria-hidden="true" /></span></label><button disabled={!target || !onInsert} onClick={() => { if (!target || !onInsert) return; onClose(); onInsert({ ...structuredClone(node!), appearanceMode: mode }, target); }}>Insert into design</button>{!designs?.length && <small>Create a design from the Designs sidebar to insert this component.</small>}</div>}
    {!node && <footer>Preview only</footer>}
  </dialog>;
}
export default function ComponentsWorkspace({ visible, designs = [], preferredDesignId, onInsert }: LibraryProps) {
  const [category, setCategory] = useState<typeof componentCategories[number]>("All");
  const [feed, setFeed] = useState("All components"), [sort, setSort] = useState("Featured"), [query, setQuery] = useState("");
  const [preview, setPreview] = useState<ComponentExample | null>(null);
  const items = useMemo(() => {
    const filtered = componentCatalog.filter(item => (category === "All" || item.category === category) && (feed !== "Trending" || item.trending) && `${item.name} ${item.category} ${item.items?.map(member => member.name).join(" ") ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
    return filtered.sort((a,b) => sort === "Name A–Z" ? a.name.localeCompare(b.name) : sort === "Name Z–A" ? b.name.localeCompare(a.name) : sort === "Newest first" || feed === "Newest" ? b.newest-a.newest : a.newest-b.newest);
  }, [category,feed,sort,query]);
  return <section className="components-workspace" aria-label="Components library" hidden={!visible}>
    <div className="components-content"><header className="components-heading"><h1>Components</h1><p>Explore reusable UI components.</p></header>
    <div className="components-categories" role="group" aria-label="Component categories">{componentCategories.map(value => <button key={value} aria-pressed={category===value} onClick={()=>setCategory(value)}>{value}</button>)}</div>
    <div className="components-controls"><div className="components-feeds" role="group" aria-label="Component collections">{["All components","Trending","Newest"].map(value=><button key={value} aria-pressed={feed===value} onClick={()=>{setFeed(value);setSort(value==="Newest"?"Newest first":"Featured");}}>{value}</button>)}</div><div className="components-search-sort"><label className="components-search"><Search /><input aria-label="Search components" placeholder="Search components…" value={query} onChange={event=>setQuery(event.target.value)} /></label><select aria-label="Sort components" value={sort} onChange={event=>setSort(event.target.value)}>{["Featured","Newest first","Name A–Z","Name Z–A"].map(value=><option key={value}>{value}</option>)}</select></div></div>
    <div className="components-results"><span>{category === "All" ? "Explore the collection" : category}</span><small>{items.length} {items.length===1?"component":"components"}</small></div>
    <CreativePreviewEnabled value={visible && !preview}><div className="components-grid">{items.map(item=><button className="component-tile" key={item.id} onClick={()=>setPreview(item)} aria-label={`Preview ${item.name}`}><Preview item={item} /><div className="component-tile-meta"><div><strong>{item.name}</strong><span>{item.category}</span></div><ArrowUpRight /></div></button>)}</div></CreativePreviewEnabled>
    {!items.length && <div className="components-empty"><Search /><h2>No components found</h2><p>Try another category or search term.</p><button onClick={()=>{setQuery("");setCategory("All");setFeed("All components");}}>Clear filters</button></div>}
    </div>{preview && visible && <PreviewDialog item={preview} designs={designs} preferredDesignId={preferredDesignId} onInsert={onInsert} onClose={()=>setPreview(null)}/>}
  </section>;
}
