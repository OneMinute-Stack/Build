import React from "react";
import ReactDOM from "react-dom/client";
import { initializeStorage } from "./services/appStorage";
import { isTauri } from "@tauri-apps/api/core";

async function start() {
  await initializeStorage();
  // Several settings stores read their initial values during module evaluation.
  const { default: App } = await import("./App");
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      {isTauri() && /Mac/.test(navigator.platform) && <div className="window-drag-region" data-tauri-drag-region aria-hidden="true" />}
      <App />
    </React.StrictMode>,
  );
}
void start();
