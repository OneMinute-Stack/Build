import type { AgentItem } from "./native";

export const fileName = (path: string) => path.replace(/\\/g, "/").split("/").pop() || path;
export const isActivityRunning = (item: AgentItem) => ["running", "inProgress"].includes(item.status ?? "");
export const isActivityFailed = (item: AgentItem) => ["failed", "declined", "error"].includes(item.status ?? "");
export const startsTask = (item: AgentItem) => item.kind === "user" && !item.followUp;

// Reasoning events often contain no public summary. Show progress once at the
// end of the chat, and retain only finished summaries or failures as rows.
export function isThinkingPlaceholder(item: AgentItem) {
  return item.activity === "thinking" && !isActivityFailed(item) && (isActivityRunning(item) || !item.text.trim());
}

// Display labels use provider-supplied tool metadata; no generated summaries or extra model calls.
export function commandPresentation(actions: { type: string; path?: string; name?: string }[] = []): Pick<AgentItem, "activity" | "title" | "paths"> {
  const paths = [...new Set(actions.filter(action => action.type === "read" || action.type === "search").map(action => action.path || action.name).filter((path): path is string => !!path))];
  const skill = actions.every(action => action.type === "read") && paths.length === 1 && /[/\\]SKILL\.md$/i.test(paths[0]) ? paths[0].replace(/\\/g, "/").split("/").slice(-2)[0] : null;
  if (skill) return { activity: "skill", title: `${skill} skill`, paths };
  if (actions.length && actions.every(action => ["read", "listFiles", "search"].includes(action.type))) return { activity: actions.some(action => action.type === "search") ? "search" : "read", title: "Project files", paths };
  return { activity: "command", title: "Command" };
}
export function toolPresentation(name: string, input: Record<string, any> = {}): Pick<AgentItem, "activity" | "title" | "paths" | "changes"> {
  const path = input.file_path ?? input.path;
  if (name === "Skill") return { activity: "skill", title: `${input.skill ?? "Project"} skill` };
  if (name === "Read") return { activity: "read", title: "Project files", paths: path ? [path] : [] };
  if (["Glob", "Grep"].includes(name)) return { activity: "search", title: "Project files", paths: [] };
  if (["Write", "Edit", "MultiEdit"].includes(name)) return { activity: "edit", title: path ? fileName(path) : "File", paths: path ? [path] : [], changes: path ? [{ path, diff: "" }] : [] };
  if (name === "run_check") return { activity: "command", title: "Read-only check" };
  if (name === "Bash") return { activity: "command", title: input.description || "Command" };
  return { activity: "tool", title: name };
}
export function activityTitle(item: AgentItem) {
  const running = isActivityRunning(item);
  const stopped = isActivityFailed(item) || item.status === "interrupted";
  if (item.webSearch && !running) return stopped ? "Web activity" : (item.title ?? "Web search").replace(/^Searching/, "Searched").replace(/^Reading/, "Read").replace(/^Checking/, "Checked");
  switch (item.activity) {
    case "image": {
      const name = item.paths?.[0];
      return `${running ? "Viewing" : stopped ? "View" : "Viewed"} image${name ? " · " + fileName(name) : ""}`;
    }
    case "thinking": return isActivityFailed(item) ? "Reasoning" : "Reasoning summary";
    case "skill": return `${running ? "Loading" : stopped ? "Load" : "Loaded"} ${item.title}`;
    case "read": case "search": {
      if (item.title && item.title !== "Project files") return item.title;
      const count = new Set(item.paths ?? []).size;
      return `${running ? "Exploring" : stopped ? "Explore" : "Explored"} ${count ? `${count} ${count === 1 ? "file" : "files"}` : "project files"}`;
    }
    case "edit": {
      const names = (item.changes ?? []).map(change => fileName(change.path));
      return `${running ? "Writing" : stopped ? "Update" : "Updated"} ${names.length === 1 ? names[0] : `${names.length || "project"} files`}`;
    }
    case "command": return item.title && item.title !== "Command" ? item.title : running ? "Running command" : stopped ? "Command" : "Ran command";
    default: return item.title || "Agent activity";
  }
}
export function activityRowTitle(item: AgentItem) {
  if (item.activity === "command" && (!item.title || item.title === "Command")) {
    const command = item.detail?.split("\n", 1)[0].trim().replace(/^(?:\/[^ ]*\/)?(?:bash|zsh|sh) -l?c (['"])(.*)\1$/, "$2");
    if (command && !command.startsWith("{")) return command;
  }
  if (item.activity === "skill" || item.activity === "image") return activityTitle(item);
  return item.paths?.map(fileName).join(", ") || activityTitle(item);
}

export type TranscriptEntry = { id: string; items: AgentItem[]; taskSummary?: string };

// Approval boundaries split live rows, but the completed task has one disclosure.
export function completedTasks(entries: TranscriptEntry[], busy: boolean): TranscriptEntry[] {
  const result: TranscriptEntry[] = [];
  // Steers add visible prompts, but all rows in the live task keep their keys
  // and open details until the provider finishes the task.
  let liveStart = entries.length;
  if (busy) {
    while (liveStart > 0 && !startsTask(entries[liveStart - 1].items[0])) liveStart--;
  }
  let start = 0;
  function flush(end: number) {
    if (start === end) return;
    const turn = entries.slice(start, end);
    if (start >= liveStart || !turn.some(entry => entry.items[0].kind === "activity")) {
      result.push(...turn);
      return;
    }
    const answer = turn.filter(entry => entry.items[0].kind === "assistant" && entry.items[0].phase !== "commentary").pop();
    const details = turn.filter(entry => entry !== answer).flatMap(entry => entry.items);
    const calls = details.filter(item => item.kind === "activity" && item.activity !== "thinking" && item.activity !== "compaction");
    const commands = calls.filter(item => item.activity === "command").length;
    const count = calls.length;
    const label = commands === count ? "command" : "tool call";
    const taskSummary = count ? `${count} ${label}${count === 1 ? "" : "s"}` : "Task activity";
    result.push({ id: "task:" + turn[0].id, items: details, taskSummary });
    if (answer) result.push(answer);
  }
  for (const [index, entry] of entries.entries()) {
    if (entry.items[0].kind !== "user") continue;
    flush(index);
    result.push(entry);
    start = index + 1;
  }
  flush(entries.length);
  return result;
}
// Compare the operation, never its status, arguments or changing progress label.
function activityKey(item: AgentItem) {
  if (item.kind !== "activity" || !item.activity || item.activity === "compaction" || item.activity === "model") return;
  if (item.modelSelection) return item.modelSelection;
  if (item.toolKey) return item.toolKey;
  if (item.webSearch) return "webSearch";
  if (item.activity === "tool") return item.title && `tool:${item.title}`;
  return item.activity;
}

export function groupActivities(items: AgentItem[], breakAfter?: ReadonlySet<string>): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  let previous: AgentItem | undefined;
  let previousKey: string | undefined;
  for (const item of items) {
    // Keep an anchor for a design question even when its status row is hidden.
    const placeholder = isThinkingPlaceholder(item);
    if (placeholder && !breakAfter?.has(item.id)) {
      if (item.breakAfter) previousKey = undefined;
      continue;
    }
    const key = placeholder ? undefined : activityKey(item);
    if (key && key === previousKey && previous && previous.turnId === item.turnId && !previous.breakAfter && !breakAfter?.has(previous.id)) {
      entries[entries.length - 1].items.push(item);
    } else {
      entries.push({ id: item.id, items: [item] });
    }
    previous = item;
    previousKey = key;
  }
  return entries;
}

export function activitySummary(items: AgentItem[], taskSummary?: string) {
  const first = items[0];
  const count = items.length;
  const running = items.some(isActivityRunning);
  const failures = items.filter(isActivityFailed).length;
  const interrupted = items.some(item => item.status === "interrupted");
  if (taskSummary) return { title: taskSummary, running: false, failures, interrupted, showCallCount: false };
  let title = activityTitle(first);
  let showCallCount = false;
  if (count > 1) {
    switch (first.webSearch ? "web" : first.activity) {
      case "thinking": title = "Reasoning summaries"; break;
      case "image": title = `${running ? "Viewing" : "Viewed"} ${count} images`; break;
      case "command": title = `${running ? "Running" : "Ran"} ${count} commands`; break;
      case "read": case "search": case "edit": {
        const paths = items.map(item => item.paths ?? item.changes?.map(change => change.path) ?? []);
        const files = paths.every(list => list.length) ? new Set(paths.flat()).size : 0;
        const verb = first.activity === "edit" ? running ? "Editing" : "Edited"
          : first.activity === "read" ? running ? "Reading" : "Read" : running ? "Searching" : "Searched";
        title = `${verb} ${files || "project"} ${files === 1 ? "file" : "files"}`;
        showCallCount = files !== count;
        break;
      }
      case "skill": title = `${running ? "Loading" : "Loaded"} ${count} skills`; break;
      default: showCallCount = true;
    }
  }
  if (first.modelSelection && items.some(item => item.toolKey !== first.toolKey)) {
    title = running ? "Checking 3D selections" : "3D selection checks";
  }
  return { title, running, failures, interrupted, showCallCount };
}
export function diffCounts(diff: string) {
  let added = 0, removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++ ")) added++;
    if (line.startsWith("-") && !line.startsWith("--- ")) removed++;
  }
  return { added, removed };
}
