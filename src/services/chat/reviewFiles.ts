import type { AgentReview } from "./review";

export type ReviewLine = { kind: "context" | "added" | "removed" | "meta"; text: string; before?: number; after?: number };
export type ReviewFile = { id: string; path: string; diff: string; status?: string; lines: ReviewLine[]; added: number; removed: number };

function patchPath(value: string) {
  const path = value.split("\t")[0];
  if (path.startsWith('"')) {
    try { return String(JSON.parse(path)).replace(/^[ab]\//, ""); } catch { return path; }
  }
  return path.replace(/^[ab]\//, "");
}

/** Render only the native patch's lines; never reconstruct missing file contents. */
export function reviewLines(diff: string): ReviewLine[] {
  let before = 0, after = 0, oldRemaining = 0, newRemaining = 0;
  const lines = diff.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map(text => {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk) {
      before = Number(hunk[1]); after = Number(hunk[3]);
      oldRemaining = Number(hunk[2] ?? 1); newRemaining = Number(hunk[4] ?? 1);
    } else if (oldRemaining || newRemaining) {
      if (text.startsWith("+") && newRemaining) { newRemaining--; return { kind: "added", text: text.slice(1), after: after++ }; }
      if (text.startsWith("-") && oldRemaining) { oldRemaining--; return { kind: "removed", text: text.slice(1), before: before++ }; }
      if (text.startsWith(" ") && oldRemaining && newRemaining) {
        oldRemaining--; newRemaining--;
        return { kind: "context", text: text.slice(1), before: before++, after: after++ };
      }
    }
    return { kind: "meta", text };
  });
}

export function reviewFiles(review: AgentReview): ReviewFile[] {
  // Prefer the aggregate turn patch. Keep successive tool patches separate when
  // resuming a session so they aren't mistaken for one cumulative diff.
  const patches = review.diff ? splitPatch(review.diff).map((diff, index) => {
    const destination = /^\+\+\+ (.+)$/m.exec(diff)?.[1];
    const source = /^--- (.+)$/m.exec(diff)?.[1];
    const gitPath = /^diff --git (?:".*?"|a\/.*?) (".*"|b\/.*)$/m.exec(diff)?.[1];
    const path = destination && destination !== "/dev/null" ? destination : source ?? gitPath;
    return { id: `turn:${index}`, path: path ? patchPath(path) : "Turn changes", diff };
  }) : review.changes;
  return patches.map(patch => {
    const lines = reviewLines(patch.diff);
    return { ...patch, lines, added: lines.filter(line => line.kind === "added").length, removed: lines.filter(line => line.kind === "removed").length };
  });
}

function splitPatch(diff: string): string[] {
  if (/^diff --git /m.test(diff)) return diff.split(/(?=^diff --git )/m).filter(part => part.trim());
  const raw = diff.split("\n"), lines = reviewLines(diff), starts = [0];
  lines.forEach((line, index) => {
    if (index > 0 && line.kind === "meta" && line.text.startsWith("--- ") && lines[index + 1]?.kind === "meta" && lines[index + 1].text.startsWith("+++ ")) starts.push(index);
  });
  return starts.map((start, index) => raw.slice(start, starts[index + 1]).join("\n")).filter(part => part.trim());
}
