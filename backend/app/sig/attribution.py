"""Semantic Change Attribution Engine.

Compares the canonical contract with the staged version over the whole document, lists every
invariant that changed, and decides for each change whether the instruction or playbook authorized it.

Attribution is deterministic first:
  1. a change in a clause no source targets is unintended;
  2. a change that contradicts a settled term is unintended;
  3. a value that matches an authorized value or satisfies a playbook predicate is authorized.
Only what remains (in scope, but not decidable by rule) goes to a classifier. The heuristic
classifier never reaches the auto-commit threshold, and an LLM classifier's low-confidence answers
are never auto-approved either.

The unit of decision is a clause hunk (what a reviewer would read in a compare tool):
  commit - every change authorized with confidence at or above the threshold
  flag   - mixed or uncertain; a human decides
  block  - purely unintended; never reaches the canonical contract (shown as prevented)
"""
from __future__ import annotations

from typing import Callable

from .invariants import CRITICAL_KINDS, KIND_LABEL, VALUE_KINDS, by_clause_kind, diff_values, index
from .scope import predicate_ok
from .segment import clause_map, text_equal

Classifier = Callable[[dict, dict, dict | None], dict]

SEVERITY = {"money": "critical", "party": "critical", "required": "critical", "relation": "critical", "clause": "high",
            "date": "high", "duration": "high", "percent": "high", "entity": "high", "term": "medium", "text": "low"}
SEV_RANK = {"low": 0, "medium": 1, "high": 2, "critical": 3}


def _slim(v: dict | None) -> dict | None:
    if not v:
        return None
    return {"key": v.get("key"), "raw": v.get("raw"), "norm": v.get("norm"), "value": v.get("value")}


def diff(base_doc: dict, base_inv: list[dict], staged_doc: dict, staged_inv: list[dict]) -> list[dict]:
    """Whole-document diff grouped into clause hunks, each listing its invariant-level changes."""
    bmap, smap = clause_map(base_doc), clause_map(staged_doc)
    bkv, skv = by_clause_kind(base_inv), by_clause_kind(staged_inv)
    bidx, sidx = index(base_inv), index(staged_inv)
    hunks: list[dict] = []
    order = [c["id"] for c in base_doc["clauses"]] + [c["id"] for c in staged_doc["clauses"] if c["id"] not in bmap]

    for cid in order:
        b, s = bmap.get(cid), smap.get(cid)
        if b and b["kind"] == "heading" and s and s["kind"] == "heading":
            continue
        if b is not None and s is not None and text_equal(b, s):
            continue
        ref = b or s
        hunk = {"clause_id": cid, "number": ref["number"], "heading": ref.get("heading", ""), "type": ref.get("type", ""),
                "op": "modify" if b and s else ("remove" if b else "insert"),
                "before_text": b["text"] if b else None, "after_text": s["text"] if s else None, "changes": []}
        ch = hunk["changes"]
        if b is None or s is None:
            ch.append({"kind": "clause", "op": hunk["op"] if hunk["op"] != "modify" else "modify",
                       "key": f"clause:{cid}", "before": _slim(bidx.get(f"clause:{cid}")), "after": _slim(sidx.get(f"clause:{cid}"))})
        for kind in VALUE_KINDS:
            for op in diff_values(bkv.get((cid, kind), []), skv.get((cid, kind), [])):
                ch.append({"kind": kind, "op": op["op"], "key": (op["before"] or op["after"])["key"],
                           "before": _slim(op["before"]), "after": _slim(op["after"])})
        # parties live in the preamble, keyed by role
        if (b and b["kind"] == "preamble") or (s and s["kind"] == "preamble"):
            for k in sorted({k for k in bidx if k.startswith("party:")} | {k for k in sidx if k.startswith("party:")}):
                bo, so = bidx.get(k), sidx.get(k)
                if (bo and bo["norm"]) != (so and so["norm"]):
                    ch.append({"kind": "party", "op": "replace" if bo and so else ("delete" if bo else "insert"),
                               "key": k, "before": _slim(bo), "after": _slim(so)})
        rk = f"relation:{cid}:sum"
        if rk in bidx and bidx[rk]["norm"] == "holds" and (rk not in sidx or sidx[rk]["norm"] != "holds") and s is not None:
            ch.append({"kind": "relation", "op": "broken", "key": rk, "before": _slim(bidx[rk]), "after": _slim(sidx.get(rk))})
        if hunk["op"] == "modify":
            ch.append({"kind": "text", "op": "modify", "key": f"text:{cid}", "before": None, "after": None})
        hunks.append(hunk)

    # required clause types that disappeared
    for k, bo in bidx.items():
        if bo["kind"] == "required" and bo["norm"] == "present" and sidx.get(k, {}).get("norm") == "missing":
            target = next((h for h in hunks if h["op"] == "remove" and h["clause_id"] in bo["value"]), None)
            change = {"kind": "required", "op": "delete", "key": k, "before": _slim(bo), "after": _slim(sidx.get(k))}
            if target:
                target["changes"].append(change)
    for h in hunks:
        for i, c in enumerate(h["changes"]):
            c["id"] = f"{h['clause_id']}#{i}"
            c["label"] = KIND_LABEL.get(c["kind"], c["kind"])
            c["severity"] = SEVERITY.get(c["kind"], "medium")
    return hunks


def heuristic_classifier(change: dict, hunk: dict, proposal: dict | None) -> dict:
    """Fallback for ambiguous in-scope changes when no LLM is configured. Deliberately capped below
    any sensible auto-commit threshold: it can rank, but it cannot approve."""
    score = 0.5
    after_raw = (change.get("after") or {}).get("raw") or ""
    rationale = ((proposal or {}).get("rationale") or "").lower()
    if proposal and after_raw and after_raw in (proposal.get("after_text") or ""):
        score += 0.1
    if change["kind"] in rationale or KIND_LABEL.get(change["kind"], "").lower() in rationale:
        score += 0.12
    if change["kind"] == "money" and change.get("before") and change.get("after"):
        a = (change["before"]["value"] or {}).get("amount") or 0
        b = (change["after"]["value"] or {}).get("amount") or 0
        if a and b and (b / a > 1.5 or a / b > 1.5):
            score -= 0.2
    label = "authorized" if score >= 0.5 else "unintended"
    conf = min(0.74, 0.5 + abs(score - 0.5))
    return {"label": label, "confidence": round(conf, 2), "method": "heuristic",
            "reason": f"Heuristic guess: {label} (no LLM configured, routed to a reviewer)"}


def judge(change: dict, hunk: dict, scope: dict, settled: dict[str, dict], proposal: dict | None,
          classifier: Classifier | None) -> dict:
    cid = hunk["clause_id"]
    entry = scope["clauses"].get(cid)
    num = hunk["number"] or "preamble"
    kind = change["kind"]

    def v(label: str, conf: float, reason: str, method: str = "deterministic", source: str | None = None) -> dict:
        return {"label": label, "confidence": conf, "reason": reason, "method": method, "source": source}

    if proposal and proposal.get("authority") == "document":
        return v("unintended", 0.99, "Edit cites the document text as its authority; only the user's instruction and the playbook can authorize a change")
    if kind == "required":
        return v("unintended", 0.99, f"Required clause type “{change['key'].split(':', 1)[1].replace('_', ' ')}” would no longer be present")
    if entry is None and not scope.get("global"):
        return v("unintended", 0.99, f"Outside authorized scope: no instruction or playbook rule targets §{num}")
    entry = entry or {"kinds": [], "values": {}, "predicates": [], "allow_delete": False, "allow_insert": False, "parties": False, "sources": []}
    src = ", ".join(s["ref"] if s["type"] == "playbook" else "user instruction" for s in entry["sources"]) or "global instruction"

    if kind == "text":
        return v("authorized", 0.95, f"Wording change inside the scope of {src}", source=src)
    if kind == "clause":
        if change["op"] == "remove":
            return v("authorized", 0.96, f"Deletion authorized by {src}", source=src) if entry["allow_delete"] else \
                v("unintended", 0.97, "Clause removed, but no source authorizes a deletion")
        if change["op"] == "insert":
            return v("authorized", 0.96, f"Insertion authorized by {src}", source=src) if entry["allow_insert"] else \
                v("unintended", 0.9, "Clause inserted without an authorizing source")
    if kind == "relation":
        return v("unintended", 0.97, f"Arithmetic no longer holds: {(change.get('after') or {}).get('raw') or 'relation removed'}")
    if kind == "party":
        if entry["parties"]:
            return v("authorized", 0.9, f"Party change requested by {src}", source=src)
        return v("unintended", 0.99, "Party name changed; no source authorizes a change of party")

    before, after = change.get("before"), change.get("after")
    if before and before.get("key") in settled:
        st = settled[before["key"]]
        if not after or after["norm"] not in entry["values"].get(kind, []):
            return v("unintended", 0.98, f"Contradicts settled term {before['raw']} (settled in round {st.get('round', '?')})")
    if after and after["norm"] in entry["values"].get(kind, []):
        return v("authorized", 0.98, f"Value {after['raw']} is the value set by {src}", source=src)
    if after:
        preds = [p for p in entry["predicates"] if p.get("kind") == kind]
        for p in preds:
            if predicate_ok(p, after["value"]):
                return v("authorized", 0.93, f"Satisfies {p.get('rule', 'playbook')} ({p.get('text', 'rule bound')})", source=p.get("rule"))
        if preds:
            p = preds[0]
            return v("unintended", 0.95, f"{after['raw']} violates {p.get('rule', 'the playbook')} ({p.get('text', 'rule bound')})")
    res = (classifier or heuristic_classifier)(change, hunk, proposal)
    why = "kind targeted but value not specified" if kind in entry["kinds"] else f"{KIND_LABEL.get(kind, kind).lower()} not targeted by {src}"
    return {"label": res["label"], "confidence": res["confidence"], "method": res["method"], "source": None,
            "reason": f"Ambiguous ({why}). {res['reason']}", "ambiguous": True}


def attribute(base_doc: dict, base_inv: list[dict], staged_doc: dict, staged_inv: list[dict], scope: dict,
              proposals: list[dict], settled: dict[str, dict] | None = None, classifier: Classifier | None = None,
              threshold: float = 0.85, block_out_of_scope: bool = True) -> dict:
    settled = settled or {}
    props = {p["clause_id"]: p for p in proposals}
    hunks = diff(base_doc, base_inv, staged_doc, staged_inv)
    for h in hunks:
        prop = props.get(h["clause_id"])
        h["proposal"] = prop
        for c in h["changes"]:
            c["verdict"] = judge(c, h, scope, settled, prop, classifier)
        labels = [c["verdict"]["label"] for c in h["changes"]]
        substantive_ok = any(c["verdict"]["label"] == "authorized" and c["kind"] != "text" for c in h["changes"])
        low = any(c["verdict"]["confidence"] < threshold for c in h["changes"])
        in_scope = h["clause_id"] in scope["clauses"] or scope.get("global")
        if "unintended" in labels and not low_conf_only(h, threshold):
            if substantive_ok or (prop and in_scope) or not block_out_of_scope:
                h["decision"] = "flag"
            else:
                h["decision"] = "block"
        elif low or any(c["verdict"].get("ambiguous") for c in h["changes"]):
            h["decision"] = "flag"
        else:
            h["decision"] = "commit"
        bad = [c for c in h["changes"] if c["verdict"]["label"] != "authorized" or c["verdict"]["confidence"] < threshold]
        pool = bad or h["changes"]
        h["severity"] = max((c["severity"] for c in pool), key=lambda s: SEV_RANK[s], default="low")
        h["confidence"] = round(min((c["verdict"]["confidence"] for c in h["changes"]), default=1.0), 3)
        h["reason"] = bad[0]["verdict"]["reason"] if bad else h["changes"][0]["verdict"]["reason"] if h["changes"] else ""
        h["authority"] = (prop or {}).get("authority") or ("none" if not in_scope else "scope")

    changes = [c for h in hunks for c in h["changes"]]
    by = lambda key, val: sum(1 for h in hunks if h[key] == val)  # noqa: E731
    metrics = {
        "hunks": len(hunks),
        "changes": len(changes),
        "invariant_changes": sum(1 for c in changes if c["kind"] != "text"),
        "committed": by("decision", "commit"),
        "flagged": by("decision", "flag"),
        "blocked": by("decision", "block"),
        "authorized": sum(1 for c in changes if c["verdict"]["label"] == "authorized"),
        "unintended": sum(1 for c in changes if c["verdict"]["label"] == "unintended"),
        "ambiguous": sum(1 for c in changes if c["verdict"].get("ambiguous")),
        "deterministic": sum(1 for c in changes if c["verdict"]["method"] == "deterministic"),
        "classifier": sum(1 for c in changes if c["verdict"]["method"] != "deterministic"),
        "critical": sum(1 for h in hunks if h["decision"] != "commit" and h["severity"] == "critical"),
        "baseline_workload": len(hunks),
        "sig_workload": by("decision", "flag"),
    }
    metrics["workload_reduction"] = round(1 - metrics["sig_workload"] / metrics["hunks"], 3) if hunks else 0.0
    return {"hunks": hunks, "metrics": metrics, "threshold": threshold}


def low_conf_only(h: dict, threshold: float) -> bool:
    """True when every 'unintended' label came from a low-confidence classifier (treat as ambiguous)."""
    un = [c for c in h["changes"] if c["verdict"]["label"] == "unintended"]
    return bool(un) and all(c["verdict"]["method"] != "deterministic" and c["verdict"]["confidence"] < threshold for c in un)


def apply_hunks(base_doc: dict, staged_doc: dict, clause_ids: set[str]) -> dict:
    """Build a new document from the base, taking the staged version only for the given clauses."""
    from copy import deepcopy

    smap = clause_map(staged_doc)
    out = {"title": base_doc["title"], "clauses": []}
    seen: set[str] = set()
    for c in base_doc["clauses"]:
        if c["id"] in clause_ids:
            seen.add(c["id"])
            if c["id"] in smap:
                out["clauses"].append(deepcopy(smap[c["id"]]))
            continue  # removed in staged
        out["clauses"].append(deepcopy(c))
    # insertions: place after their predecessor in the staged order
    sids = [c["id"] for c in staged_doc["clauses"]]
    for cid in clause_ids - seen:
        if cid not in smap:
            continue
        pos = sids.index(cid)
        prev = next((sids[i] for i in range(pos - 1, -1, -1) if any(x["id"] == sids[i] for x in out["clauses"])), None)
        at = next((i + 1 for i, x in enumerate(out["clauses"]) if x["id"] == prev), len(out["clauses"]))
        out["clauses"].insert(at, deepcopy(smap[cid]))
    return out


def worst(sevs: list[str]) -> str:
    return max(sevs, key=lambda s: SEV_RANK[s], default="low")


__all__ = ["attribute", "apply_hunks", "diff", "heuristic_classifier", "CRITICAL_KINDS"]
