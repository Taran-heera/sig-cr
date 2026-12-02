"""Working-context management for a negotiation (Context Integrity Engine, Layer 1)."""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import MemoryItem, Negotiation, RunItem, Segment, Version
from ..sig import context as engine
from ..sig.text import est_tokens
from .ledger import Clock

PINNED_KINDS = ("money", "percent", "duration", "date", "party")


def add_segment(db: Session, neg: Negotiation, kind: str, author: str, text: str, rnd: int | None = None) -> Segment:
    seq = (db.execute(select(func.max(Segment.seq)).where(Segment.negotiation_id == neg.id)).scalar() or 0) + 1
    s = Segment(negotiation_id=neg.id, seq=seq, round=rnd or neg.round, kind=kind, author=author, text=text,
                tokens=est_tokens(text), created_at=Clock.now())
    db.add(s)
    db.flush()
    return s


def build(db: Session, neg: Negotiation, budget: int, policy: str = "sig_pinned") -> dict:
    cur = db.get(Version, neg.current_version_id) if neg.current_version_id else None
    mem = list(db.execute(select(MemoryItem).where(MemoryItem.negotiation_id == neg.id)).scalars())
    settled = [{"subject": m.subject, "value": m.detail.split(" unchanged")[0].split("Proposed ")[-1].split(" (was")[0] if m.detail else m.value,
                "round": m.round} for m in mem if m.state == "RETAIN" and m.kind == "settled_term"]
    instr = [{"value": m.value} for m in mem if m.kind == "instruction" and m.state in ("RETAIN", "VERIFY")]
    protected = []
    if cur:
        nums = {c["id"]: c["number"] or "0" for c in cur.doc["clauses"]}
        for i in cur.invariants:
            if i["kind"] in PINNED_KINDS:
                protected.append({"label": i["label"], "number": nums.get(i["clause_id"], "?"), "raw": i["raw"]})
    pinned = engine.pinned_block(settled, instr, protected)
    segs = [{"id": s.id, "seq": s.seq, "round": s.round, "kind": s.kind, "author": s.author, "text": s.text, "tokens": s.tokens,
             "created_at": s.created_at.isoformat()}
            for s in db.execute(select(Segment).where(Segment.negotiation_id == neg.id).order_by(Segment.seq)).scalars()]
    open_refs = [r for (r,) in db.execute(select(RunItem.number).where(RunItem.negotiation_id == neg.id, RunItem.status == "pending"))]
    scored = engine.score_segments(segs, pinned["facts"], open_refs, neg.round)
    policies = {p: engine.compact(scored, pinned, budget, p) for p in ("recency", "utility", "sig", "sig_pinned")}
    chosen = policies.get(policy, policies["sig_pinned"])
    for s in scored:
        s["decision"] = chosen["decisions"].get(s["id"], "keep")
    history_tokens = sum(s["tokens"] for s in scored)
    return {
        "budget": budget, "policy": policy, "pinned": pinned, "segments": scored, "history_tokens": history_tokens,
        "policies": {k: {kk: vv for kk, vv in v.items() if kk != "decisions"} for k, v in policies.items()},
        "weights": {"future_utility": engine.W_FU, "criticality": engine.W_SC, "invariant_dependency": engine.W_ID},
    }
