import { useMemo } from "react";
import { editorTypography } from "../services/monaco";
import { usePreference } from "./usePreferences";

export function useEditorTypography() {
  const font = usePreference("font");
  const fontSize = usePreference("fontSize");
  const codeFontSize = usePreference("codeFontSize");
  const codeFontWeight = usePreference("codeFontWeight");
  return useMemo(() => editorTypography({ font, fontSize, codeFontSize, codeFontWeight }),
    [font, fontSize, codeFontSize, codeFontWeight]);
}
