"""Reconciliation Checker (Bronze -> Silver).

Structure may change, meaning may not. The converted document is compared with the original using the
same extractors; any mismatch quarantines the record. Nothing is repaired automatically, and the
baseline always comes from the original (Bronze), never from the converted version.
"""
from __future__ import annotations

import re
from collections import Counter

from .invariants import extract_values
from .segment import defined_terms, render
from .text import squash

RE_NUMBERED = re.compile(r"^\s*(?:\d+(?:\.\d+)*[.)]?|(?:ARTICLE|Article|SECTION|Section|CLAUSE|Clause)\s+\d+)\s+\S", re.M)


def _values(text: str) -> Counter:
    return Counter((v["kind"], v["norm"]) for v in extract_values(text))


def reconcile(bronze_text: str, silver: dict, ocr_tokens: list[dict] | None = None, ocr_threshold: float = 0.9) -> dict:
    checks: list[dict] = []

    rebuilt = render(silver)
    a, b = squash(bronze_text), squash(rebuilt)
    ok = a == b
    detail = "Joined clauses equal the original text (whitespace ignored)"
    if not ok:
        i = next((k for k in range(min(len(a), len(b))) if a[k] != b[k]), min(len(a), len(b)))
        detail = f"First difference at character {i}: original “…{a[max(0, i - 24):i + 24]}…” vs converted “…{b[max(0, i - 24):i + 24]}…”"
    checks.append({"id": "reconstruction", "label": "Text reconstruction", "passed": ok, "detail": detail})

    vb = _values(bronze_text)
    vs = Counter()
    for c in silver["clauses"]:
        vs += _values(c["text"])
    missing = list((vb - vs).elements())
    extra = list((vs - vb).elements())
    ok = not missing and not extra
    detail = f"{sum(vb.values())} protected values match exactly" if ok else \
        "; ".join([f"missing {k} {n}" for k, n in missing[:4]] + [f"unexpected {k} {n}" for k, n in extra[:4]])
    checks.append({"id": "invariants", "label": "Invariant comparison", "passed": ok, "detail": detail,
                   "missing": [list(m) for m in missing], "extra": [list(e) for e in extra]})

    n_b = len(RE_NUMBERED.findall(bronze_text))
    n_s = sum(1 for c in silver["clauses"] if c["kind"] in ("clause", "heading") and c["number"])
    kinds = ("money", "date", "duration", "percent")
    cb = {k: sum(v for (kk, _), v in vb.items() if kk == k) for k in kinds}
    cs = {k: sum(v for (kk, _), v in vs.items() if kk == k) for k in kinds}
    tb = len(set(re.findall(r"[\"“]([A-Z][\w\s\-]{1,40}?)[\"”]\s*(?:\)|means|shall mean)", bronze_text)))
    ts = len(defined_terms(silver))
    ok = n_b == n_s and cb == cs and tb <= ts
    checks.append({"id": "counts", "label": "Count checks", "passed": ok,
                   "detail": f"clauses {n_b}/{n_s} · amounts {cb['money']}/{cs['money']} · dates {cb['date']}/{cs['date']} · "
                             f"periods {cb['duration']}/{cs['duration']} · defined terms {tb}/{ts}"})

    if ocr_tokens:
        low = [t for t in ocr_tokens if t.get("numeric") and t.get("conf", 1) < ocr_threshold]
        checks.append({"id": "ocr", "label": "OCR confidence gate", "passed": not low,
                       "detail": f"{len(low)} numeric tokens below {ocr_threshold:.0%} confidence" + (": " + ", ".join(t["text"] for t in low[:6]) if low else ""),
                       "low": low[:20]})
    else:
        checks.append({"id": "ocr", "label": "OCR confidence gate", "passed": True, "na": True,
                       "detail": "Not applicable: text read from the file's text layer"})
    passed = all(c["passed"] for c in checks)
    return {"passed": passed, "quarantine": not passed, "checks": checks}
