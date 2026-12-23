// Small helpers shared by the reader and the test page.
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
export const base = new URL("./vendor/pdfjs/", import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
export { pdfjs };
export const openDoc = bytes => pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: base + "standard_fonts/", wasmUrl: base + "wasm/" }).promise;

export const $ = id => document.getElementById(id);
export const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
export const safe = u => /^https?:\/\//i.test(u || "") ? u : "#";
export const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is off or full */ } },
  drop(k) { try { localStorage.removeItem(k); } catch { /* storage is off */ } },
};

// PDFs you add are kept in this browser, so each one only has to be added once.
export const db = (mode, run) => new Promise((ok, no) => {
  const open = indexedDB.open("reader", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("pdf");
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction("pdf", mode), r = run(tx.objectStore("pdf"));
    tx.oncomplete = () => { open.result.close(); ok(r.result); };
    tx.onerror = tx.onabort = () => no(tx.error);
  };
});
export async function findPaper(id) {
  try { return (await (await fetch("data/papers.json", { cache: "no-cache" })).json()).papers.find(p => p.id == id) || null; } catch { return null; }
}
