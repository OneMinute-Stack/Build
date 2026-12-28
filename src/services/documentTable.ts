import { TableView } from "@tiptap/extension-table";
import { CellSelection, TableMap, addColumnAfter, addRowAfter } from "@tiptap/pm/tables";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

export class DocumentTableView extends TableView {
  private controls = document.createElement("div");
  private view: EditorView;

  constructor(node: ProseMirrorNode, cellMinWidth: number, view: EditorView, attributes: Record<string, unknown> = {}) {
    super(node, cellMinWidth, view, attributes);
    this.view = view;
    this.dom.classList.add("document-table");
    this.controls.className = "document-table-controls";
    this.controls.contentEditable = "false";
    this.controls.addEventListener("mousedown", event => event.preventDefault());
    this.dom.appendChild(this.controls);
    this.renderControls();
  }

  private selectRow(row: number) {
    const cell = this.table.querySelector("td, th");
    if (!cell) return false;
    const position = this.view.state.doc.resolve(this.view.posAtDOM(cell, 0));
    let depth = position.depth;
    while (depth && position.node(depth).type.spec.tableRole !== "table") depth--;
    if (!depth) return false;
    const table = position.node(depth), start = position.start(depth), map = TableMap.get(table);
    const first = start + map.map[row * map.width];
    const last = start + map.map[(row + 1) * map.width - 1];
    if (!Number.isFinite(first) || !Number.isFinite(last)) return false;
    this.view.dispatch(this.view.state.tr.setSelection(CellSelection.rowSelection(this.view.state.doc.resolve(first), this.view.state.doc.resolve(last))));
    this.view.focus();
    return true;
  }

  private button(label: string, text: string, action: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.textContent = text;
    button.addEventListener("click", action);
    this.controls.appendChild(button);
    return button;
  }

  private renderControls() {
    this.controls.replaceChildren();
    this.button("Add column", "+", () => {
      if (this.selectRow(0)) addColumnAfter(this.view.state, this.view.dispatch);
    }).className = "document-table-add-column";
    this.button("Add row", "+", () => {
      if (this.selectRow(this.node.childCount - 1)) addRowAfter(this.view.state, this.view.dispatch);
    }).className = "document-table-add-row";
  }

  stopEvent(event: Event) { return this.controls.contains(event.target as Node); }
}
