// Shows a whole PDF in a scrolling box, with a highlighter, sticky notes and proof marking.
import { pdfjs, el } from "./common.js";
import { guard, selected } from "./select.js";

const COLORS = ["Yellow", "Pink", "Blue", "Green"];

const letters = s => {
  let out = ""; const map = [];
  for (let i = 0; i < s.length; i++) for (const c of s[i].normalize("NFKD").toLowerCase()) if (/[\p{L}\p{N}]/u.test(c)) { out += c; map.push(i); }
  return { out, map };
};

export async function viewer(doc) {
  const box = el("div", { className: "paper", tabIndex: 0 }), inner = el("div"), pages = [];
  box.setAttribute("aria-label", "Full paper"); box.append(inner);
  let text = "", flat = null, mark = null, scale = 0, round = 0;
  let ink = { hl: [], notes: [] }, save = () => {}, tool = "", color = 0, open = null, touch = false, down = false;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), content = await p.getTextContent(), items = [];
    for (const it of content.items) if (it.str !== undefined) { items.push({ at: text.length, str: it.str }); text += it.str + "\n"; }
    pages.push({ p, content, items });
  }
  const watch = new IntersectionObserver(es => es.forEach(e => e.isIntersecting && draw(pages[e.target.dataset.n])), { root: box, rootMargin: "900px" });

  function layout(next) {
    const spot = box.scrollHeight ? box.scrollTop / box.scrollHeight : 0;
    scale = next; round++; watch.disconnect(); inner.replaceChildren();
    pages.forEach((pg, n) => {
      pg.view = pg.p.getViewport({ scale }); pg.round = 0; pg.divs = null;
      pg.box = el("div", { className: "page" }); pg.box.dataset.n = n;
      pg.box.style.cssText = `width:${pg.view.width}px;height:${pg.view.height}px;--total-scale-factor:${scale}`;
      pg.pins = el("div", { className: "pins" }); pg.box.append(pg.pins); pin(pg);
      inner.append(pg.box); watch.observe(pg.box);
    });
    box.scrollTop = spot * box.scrollHeight;
  }
  function draw(pg) {
    if (pg.round == round) return pg.ready;
    const mine = pg.round = round;
    return pg.ready = (async () => {
      const dpr = Math.min(devicePixelRatio || 1, 2), c = el("canvas", { width: pg.view.width * dpr, height: pg.view.height * dpr });
      const tl = el("div", { className: "textLayer" }); pg.hl = el("div", { className: "hl" });
      pg.pins.before(c, pg.hl, tl);
      const layer = new pdfjs.TextLayer({ textContentSource: pg.content, container: tl, viewport: pg.view });
      await layer.render();
      if (mine != round) return;
      guard(tl); pg.divs = layer.textDivs; paint(pg);
      pg.p.render({ canvas: null, canvasContext: c.getContext("2d"), viewport: pg.view, transform: [dpr, 0, 0, dpr, 0, 0] }).promise.catch(() => {});
    })();
  }
  function paint(pg) {
    if (!pg.divs) return;
    const at = pg.box.getBoundingClientRect(), out = [];
    const show = (range, cls, i) => pg.items.forEach((it, k) => {
      const a = Math.max(range.s, it.at), b = Math.min(range.e, it.at + it.str.length), node = pg.divs[k]?.firstChild;
      if (a >= b || node?.nodeType != 3) return;
      const r = document.createRange();
      r.setStart(node, Math.min(a - it.at, node.length)); r.setEnd(node, Math.min(b - it.at, node.length));
      for (const q of r.getClientRects()) { const m = el("i", { className: cls }); if (i != null) m.dataset.i = i; m.style.cssText = `left:${q.left - at.left}px;top:${q.top - at.top}px;width:${q.width}px;height:${q.height}px`; out.push(m); }
    });
    ink.hl.forEach((h, i) => show(h, "h" + h.c, i));
    if (mark) show(mark, "proof");
    pg.hl.replaceChildren(...out);
  }
  function locate(quote) {
    flat ||= letters(text);
    const q = letters(quote).out, n = q.length;
    // A page header or footnote mark can interrupt a sentence, so fall back to a part of it.
    for (const [from, len] of [[0, n], [0, 60], [n - 60, 60], [0, 30], [n - 30, 30]]) {
      if (from < 0 || len > n || len < 15) continue;
      const at = flat.out.indexOf(q.slice(from, from + len));
      if (at >= 0) return { s: flat.map[at], e: flat.map[at + len - 1] + 1 };
    }
    return null;
  }

  // ---------- highlighter ----------
  const repaint = () => pages.forEach(p => p.round == round && paint(p));
  function highlight(s, e, c) {
    const kept = [];
    for (const h of ink.hl) {
      if (h.e <= s || h.s >= e) kept.push(h);
      else if (h.c == c) { s = Math.min(s, h.s); e = Math.max(e, h.e); }
      else { if (h.s < s) kept.push({ ...h, e: s }); if (h.e > e) kept.push({ ...h, s: e }); }
    }
    ink.hl = [...kept, { s, e, c }]; save(); repaint();
  }
  function takeSelection() {
    if (tool != "hl" || !box.isConnected) return;
    const m = selected(pages, text); if (!m) return;
    getSelection().removeAllRanges(); highlight(m.s, m.e, color);
  }
  let wait;
  box.addEventListener("pointerdown", e => { touch = e.pointerType != "mouse"; down = true; menu.hidden = true; });
  addEventListener("pointerup", () => { if (down && !touch) setTimeout(() => down || takeSelection(), 20); down = false; });
  addEventListener("pointercancel", () => { down = false; });
  document.addEventListener("selectionchange", () => { clearTimeout(wait); if (touch && tool == "hl") wait = setTimeout(takeSelection, 900); });

  const menu = el("div", { className: "menu", hidden: true });
  menu.setAttribute("role", "toolbar"); menu.setAttribute("aria-label", "Change highlight");
  box.addEventListener("click", e => {
    if (e.target.closest(".pins > *")) return;
    const box1 = e.target.closest(".page"); if (!box1) return;
    const pg = pages[box1.dataset.n], at = box1.getBoundingClientRect();
    if (tool == "note") {
      const note = { n: +box1.dataset.n, x: (e.clientX - at.left) / at.width, y: (e.clientY - at.top) / at.height, t: "" };
      shut(); ink.notes.push(note); open = note; use(""); save(); pages.forEach(pin); return;
    }
    if (!getSelection().isCollapsed) return;
    const hit = [...(pg.hl?.querySelectorAll("[data-i]") || [])].find(m => { const r = m.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
    if (!hit) return;
    const h = ink.hl[hit.dataset.i];
    menu.replaceChildren(...COLORS.map((name, c) => swatch(name, c, h.c == c, () => { h.c = c; menu.hidden = true; save(); repaint(); })),
      el("button", { type: "button", className: "link", onclick: () => { ink.hl.splice(ink.hl.indexOf(h), 1); menu.hidden = true; save(); repaint(); } }, "Remove"));
    menu.hidden = false;
    menu.style.left = Math.max(8, Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.min(e.clientY + 14, innerHeight - menu.offsetHeight - 8) + "px";
  });
  box.addEventListener("scroll", () => { menu.hidden = true; }, { passive: true });
  function swatch(name, c, on, onclick) {
    const b = el("button", { type: "button", className: "dot d" + c, title: name, onclick });
    b.setAttribute("aria-label", name); b.setAttribute("aria-pressed", on);
    return b;
  }

  // ---------- sticky notes ----------
  function shut() {
    if (!open) return;
    if (!open.t.trim()) ink.notes = ink.notes.filter(x => x != open);
    open = null; save(); pages.forEach(pin);
  }
  function pin(pg) {
    if (!pg.pins) return;
    const n = +pg.box.dataset.n;
    pg.pins.replaceChildren(...ink.notes.filter(x => x.n == n).map(x => {
      if (x != open) {
        const b = el("button", { type: "button", className: "pin", title: x.t, onclick: () => { shut(); open = x; pages.forEach(pin); } });
        b.setAttribute("aria-label", "Open note: " + x.t.slice(0, 60)); b.style.left = Math.min(x.x * 100, 95) + "%"; b.style.top = Math.min(x.y * 100, 97) + "%";
        return b;
      }
      const area = el("textarea", { value: x.t, placeholder: "Write a note", oninput: () => { x.t = area.value; save(); } });
      area.setAttribute("aria-label", "Note");
      const c = el("div", { className: "note", onkeydown: e => { if (e.key == "Escape") shut(); } }, area, el("div", {},
        el("button", { type: "button", onclick: shut }, "Done"), el("button", { type: "button", onclick: () => { x.t = ""; shut(); } }, "Delete note")));
      c.style.left = Math.max(4, Math.min(x.x * pg.view.width, pg.view.width - 236)) + "px"; c.style.top = Math.max(4, Math.min(x.y * pg.view.height, pg.view.height - 176)) + "px";
      queueMicrotask(() => area.focus({ preventScroll: true }));
      return c;
    }));
  }

  // ---------- tools ----------
  const pen = el("button", { type: "button", onclick: () => use(tool == "hl" ? "" : "hl") }, "Highlighter");
  const sticky = el("button", { type: "button", onclick: () => use(tool == "note" ? "" : "note") }, "Sticky note");
  const dots = el("span", { className: "dots" }), tip = el("span", { className: "tip", role: "status" });
  const size = (label, by, sign) => { const b = el("button", { type: "button", onclick: () => layout(Math.min(3, Math.max(.4, scale * by))) }, sign); b.setAttribute("aria-label", label); return b; };
  const erase = el("button", { type: "button", onclick: () => {
    if (!confirm("Remove every highlight and sticky note on this paper? Your answers stay. This cannot be undone.")) return;
    ink.hl = []; ink.notes = []; open = null; save(); use(""); repaint(); pages.forEach(pin);
  } }, "Clear marks");
  const bar = el("div", { className: "tools" }, pen, dots, sticky, erase, tip, el("span", { className: "zoom" }, size("Zoom out", 1 / 1.2, "\u2212"), size("Zoom in", 1.2, "+")));
  function use(t) {
    tool = t; box.dataset.tool = t; menu.hidden = true;
    pen.setAttribute("aria-pressed", t == "hl"); sticky.setAttribute("aria-pressed", t == "note");
    dots.hidden = t != "hl"; dots.replaceChildren(...COLORS.map((n, c) => swatch(n, c, c == color, () => { color = c; use("hl"); })));
    tip.textContent = t == "hl" ? "Select text" : t == "note" ? "Click a spot" : "";
  }
  use("");
  const count = () => { erase.hidden = !ink.hl.length && !ink.notes.length; };
  count();

  return {
    box, bar, menu,
    /** Show the marks saved in data, and call onSave after every change. */
    marks(data, onSave) { ink = data; save = () => { onSave(); count(); }; count(); open = null; use(""); repaint(); pages.forEach(p => p.box && pin(p)); },
    fit() { if (!scale) layout(Math.min(1.7, Math.max(.45, (box.clientWidth - 28) / pages[0].p.getViewport({ scale: 1 }).width))); },
    clear() { mark = null; pages.forEach(p => p.round == round && paint(p)); },
    async show(quote) {
      mark = locate(quote); pages.forEach(p => p.round == round && paint(p));
      if (!mark) return false;
      const pg = pages.find(p => p.items.some(i => i.at + i.str.length > mark.s));
      await draw(pg); paint(pg);
      const i = pg.items.findIndex(i => i.at + i.str.length > mark.s), d = pg.divs?.[i] || pg.box;
      box.scrollTop += d.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
      return true;
    },
  };
}
