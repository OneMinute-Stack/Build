"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { desktopOS, installers } from "./downloads";
import styles from "./page.module.css";

// The OS is constant for the lifetime of the page. Keep static HTML device-neutral.
const subscribe = () => () => {};
const browserOS = () => desktopOS(navigator);
const serverOS = () => null;

export default function DownloadPicker({ header = false }: { header?: boolean }) {
  const os = useSyncExternalStore(subscribe, browserOS, serverOS);
  const primary = installers.find((choice) => choice.os === os);
  const button = os === "macOS" ? (
    <button type="button" className={styles.download} disabled>
      <span>Download <span className={styles.platform}>for macOS</span></span>
      <small>Coming soon</small>
    </button>
  ) : (primary || header) && (
    <a className={styles.download} href={primary?.href ?? "/#downloads"} title={primary?.format}>
      {header && (
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </svg>
      )}
      <span>Download{os && <span className={styles.platform}> for {os}</span>}</span>
    </a>
  );

  if (header) return button;
  return (
    <div className={styles.picker}>
      {button}
      <DownloadOptions hasPrimary={!!os} />
    </div>
  );
}

function DownloadOptions({ hasPrimary }: { hasPrimary: boolean }) {
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const menu = details.current!;
    function dismiss(event: Event) {
      if (!menu.contains(event.target as Node)) menu.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);

  return (
    <details ref={details} onKeyDown={(event) => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary className={styles.download} aria-label={hasPrimary ? "Other download options" : undefined}>
        {!hasPrimary && "Download options"}
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className={styles.options}>
        {installers.map((item) => (
          <a key={item.href} href={item.href} onClick={() => { details.current!.open = false; }}>
            {item.os} <span>{item.format}</span>
          </a>
        ))}
        <p>macOS <span>Coming soon</span></p>
      </div>
    </details>
  );
}
