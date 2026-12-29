import { useCallback, useLayoutEffect, useRef } from "react";

/** One function for the life of a component that always runs the latest version, so memoized children stay as they are. For events only: while rendering it still has the previous version. */
export function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result;
export function useStableCallback<Args extends unknown[], Result>(callback: ((...args: Args) => Result) | undefined): ((...args: Args) => Result) | undefined;
export function useStableCallback<Args extends unknown[], Result>(callback: ((...args: Args) => Result) | undefined) {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  const stable = useCallback((...args: Args) => latest.current!(...args), []);
  return callback && stable;
}
