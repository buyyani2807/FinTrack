// Drag feedback for the collection route list. The marker is a data attribute on the row, so moving
// over rows does not re-render the whole list.

/** Marks where the dragged row will land: below the row when moving down, above it when moving up. */
export function markDropTarget(row) {
  const current = document.querySelector("[data-drop]");
  if (current && current !== row) delete current.dataset.drop;
  if (!row) return;
  const dragged = row.parentElement?.querySelector(".route-row-dragging");
  if (!dragged || dragged === row) { delete row.dataset.drop; return; }
  row.dataset.drop = dragged.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
}

const EDGE = 110;
const MAX_STEP = 14;

/** Pixels to scroll per frame when a finger is near the top or bottom of the screen; 0 elsewhere. */
export function edgeScrollStep(y, height) {
  if (y < EDGE) return -Math.ceil(MAX_STEP * Math.min(1, (EDGE - y) / EDGE));
  if (y > height - EDGE) return Math.ceil(MAX_STEP * Math.min(1, (y - (height - EDGE)) / EDGE));
  return 0;
}
