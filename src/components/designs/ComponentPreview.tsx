import { ArrowRight, Check, Layers, Plus } from "lucide-react";
export default function ComponentPreview({ id }: { id: string }) {
  return <div className={`component-art component-art-${id}`} aria-hidden="true">
    {id === "buttons" && <div className="example-buttons"><span className="example-primary">Get started <ArrowRight /></span><span className="example-secondary"><Plus /> Create project</span><span className="example-quiet">Learn more <ArrowRight /></span></div>}
    {id === "project" && <div className="example-card"><span className="example-icon"><Layers /></span><strong>Website redesign</strong><small>A fresh start for your next idea.</small><div className="example-progress"><i /></div><footer><span className="example-avatars">JD <b>AK</b><b>+2</b></span><small>In progress</small></footer></div>}
    {id === "login" && <div className="example-form"><strong>Welcome back</strong><small>Your next idea starts here.</small><label>Email address</label><div>you@example.com</div><label>Password</label><div>••••••••</div><span className="example-primary">Continue <ArrowRight /></span></div>}
    {id === "navigation" && <div className="example-nav"><strong>◎ studio</strong><div>Product &nbsp; About</div><span className="example-primary">Start <ArrowRight /></span></div>}
    {id === "hero" && <div className="example-hero"><small>MADE FOR YOUR NEXT IDEA</small><strong>Less friction.<br />More possibility.</strong><p>A little space to build something great.</p><span className="example-primary">Start building <ArrowRight /></span></div>}
    {id === "pricing" && <div className="example-pricing"><small>PRO</small><strong>$19 <small>/ month</small></strong><p>Room for your growing ideas.</p><span><Check /> Unlimited projects</span><span><Check /> Team collaboration</span><div className="example-primary">Choose Pro <ArrowRight /></div></div>}
    {id === "pulse" && <div className="example-animation"><div className="example-orbit"><i /><i /><i /><span>✦</span></div><small>Something good is taking shape</small></div>}
    {id === "cube" && <div className="example-scene"><div className="example-cube"><i /><i /><i /></div><span>Explore another dimension</span></div>}
  </div>;
}
