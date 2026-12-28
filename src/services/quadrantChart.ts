import { CaptureUpdateAction, convertToExcalidrawElements, FONT_FAMILY, getCommonBounds, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

type ChartColors = { text: string; border: string; accent: string };

export function insertQuadrantChart(api: ExcalidrawImperativeAPI, colors: ChartColors) {
  const state = api.getAppState();
  const existing = api.getSceneElements();
  const center = viewportCoordsToSceneCoords({ clientX: state.offsetLeft + state.width / 2, clientY: state.offsetTop + state.height / 2 }, state);
  const width = 640, height = 360;
  // Keep the new chart clear of existing work, then bring it into view.
  const x = existing.length ? getCommonBounds(existing)[2] + 80 : center.x - width / 2;
  const y = center.y - height / 2;
  const groupId = crypto.randomUUID();
  const common = { roughness: 0, strokeWidth: 1, strokeColor: colors.border, fillStyle: "solid" as const, groupIds: [groupId] };
  const text = (label: string, left: number, top: number, fontSize = 18) => ({ ...common, type: "text" as const, text: label, x: left, y: top, fontSize, fontFamily: FONT_FAMILY.Helvetica, strokeColor: colors.text });
  const elements = convertToExcalidrawElements([
    ...[0, 1, 2, 3].map(index => ({ ...common, type: "rectangle" as const, x: x + (index % 2) * width / 2, y: y + Math.floor(index / 2) * height / 2, width: width / 2, height: height / 2, backgroundColor: index === 3 ? colors.accent : "transparent", opacity: index === 3 ? 15 : 60 })),
    { ...common, type: "arrow", x, y: y + height, width: width + 16, height: 0, points: [[0, 0], [width + 16, 0]], endArrowhead: "arrow", strokeColor: colors.text },
    { ...common, type: "arrow", x, y: y + height, width: 0, height: height + 16, points: [[0, 0], [0, -height - 16]], endArrowhead: "arrow", strokeColor: colors.text },
    text("Simple", x, y + height + 20, 16),
    text("Complex", x + width - 65, y + height + 20, 16),
    text("High", x - 48, y, 16),
    text("Low", x - 44, y + height - 20, 16),
    ...[0, 1, 2, 3].map(index => text(`Quadrant ${index + 1}`, x + (index % 2) * width / 2 + 110, y + Math.floor(index / 2) * height / 2 + 78)),
  ]);
  api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...elements], appState: { selectedElementIds: Object.fromEntries(elements.map(element => [element.id, true])), selectedGroupIds: { [groupId]: true } }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  api.setActiveTool({ type: "selection" });
  api.scrollToContent(elements, { fitToContent: true, animate: false, maxZoom: 1 });
}
