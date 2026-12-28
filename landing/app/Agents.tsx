import Image from "next/image";
import styles from "./Agents.module.css";

const codex = { name: "Codex", account: "ChatGPT", logo: "/chatgpt-logo.svg" };
const claude = { name: "Claude Code", account: "Claude", logo: "/claude-logo.svg" };

const tasks = [
  { title: "Plan checkout architecture", agent: claude, icon: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6" },
  { title: "Explore payment page directions", agent: claude, icon: "M12 22a10 10 0 1 1 10-10c0 6-9 1-9 6 0 2 3 4-1 4ZM7 11h.1M10 7h.1M15 7h.1M18 11h.1" },
  { title: "Implement checkout and tests", agent: codex, icon: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" },
];

export default function Agents() {
  return (
    <section id="agents" className={styles.section} aria-labelledby="agents-title">
      <div className={styles.copy}>
        <p className={styles.eyebrow}>Bring your own agent</p>
        <h2 id="agents-title">Works with Codex <br />and Claude Code.</h2>
        <p>
          Build connects through each provider’s native sign-in on your device.
          Pick a connected provider and an available model for each task, and
          keep every result in the same workspace.
        </p>
        <small>Access and usage follow your provider’s account requirements and limits.</small>
      </div>
      <figure className={styles.panel} aria-label="Example agent connections and project tasks">
        <figcaption>Agents</figcaption>
        <ul className={styles.accounts}>
          {[codex, claude].map(({ name, account, logo }) => (
            <li key={name}>
              <span className={styles.logo}><Image src={logo} width={16} height={16} alt="" /></span>
              <strong>{name}</strong>
              <span className={styles.detail}>Signed in with {account}</span>
              <span className={styles.status}>Connected</span>
            </li>
          ))}
        </ul>
        <p className={styles.label}>Tasks in this project</p>
        <ul className={styles.tasks}>
          {tasks.map(({ title, agent, icon }) => (
            <li key={title}>
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                <path d={icon} />
              </svg>
              <span>{title}</span>
              <span className={styles.badge}>
                <Image src={agent.logo} width={13} height={13} alt="" />
                {agent.name}
              </span>
            </li>
          ))}
        </ul>
      </figure>
    </section>
  );
}
