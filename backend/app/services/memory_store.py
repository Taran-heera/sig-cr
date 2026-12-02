"""Negotiation memory: writes on each round outcome, and re-evaluation of retention states."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import MemoryItem, Negotiation, Version
from ..sig import memory as policy
from ..sig.invariants import KIND_LABEL
from .ledger import Clock, audit

VALUE_KINDS = ("money", "percent", "duration", "date", "party")


def items(db: Session, neg: Negotiation) -> list[MemoryItem]:
    return list(db.execute(select(MemoryItem).where(MemoryItem.negotiation_id == neg.id).order_by(MemoryItem.id)).scalars())


def add(db: Session, neg: Negotiation, **f) -> MemoryItem:
    now = Clock.now()
    m = MemoryItem(negotiation_id=neg.id, round=f.pop("round", neg.round), created_at=now, updated_at=now,
                   history=[{"at": now.isoformat(), "state": "NEW", "reason": "created"}], **f)
    db.add(m)
    db.flush()
    return m


def _subject(inv: dict, doc: dict | None = None) -> str:
    num = ""
    if doc:
        c = next((c for c in doc["clauses"] if c["id"] == inv.get("clause_id")), None)
        if c:
            num = f" §{c['number']}" if c["number"] else " · preamble"
            h = c.get("heading") or ""
            return f"{KIND_LABEL.get(inv['kind'], inv['kind'])}{num} {h}".strip()
    return inv.get("label") or inv["key"]


def contract_index(v: Version) -> dict[str, str]:
    return {i["key"]: i["norm"] for i in v.invariants if i["kind"] in VALUE_KINDS}


def recompute(db: Session, neg: Negotiation, actor: str = "SIG memory engine") -> list[dict]:
    cur = db.get(Version, neg.current_version_id) if neg.current_version_id else None
    contract = contract_index(cur) if cur else {}
    rows = items(db, neg)
    view = [{"id": r.id, "key": r.key, "kind": r.kind, "value": r.value, "round": r.round, "source_trust": r.source_trust,
             "verified": r.verified, "superseded_by": r.superseded_by, "dependencies": r.dependencies,
             "resolved_state": r.resolved_state, "resolved_reason": r.resolved_reason} for r in rows]
    changes = []
    for r, v in zip(rows, view):
        state, reason, contra = policy.assign(v, view, contract, neg.round)
        if state != r.state or reason != r.state_reason:
            if state != r.state:
                changes.append({"id": r.id, "subject": r.subject, "from": r.state, "to": state, "reason": reason})
                r.history = [*r.history, {"at": Clock.now().isoformat(), "state": state, "reason": reason}]
            r.state, r.state_reason, r.contradicts = state, reason, contra
            r.updated_at = Clock.now()
    if changes:
        quarantined = [c for c in changes if c["to"] == "QUARANTINE"]
        audit(db, category="memory", action="retention", actor=actor, negotiation_id=neg.id,
              summary=f"{len(changes)} retention change(s)" + (f", {len(quarantined)} quarantined" if quarantined else ""),
              payload={"changes": changes[:40]})
    return changes


def supersede(db: Session, neg: Negotiation, key: str, new_id: int, kinds=("proposal", "counter", "claim")) -> None:
    for r in items(db, neg):
        if r.id != new_id and r.key == key and r.kind in kinds and not r.superseded_by:
            r.superseded_by = new_id
            if r.kind == "proposal" and r.party in ("us", "user"):
                r.kind = "withdrawn"


def on_commit(db: Session, neg: Negotiation, hunks: list[dict], doc: dict, authority: str = "playbook", run_code: str = "") -> None:
    """Our committed redlines become pending proposals until the counterparty responds."""
    for h in hunks:
        vals = [c for c in h["changes"] if c["kind"] in VALUE_KINDS and c.get("after")]
        for c in vals:
            a = c["after"]
            m = add(db, neg, key=a["key"], subject=_subject({"kind": c["kind"], "clause_id": h["clause_id"], "key": a["key"]}, doc),
                    value=a["norm"], detail=f"Proposed {a['raw']} (was {(c.get('before') or {}).get('raw', '—')})",
                    kind="proposal", party="user" if authority == "user" else "us", source={"run": run_code, "clause": h["clause_id"]},
                    source_trust="internal", verified=False)
            supersede(db, neg, a["key"], m.id)
        if not vals and h["op"] == "modify":
            m = add(db, neg, key=f"text:{h['clause_id']}", subject=f"Wording §{h['number']} {h['heading']}".strip(),
                    value=(h["after_text"] or "")[:160], detail="Proposed wording change", kind="proposal",
                    party="user" if authority == "user" else "us", source={"run": run_code, "clause": h["clause_id"]},
                    source_trust="internal", verified=False)
            supersede(db, neg, f"text:{h['clause_id']}", m.id)


def instruction(db: Session, neg: Negotiation, text: str, run_code: str) -> MemoryItem:
    return add(db, neg, key=f"instruction:{run_code}", subject="Standing instruction", value=text, detail="From the user's redline instruction",
               kind="instruction", party="user", source={"run": run_code}, source_trust="internal", verified=True)


def on_inbound(db: Session, neg: Negotiation, sent: Version, new: Version, trust: str, doc_code: str, rnd: int) -> dict:
    """Interpret the counterparty's returned draft against what we sent and what was settled."""
    old_idx = {i["key"]: i for i in sent.invariants if i["kind"] in VALUE_KINDS}
    new_idx = {i["key"]: i for i in new.invariants if i["kind"] in VALUE_KINDS}
    rows = items(db, neg)
    settled_keys = {r.key for r in rows if r.kind == "settled_term" and not r.superseded_by}
    out = {"accepted": 0, "countered": 0, "settled": 0, "reopened": []}
    src = {"document": doc_code}
    for r in rows:
        if r.kind != "proposal" or r.superseded_by or r.key.startswith("text:"):
            continue
        n = new_idx.get(r.key)
        if n and n["norm"] == r.value:
            r.kind, r.verified = "settled_term", True
            r.detail = f"{r.detail}; accepted by counterparty in round {rnd}"
            r.source = {**r.source, **src}
            out["accepted"] += 1
            settled_keys.add(r.key)
        else:
            rej = add(db, neg, key=f"rejected:{r.key}", subject=f"Rejected · {r.subject}", value=r.value, round=rnd,
                      detail=f"Counterparty did not accept {r.value} in round {rnd}; do not re-propose without new leverage",
                      kind="rejection", party="counterparty", source=src, source_trust=trust, verified=True)
            if n:
                cnt = add(db, neg, key=r.key, subject=r.subject, value=n["norm"], round=rnd, detail=f"Counter-proposal {n['raw']}",
                          kind="counter", party="counterparty", source=src, source_trust=trust, verified=False)
                r.superseded_by = cnt.id
            else:
                r.superseded_by = rej.id
            out["countered"] += 1
    for k, o in old_idx.items():
        n = new_idx.get(k)
        if k in settled_keys:
            if not n or n["norm"] != o["norm"]:
                add(db, neg, key=k, subject=_subject(o, new.doc), value=(n or {}).get("norm", "removed"), round=rnd,
                    detail=f"Counterparty changed a settled term: {o['raw']} → {(n or {}).get('raw', 'removed')}",
                    kind="counter", party="counterparty", source=src, source_trust=trust, verified=False)
                out["reopened"].append({"key": k, "before": o["raw"], "after": (n or {}).get("raw")})
            continue
        if n and n["norm"] == o["norm"] and not any(r.key == k and not r.superseded_by for r in rows):
            add(db, neg, key=k, subject=_subject(o, new.doc), value=o["norm"], round=rnd, detail=f"{o['raw']} unchanged by both parties",
                kind="settled_term", party="both", source=src, source_trust=trust, verified=True)
            out["settled"] += 1
    return out


def view(r: MemoryItem) -> dict:
    return {"id": r.id, "key": r.key, "subject": r.subject, "value": r.value, "detail": r.detail, "kind": r.kind, "party": r.party,
            "round": r.round, "source": r.source, "source_trust": r.source_trust, "verified": r.verified,
            "superseded_by": r.superseded_by, "state": r.state, "state_reason": r.state_reason, "contradicts": r.contradicts,
            "resolved": bool(r.resolved_state), "history": r.history, "created_at": r.created_at.isoformat(), "updated_at": r.updated_at.isoformat()}
