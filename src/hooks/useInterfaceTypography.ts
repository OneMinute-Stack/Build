import { useLayoutEffect } from "react";
import { defaults } from "../services/settings/preferences";
import { usePreference } from "./usePreferences";

export function useInterfaceTypography() {
  const font = usePreference("font");
  const size = usePreference("fontSize");
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    if (font !== defaults.font) style.setProperty("--ui-family", `"${font}"`);
    else style.removeProperty("--ui-family");
    style.setProperty("--ui-font-size", `${size}px`);
    return () => {
      style.removeProperty("--ui-family");
      style.removeProperty("--ui-font-size");
    };
  }, [font, size]);
}
