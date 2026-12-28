import { useLayoutEffect, useRef } from "react";

function resize(textarea: HTMLTextAreaElement) {
  textarea.style.height = "0px";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

export function useAutoSizeTextarea(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (ref.current) resize(ref.current);
  }, [value]);
  useLayoutEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      resize(textarea);
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);
  return ref;
}
