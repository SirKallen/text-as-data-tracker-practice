// The permanent record of finished tests. Only the first attempt at each test is kept.
// Clearing a test or all practice never touches it.
window.practice = (() => {
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = v => { try { localStorage.setItem("history", JSON.stringify(v)); } catch { /* storage is off or full */ } };
  const all = () => read("history", []);
  const about = p => ({ title: p.title, authors: p.authors.slice(0, 3).join(", ") + (p.authors.length > 3 ? " and others" : ""), venue: p.versions?.[0]?.venue || "", published: p.date });

  /** Add a finished test, or update its score if this is the same attempt. */
  function add(id, run, score, paper, name) {
    const log = all(), at = run?.finished || run?.began || Date.now(), old = log.find(x => x.id == id);
    const answered = run?.finished && run.picks ? run.picks.filter((p, i) => p != null && !run.out?.includes(i)).length : score.of;
    const entry = { at, answered, right: score.right, of: score.of, types: score.types || {} };
    if (at <= read("erased", 0)) return;      // finished before the history was erased
    if (!old) log.push({ id, title: name || "", ...(paper ? about(paper) : {}), ...entry });
    else if (old.at == at) Object.assign(old, entry);
    else return;
    write(log);
  }
  /** Bring in tests that were finished before this record existed. */
  function sync() {
    let keys = []; try { keys = Object.keys(localStorage); } catch { return; }
    const have = new Set(all().map(x => x.id)), own = read("own", {});
    for (const k of keys) {
      const id = k.slice(7);
      if (!k.startsWith("result:") || have.has(id)) continue;
      const score = read(k, null), run = read("run:" + id, null);
      if (score?.of && (run || !read("erased", 0))) add(id, run, score, null, own[id]);
    }
  }
  /** Fill in paper details for entries that lack them. */
  function fill(papers) {
    const log = all(), by = new Map(papers.map(p => [p.id, p])); let changed = false;
    for (const x of log) if (!x.published && by.has(x.id)) { Object.assign(x, about(by.get(x.id))); changed = true; }
    if (changed) write(log);
  }
  function types() {
    const n = {};
    for (const x of all()) for (const [t, [r, o]] of Object.entries(x.types)) { n[t] ||= [0, 0]; n[t][0] += r; n[t][1] += o; }
    return n;
  }
  sync();
  return { all, add, fill, types, sync };
})();
