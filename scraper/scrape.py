#!/usr/bin/env python3
"""Collect new text-as-data papers from arXiv, SocArXiv, PsyArXiv and OpenAlex.

Uses only the Python standard library. Search terms and scoring live in config.json.
Run it from anywhere:  python scraper/scrape.py
"""
import csv, hashlib, html, json, os, re, sys, time
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "site" / "data"
PDFS = ROOT / "site" / "pdfs"
CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
EMAIL = os.environ.get("CONTACT_EMAIL") or CONFIG.get("contact_email", "")
AGENT = "text-as-data-tracker/1.0" + (f" (mailto:{EMAIL})" if EMAIL else "")
TODAY = datetime.now(timezone.utc).date()
ARXIV_CATS = ["cs.CL", "cs.CY", "cs.SI", "cs.HC", "cs.DL", "physics.soc-ph",
              "stat.AP", "stat.ME", "econ.GN"]


# ---------- helpers ----------

def get(url, params, headers=None, tries=4):
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": AGENT, **(headers or {})})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == tries - 1:
                raise
            wait = e.headers.get("Retry-After") or ""
            wait = int(wait) if wait.isdigit() else 5 * 2 ** attempt
            if wait > 120:      # a used-up daily quota, not a brief slowdown
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == tries - 1:
                raise
            wait = 5 * 2 ** attempt
        time.sleep(wait)


def clean(s):
    s = re.sub(r"<[^>]+>", " ", html.unescape(s or ""))
    s = re.sub(r"\s+", " ", html.unescape(s)).strip()
    return re.sub(r"^abstract[\s:.]+", "", s, flags=re.I)


def norm_doi(doi):
    doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (doi or "").lower())
    return re.sub(r"_v\d+$", "", doi)


def paper(title, abstract, authors, day, url, doi, source, venue, kind, pdf_url="", license=""):
    return dict(title=clean(title), abstract=clean(abstract),
                authors=[clean(a) for a in authors if a], date=day, url=url,
                doi=norm_doi(doi), kind=kind, pdf_url=pdf_url or "", license=license or "",
                versions=[dict(source=source, venue=clean(venue), url=url)])


# ---------- sources ----------

def from_arxiv(since):
    ns = {"a": "http://www.w3.org/2005/Atom", "x": "http://arxiv.org/schemas/atom"}
    cats = " OR ".join("cat:" + c for c in ARXIV_CATS)
    window = f"submittedDate:[{since:%Y%m%d}0000 TO {TODAY:%Y%m%d}2359]"
    terms = CONFIG["search_phrases"]
    for i in range(0, len(terms), 6):
        phrases = " OR ".join(f'{f}:"{t}"' for t in terms[i:i + 6] for f in ("ti", "abs"))
        for start in range(0, 1000, 200):
            root = ET.fromstring(get("https://export.arxiv.org/api/query", {
                "search_query": f"({cats}) AND ({phrases}) AND {window}",
                "sortBy": "submittedDate", "sortOrder": "descending",
                "start": start, "max_results": 200}))
            entries = root.findall("a:entry", ns)
            for e in entries:
                link = e.findtext("a:id", "", ns)
                if "/abs/" not in link:
                    raise RuntimeError("arXiv error: " + clean(e.findtext("a:summary", "", ns)))
                aid = re.sub(r"v\d+$", "", link.split("/abs/")[1])
                yield paper(e.findtext("a:title", "", ns), e.findtext("a:summary", "", ns),
                            [a.findtext("a:name", "", ns) for a in e.findall("a:author", ns)],
                            e.findtext("a:published", "", ns)[:10], f"https://arxiv.org/abs/{aid}",
                            f"10.48550/arxiv.{aid}", "arXiv", "arXiv", "preprint",
                            f"https://export.arxiv.org/pdf/{aid}")
            time.sleep(3)       # arXiv asks for 3 seconds between calls
            if len(entries) < 200:
                break


def from_crossref(prefix, name, since):
    cursor = "*"
    for _ in range(40):
        params = {"filter": f"prefix:{prefix},from-posted-date:{since}", "rows": 200, "cursor": cursor}
        if EMAIL:
            params["mailto"] = EMAIL
        msg = json.loads(get("https://api.crossref.org/works", params))["message"]
        for w in msg["items"]:
            parts = ((w.get("posted") or w.get("created") or {}).get("date-parts") or [[None]])[0]
            if not parts[0] or not w.get("title"):
                continue
            day = "-".join(f"{n:02d}" for n in (parts + [1, 1])[:3])
            yield paper(w["title"][0], w.get("abstract"),
                        [" ".join(filter(None, [a.get("given"), a.get("family")])) or a.get("name")
                         for a in w.get("author", [])],
                        day, "https://doi.org/" + w["DOI"], w["DOI"], name, name, "preprint",
                        f"https://osf.io/{w['DOI'].split('/')[-1]}/download",
                        next((l["URL"] for l in w.get("license", []) if "creativecommons" in l.get("URL", "")), ""))
        cursor = msg.get("next-cursor")
        if len(msg["items"]) < 200 or not cursor:
            break
        time.sleep(1)


def from_openalex(since):
    key = os.environ.get("OPENALEX_API_KEY", "").strip()
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    since = min(since, TODAY - timedelta(days=45))      # journals get indexed late
    for term in CONFIG["search_phrases"]:
        for page in range(1, 4):
            res = json.loads(get("https://api.openalex.org/works", {
                "filter": f'title_and_abstract.search:"{term}",from_publication_date:{since},'
                          f"to_publication_date:{TODAY},type:article|preprint",
                "sort": "publication_date:desc", "per_page": 100, "page": page,
                "select": "doi,id,title,publication_date,type,authorships,primary_location,"
                          "best_oa_location,abstract_inverted_index"}, headers))["results"]
            for w in res:
                loc = w.get("primary_location") or {}
                oa = w.get("best_oa_location") or {}
                words = sorted((p, word) for word, ps in (w.get("abstract_inverted_index") or {}).items()
                               for p in ps)
                yield paper(w.get("title"), " ".join(t for _, t in words),
                            [(a.get("author") or {}).get("display_name") for a in w.get("authorships", [])],
                            w["publication_date"], w.get("doi") or loc.get("landing_page_url") or w["id"],
                            w.get("doi"), "OpenAlex", (loc.get("source") or {}).get("display_name") or "",
                            "preprint" if w.get("type") == "preprint" else "published",
                            oa.get("pdf_url"), oa.get("license"))
            if len(res) < 100:
                break
            time.sleep(0.2)


# ---------- relevance ----------

def pattern(terms):
    """Turn config terms into one regex. * matches word endings; ALL CAPS stays case sensitive."""
    out = []
    for t in terms:
        p = re.escape(t).replace(r"\*", r"\w*")
        p = re.sub(r"(\\ |\\-)", r"[\\s-]+", p)
        out.append(p if t.isupper() else f"(?i:{p})")
    return re.compile(r"\b(?:" + "|".join(out) + r")(?!\w)")


CORE, TEXT, EXCLUDE = (pattern(CONFIG[k]) for k in ("core", "text_signals", "exclude"))
METHODS = {k: pattern(v) for k, v in CONFIG["methods"].items()}
FIELDS = {k: pattern(v) for k, v in CONFIG["fields"].items()}


def score(p):
    """Add score, methods, fields and highlight terms. Return True if the paper belongs."""
    title, body = p["title"], p["title"] + "\n" + p["abstract"]
    hits = {}
    for name, rx in METHODS.items():
        found = sorted(set(rx.findall(body)))
        if found:
            hits[name] = found
    fields = [n for n, rx in FIELDS.items() if rx.search(body)]
    core = CORE.search(body)
    total = (4 if core else 0) + 2 * len(hits) + 1.5 * min(len(fields), 3)
    total += bool(TEXT.search(p["abstract"]))
    total += any(rx.search(title) for rx in METHODS.values()) + bool(CORE.search(title))
    total -= 4 * bool(EXCLUDE.search(body))
    p.update(score=total, methods=list(hits), fields=fields, hits=hits)
    return total >= CONFIG["min_score"] and bool(core or (hits and fields))


# ---------- PDFs ----------

def is_open(license):
    """Only Creative Commons and public domain papers may be copied to the site."""
    return bool(re.search(r"creativecommons\.org|^cc-?(by|0)|^public-domain", license or "", re.I))


def arxiv_license(url):
    aid = url.split("/pdf/")[1]
    root = ET.fromstring(get("https://oaipmh.arxiv.org/oai", {
        "verb": "GetRecord", "identifier": f"oai:arXiv.org:{aid}", "metadataPrefix": "arXiv"}))
    return next((e.text or "" for e in root.iter() if e.tag.endswith("}license")), "none given")


def download(url, limit):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/pdf"})
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read(limit + 1)
    if len(body) > limit:
        raise ValueError("PDF is too large")
    if b"%PDF" not in body[:1024]:
        raise ValueError("not a PDF")
    return body


def save_pdfs(papers):
    """Keep on-site copies of the newest openly licensed papers. p["pdf"] marks the ones available."""
    PDFS.mkdir(parents=True, exist_ok=True)
    keep, new, lookups, failed = set(), 0, 0, 0
    started = time.monotonic()
    for p in papers:
        p["pdf"] = ""
        if len(keep) >= CONFIG["pdf_keep"]:
            continue
        file = PDFS / (p["id"] + ".pdf")
        url = p.get("pdf_url") or ""
        busy = new >= CONFIG["pdf_new_per_run"] or time.monotonic() - started > 900
        try:
            if "arxiv.org/pdf/" in url and not p.get("license") and lookups < 80 and not busy:
                lookups += 1
                time.sleep(3)
                p["license"] = arxiv_license(url)
            if not url.startswith("https://") or not is_open(p.get("license")):
                continue
            if not file.exists():
                if busy or p.get("pdf_tries", 0) >= 3:
                    continue
                p["pdf_tries"] = p.get("pdf_tries", 0) + 1
                time.sleep(3)
                file.write_bytes(download(url, CONFIG["pdf_max_mb"] * 1_000_000))
                p["pdf_tries"] = 0
                new += 1
            p["pdf"] = f"pdfs/{file.name}"
            keep.add(file.name)
        except Exception as e:      # a missing PDF is never a reason to stop the update
            failed += 1
            print(f"PDF skipped for {p['title'][:60]!r}: {type(e).__name__}: {e}"[:200])
    for f in PDFS.glob("*.pdf"):
        if f.name not in keep:
            f.unlink()
    print(f"PDFs: {len(keep)} ready, {new} new, {failed} failed")


# ---------- merge and save ----------

def title_key(p):
    return re.sub(r"\W+", "", p["title"].lower())


def merge(papers, new):
    """Fold a paper into the list, joining a preprint with its published version."""
    by_doi, by_title = papers["doi"], papers["title"]
    tk = title_key(new)
    old = by_doi.get(new["doi"]) if new["doi"] else None
    if old is None and len(tk) > 25:
        old = by_title.get(tk)
        if old and old["authors"] and new["authors"]:
            last = lambda p: {a.split()[-1].lower() for a in p["authors"] if a.split()}
            if not last(old) & last(new):
                old = None
    if old is None:
        new.setdefault("id", hashlib.sha1((new["doi"] or new["url"]).encode()).hexdigest()[:16])
        papers["all"].append(new)
        old = new
        added = True
    else:
        added = False
        known = {(v["venue"].lower(), norm_doi(v["url"])) for v in old["versions"]}
        old["versions"] += [v for v in new["versions"]
                            if (v["venue"].lower(), norm_doi(v["url"])) not in known]
        if new["kind"] == "published" and old["kind"] == "preprint":
            old.update(kind="published", url=new["url"], doi=new["doi"] or old["doi"])
        if new.get("pdf_url") and not is_open(old.get("license")) and (
                is_open(new.get("license")) or not old.get("pdf_url")):
            old.update(pdf_url=new["pdf_url"], license=new["license"], pdf_tries=0)
        if len(new["abstract"]) > len(old["abstract"]):
            old["abstract"] = new["abstract"]
        score(old)
    if new["doi"]:
        by_doi[new["doi"]] = old
    by_title.setdefault(tk, old)
    return added


def write_feed(papers):
    esc = lambda s: html.escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", s))
    items = "".join(
        f"<item><title>{esc(p['title'])}</title><link>{esc(p['url'])}</link>"
        f"<guid isPermaLink=\"false\">{esc(p['doi'] or p['url'])}</guid>"
        f"<pubDate>{datetime.fromisoformat(p['first_seen']).strftime('%a, %d %b %Y 00:00:00 GMT')}</pubDate>"
        f"<description>{esc(', '.join(p['authors'][:6]) + '. ' + p['abstract'][:600])}</description></item>"
        for p in sorted(papers, key=lambda p: (p["first_seen"], p["date"]), reverse=True)[:60])
    t = esc(CONFIG["site_title"])
    (DATA / "feed.xml").write_text(
        f'<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>{t}</title>'
        f"<link>https://arxiv.org</link><description>New text as data papers</description>"
        f"{items}</channel></rss>", encoding="utf-8")


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    path = DATA / "papers.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    status = saved.get("sources", {})
    papers = {"all": [], "doi": {}, "title": {}}
    for p in saved.get("papers", []):
        if score(p):            # re-check, so edits to config.json apply to old papers too
            merge(papers, p)

    def since(name):
        last = status.get(name, {}).get("last_ok")
        if not last:
            return TODAY - timedelta(days=CONFIG["first_run_days"])
        return date.fromisoformat(last) - timedelta(days=10)

    sources = {
        "arXiv": from_arxiv,
        "SocArXiv": lambda s: from_crossref("10.31235", "SocArXiv", s),
        "PsyArXiv": lambda s: from_crossref("10.31234", "PsyArXiv", s),
        "OpenAlex": from_openalex,
    }
    working = 0
    for name, fetch in sources.items():
        seen = added = 0
        info = status.setdefault(name, {})
        try:
            for p in fetch(since(name)):
                seen += 1
                if p["title"] and score(p):
                    p["first_seen"] = TODAY.isoformat()
                    added += merge(papers, p)
            info.update(last_ok=TODAY.isoformat(), error="")
            working += 1
        except Exception as e:      # one source being down must not stop the others
            info["error"] = f"{type(e).__name__}: {e}"[:200]
            print(f"::warning::{name} failed: {info['error']}")
        print(f"{name}: checked {seen}, added {added}")
    if not working:
        sys.exit("Every source failed, so the saved papers were left unchanged.")

    rows = sorted(papers["all"], key=lambda p: (p["date"], p["score"]), reverse=True)
    save_pdfs(rows)
    out = dict(title=CONFIG["site_title"], updated=datetime.now(timezone.utc).isoformat(timespec="seconds"),
               methods=list(METHODS), fields=list(FIELDS), sources=status, pdf_keep=CONFIG["pdf_keep"], papers=rows)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, indent=0), encoding="utf-8")
    tmp.replace(path)
    write_feed(rows)
    with open(DATA / "papers.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["title", "authors", "date", "kind", "venues", "methods", "fields", "score", "doi", "url", "abstract"])
        for p in rows:
            row = [p["title"], "; ".join(p["authors"]), p["date"], p["kind"],
                   "; ".join(v["venue"] for v in p["versions"]), "; ".join(p["methods"]),
                   "; ".join(p["fields"]), p["score"], p["doi"], p["url"], p["abstract"]]
            w.writerow(["'" + c if isinstance(c, str) and c[:1] in "=+-@" else c for c in row])
    print(f"Saved {len(rows)} papers.")


if __name__ == "__main__":
    main()
