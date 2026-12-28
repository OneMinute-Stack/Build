import type { ReactNode } from "react";
import styles from "./legal.module.css";

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <main className={styles.content}>
      <article>
        <p className={styles.status}>Draft for review</p>
        {children}
      </article>
    </main>
  );
}
