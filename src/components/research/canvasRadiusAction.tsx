import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { Action } from "@excalidraw/excalidraw/actions/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";

function selectedShapes(elements: readonly ExcalidrawElement[], state: Readonly<AppState>) {
  return elements.filter(element => !element.isDeleted && !element.locked && state.selectedElementIds[element.id] &&
    (element.type === "rectangle" || element.type === "diamond"));
}

function radiusOf(element: ExcalidrawElement) {
  if (!element.roundness) return 0;
  const size = Math.min(element.width, element.height);
  return element.roundness.value ?? (element.roundness.type === 3 ? Math.min(32, size / 4) : size / 4);
}

export const canvasRadiusAction: Action = {
  name: "omsCornerRadius" as Action["name"],
  label: "Corner radius",
  trackEvent: false,
  perform(elements, state, value) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
    const ids = new Set(selectedShapes(elements, state).map(element => element.id));
    if (!ids.size) return false;
    return {
      elements: elements.map(element => ids.has(element.id) ? newElementWith(element, {
        roundness: value === 0 ? null : { type: 3, value },
      }) : element),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
  PanelComponent: ({ elements, appState, updateData }) => {
    const selected = selectedShapes(elements, appState);
    if (!selected.length) return null;
    const radius = radiusOf(selected[0]);
    const mixed = selected.some(element => radiusOf(element) !== radius);
    const value = mixed ? "" : Math.round(radius * 100) / 100;
    return <fieldset><legend>Corner radius (px)</legend>
      <input className="canvas-radius-input" aria-label="Corner radius" type="number" min="0" step="any"
        key={`${selected.map(element => element.id).join()}:${value}`} defaultValue={value} placeholder={mixed ? "Mixed" : "0"}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={event => {
          const input = event.currentTarget;
          if (input.value !== "" && input.validity.valid && Number.isFinite(input.valueAsNumber)) updateData(input.valueAsNumber);
          else input.value = String(value);
        }} />
    </fieldset>;
  },
};
