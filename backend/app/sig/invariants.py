"""Invariant Extractor.

Deterministic parsers find the values that must survive every round:
  money, percent, duration, date (numerical / temporal), party and entity names, clause existence,
  required clause types, defined terms, and relational checks (subtotal + tax = total).

Every invariant carries `norm`, a canonical string used for exact comparison, plus the raw span
so a value can be traced to the words it was read from. LLM extraction can be layered on top, but
tracking never depends on it.
"""
from __future__ import annotations

import re
from datetime import date
from difflib import SequenceMatcher

from .text import NUMBER_WORDS, int_to_words, normalize_ws

MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september",
          "october", "november", "december"]
_MON = "|".join(m.capitalize() for m in MONTHS)
_NUMW = "|".join(sorted(NUMBER_WORDS, key=len, reverse=True))

CURRENCY = {"usd": "USD", "us$": "USD", "$": "USD", "inr": "INR", "rs": "INR", "rs.": "INR", "₹": "INR",
            "eur": "EUR", "€": "EUR", "gbp": "GBP", "£": "GBP"}
MULT = {"million": 1e6, "m": 1e6, "thousand": 1e3, "k": 1e3, "lakh": 1e5, "crore": 1e7}

RE_MONEY = re.compile(
    r"(?P<cur>USD|INR|EUR|GBP|US\$|Rs\.?|\$|₹|€|£)\s?(?P<amt>\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
    r"(?:\s?(?P<mult>million|thousand|lakh|crore)\b)?"
)
RE_PCT_WORDS = re.compile(rf"\b(?:(?:{_NUMW})[\s-]*)+(?:point\s+\w+\s+)?percent\s*\(\s*(?P<n>\d+(?:\.\d+)?)\s*%\s*\)", re.I)
RE_PCT = re.compile(r"(?P<n>\d+(?:\.\d+)?)\s?(?:%|percent\b|per\s+cent\b)", re.I)
RE_DUR_WORDS = re.compile(
    rf"\b(?P<words>(?:(?:{_NUMW})[\s-]+)+)?\(\s*(?P<n>\d+)\s*\)\s+(?P<biz>business\s+|calendar\s+)?"
    rf"(?P<unit>hours?|days?|weeks?|months?|years?)(?P<poss>['’]s?)?",
    re.I,
)
RE_DUR = re.compile(r"\b(?P<n>\d+)\s+(?P<biz>business\s+|calendar\s+)?(?P<unit>hours?|days?|weeks?|months?|years?)\b", re.I)
RE_NET = re.compile(r"\bnet\s+(?P<n>\d+)\b", re.I)
RE_DATE_DMY = re.compile(rf"\b(?P<d>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<m>{_MON})\s*,?\s+(?P<y>\d{{4}})\b")
RE_DATE_MDY = re.compile(rf"\b(?P<m>{_MON})\s+(?P<d>\d{{1,2}})(?:st|nd|rd|th)?,?\s+(?P<y>\d{{4}})\b")
RE_DATE_ISO = re.compile(r"\b(?P<y>\d{4})-(?P<m>\d{2})-(?P<d>\d{2})\b")
RE_COMPANY = re.compile(
    r"\b(?P<name>[A-Z][A-Za-z0-9&'\-]*(?:\s+(?:[A-Z][A-Za-z0-9&'\-]*|&))*\s+"
    r"(?:Private\s+Limited|Pvt\.?\s+Ltd\.?|Ltd\.?|Limited|Inc\.?|LLC|LLP|Corp\.?|Corporation|GmbH|plc|S\.A\.))"
)
RE_ROLE = re.compile(r"\(\s*(?:the\s+)?[\"“](?P<role>[A-Z][\w ]{1,30}?)[\"”]\s*\)")

VALUE_KINDS = ("money", "percent", "duration", "date", "entity")
KIND_LABEL = {
    "money": "Amount", "percent": "Percentage", "duration": "Period", "date": "Date", "entity": "Entity",
    "party": "Party", "clause": "Clause", "required": "Required clause", "term": "Defined term",
    "relation": "Relational check", "text": "Wording",
}
CRITICAL_KINDS = {"money", "party", "required", "relation", "clause"}


def _unit(u: str) -> str:
    u = u.lower().rstrip("s")
    return u


def _span_free(spans: list[tuple[int, int]], s: int, e: int) -> bool:
    return all(e <= a or s >= b for a, b in spans)


def extract_values(text: str) -> list[dict]:
    """All typed values in a piece of text, ordered by position, without overlaps."""
    text = text or ""
    found: list[dict] = []
    spans: list[tuple[int, int]] = []

    def add(kind: str, m: re.Match, norm: str, value, unit: str = "", start: int | None = None, end: int | None = None):
        s = m.start() if start is None else start
        e = m.end() if end is None else end
        if not _span_free(spans, s, e):
            return
        spans.append((s, e))
        found.append({"kind": kind, "raw": text[s:e], "norm": norm, "value": value, "unit": unit, "start": s, "end": e})

    for m in RE_MONEY.finditer(text):
        cur = CURRENCY.get(m.group("cur").lower(), m.group("cur").upper())
        amt = float(m.group("amt").replace(",", ""))
        if m.group("mult"):
            amt *= MULT[m.group("mult").lower()]
        add("money", m, f"{cur} {amt:,.2f}", {"amount": amt, "currency": cur}, cur)
    for m in RE_PCT_WORDS.finditer(text):
        n = float(m.group("n"))
        add("percent", m, f"{n:g}%", n, "%")
    for m in RE_PCT.finditer(text):
        n = float(m.group("n"))
        add("percent", m, f"{n:g}%", n, "%")
    for rx in (RE_DATE_DMY, RE_DATE_MDY, RE_DATE_ISO):
        for m in rx.finditer(text):
            try:
                mo = m.group("m")
                month = int(mo) if mo.isdigit() else MONTHS.index(mo.lower()) + 1
                d = date(int(m.group("y")), month, int(m.group("d")))
            except (ValueError, IndexError):
                continue
            add("date", m, d.isoformat(), d.isoformat())
    for m in RE_DUR_WORDS.finditer(text):
        n, unit = int(m.group("n")), _unit(m.group("unit"))
        biz = "business " if m.group("biz") and m.group("biz").lower().startswith("business") else ""
        s = m.start("words") if m.group("words") else m.start()
        add("duration", m, f"{n} {biz}{unit}", {"n": n, "unit": unit, "business": bool(biz)}, unit, start=s)
    for m in RE_DUR.finditer(text):
        n, unit = int(m.group("n")), _unit(m.group("unit"))
        biz = "business " if m.group("biz") and m.group("biz").lower().startswith("business") else ""
        add("duration", m, f"{n} {biz}{unit}", {"n": n, "unit": unit, "business": bool(biz)}, unit)
    for m in RE_NET.finditer(text):
        n = int(m.group("n"))
        add("duration", m, f"{n} day", {"n": n, "unit": "day", "business": False}, "day")
    for m in RE_COMPANY.finditer(text):
        name = normalize_ws(m.group("name"))
        name = re.sub(r"^(?:And|The|Between|By|For|Of)\s+", "", name)
        add("entity", m, name, name)
    found.sort(key=lambda v: v["start"])
    return found


def parties(preamble: str) -> list[dict]:
    """Party names with their defined role, read from the preamble."""
    out: list[dict] = []
    for m in RE_COMPANY.finditer(preamble or ""):
        name = normalize_ws(m.group("name"))
        tail = preamble[m.end(): m.end() + 160]
        r = RE_ROLE.search(tail)
        nxt = RE_COMPANY.search(tail)
        role = r.group("role").strip() if r and (not nxt or r.start() < nxt.start()) else f"Party {len(out) + 1}"
        if any(p["value"] == name for p in out):
            continue
        out.append({"role": role, "value": name, "raw": m.group("name"), "start": m.start(), "end": m.end()})
    return out


def extract(doc: dict, required_types: list[str] | None = None) -> list[dict]:
    """Full protected-invariant schema for a document."""
    from .segment import defined_terms

    inv: list[dict] = []
    for c in doc["clauses"]:
        if c["kind"] == "heading":
            continue
        cid = c["id"]
        inv.append({"key": f"clause:{cid}", "kind": "clause", "clause_id": cid, "label": f"§{c['number'] or '0'} {c.get('heading') or ''}".strip(),
                    "raw": (c["text"][:80] + ("…" if len(c["text"]) > 80 else "")), "norm": c.get("type", ""), "value": c.get("type", "")})
        if c["kind"] == "preamble":
            for p in parties(c["text"]):
                inv.append({"key": f"party:{p['role']}", "kind": "party", "clause_id": cid, "label": f"Party · {p['role']}",
                            "raw": p["raw"], "norm": p["value"], "value": p["value"], "start": p["start"], "end": p["end"]})
        counters: dict[str, int] = {}
        vals = extract_values(c["text"])
        for v in vals:
            if c["kind"] == "preamble" and v["kind"] == "entity":
                continue
            k = counters.get(v["kind"], 0)
            counters[v["kind"]] = k + 1
            inv.append({"key": f"{v['kind']}:{cid}:{k}", "clause_id": cid, "label": KIND_LABEL[v["kind"]], **v})
        rel = relation(c["text"], vals)
        if rel:
            inv.append({"key": f"relation:{cid}:sum", "kind": "relation", "clause_id": cid, "label": "Subtotal + tax = total",
                        "raw": rel["expr"], "norm": "holds" if rel["holds"] else "broken", "value": rel})
    for t, cid in defined_terms(doc).items():
        inv.append({"key": f"term:{t}", "kind": "term", "clause_id": cid, "label": f"Defined term “{t}”", "raw": t, "norm": cid, "value": cid})
    for typ in required_types or []:
        ids = [c["id"] for c in doc["clauses"] if c.get("type") == typ and c["kind"] == "clause"]
        inv.append({"key": f"required:{typ}", "kind": "required", "clause_id": ids[0] if ids else None,
                    "label": f"Required · {typ.replace('_', ' ')}", "raw": ", ".join(ids) or "missing",
                    "norm": "present" if ids else "missing", "value": ids})
    return inv


def relation(text: str, vals: list[dict] | None = None) -> dict | None:
    """Detect 'A plus tax of B, for a total of C' style arithmetic and whether it still holds."""
    t = (text or "").lower()
    if not ("total" in t and ("plus" in t or "tax" in t)):
        return None
    money = [v for v in (vals if vals is not None else extract_values(text)) if v["kind"] == "money"]
    if len(money) < 3:
        return None
    a, b, c = (m["value"]["amount"] for m in money[:3])
    holds = abs(a + b - c) < 0.005 * max(1.0, c)
    return {"a": a, "b": b, "total": c, "holds": holds,
            "expr": f"{money[0]['norm']} + {money[1]['norm']} = {money[2]['norm']}" + ("" if holds else "  ✕")}


def index(invariants: list[dict]) -> dict[str, dict]:
    return {i["key"]: i for i in invariants}


def by_clause_kind(invariants: list[dict]) -> dict[tuple[str, str], list[dict]]:
    out: dict[tuple[str, str], list[dict]] = {}
    for i in invariants:
        if i["kind"] in VALUE_KINDS:
            out.setdefault((i["clause_id"], i["kind"]), []).append(i)
    return out


def diff_values(old: list[dict], new: list[dict]) -> list[dict]:
    """Sequence-align two ordered value lists of one kind within one clause.
    Returns replace / insert / delete operations; equal values are skipped."""
    a = [v["norm"] for v in old]
    b = [v["norm"] for v in new]
    ops: list[dict] = []
    for op, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        if op == "replace":
            n = max(i2 - i1, j2 - j1)
            for k in range(n):
                o = old[i1 + k] if i1 + k < i2 else None
                w = new[j1 + k] if j1 + k < j2 else None
                ops.append({"op": "replace" if o and w else ("delete" if o else "insert"), "before": o, "after": w})
        elif op == "delete":
            ops.extend({"op": "delete", "before": old[k], "after": None} for k in range(i1, i2))
        elif op == "insert":
            ops.extend({"op": "insert", "before": None, "after": new[k]} for k in range(j1, j2))
    return ops


# ----------------------------------------------------------------- formatting for redlines
def fmt_duration(n: int, unit: str, template_raw: str = "", business: bool | None = None) -> str:
    """Write a period in the same style as the text it replaces: 'forty-five (45) days' or '45 days'.
    The business/calendar qualifier is kept from the template unless stated explicitly."""
    if business is None:
        business = bool(re.search(r"\bbusiness\s", template_raw or "", re.I))
    plural = ("business " if business else "") + unit + ("s" if n != 1 else "")
    poss = ""
    m = re.search(r"(['’]s?)\s*$", template_raw or "")
    if m:
        poss = m.group(1)
    if template_raw and "(" in template_raw:
        return f"{int_to_words(n)} ({n}) {plural}{poss}"
    if template_raw and template_raw.lower().startswith("net"):
        return f"net {n}"
    return f"{n} {plural}{poss}"


def fmt_percent(n: float, template_raw: str = "") -> str:
    s = f"{n:g}"
    if template_raw and "(" in template_raw and float(n).is_integer():
        return f"{int_to_words(int(n))} percent ({s}%)"
    return f"{s}%"


def fmt_money(amount: float, currency: str = "USD") -> str:
    return f"{currency} {amount:,.0f}" if float(amount).is_integer() else f"{currency} {amount:,.2f}"


def replace_value(text: str, v: dict, new_raw: str) -> str:
    return text[: v["start"]] + new_raw + text[v["end"]:]
