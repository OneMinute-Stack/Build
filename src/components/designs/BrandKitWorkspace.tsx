import { useId, useState } from "react";
import { ArrowRight, Image, SlidersHorizontal, SwatchBook } from "lucide-react";
import "./BrandKit.css";
import BrandVariables from "./BrandVariables";

const tabs = ["Overview", "Variables", "Assets"] as const;
type BrandKitTab = typeof tabs[number];

export default function BrandKitWorkspace({ projectName, workspace, visible }: { projectName: string; workspace: string; visible: boolean }) {
  const [active, setActive] = useState<BrandKitTab>("Overview");
  const id = useId();
  return <section className="brand-kit-workspace" aria-label="Brand Kit" hidden={!visible}>
    <div className="brand-kit-toolbar" role="tablist" aria-label="Brand Kit sections">
      {tabs.map((tab, index) => <button key={tab} id={`${id}-${tab}-tab`} role="tab" aria-selected={active === tab} aria-controls={`${id}-${tab}-panel`} tabIndex={active === tab ? 0 : -1} onClick={() => setActive(tab)} onKeyDown={event => {
        const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        setActive(tabs[next]);
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}>{tab}</button>)}
    </div>
    <div className="brand-kit-content">
      <header className="brand-kit-heading"><span>{projectName}</span><h1>Brand Kit</h1><p>A shared home for your brand’s visual identity.</p></header>
      <section id={`${id}-Overview-panel`} role="tabpanel" aria-labelledby={`${id}-Overview-tab`} hidden={active !== "Overview"} tabIndex={0}>
        <div className="brand-kit-intro"><SwatchBook aria-hidden="true" /><div><h2>Your brand, in one place</h2><p>Organize the variables and assets that keep your designs consistent.</p></div></div>
        <div className="brand-kit-overview-links">
          <button onClick={() => setActive("Variables")}><SlidersHorizontal aria-hidden="true" /><span><strong>Variables</strong><span>Colors, typography, and spacing</span></span><ArrowRight aria-hidden="true" /></button>
          <button onClick={() => setActive("Assets")}><Image aria-hidden="true" /><span><strong>Assets</strong><span>Logos, images, and brand files</span></span><ArrowRight aria-hidden="true" /></button>
        </div>
      </section>
      <section id={`${id}-Variables-panel`} role="tabpanel" aria-labelledby={`${id}-Variables-tab`} hidden={active !== "Variables"} tabIndex={0}>
        <BrandVariables key={workspace} workspace={workspace} />
      </section>
      <section id={`${id}-Assets-panel`} role="tabpanel" aria-labelledby={`${id}-Assets-tab`} hidden={active !== "Assets"} tabIndex={0}>
        <div className="brand-kit-empty"><Image aria-hidden="true" /><h2>No assets yet</h2><p>Keep logos, images, and other brand files together here.</p><span>Asset management is coming next.</span></div>
      </section>
    </div>
  </section>;
}
