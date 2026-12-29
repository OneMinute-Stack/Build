import { useState, type ComponentProps } from "react";
import { ArrowRight } from "lucide-react";
import type { CrashReports } from "../hooks/useReportSetting";
import AgentConnections from "../components/onboarding/AgentConnections";
import workspace from "../assets/onboarding/workspace.svg";
import workflow from "../assets/onboarding/workflow.svg";
import agents from "../assets/onboarding/agents.svg";
import sidebar from "../../landing/public/workspace-sidebar.svg";
import "../components/designs/DesignFonts.css";
import "./OnboardingPage.css";

const steps = [
  {
    label: "Welcome to Build",
    title: "Your entire product, in one workspace.",
    description: "Research, design and code live side by side, so nothing gets lost between tools.",
    artwork: workspace,
    alt: "Claude Code adds Stripe checkout alongside the file explorer and code editor.",
  },
  {
    label: "Research · Design · Code",
    title: "From idea to working product.",
    description: "Research the problem, design the screen, ship the code. Each step builds on the last.",
    artwork: workflow,
    alt: "A checkout research finding leads to a selected Total row and its matching line of code.",
  },
  {
    label: "Bring your own AI",
    title: "Build with Codex and Claude Code.",
    description: "Build sets up each agent. Finish signing in with your provider.",
    artwork: agents,
    alt: "",
  },
];

type Props = ComponentProps<typeof AgentConnections> & { reports: CrashReports; onFinish: () => void };

export default function OnboardingPage({ onFinish, reports, ...providers }: Props) {
  const [index, setIndex] = useState(0);
  const step = steps[index];
  const last = index === steps.length - 1;

  return (
    <main className="onboarding" aria-label="Build onboarding">
      {!last && <button className="tour-skip" onClick={onFinish}>Skip</button>}
      <header aria-live="polite" aria-atomic="true">
        <div className="tour-label">{step.label}</div>
        <h1>{step.title}</h1>
        <p>{step.description}</p>
      </header>
      <div className="tour-stage">
        <img src={step.artwork} alt={step.alt} draggable={false} />
        <img className="tour-sidebar" src={sidebar} alt="" draggable={false} />
        {last && <AgentConnections {...providers} />}
      </div>
      <footer>
        <div className="tour-progress" aria-label={`Step ${index + 1} of ${steps.length}`} role="group">
          {steps.map(({ label }, i) => (
            <span key={label} className={i < index ? "done" : i === index ? "current" : ""} />
          ))}
          <small>0{index + 1} / 0{steps.length}</small>
        </div>
        {index === 0 && reports.ready && <label className="tour-reports">
          <span>Send crash reports <small>Without chats, code or file names. You can change this in Settings.</small></span>
          <input type="checkbox" role="switch" checked={reports.value.enabled} disabled={reports.saving}
            onChange={event => void reports.change(event.target.checked)} />
        </label>}
        {last && <p>You can connect more accounts later in Profile.</p>}
        {index > 0 && <button className="tour-back" onClick={() => setIndex(index - 1)}>Back</button>}
        <button className={last ? "tour-start" : "tour-next"} onClick={event => {
          if (last) return onFinish();
          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            event.currentTarget.animate([{ scale: 1 }, { scale: .96, offset: .4 }, { scale: 1 }], { duration: 220, easing: "ease-out" });
          }
          setIndex(index + 1);
        }}>
          {last ? "Get Started" : <>Continue <ArrowRight size={14} aria-hidden="true" /></>}
        </button>
      </footer>
    </main>
  );
}
