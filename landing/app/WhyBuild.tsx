import Image from "next/image";
import styles from "./WhyBuild.module.css";

const comparisons = [
  ["Findings stay in browser tabs and get lost", "Research lives in docs and canvases inside your project"],
  ["Decisions are buried in old chat threads", "Design AI and Coding Agent @ mention your research"],
  ["Designs drift away from what gets built", "The Coding Agent builds from the approved design"],
  ["You re-explain everything to each new tool", "One context across research, design and code"],
];

export default function WhyBuild() {
  return (
    <section className={styles.section} aria-labelledby="why-build">
      <p className={styles.eyebrow}>Why Build</p>
      <div className={styles.intro}>
        <h2 id="why-build">Stop rebuilding context <br />every time you switch apps.</h2>
        <p>
          Research ends up in browser tabs, decisions in old chats, designs in another tool.
          Every handoff means copying, pasting and explaining it all again. Build keeps it
          connected to your project.
        </p>
      </div>
      <table className={styles.comparison} aria-label="Scattered tools compared with OneMinute Build">
        <thead>
          <tr>
            <th scope="col">Scattered tools</th>
            <th scope="col">
              <span>
                <Image src="/brand-bolt.svg" width={10} height={16} alt="" />
                OneMinute Build
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {comparisons.map(([problem, benefit]) => (
            <tr key={problem}>
              <td>
                <span>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                  {problem}
                </span>
              </td>
              <td>
                <span>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m4 12 5 5L20 6" />
                  </svg>
                  {benefit}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
