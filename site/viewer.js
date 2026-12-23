// Shows a whole PDF in a scrolling box and can highlight a quote inside it.
import { pdfjs, el } from "./common.js";

const letters = s => {
  let out = ""; const map = [];
  for (let i = 0; i < s.length; i++) for (const c of s[i].normalize("NFKD").toLowerCase()) if (/[\p{L}\p{N}]/u.test(c)) { out += c; map.push(i); }
  return { out, map };
};

export async function viewer(doc) {
  const box = el("div", { className: "paper", tabIndex: 0 }), inner = el("div"), pages = [];
  box.setAttribute("aria-label", "Full paper"); box.append(inner);
  let text = "", flat = null, mark = null, scale = 0, round = 0;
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
      pg.box.append(c, pg.hl, tl);
      const layer = new pdfjs.TextLayer({ textContentSource: pg.content, container: tl, viewport: pg.view });
      await layer.render();
      if (mine != round) return;
      pg.divs = layer.textDivs; paint(pg);
      pg.p.render({ canvas: null, canvasContext: c.getContext("2d"), viewport: pg.view, transform: [dpr, 0, 0, dpr, 0, 0] }).promise.catch(() => {});
    })();
  }
  function paint(pg) {
    if (!pg.divs) return;
    const at = pg.box.getBoundingClientRect(), out = [];
    if (mark) pg.items.forEach((it, i) => {
      const a = Math.max(mark.s, it.at), b = Math.min(mark.e, it.at + it.str.length), node = pg.divs[i]?.firstChild;
      if (a >= b || node?.nodeType != 3) return;
      const r = document.createRange();
      r.setStart(node, Math.min(a - it.at, node.length)); r.setEnd(node, Math.min(b - it.at, node.length));
      for (const q of r.getClientRects()) { const m = el("i"); m.style.cssText = `left:${q.left - at.left}px;top:${q.top - at.top}px;width:${q.width}px;height:${q.height}px`; out.push(m); }
    });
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
  return {
    box,
    fit() { if (!scale) layout(Math.min(1.7, Math.max(.45, (box.clientWidth - 28) / pages[0].p.getViewport({ scale: 1 }).width))); },
    zoom(by) { layout(Math.min(3, Math.max(.4, scale * by))); },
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
