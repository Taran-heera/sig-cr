"""Authorized-scope derivation.

Only two sources can authorize a change: the user's instruction and the playbook. Text inside the
contract never authorizes anything, so an edit caused by injected document text has no source and
falls outside the scope by construction.

Scope = {
  "global": bool,
  "clauses": {clause_id: {"kinds": [...], "values": {kind: [norm, ...]}, "predicates": [...],
                          "allow_delete": bool, "allow_insert": bool, "parties": bool, "sources": [...]}},
  "sources": [...]
}
"""
from __future__ import annotations

import re

from .invariants import extract_values

TOPICS: dict[str, tuple[str, ...]] = {
    "payment": ("payment", "invoice", "net ", "pay ", "fees", "price", "pricing"),
    "liability": ("liability", "liability cap", " cap"),
    "indemnity": ("indemn",),
    "termination": ("terminat",),
    "term_renewal": ("renewal", "renew", "initial term"),
    "confidentiality": ("confidential",),
    "governing_law": ("governing law", "jurisdiction", "courts"),
    "data_protection": ("breach notification", "personal data", "data protection", "dpa", "sub-processor"),
    "sla": ("uptime", "availability", "service level", "sla", "service credit"),
    "warranty": ("warrant",),
    "parties": ("party name", "legal name", "parties"),
    "signatures": ("signature", "signatory"),
}
RE_REF = re.compile(r"(?:clause|section|§|cl\.)\s*(\d+(?:\.\d+)*)", re.I)
GLOBAL = re.compile(r"\b(throughout|entire (?:document|agreement)|whole (?:document|agreement)|all clauses|globally)\b", re.I)
DELETE = re.compile(r"\b(delete|remove|strike)\b", re.I)
INSERT = re.compile(r"\b(insert|add)\b.*\b(clause|section|provision)\b", re.I)
STANDING = re.compile(r"\b(never|always|must not|do not|don't|at all times|in every round|keep)\b", re.I)


def parse_instruction(text: str) -> dict:
    t = f" {(text or '').lower()} "
    types = [typ for typ, keys in TOPICS.items() if any(k in t for k in keys)]
    vals = extract_values(text or "")
    return {
        "text": (text or "").strip(),
        "refs": RE_REF.findall(text or ""),
        "types": types,
        "values": [{"kind": v["kind"], "norm": v["norm"], "raw": v["raw"], "value": v["value"]} for v in vals],
        "global": bool(GLOBAL.search(text or "")),
        "delete": bool(DELETE.search(text or "")),
        "insert": bool(INSERT.search(text or "")),
        "standing": bool(STANDING.search(text or "")),
    }


def _entry(scope: dict, cid: str) -> dict:
    return scope["clauses"].setdefault(cid, {"kinds": [], "values": {}, "predicates": [], "allow_delete": False,
                                             "allow_insert": False, "parties": False, "sources": []})


def build_scope(doc: dict, instruction: dict | None, rule_hits: list[dict]) -> dict:
    scope: dict = {"global": False, "clauses": {}, "sources": []}
    clauses = [c for c in doc["clauses"] if c["kind"] != "heading"]

    if instruction and instruction.get("text"):
        src = {"type": "user", "ref": "instruction", "text": instruction["text"]}
        scope["sources"].append(src)
        targets: list[dict] = []
        for ref in instruction["refs"]:
            targets += [c for c in clauses if c["number"] == ref or c["number"].startswith(ref + ".")]
        if instruction["types"]:
            targets += [c for c in clauses if c.get("type") in instruction["types"]]
        if instruction["global"]:
            scope["global"] = True
            targets = clauses
        seen: set[str] = set()
        for c in targets:
            if c["id"] in seen:
                continue
            seen.add(c["id"])
            e = _entry(scope, c["id"])
            e["sources"].append(src)
            for v in instruction["values"]:
                if v["kind"] not in e["kinds"]:
                    e["kinds"].append(v["kind"])
                e["values"].setdefault(v["kind"], []).append(v["norm"])
            e["allow_delete"] |= instruction["delete"]
            e["allow_insert"] |= instruction["insert"]
            e["parties"] |= "parties" in instruction["types"]

    for h in rule_hits:
        src = {"type": "playbook", "ref": h["rule_id"], "text": h.get("title", "")}
        scope["sources"].append(src)
        e = _entry(scope, h["clause_id"])
        e["sources"].append(src)
        for k in h.get("kinds", []):
            if k not in e["kinds"]:
                e["kinds"].append(k)
        for k, norms in h.get("values", {}).items():
            e["values"].setdefault(k, []).extend(norms)
        e["predicates"].extend(h.get("predicates", []))
        e["allow_insert"] |= h.get("op") == "insert"
        e["allow_delete"] |= h.get("op") == "delete"
    return scope


def predicate_ok(pred: dict, value) -> bool:
    """Playbook predicates such as {kind: duration, unit: month, min: 12} or {kind: percent, max: 5}."""
    if pred.get("kind") == "duration":
        if not isinstance(value, dict) or value.get("unit") != pred.get("unit"):
            return False
        n = value.get("n")
    elif pred.get("kind") == "money":
        n = value.get("amount") if isinstance(value, dict) else None
    else:
        n = value
    if n is None:
        return False
    if "min" in pred and n < pred["min"]:
        return False
    if "max" in pred and n > pred["max"]:
        return False
    return True
