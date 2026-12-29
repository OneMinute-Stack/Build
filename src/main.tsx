import React from "react";
import ReactDOM from "react-dom/client";
import ErrorPage, { ErrorBoundary } from "./components/ErrorPage";
import { initializeStorage } from "./services/appStorage";
import { reportError, watchErrors } from "./services/errorReports";
import { isTauri } from "@tauri-apps/api/core";

watchErrors();
const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

async function start() {
  await initializeStorage();
  // Several settings stores read their initial values during module evaluation.
  const { default: App } = await import("./App");
  root.render(
    <React.StrictMode>
      {isTauri() && /Mac/.test(navigator.platform) && <div className="window-drag-region" data-tauri-drag-region aria-hidden="true" />}
      <ErrorBoundary><App /></ErrorBoundary>
    </React.StrictMode>,
  );
}
start().catch(error => {
  reportError(error, "render");
  root.render(<ErrorPage />);
});
