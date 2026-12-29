import { invoke, isTauri } from "@tauri-apps/api/core";

type Source = "render" | "error" | "rejection";
// Requests that were stopped on purpose.
const cancelled = new Set(["AbortError", "Canceled"]);
const seen = new Set<string>();

/** `index-Ab12.js:1:345`, taken only from addresses of Build's own code. */
function position(stack: unknown) {
  if (typeof stack !== "string") return;
  const own = `${location.protocol}//${location.host}/`;
  const at = stack.indexOf(own);
  const [, file, line, column] = /^([^\s:?)]+)(?:\?[^\s:)]*)?:(\d+):(\d+)/.exec(at < 0 ? "" : stack.slice(at + own.length)) ?? [];
  return file && `${file.split("/").pop()}:${line}:${column}`;
}

/** Report the kind of error and its position. Its text can contain private data and stays here. */
export function reportError(error: unknown, source: Source) {
  if (!isTauri() || (error instanceof Error && cancelled.has(error.name))) return;
  // Other values are expected answers, such as a refused native request.
  if (!(error instanceof Error) && source !== "render") return;
  const { name, stack } = error instanceof Error ? error : new Error();
  const location = position(stack), key = `${name} ${location}`;
  // An error in an animation can repeat sixty times per second.
  if (seen.size >= 20 || seen.has(key)) return;
  seen.add(key);
  void invoke("diagnostics_error", { name, location, source }).catch(() => {});
}

export function watchErrors() {
  window.addEventListener("error", event => reportError(event.error, "error"));
  window.addEventListener("unhandledrejection", event => reportError(event.reason, "rejection"));
}

/** The interface is usable, so a later crash does not count as a failed start. */
export function reportReady() {
  if (isTauri()) void invoke("diagnostics_ready").catch(() => {});
}
