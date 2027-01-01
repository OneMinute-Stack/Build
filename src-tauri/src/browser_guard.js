(() => {
  // Build's own interface gets helpers for questions and links that replace the page's own.
  // On a website they would answer every question with yes and swallow links to a new tab.
  // This runs before them, and `browser_guard_end.js` after them, both before the website.
  const label = window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label ?? "";
  if (!label.startsWith("browser-") || label.includes("--preview-")) return;
  const { alert, confirm } = window;
  Object.defineProperty(window, "__buildGuard", { configurable: true, value: () => {
    Object.assign(window, { alert, confirm });
    delete window.addEventListener;
    delete window.__buildGuard;
  } });
  window.addEventListener = () => {};
})();
