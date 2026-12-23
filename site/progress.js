const $ = id => document.getElementById(id);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const many = (n, w) => `${n} ${w}${n == 1 ? "" : "s"}`;
const pct = (r, o) => o ? Math.round(100 * r / o) + "%" : "None yet";
const stamp = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;      // local day
const today = new Date();
let month = new Date(today.getFullYear(), today.getMonth(), 1), chosen = "", days = new Map();

function draw() {
  const log = practice.all().sort((a, b) => a.at - b.at), sum = k => log.reduce((n, x) => n + x[k], 0);
  days = new Map();
  for (const x of log) { const k = stamp(new Date(x.at)); days.set(k, [...(days.get(k) || []), x]); }
  $("totals").replaceChildren(...[["Tests completed", log.length], ["Questions answered", sum("answered")], ["Correct", pct(sum("right"), sum("of"))]]
    .map(([a, b]) => el("div", {}, el("dt", {}, a), el("dd", {}, String(b)))));
  if (!days.has(chosen)) chosen = log.length ? stamp(new Date(log.at(-1).at)) : "";
  calendar(log); day(log); types();
  $("erase").hidden = !log.length;
}

function calendar(log) {
  const y = month.getFullYear(), m = month.getMonth(), n = new Date(y, m + 1, 0).getDate(), lead = month.getDay();
  $("month").textContent = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const first = log.length ? new Date(log[0].at) : today;
  $("prev").disabled = month <= new Date(first.getFullYear(), first.getMonth(), 1);
  $("next").disabled = y == today.getFullYear() && m == today.getMonth();
  const week = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2023, 0, 1 + i));      // a Sunday
  const rows = [el("tr", {}, ...week.map(d => { const h = el("th", { scope: "col" }, d.toLocaleDateString(undefined, { weekday: "short" })); return h; }))];
  for (let c = -lead; c < n; c += 7) rows.push(el("tr", {}, ...[0, 1, 2, 3, 4, 5, 6].map(i => {
    const d = c + i + 1; if (d < 1 || d > n) return el("td");
    const date = new Date(y, m, d), k = stamp(date), done = days.get(k), now = k == stamp(today) ? " today" : "";
    if (!done) return el("td", {}, el("span", { className: now.trim() }, String(d)));
    const b = el("button", { type: "button", className: "d" + Math.min(3, done.length) + now, onclick: () => { chosen = k; draw(); $("cal").querySelector("[aria-pressed=true]")?.focus(); } }, String(d), el("b", {}, String(done.length), el("span", {}, done.length == 1 ? " test" : " tests")));
    b.setAttribute("aria-pressed", k == chosen);
    b.setAttribute("aria-label", date.toLocaleDateString(undefined, { month: "long", day: "numeric" }) + ", " + many(done.length, "test"));
    return el("td", {}, b);
  })));
  $("cal").replaceChildren(...rows);
}

function day(log) {
  if (!log.length) return $("day").replaceChildren(el("h2", {}, "No finished tests yet"), el("p", {}, "Finish a reading test and it will show up here with its score. ", el("a", { href: "index.html" }, "Find a test")));
  const done = days.get(chosen);
  const sum = k => done.reduce((n, x) => n + x[k], 0);
  $("day").replaceChildren(el("h2", {}, new Date(done[0].at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })),
    el("p", {}, `${many(done.length, "test")}, ${many(sum("answered"), "question")} answered, ${pct(sum("right"), sum("of"))} correct`),
    ...done.map(x => el("article", {},
      el("h3", {}, el("a", { href: "test.html?id=" + encodeURIComponent(x.id) }, x.title || "Untitled paper")),
      x.published ? el("p", {}, [x.authors, x.venue, "Published " + new Date(x.published + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })].filter(Boolean).join(". ") + ".") : "",
      el("p", { className: "score" }, `${x.right} of ${x.of} correct (${pct(x.right, x.of)})`),
      el("p", {}, `Finished at ${new Date(x.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}. ${many(x.answered, "question")} answered.`))));
}

function types() {
  const t = Object.entries(practice.types()).filter(([, [, o]]) => o).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]);
  document.querySelector(".types").hidden = !t.length;
  $("types").replaceChildren(el("p", {}, "Weakest first."), el("table", {}, el("thead", {}, el("tr", {}, ...["Type", "Right", "Correct"].map(h => el("th", { scope: "col" }, h)))),
    el("tbody", {}, ...t.map(([n, [r, o]]) => el("tr", {}, el("td", {}, n), el("td", {}, `${r} of ${o}`), el("td", {}, pct(r, o)))))));
}

$("prev").onclick = () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); draw(); };
$("next").onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); draw(); };

// ---------- backup ----------
const mine = /^(history|saved|own|theme|(run|result|work|test):[\w-]+)$/;      // never the Gemini key
$("save").onclick = () => {
  const data = {}; for (const k of Object.keys(localStorage)) if (mine.test(k)) data[k] = localStorage.getItem(k);
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: "text-as-data-tracker", saved: new Date().toISOString(), data })], { type: "application/json" }));
  const d = new Date(), name = `reading-progress-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.json`;
  el("a", { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  $("said").textContent = "Backup saved to your downloads as " + name + ".";
};
$("load").onclick = () => $("file").click();
$("file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const b = JSON.parse(await f.text());
    if (b.app != "text-as-data-tracker" || typeof b.data != "object") throw 0;
    const keys = Object.keys(b.data).filter(k => mine.test(k) && typeof b.data[k] == "string"); keys.forEach(k => JSON.parse(k == "theme" ? "0" : b.data[k]));
    if (!confirm("Restore this backup? Your histories will be combined. For any test in both places, the answers and notes in the backup replace the ones here.")) return;
    // For a test in both histories, the earlier finish is the first attempt.
    const both = new Map(); for (const x of [...practice.all(), ...JSON.parse(b.data.history || "[]")]) if (x?.id && x.at && x.of && x.types && !(both.get(x.id)?.at <= x.at)) both.set(x.id, x);
    const union = k => JSON.parse(localStorage.getItem(k) || "null");
    const saved = [...new Set([...(union("saved") || []), ...JSON.parse(b.data.saved || "[]")])], own = { ...union("own"), ...JSON.parse(b.data.own || "{}") };
    for (const k of keys) if (k.includes(":")) localStorage.setItem(k, b.data[k]);
    localStorage.setItem("history", JSON.stringify([...both.values()])); localStorage.setItem("saved", JSON.stringify(saved)); localStorage.setItem("own", JSON.stringify(own));
    $("said").textContent = "Backup restored."; draw();
  } catch { $("said").textContent = "That file could not be restored. Choose a backup file saved from this page."; }
};
$("erase").onclick = () => {
  if (!confirm("Erase your whole progress history? The totals, calendar and question type results will be gone. This cannot be undone.")) return;
  // Finished tests still open in this browser would be added back, so mark them as already seen.
  localStorage.setItem("history", "[]"); localStorage.setItem("erased", String(Date.now())); $("said").textContent = "Progress erased."; draw();
};

draw();
fetch("data/papers.json", { cache: "no-cache" }).then(r => r.json()).then(d => { practice.fill(d.papers); draw(); }).catch(() => {});
addEventListener("pageshow", e => { if (e.persisted) { practice.sync(); draw(); } });
