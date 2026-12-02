"""Predictive Memory Integrity Engine: retention policy.

Each negotiation memory has provenance, source trust, verification and contradiction status, and
one of five retention states. Retrieval combines relevance with that status, so a stale or
contradicted fact is never reused just because it resembles the current clause.
"""
from __future__ import annotations

from .text import cosine

STATES = ["RETAIN", "VERIFY", "DOWNGRADE", "QUARANTINE", "FORGET"]
STATE_WEIGHT = {"RETAIN": 1.0, "VERIFY": 0.65, "DOWNGRADE": 0.35, "QUARANTINE": 0.0, "FORGET": 0.0}
TRUST_WEIGHT = {"internal": 1.0, "signature_verified": 1.0, "authenticated_channel": 0.85, "unverified": 0.5}
ACTIVE_KINDS = {"settled_term", "proposal", "counter", "claim", "instruction", "rejection"}

STATE_HELP = {
    "RETAIN": "Verified, consistent with the current state and likely needed again",
    "VERIFY": "Relevant but unconfirmed; re-check before reuse",
    "DOWNGRADE": "Possibly superseded; kept at lower priority",
    "QUARANTINE": "Contradicted by another memory or by the current contract; not used until resolved",
    "FORGET": "Confirmed obsolete and not needed for audit",
}


def assign(item: dict, items: list[dict], contract: dict[str, str], current_round: int) -> tuple[str, str, list[int]]:
    """Return (state, reason, ids of contradicting memories) for one memory."""
    if item.get("resolved_state"):
        return item["resolved_state"], item.get("resolved_reason") or "Resolved by reviewer", []
    kind = item["kind"]
    if kind == "withdrawn":
        if item.get("superseded_by") and not item.get("dependencies") and current_round - item["round"] >= 1:
            return "FORGET", "Withdrawn draft language, superseded, with no remaining dependencies", []
        return "DOWNGRADE", "Withdrawn position", []

    contra: list[int] = []
    if kind in ("settled_term", "claim", "counter", "proposal") and item.get("key") and not item.get("superseded_by"):
        for o in items:
            if o is item or o.get("id") == item.get("id") or o.get("superseded_by") or o.get("key") != item.get("key"):
                continue
            if o["kind"] not in ACTIVE_KINDS or o.get("resolved_state") in ("FORGET", "DOWNGRADE"):
                continue
            if o.get("value") == item.get("value") or "settled_term" not in (o["kind"], kind):
                continue
            # a low-trust source can be quarantined by a settled term, but cannot knock one out
            if kind == "settled_term" and o.get("source_trust") == "unverified":
                continue
            contra.append(o["id"])
    if contra:
        return "QUARANTINE", "Conflicts with another memory for the same term", contra

    cur = contract.get(item.get("key") or "")
    if kind == "settled_term" and item.get("key") and cur is not None and cur != item.get("value"):
        return "QUARANTINE", f"Current contract reads {cur}, not the settled {item.get('value')}", []
    if kind == "settled_term" and item.get("key") and cur is None and item.get("key", "").split(":")[0] in ("money", "duration", "percent", "date"):
        return "QUARANTINE", "Settled value no longer present in the contract", []
    if kind == "claim" and item.get("source_trust") == "unverified" and cur is not None and cur != item.get("value"):
        return "QUARANTINE", f"Unverified claim ({item.get('value')}) conflicts with the contract ({cur})", []
    if item.get("superseded_by"):
        return "DOWNGRADE", "Superseded by a later position", []
    if item.get("source_trust") == "unverified" or not item.get("verified"):
        return "VERIFY", "Unconfirmed: source unverified or value not yet in the agreed text", []
    return "RETAIN", "Verified and consistent with the current contract", []


def retrieve(query: str, items: list[dict], current_round: int, k: int = 8) -> list[dict]:
    out = []
    for it in items:
        rel = cosine(query, f"{it.get('subject', '')} {it.get('value', '')} {it.get('detail', '')}")
        sw = STATE_WEIGHT.get(it["state"], 0)
        tw = TRUST_WEIGHT.get(it.get("source_trust", "internal"), 0.5)
        rec = 1.0 / (1 + 0.25 * max(0, current_round - it.get("round", current_round)))
        score = rel * sw * tw * (0.7 + 0.3 * rec)
        out.append({"id": it["id"], "score": round(score, 4), "relevance": round(rel, 3), "state_weight": sw,
                    "trust_weight": tw, "recency": round(rec, 3), "blocked": sw == 0 and rel > 0})
    out.sort(key=lambda r: (-r["score"], -r["relevance"]))
    return out[:k]
