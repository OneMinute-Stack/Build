import { CaptureUpdateAction, convertToExcalidrawElements, FONT_FAMILY, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

export function insertCanvasEmoji(api: ExcalidrawImperativeAPI, emoji: string) {
  const state = api.getAppState();
  const center = viewportCoordsToSceneCoords({ clientX: state.offsetLeft + state.width / 2, clientY: state.offsetTop + state.height / 2 }, state);
  // Unicode text stays editable and uses the platform's emoji font fallback.
  const elements = convertToExcalidrawElements([{ type: "text", text: emoji, x: center.x - 24, y: center.y - 24, fontSize: 48, fontFamily: FONT_FAMILY.Helvetica }]);
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...elements],
    appState: { selectedElementIds: { [elements[0].id]: true }, selectedGroupIds: {} },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  api.setActiveTool({ type: "selection" });
}
