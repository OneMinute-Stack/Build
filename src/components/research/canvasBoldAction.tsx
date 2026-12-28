import { CaptureUpdateAction, newElementWith, restoreElements } from "@excalidraw/excalidraw";
import type { Action } from "@excalidraw/excalidraw/actions/types";
import type { ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";

function selectedText(elements: readonly ExcalidrawElement[], state: Readonly<AppState>) {
  return elements.filter((element): element is ExcalidrawTextElement => element.type === "text" && !element.isDeleted && !element.locked &&
    (state.selectedElementIds[element.id] || state.editingTextElement?.id === element.id || !!(element.containerId && state.selectedElementIds[element.containerId])));
}

// The action slot and renderer support are installed by prepare-excalidraw.mjs.
export const canvasBoldAction: Action = {
  name: "omsToggleBold" as Action["name"],
  label: "Bold",
  trackEvent: false,
  perform(elements, state) {
    const selected = selectedText(elements, state);
    if (!selected.length) return false;
    const weight = selected.every(element => element.customData?.omsFontWeight === 700) ? 400 : 700;
    const ids = new Set(selected.map(element => element.id));
    const updated = elements.map(element => ids.has(element.id) ? newElementWith(element, { customData: { ...element.customData, omsFontWeight: weight } }) : element);
    return { elements: restoreElements(updated, null, { repairBindings: true, refreshDimensions: true }), captureUpdate: CaptureUpdateAction.IMMEDIATELY };
  },
  PanelComponent: ({ elements, appState, updateData }) => {
    const selected = selectedText(elements, appState);
    const bold = selected.length > 0 && selected.every(element => element.customData?.omsFontWeight === 700);
    return <fieldset><legend>Font weight</legend><div className="buttonList"><button type="button" className={`canvas-bold-button${bold ? " active" : ""}`} aria-label="Bold" title="Bold" aria-pressed={bold} disabled={!selected.length} onClick={() => updateData()}><strong>B</strong></button></div></fieldset>;
  },
};
