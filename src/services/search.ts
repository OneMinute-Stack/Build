export type SearchOptions = {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
  replacement: string;
  preserveCase: boolean;
};
export type SearchMatch = {
  start: number;
  end: number;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  preview: string;
  highlightStart: number;
  highlightEnd: number;
  replacement: string;
};
export type SearchFile = {
  path: string;
  revision: string;
  matches: SearchMatch[];
};
export type SearchSnapshot = { content: string; revision: string };
export const defaultSearchOptions: SearchOptions = {
  query: "",
  matchCase: false,
  wholeWord: false,
  regex: false,
  include: "",
  exclude: "node_modules, .git, dist, build, target, .next, .oneminute",
  replacement: "",
  preserveCase: false,
};

export function searchPattern(options: SearchOptions) {
  const source = options.regex
    ? options.query
    : options.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, `gmu${options.matchCase ? "" : "i"}`);
}
function glob(pattern: string) {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") {
        i++;
        source += "(?:.*/)?";
      } else source += ".*";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(
    `^(?:${pattern.includes("/") ? "" : "(?:.*/)?"})${source}(?:/.*)?$`,
  );
}
export function acceptsPath(path: string, include: string, exclude: string) {
  const patterns = (value: string) =>
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map(glob);
  const allowed = patterns(include),
    denied = patterns(exclude);
  return (
    (!allowed.length || allowed.some((pattern) => pattern.test(path))) &&
    !denied.some((pattern) => pattern.test(path))
  );
}
function replacementFor(
  match: RegExpExecArray,
  content: string,
  options: SearchOptions,
) {
  let value = options.regex
    ? options.replacement.replace(
        /\$(\$|&|`|'|\d{1,2}|<[^>]+>)/g,
        (token, key: string) => {
          if (key === "$") return "$";
          if (key === "&") return match[0];
          if (key === "`") return content.slice(0, match.index);
          if (key === "'") return content.slice(match.index + match[0].length);
          if (key.startsWith("<"))
            return match.groups?.[key.slice(1, -1)] ?? token;
          const index = Number(key);
          return index > 0 && index < match.length
            ? (match[index] ?? "")
            : token;
        },
      )
    : options.replacement;
  if (options.preserveCase && match[0]) {
    if (match[0] === match[0].toUpperCase()) value = value.toUpperCase();
    else if (match[0] === match[0].toLowerCase()) value = value.toLowerCase();
    else if (
      match[0][0] === match[0][0].toUpperCase() &&
      match[0].slice(1) === match[0].slice(1).toLowerCase()
    )
      value = (value[0]?.toUpperCase() ?? "") + value.slice(1).toLowerCase();
  }
  return value;
}
export function findMatches(
  content: string,
  options: SearchOptions,
  limit: number,
) {
  const pattern = searchPattern(options);
  const matches: SearchMatch[] = [];
  let replacementSize = 0;
  if (!options.query) return { matches, truncated: false };
  const lineStarts = [0];
  for (let i = 0; i < content.length; i++)
    if (content[i] === "\n") lineStarts.push(i + 1);
  function position(offset: number) {
    let low = 0,
      high = lineStarts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (lineStarts[mid] <= offset) low = mid;
      else high = mid;
    }
    return { line: low + 1, column: offset - lineStarts[low] + 1 };
  }
  const word = /[\p{L}\p{N}_]/u;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const start = match.index,
      end = start + match[0].length;
    if (!match[0].length)
      pattern.lastIndex +=
        (content.codePointAt(pattern.lastIndex) ?? 0) > 0xffff ? 2 : 1;
    if (
      options.wholeWord &&
      (word.test(content[start - 1] ?? "") ||
        word.test(content.slice(end, end + 1)))
    )
      continue;
    if (matches.length >= limit) return { matches, truncated: true };
    const from = position(start),
      to = position(end);
    const lineStart = Math.max(lineStarts[from.line - 1], start - 70);
    const lineEnd = Math.min(
      content.indexOf("\n", start) < 0
        ? content.length
        : content.indexOf("\n", start),
      start + 180,
    );
    const replacement = replacementFor(match, content, options);
    replacementSize += replacement.length;
    if (replacementSize > 1024 * 1024)
      throw new Error(
        "Replacement output is too large. Narrow the search or shorten the replacement.",
      );
    matches.push({
      start,
      end,
      line: from.line,
      column: from.column,
      endLine: to.line,
      endColumn: to.column,
      preview: content.slice(lineStart, lineEnd).replace(/\r$/, ""),
      highlightStart: start - lineStart,
      highlightEnd: Math.min(end, lineEnd) - lineStart,
      replacement,
    });
  }
  return { matches, truncated: false };
}
export function applySearchEdits(content: string, matches: SearchMatch[]) {
  let end = content.length;
  const parts: string[] = [];
  for (const match of [...matches].sort((a, b) => b.start - a.start)) {
    if (match.start < 0 || match.end > end || match.end < match.start)
      throw new Error(
        "Search results overlap or are stale. Refresh the search.",
      );
    parts.push(content.slice(match.end, end), match.replacement);
    end = match.start;
  }
  parts.push(content.slice(0, end));
  return parts.reverse().join("");
}
