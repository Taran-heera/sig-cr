"""Clause segmentation (Silver layer).

The lossless rule applies: segmentation may change structure, never meaning. Each item keeps the
exact numbering prefix and body text it was read from, so `render()` reconstructs the source text
and the reconciliation check can prove nothing was dropped or reworded.

A document is {"title": str, "clauses": [item, ...]} where an item is
  {id, kind: preamble|heading|clause, number, prefix, heading, section, text, type}
"""
from __future__ import annotations

import re
from copy import deepcopy

from .text import jaccard, normalize_ws

_NUM_LINE = re.compile(r"^\s*(?P<prefix>(?P<num>\d+(?:\.\d+)*)[.)]?)\s+(?P<rest>\S.*)$")
_ARTICLE = re.compile(r"^\s*(?P<prefix>(?:ARTICLE|Article|SECTION|Section|CLAUSE|Clause)\s+(?P<num>\d+(?:\.\d+)*)[.:]?)\s*(?P<rest>.*)$")

CLAUSE_TYPES: list[tuple[str, tuple[str, ...]]] = [
    ("parties", ("entered into", "by and between", "between")),
    ("definitions", ("definition", "means", "interpretation")),
    ("liability", ("limitation of liability", "aggregate liability", "liable", "liability")),
    ("indemnity", ("indemnif", "hold harmless")),
    ("payment", ("payment", "invoice", "pay ", "fees", "price", "charges")),
    ("sla", ("service level", "availability", "uptime", "service credit")),
    ("confidentiality", ("confidential", "non-disclosure")),
    ("data_protection", ("personal data", "data protection", "processing", "data breach", "sub-processor")),
    ("termination", ("terminat",)),
    ("term_renewal", ("renew", "initial term", "term and", "commences")),
    ("governing_law", ("governing law", "governed by", "jurisdiction")),
    ("warranty", ("warrant",)),
    ("ip", ("intellectual property", "licen")),
    ("insurance", ("insurance",)),
    ("assignment", ("assign",)),
    ("signatures", ("signed for and on behalf", "signature", "execution")),
]

TYPE_LABEL = {
    "parties": "Parties", "definitions": "Definitions", "liability": "Limitation of liability",
    "indemnity": "Indemnity", "payment": "Fees and payment", "sla": "Service levels",
    "confidentiality": "Confidentiality", "data_protection": "Data protection", "termination": "Termination",
    "term_renewal": "Term and renewal", "governing_law": "Governing law", "warranty": "Warranties",
    "ip": "Intellectual property", "insurance": "Insurance", "assignment": "Assignment",
    "signatures": "Signatures", "general": "General", "heading": "Section heading",
}


def classify(heading: str, text: str) -> str:
    """Keyword classifier. The section heading is weighted first; body text breaks ties."""
    h = (heading or "").lower()
    t = (text or "").lower()
    for typ, keys in CLAUSE_TYPES:
        if any(k in h for k in keys):
            return typ
    for typ, keys in CLAUSE_TYPES:
        if typ == "parties":
            continue
        if any(k in t for k in keys):
            return typ
    return "general"


_SMALL = {"and", "of", "or", "the", "to", "in", "for", "on", "a", "an"}


def smart_title(s: str) -> str:
    words = s.lower().split()
    return " ".join(w if (i and w in _SMALL) else w[:1].upper() + w[1:] for i, w in enumerate(words))


def _is_section_heading(num: str, rest: str) -> bool:
    if "." in num:
        return False
    r = rest.strip()
    if len(r) > 70 or r.endswith((".", ";", ":")):
        return False
    letters = [c for c in r if c.isalpha()]
    return bool(letters) and (r.isupper() or r.istitle())


def segment(text: str) -> dict:
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    title = ""
    items: list[dict] = []
    preamble: list[str] = []
    section = ""
    cur: dict | None = None
    seen: dict[str, int] = {}

    def _id(base: str) -> str:
        n = seen.get(base, 0)
        seen[base] = n + 1
        return base if n == 0 else f"{base}-{n + 1}"

    i = 0
    # title: first non-empty line that is not numbered
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i < len(lines) and not (_NUM_LINE.match(lines[i]) or _ARTICLE.match(lines[i])):
        title = lines[i].strip()
        i += 1

    for line in lines[i:]:
        m = _NUM_LINE.match(line) or _ARTICLE.match(line)
        if m:
            num, rest, prefix = m.group("num"), m.group("rest").strip(), m.group("prefix")
            if _is_section_heading(num, rest) or (not rest and _ARTICLE.match(line)):
                section = smart_title(rest) if rest.isupper() else rest
                cur = {"id": _id(f"s{num}"), "kind": "heading", "number": num, "prefix": prefix,
                       "heading": section, "section": section, "text": rest, "type": "heading"}
                items.append(cur)
                continue
            cur = {"id": _id(f"c{num}"), "kind": "clause", "number": num, "prefix": prefix,
                   "heading": section, "section": section, "text": rest, "type": ""}
            items.append(cur)
            continue
        if not line.strip():
            continue
        if cur is None:
            preamble.append(line.strip())
        elif cur["kind"] == "heading":
            # stray text under a heading becomes its own unnumbered clause
            cur = {"id": _id(f"c{cur['number']}.0"), "kind": "clause", "number": "", "prefix": "",
                   "heading": section, "section": section, "text": line.strip(), "type": ""}
            items.append(cur)
        else:
            cur["text"] = (cur["text"] + "\n" + line.strip()).strip()

    if preamble:
        items.insert(0, {"id": "c0", "kind": "preamble", "number": "", "prefix": "", "heading": "Parties",
                         "section": "Parties", "text": "\n".join(preamble), "type": "parties"})
    for it in items:
        if it["kind"] == "clause":
            it["type"] = classify(it["section"], it["text"])
    return {"title": title, "clauses": items}


def render(doc: dict) -> str:
    out = [doc.get("title", "")] if doc.get("title") else []
    for it in doc["clauses"]:
        if it["kind"] == "heading":
            out.append("")
            out.append(f"{it['prefix']} {it['text']}".strip())
        elif it["kind"] == "preamble":
            out.append("")
            out.append(it["text"])
        else:
            out.append(f"{it['prefix']} {it['text']}".strip())
    return "\n".join(out).strip() + "\n"


def clause_map(doc: dict) -> dict[str, dict]:
    return {c["id"]: c for c in doc["clauses"]}


def defined_terms(doc: dict) -> dict[str, str]:
    """Defined term -> id of the clause that defines it."""
    pat1 = re.compile(r"\(\s*(?:the\s+)?[\"“]([A-Z][\w\s\-]{1,40}?)[\"”]\s*\)")
    pat2 = re.compile(r"[\"“]([A-Z][\w\s\-]{1,40}?)[\"”]\s+(?:means|shall mean|has the meaning)")
    out: dict[str, str] = {}
    for c in doc["clauses"]:
        for p in (pat1, pat2):
            for m in p.finditer(c["text"]):
                out.setdefault(m.group(1).strip(), c["id"])
    return out


def align(new: dict, old: dict) -> dict:
    """Give clauses of an incoming draft the stable ids of the matching clauses in the previous
    version (number + heading first, then text similarity), so later diffs compare like with like."""
    new = deepcopy(new)
    old_items = [c for c in old["clauses"]]
    used: set[str] = set()
    mapping: dict[int, str] = {}
    for idx, c in enumerate(new["clauses"]):
        for o in old_items:
            if o["id"] in used or o["kind"] != c["kind"]:
                continue
            if c["kind"] == "preamble" or (c["number"] and c["number"] == o["number"]
                                           and (jaccard(c["heading"], o["heading"]) > 0.3 or jaccard(c["text"], o["text"]) > 0.35)):
                mapping[idx] = o["id"]
                used.add(o["id"])
                break
    for idx, c in enumerate(new["clauses"]):
        if idx in mapping:
            continue
        best, best_s = None, 0.5
        for o in old_items:
            if o["id"] in used or o["kind"] != c["kind"]:
                continue
            s = jaccard(c["text"], o["text"])
            if s > best_s:
                best, best_s = o, s
        if best:
            mapping[idx] = best["id"]
            used.add(best["id"])
    taken = {mapping[i] for i in mapping}
    for idx, c in enumerate(new["clauses"]):
        if idx in mapping:
            c["id"] = mapping[idx]
        else:
            base, n = c["id"], 2
            while c["id"] in taken or c["id"] in {o["id"] for o in old_items}:
                c["id"] = f"{base}-n{n}"
                n += 1
            taken.add(c["id"])
    return new


def text_equal(a: dict | None, b: dict | None) -> bool:
    if a is None or b is None:
        return a is b
    return normalize_ws(a["text"]) == normalize_ws(b["text"]) and a.get("prefix", "") == b.get("prefix", "")
