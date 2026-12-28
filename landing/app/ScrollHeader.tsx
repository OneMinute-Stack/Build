"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./page.module.css";

export default function ScrollHeader({ children }: { children: ReactNode }) {
  const firstScreen = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setPinned(!entry.isIntersecting);
    });
    observer.observe(firstScreen.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={firstScreen} className={styles.firstScreen} aria-hidden="true" />
      <header className={styles.header} data-pinned={pinned}>
        {children}
      </header>
    </>
  );
}
