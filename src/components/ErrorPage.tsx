import { Component, type ReactNode } from "react";
import { reportError } from "../services/errorReports";
import "./ErrorPage.css";

export default function ErrorPage() {
  return (
    <main className="error-page" role="alert">
      <h1>Build ran into a problem</h1>
      <p>This window can’t continue. Reload it to keep working. Terminals in this window will close.</p>
      <button type="button" onClick={() => location.reload()}>Reload window</button>
    </main>
  );
}

/** Without this, one failing component leaves an empty window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { reportError(error, "render"); }
  render() { return this.state.failed ? <ErrorPage /> : this.props.children; }
}
