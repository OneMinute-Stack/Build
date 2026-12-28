import Image from "next/image";
import styles from "./HowItWorks.module.css";

const steps = [
  {
    label: "01 · Research AI",
    title: "Understand and plan",
    description: "Investigate decisions, competitors and architecture with verified sources.",
    image: "/workflow-research.svg",
    alt: "Checkout research recommends showing the total above the Pay button.",
  },
  {
    label: "02 · Design AI",
    title: "Shape the solution",
    description: "@ mention research to turn findings into visual directions and editable designs.",
    image: "/workflow-design.svg",
    alt: "The checkout design highlights the total directly above Pay.",
  },
  {
    label: "03 · Coding Agent",
    title: "Build it for real",
    description: "Reference research and designs with @ mentions, then review changes in your codebase.",
    image: "/workflow-code.svg",
    alt: "The agent edits summary.tsx to display the total before the payment button.",
  },
];

export default function HowItWorks() {
  return (
    <section id="workflow" className={styles.section} aria-labelledby="workflow-title">
      <p className={styles.eyebrow}>How it works</p>
      <h2 id="workflow-title">One thread from question to code.</h2>
      <p className={styles.subhead}>A research finding informs the design. The design guides the code.</p>
      <ol className={styles.steps}>
        {steps.map((step, index) => (
          <li key={step.label}>
            <div className={styles.preview}>
              <Image src={step.image} alt={step.alt} width={384} height={300} />
              {index < steps.length - 1 && (
                <svg className={styles.connector} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m10.5 9 3 3-3 3" />
                </svg>
              )}
            </div>
            <p className={styles.label}>{step.label}</p>
            <h3>{step.title}</h3>
            <p className={styles.description}>{step.description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
