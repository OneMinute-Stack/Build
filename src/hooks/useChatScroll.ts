import { useCallback, useLayoutEffect, useRef } from "react";
import type { AgentItem } from "../services/chat/native";

type ReadingPosition = { row: HTMLElement; offset: number };

// Look up one visible row on a scroll, without measuring the whole conversation.
function readingPosition(rows: HTMLElement, top: number): ReadingPosition | null {
  const children = rows.children;
  let start = 0, end = children.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    const row = children[middle] as HTMLElement;
    if (row.offsetTop + row.offsetHeight <= top) start = middle + 1;
    else end = middle;
  }
  // The loading indicator disappears when older history arrives.
  if (children[start]?.classList.contains("chat-history-edge")) start++;
  const row = children[start] as HTMLElement | undefined;
  return row ? { row, offset: row.offsetTop - top } : null;
}

export function useChatScroll(visible: boolean, items: readonly AgentItem[]) {
  const scroll = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const reading = useRef<ReadingPosition | null>(null);
  const lastTop = useRef(0);

  const restore = useCallback(() => {
    const node = scroll.current, list = rows.current;
    if (!node || !list || !node.clientHeight) return;
    const saved = reading.current;
    const max = Math.max(0, node.scrollHeight - node.clientHeight);
    // A completed task can replace several tool rows with a single disclosure.
    const removed = saved && saved.row.parentElement !== list;
    const target = !saved ? max : removed ? lastTop.current : saved.row.offsetTop - saved.offset;
    const top = Math.max(0, Math.min(target, max));
    if (Math.abs(node.scrollTop - top) > 1) node.scrollTop = top;
    lastTop.current = node.scrollTop;
    if (max - lastTop.current <= 2) reading.current = null;
    else if (removed) reading.current = readingPosition(list, lastTop.current);
  }, []);

  const followLatest = useCallback(() => {
    reading.current = null;
    restore();
  }, [restore]);

  // Reconcile a replaced group before the browser dispatches its scroll event,
  // even when the replacement ends up the same height as the original.
  useLayoutEffect(() => {
    if (visible) restore();
  }, [visible, items, restore]);

  useLayoutEffect(() => {
    const node = scroll.current, list = rows.current;
    if (!visible || !node || !list) return;
    const onScroll = () => {
      if (!node.clientHeight || Math.abs(node.scrollTop - lastTop.current) < 1) return;
      const max = node.scrollHeight - node.clientHeight;
      // A shrinking transcript can clamp scrollTop before ResizeObserver runs.
      // That forced move must not turn off following or replace the reading anchor.
      if (lastTop.current > max + 1) return restore();
      const top = node.scrollTop;
      lastTop.current = top;
      reading.current = max - top <= 2 ? null : readingPosition(list, top);
    };
    // Opening a long tool result is a request to read it from the top.
    const onToggle = (event: Event) => {
      if (event.target instanceof HTMLDetailsElement && event.target.open && !reading.current) {
        reading.current = readingPosition(list, node.scrollTop);
      }
    };
    node.addEventListener("scroll", onScroll);
    list.addEventListener("toggle", onToggle, true);
    // Tool details, images and the composer can resize after the React commit.
    const observer = new ResizeObserver(restore);
    observer.observe(node);
    observer.observe(list);
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", onScroll);
      list.removeEventListener("toggle", onToggle, true);
    };
  }, [visible, restore]);

  return { scroll, rows, followLatest };
}
