import { viewer } from "./viewer.js";
import { openDoc, $, el, safe, store, db, findPaper } from "./common.js";
import { paragraphs, makeTest, askGemini, TYPES, minutes } from "./maker.js";

const app = $("app"), clock = $("clock");
let id = new URLSearchParams(location.search).get("id"), paper = null, name = "", test = null, run = null, tick = 0, hidden = false, view = null;
const card = (...k) => { clearInterval(tick); clock.hidden = true; app.replaceChildren(el("div", { className: "card" }, ...k.filter(Boolean))); };
const btn = (label, onclick, main) => el("button", { className: "btn" + (main ? " main" : ""), type: "button", onclick }, label);
const time = s => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;

async function boot() {
  if (!id) { location.replace("reader.html"); return; }
  paper = await findPaper(id);
  name = paper?.title || store.get("own", {})[id] || "Reading test";
  $("title").textContent = document.title = name;
  test = store.get("test:" + id, null);
  if (!test) try { const r = await fetch(`data/tests/${encodeURIComponent(id)}.json`, { cache: "no-cache" }); if (r.ok) test = await r.json(); } catch { /* none yet */ }
  if (!test) return offer();
  run = store.get("run:" + id, null);
  if (run?.made != test.made || run?.first != test.questions[0].q) run = null;      // the test was replaced
  resume();
}

const resume = () => run?.finished ? review() : run ? take() : intro();

/** Load the paper once. Returns false, and asks for the file, when the site has no copy. */
async function ready() {
  if (view) return true;
  card(el("p", { role: "status" }, "Opening the full paper."));
  const bytes = await getPdf();
  if (!bytes) { needPdf(); return false; }
  try { view = await viewer(await openDoc(bytes)); return true; }
  catch { await db("readwrite", s => s.delete(id)).catch(() => {}); needPdf("The PDF could not be opened. Try another copy."); return false; }
}
function split(side) {
  run.ink ||= { hl: [], notes: [] };
  app.replaceChildren(el("div", { className: "split" }, el("div", { className: "left" }, view.bar, view.box, view.menu), side));
  view.marks(run.ink, keep);
  view.fit();
}

function intro() {
  const n = test.questions.length, quick = test.questions.filter(q => TYPES[q.type].group == "quick").length;
  card(el("h2", {}, name), paper && el("p", {}, paper.authors.slice(0, 6).join(", ") + (paper.authors.length > 6 ? " and others" : "")),
    el("p", {}, `${n} questions on the full paper${test.words ? `, about ${(Math.round(test.words / 100) * 100).toLocaleString()} words` : ""}. ${quick} test quick, accurate reading. ${n - quick} ask you to identify parts of the research, such as the gap or the method.`),
    el("p", {}, "The whole paper stays open beside the questions, with a highlighter and sticky notes. Every answer is stated in it, so look for it rather than guessing what the authors might think."),
    el("div", { className: "row" }, btn(`Start timed test, ${minutes(test)} minutes`, () => begin(true), true), btn("Take it untimed", () => begin(false))),
    el("p", {}, "The questions were written by AI and checked against the paper. One can still be wrong, and you can remove it from your score afterward."));
}
async function begin(timed) {
  if (!await ready()) return;
  const n = test.questions.length;
  run = { made: test.made, first: test.questions[0].q, picks: Array(n).fill(null), flags: [], out: [], at: 0, began: Date.now(), ends: timed ? Date.now() + minutes(test) * 60000 : 0 };
  keep(); take();
}
const keep = () => { if (run) store.set("run:" + id, run); };

/** Erase everything done on this test in this browser. The test itself stays. */
function wipe() {
  if (!confirm("Clear this test? Your answers, score, highlights and sticky notes for it will be erased. This cannot be undone.")) return;
  clearInterval(tick); run = null;
  store.drop("run:" + id); store.drop("result:" + id);
  intro();
}
const wipeButton = () => el("button", { className: "link", type: "button", onclick: wipe }, "Clear this test");

// ---------- taking the test ----------

async function take() {
  if (!await ready()) return;
  view.clear();
  const side = el("div", { className: "side" });
  split(side);
  const draw = focus => {
    const i = run.at, q = test.questions[i], n = test.questions.length;
    const nav = el("div", { className: "nav" }, ...test.questions.map((_, j) => {
      const b = el("button", { type: "button", className: [j == i && "now", run.picks[j] != null && "done", run.flags.includes(j) && "flag"].filter(Boolean).join(" "), onclick: () => go(j) }, String(j + 1));
      b.setAttribute("aria-label", `Question ${j + 1}${run.picks[j] != null ? ", answered" : ""}${run.flags.includes(j) ? ", flagged" : ""}`);
      if (j == i) b.setAttribute("aria-current", "true");
      return b;
    }));
    const opts = el("div", { role: "radiogroup" }); opts.setAttribute("aria-label", q.q);
    q.choices.forEach((c, j) => opts.append(el("label", { className: "pick" }, el("input", { type: "radio", name: "a", checked: run.picks[i] == j, onchange: () => { run.picks[i] = j; keep(); nav.children[i].classList.add("done"); } }), el("strong", {}, "ABCD"[j]), el("span", {}, c))));
    const ask = el("p", { className: "ask", tabIndex: -1 }, `${i + 1}. ${q.q}`), flagged = run.flags.includes(i);
    side.replaceChildren(nav, ask, opts, el("div", { className: "row" },
      el("button", { className: "btn", type: "button", disabled: i == 0, onclick: () => go(i - 1) }, "Previous"),
      i < n - 1 ? btn("Next", () => go(i + 1), true) : btn("Finish test", ask4Finish, true),
      el("button", { className: "link", type: "button", onclick: () => { run.flags = flagged ? run.flags.filter(x => x != i) : [...run.flags, i]; keep(); draw(); } }, flagged ? "Remove flag" : "Flag for later")), el("div", { className: "row" }, wipeButton()));
    if (focus) { ask.focus({ preventScroll: true }); side.scrollTop = 0; }
  };
  const go = j => { run.at = j; keep(); draw(true); };
  const ask4Finish = () => { const left = run.picks.filter(p => p == null).length; if (!left || confirm(`You have ${left} unanswered ${left == 1 ? "question" : "questions"}. Finish anyway?`)) finish(); };
  draw();
  clearInterval(tick);
  clock.hidden = !run.ends;      // untimed tests show no clock
  if (!run.ends) return;
  clock.title = "Show or hide the time";
  clock.onclick = () => { hidden = !hidden; beat(); };
  const beat = () => {
    const left = (run.ends - Date.now()) / 1000;
    if (left <= 0) return finish(true);
    clock.textContent = hidden ? "Show time" : time(Math.ceil(left));
    clock.classList.toggle("low", left < 60);
  };
  beat(); if (!run.finished) tick = setInterval(beat, 500);
}
function finish(late) {
  clearInterval(tick);
  run.finished = Date.now(); run.late = !!late; run.took = Math.round((Math.min(run.finished, run.ends || Infinity) - run.began) / 1000);
  keep(); review();
}

// ---------- results ----------

async function review() {
  if (!await ready()) return;
  clearInterval(tick); clock.hidden = true;
  const side = el("div", { className: "side" });
  split(side);
  const draw = () => {
    const top = side.scrollTop, types = {}, groups = { quick: [0, 0], research: [0, 0] };
    let right = 0, of = 0;
    test.questions.forEach((q, i) => {
      if (run.out.includes(i)) return;
      const ok = run.picks[i] == q.answer ? 1 : 0, t = types[TYPES[q.type].name] ||= [0, 0], g = groups[TYPES[q.type].group];
      right += ok; of++; t[0] += ok; t[1]++; g[0] += ok; g[1]++;
    });
    store.set("result:" + id, { right, of, types, took: run.took });
    const line = (a, [r, o]) => el("tr", {}, el("td", {}, a), el("td", {}, `${r} of ${o}`));
    side.replaceChildren(
      el("p", { className: "score" }, `${right} of ${of}`),
      ...(run.ends ? [el("p", {}, `${run.late ? "Time ran out. " : ""}You took ${time(run.took)}, about ${Math.round(run.took / test.questions.length)} seconds a question.`)] : []),
      el("table", {}, el("tbody", {}, line("Quick reading", groups.quick), line("Research reading", groups.research))),
      el("div", { className: "row" }, btn("Retake test", () => { store.drop("run:" + id); intro(); }), el("a", { href: "reader.html?id=" + encodeURIComponent(id) }, "Mark the parts"), wipeButton()),
      ...test.questions.map((q, i) => {
        const mine = run.picks[i], out = run.out.includes(i), s = el("section", {}, el("p", { className: "kind" }, `${TYPES[q.type].name}. ${out ? "Not counted." : mine == null ? "Not answered." : mine == q.answer ? "Correct." : "Incorrect."}`), el("p", { className: "ask" }, `${i + 1}. ${q.q}`));
        q.choices.forEach((c, j) => s.append(el("div", { className: "opt" + (j == q.answer ? " yes" : j == mine ? " no" : "") }, el("strong", {}, "ABCD"[j] + ". "), c + (j == q.answer ? " (correct answer)" : j == mine ? " (your answer)" : ""), el("span", {}, q.why[j]))));
        s.append(el("p", { className: "proof" }, `Proof${q.section ? ` from ${q.section}` : ""}: \u201c${q.quote}\u201d`));
        s.append(el("div", { className: "row" }, btn("Show the proof in the paper", () => view.show(q.quote)),
          el("button", { className: "link", type: "button", onclick: () => { run.out = out ? run.out.filter(x => x != i) : [...run.out, i]; keep(); draw(); } }, out ? "Count this question again" : "This question is wrong, do not count it")));
        return s;
      }));
    if (paper) side.append(credit());
    side.scrollTop = top;
  };
  draw();
}
function credit() {
  const cc = /^https?:/.test(paper.license) ? el("a", { href: paper.license, target: "_blank", rel: "noopener" }, "Creative Commons license") : (paper.license || "").toUpperCase();
  return el("section", {}, el("p", {}, `\u201c${paper.title}\u201d by ${paper.authors.join(", ")}. `, el("a", { href: safe(paper.url), target: "_blank", rel: "noopener" }, "View the original"), ...(cc ? [". Shared under ", cc, "."] : ["."])));
}

// ---------- making a test in the browser ----------

function offer(problem) {
  const key = store.get("gemini-key", ""), input = el("input", { type: "password", autocomplete: "off", placeholder: "Gemini API key", value: key });
  input.setAttribute("aria-label", "Gemini API key");
  card(problem && el("p", { className: "err", role: "alert" }, problem),
    el("h2", {}, "No test for this paper yet"),
    el("p", {}, "The site writes a few new tests each morning. You can also make one now with a free Gemini key, which takes about a minute."),
    input,
    el("p", {}, el("a", { href: "https://aistudio.google.com/app/apikey", target: "_blank", rel: "noopener" }, "Get a key"), ". It stays in this browser and goes only to Google. On the free plan, Google may use the paper text to improve its products, so do not use private files."),
    el("div", { className: "row" }, btn("Make a test", () => { const k = input.value.trim(); if (!k) return offer("Add a Gemini key first."); store.set("gemini-key", k); build(k); }, true), el("a", { href: "reader.html?id=" + encodeURIComponent(id) }, "Mark the parts instead")));
}
async function getPdf() {
  const mine = await db("readonly", s => s.get(id)).catch(() => null);
  if (mine) return mine;
  if (paper?.pdf) { const r = await fetch(paper.pdf).catch(() => null); if (r?.ok) return r.arrayBuffer(); }
  return null;
}
async function build(key) {
  card(el("h2", {}, "Writing your test"), el("p", { role: "status" }, "Reading the paper, writing the questions, then checking each answer. Keep this page open."));
  try {
    const bytes = await getPdf();
    if (!bytes) return needPdf();
    let doc; try { doc = await openDoc(bytes); } catch { throw new Error("This PDF could not be opened."); }
    const spent = new Set();
    test = { id, ...await makeTest(await paragraphs(doc), p => askGemini(key, p, spent)) };
    store.set("test:" + id, test); run = null; view = null; intro();
  } catch (e) { test = null; offer(e instanceof TypeError ? "Gemini could not be reached. Check your connection and try again." : e.message); }
}
function needPdf(problem) {
  card(problem && el("p", { className: "err", role: "alert" }, problem), el("h2", {}, "Add this paper's PDF"),
    el("p", {}, "The site cannot keep a copy of this paper. ", el("a", { href: safe(paper?.pdf_url || paper?.url), target: "_blank", rel: "noopener" }, "Get the PDF from its source"), ", save it, then choose it here."),
    el("div", { className: "row" }, btn("Choose PDF", () => $("file").click(), true)));
}
$("file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const bytes = await f.arrayBuffer();
  if (!new TextDecoder("latin1").decode(bytes.slice(0, 1024)).includes("%PDF")) return needPdf("That file is not a PDF.");
  try { await db("readwrite", s => s.put(bytes, id)); } catch { return needPdf("This browser could not store the PDF. Turn off private browsing and try again."); }
  test ? resume() : build(store.get("gemini-key", ""));
};

boot();
