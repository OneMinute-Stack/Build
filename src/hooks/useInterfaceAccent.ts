import { useLayoutEffect } from "react";
import { readableAccent } from "../services/settings/accent";
import { usePreference } from "./usePreferences";

export function useInterfaceAccent() {
  const accent = usePreference("accent");
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--ui-accent-dark", readableAccent(accent, false));
    root.style.setProperty("--ui-accent-light", readableAccent(accent, true));
    return () => {
      root.style.removeProperty("--ui-accent-dark");
      root.style.removeProperty("--ui-accent-light");
    };
  }, [accent]);
}
