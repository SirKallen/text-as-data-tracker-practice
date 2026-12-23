// Writes a few new reading tests each day with Gemini's free plan. Needs the GEMINI_API_KEY secret.
// It stops when the free limit runs out and tries again the next day.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
globalThis.DOMMatrix ??= class DOMMatrix {};      // only needed for drawing, which this never does
globalThis.Path2D ??= class Path2D {};
globalThis.ImageData ??= class ImageData {};
const pdfjs = await import("../site/vendor/pdfjs/pdf.min.mjs");
const { paragraphs, makeTest, askGemini, LimitError } = await import("../site/maker.js");
pdfjs.GlobalWorkerOptions.workerSrc = new URL("../site/vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

const at = p => fileURLToPath(new URL("../" + p, import.meta.url));
const read = (p, d) => existsSync(at(p)) ? JSON.parse(readFileSync(at(p), "utf8")) : d;
const config = read("config.json"), key = (process.env.GEMINI_API_KEY || "").trim();
const index = read("site/data/tests/index.json", { ready: {}, tries: {} });
mkdirSync(at("site/data/tests"), { recursive: true });
const save = () => writeFileSync(at("site/data/tests/index.json"), JSON.stringify(index, null, 0));
save();
if (!key) { console.log("::notice::No GEMINI_API_KEY secret, so no new tests were written."); process.exit(0); }

// Licenses marked ND do not allow changed versions, so those papers are left out.
const wait = read("site/data/papers.json").papers
  .filter(p => p.pdf && !/-?nd\b/i.test(p.license) && !index.ready[p.id] && (index.tries[p.id] || 0) < 2 && existsSync(at("site/" + p.pdf)))
  .sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);      // newest papers first
const spent = new Set(), started = Date.now(); let made = 0, tried = 0, lastCall = 0;
const ask = async prompt => {
  await new Promise(r => setTimeout(r, Math.max(0, lastCall + 13000 - Date.now())));      // stay under the per-minute limit
  try { return await askGemini(key, prompt, spent); } finally { lastCall = Date.now(); }
};
for (const p of wait) {
  if (made >= config.tests_per_day || tried >= config.tests_per_day * 2 || Date.now() - started > 15 * 60000) break;
  tried++;
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(at("site/" + p.pdf))), verbosity: 0 }).promise;
    const test = await makeTest(await paragraphs(doc), ask);
    writeFileSync(at(`site/data/tests/${p.id}.json`), JSON.stringify({ id: p.id, ...test }));
    index.ready[p.id] = test.questions.length; delete index.tries[p.id]; made++;
    console.log(`Test ready (${test.questions.length} questions, ${test.model}): ${p.title.slice(0, 80)}`, test.dropped);
  } catch (e) {
    if (e instanceof LimitError) { console.log("::notice::" + e.message); break; }
    if (/Check the key/.test(e.message)) { console.log("::warning::" + e.message); break; }
    if (!/returned an error|fetch failed/.test(e.message)) index.tries[p.id] = (index.tries[p.id] || 0) + 1;
    console.log(`Skipped ${p.title.slice(0, 80)}: ${e.message}`);
  }
  save();
}
console.log(`${made} new tests. ${Object.keys(index.ready).length} ready in total.`);
process.exit(0);
