import { useEffect, useState } from "react";
import { usePreference } from "./usePreferences";

export function useLightTheme() {
  const theme = usePreference("theme");
  const [systemLight, setSystemLight] = useState(() => matchMedia("(prefers-color-scheme: light)").matches);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: light)");
    const sync = () => setSystemLight(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return theme === "Light" || (theme === "System" && systemLight);
}

export function useWorkspaceAppearance() {
  const light = useLightTheme();
  const density = usePreference("density");
  const debug = usePreference("debug");
  useEffect(() => {
    if (!debug) return;
    const log = (event: ErrorEvent) => console.debug("[Build]", event.message, event.lineno);
    window.addEventListener("error", log);
    return () => window.removeEventListener("error", log);
  }, [debug]);
  return { light, density };
}
