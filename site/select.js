// Text selection inside a PDF page, shared by the reader and the test page.
import { el } from "./common.js";

// Without this, dragging into the blank space beside a line selects everything after it.
// It places an invisible block right behind the end of the selection, as Mozilla's own viewer does.
let dragging = null, previous = null;
export function guard(tl) {
  const end = el("div", { className: "endOfContent" });
  tl.append(end); tl._end = end;
  tl.addEventListener("pointerdown", () => { dragging = tl; previous = null; tl.classList.add("selecting"); });
}
function release() {
  document.querySelectorAll(".textLayer.selecting").forEach(tl => { tl.classList.remove("selecting"); tl._end.removeAttribute("style"); tl.append(tl._end); });
  dragging = previous = null;
}
addEventListener("pointerup", release); addEventListener("pointercancel", release); addEventListener("blur", release);
document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  if (!dragging || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  const fromStart = previous && (r.compareBoundaryPoints(Range.END_TO_END, previous) == 0 || r.compareBoundaryPoints(Range.START_TO_END, previous) == 0);
  let a = fromStart ? r.startContainer : r.endContainer;
  if (a.nodeType == 3) a = a.parentNode;
  if (!fromStart && r.endOffset == 0) {
    do { while (a && !a.previousSibling) a = a.parentNode; a = a?.previousSibling; } while (a && !a.childNodes.length);
  }
  const tl = a?.parentElement?.closest(".textLayer");
  if (tl?._end && a != tl._end) {
    tl.classList.add("selecting");
    Object.assign(tl._end.style, { width: tl.clientWidth + "px", height: tl.clientHeight + "px", userSelect: "text" });
    a.parentElement.insertBefore(tl._end, fromStart ? a : a.nextSibling);
  }
  previous = r.cloneRange();
});

/** The selected stretch of text as positions in the paper, snapped to whole words. */
export function selected(pages, text) {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  let s = Infinity, e = -1;
  for (const pg of pages) {
    if (!pg.divs || !r.intersectsNode(pg.box)) continue;
    pg.divs.forEach((d, i) => {
      const node = d.firstChild, it = pg.items[i];
      if (node?.nodeType != 3 || !it || !r.intersectsNode(node)) return;
      const a = r.startContainer == node ? r.startOffset : 0, b = r.endContainer == node ? r.endOffset : node.length;
      if (b > a) { s = Math.min(s, it.at + a); e = Math.max(e, it.at + b); }
    });
  }
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  const word = c => /[\p{L}\p{N}]/u.test(c || "");      // snap to whole words
  if (e > s) { while (word(text[s]) && word(text[s - 1])) s--; while (word(text[e - 1]) && word(text[e])) e++; }
  return e - s > 2 ? { s, e, rect: r.getBoundingClientRect() } : null;
}
