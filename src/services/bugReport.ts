import { buildVersion } from "./settings/updates";

export type BugReportContext = {
  screen: string;
  section: string;
  theme: "light" | "dark";
};

export function bugReportUrl(context: BugReportContext) {
  const platform = /Mac/i.test(navigator.platform) ? "macOS" : /Win/i.test(navigator.platform) ? "Windows" : /Linux/i.test(navigator.platform) ? "Linux" : "Other";
  // Only UI categories and environment metadata; never project names, paths,
  // conversations, browser URLs, screenshots, or raw error messages.
  const body = [
    "## What happened?", "", "Describe the bug here.", "",
    "## Steps to reproduce", "", "1. ", "2. ", "3. ", "",
    "## Expected behavior", "", "What should have happened?", "",
    "## Environment", "",
    `- Build version: ${buildVersion}`,
    `- Platform: ${platform}`,
    `- Screen: ${context.screen}`,
    `- Workspace section: ${context.section}`,
    `- Theme: ${context.theme}`,
    `- Window size: ${window.innerWidth} × ${window.innerHeight}`,
    "", "## Screenshots (optional)", "", "Add a screenshot if it helps explain the problem.",
  ].join("\n");
  const url = new URL("https://github.com/OneMinute-Stack/Build/issues/new");
  url.searchParams.set("title", `[Bug] ${context.screen}: `);
  url.searchParams.set("body", body);
  return url.toString();
}
