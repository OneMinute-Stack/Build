import { CaptureUpdateAction, getCommonBounds, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

export function groupCanvasContents(api: ExcalidrawImperativeAPI) {
  const state = api.getAppState();
  if (state.editingTextElement) return;
  const elements = api.getSceneElements();
  const selected = elements.filter(element => state.selectedElementIds[element.id]);
  const ids = new Set(selected.map(element => element.id));
  const containers = selected.filter(element => ["rectangle", "ellipse", "diamond", "frame", "magicframe"].includes(element.type));
  for (const container of containers) {
    const [left, top, right, bottom] = getCommonBounds([container]);
    for (const element of elements) {
      if (element.locked) continue;
      const [x1, y1, x2, y2] = getCommonBounds([element]);
      if (x1 >= left && y1 >= top && x2 <= right && y2 <= bottom) ids.add(element.id);
    }
  }
  // Preserve existing groups and bound text rather than separating their members.
  let changed = true;
  while (changed) {
    changed = false;
    const groups = new Set(elements.filter(element => ids.has(element.id)).flatMap(element => element.groupIds));
    const bound = new Set(elements.filter(element => ids.has(element.id)).flatMap(element => element.boundElements?.filter(item => item.type === "text").map(item => item.id) ?? []));
    for (const element of elements) {
      if (!ids.has(element.id) && (bound.has(element.id) || element.groupIds.some(group => groups.has(group)))) { ids.add(element.id); changed = true; }
    }
  }
  if (ids.size < 2) { api.setToast({ message: "Select a shape containing items, or select multiple items to group." }); return; }
  // Frames already carry their contents; Excalidraw does not group frame nodes.
  if (selected.some(element => element.type === "frame" || element.type === "magicframe")) { api.setToast({ message: "Frames already move with their contents." }); return; }
  const groupId = crypto.randomUUID();
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map(element => ids.has(element.id) ? newElementWith(element, { groupIds: [...element.groupIds, groupId] }) : element),
    appState: { selectedElementIds: Object.fromEntries([...ids].map(id => [id, true])), selectedGroupIds: { [groupId]: true }, editingGroupId: null },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  api.setToast({ message: "Grouped with contents. Double-click to edit an item; Cmd/Ctrl+Shift+G to ungroup." });
}
