"""Failure-Provenance Log and snapshot chain.

Every decision is appended to a SHA-256 hash chain: hash_n = H(hash_{n-1} || canonical(event_n)).
Contract versions are chained the same way per negotiation, so any silent rewrite of history is
detectable and rollback restores a state whose content hash can be checked exactly.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import DEFAULT_OPS, get_settings
from ..models import AuditEvent, ConfidentialPosition, Negotiation, PlaybookRule, Setting, Version, utcnow
from ..sig.text import canonical_json, sha256_obj, sha256_text

GENESIS = "0" * 64
TENANT = get_settings().tenant


class Clock:
    """Wall clock, overridable so the seed script can replay a negotiation over several weeks."""

    offset: timedelta | None = None
    fixed: datetime | None = None

    @classmethod
    def now(cls) -> datetime:
        if cls.fixed is not None:
            return cls.fixed
        return utcnow()


def _event_body(e: AuditEvent) -> dict:
    return {"tenant": e.tenant, "negotiation_id": e.negotiation_id, "category": e.category, "action": e.action,
            "actor": e.actor, "summary": e.summary, "payload": e.payload, "created_at": e.created_at.isoformat(timespec="microseconds")}


def audit(db: Session, *, category: str, action: str, actor: str, summary: str, payload: dict | None = None,
          negotiation_id: int | None = None) -> AuditEvent:
    last = db.execute(select(AuditEvent).where(AuditEvent.tenant == TENANT).order_by(AuditEvent.id.desc()).limit(1)).scalar_one_or_none()
    prev = last.hash if last else GENESIS
    ts = Clock.now()
    if last and ts <= last.created_at:
        ts = last.created_at + timedelta(microseconds=1)
    e = AuditEvent(tenant=TENANT, negotiation_id=negotiation_id, category=category, action=action, actor=actor,
                   summary=summary, payload=payload or {}, prev_hash=prev, hash="", created_at=ts)
    e.hash = sha256_text(prev + canonical_json(_event_body(e)))
    db.add(e)
    db.flush()
    return e


def verify_chain(events: list[AuditEvent]) -> dict:
    prev = GENESIS
    for i, e in enumerate(events):
        expect = sha256_text(prev + canonical_json(_event_body(e)))
        if e.prev_hash != prev or e.hash != expect:
            return {"valid": False, "checked": i, "broken_at": getattr(e, "id", i), "reason": "prev_hash mismatch" if e.prev_hash != prev else "content altered"}
        prev = e.hash
    return {"valid": True, "checked": len(events), "head": prev}


def verify_all(db: Session) -> dict:
    events = db.execute(select(AuditEvent).where(AuditEvent.tenant == TENANT).order_by(AuditEvent.id)).scalars().all()
    return verify_chain(list(events))


# ------------------------------------------------------------------ snapshots
def snapshot(db: Session, neg: Negotiation, doc: dict, invariants: list[dict], *, kind: str, status: str, author: str,
             parent_id: int | None = None, document_id: int | None = None, run_id: int | None = None, note: str = "") -> Version:
    last = db.execute(select(Version).where(Version.negotiation_id == neg.id).order_by(Version.seq.desc()).limit(1)).scalar_one_or_none()
    seq = (last.seq + 1) if last else 1
    prev = last.chain_hash if last else GENESIS
    content = sha256_obj(doc)
    v = Version(negotiation_id=neg.id, seq=seq, round=neg.round, kind=kind, status=status, author=author, doc=doc,
                invariants=invariants, content_hash=content, prev_chain_hash=prev, chain_hash=sha256_text(prev + content),
                parent_id=parent_id, document_id=document_id, run_id=run_id, note=note, created_at=Clock.now())
    db.add(v)
    db.flush()
    return v


def verify_versions(versions: list[Version]) -> dict:
    prev = GENESIS
    for v in versions:
        if v.content_hash != sha256_obj(v.doc) or v.prev_chain_hash != prev or v.chain_hash != sha256_text(prev + v.content_hash):
            return {"valid": False, "broken_at": v.seq}
        prev = v.chain_hash
    return {"valid": True, "checked": len(versions)}


# ------------------------------------------------------------------ settings / playbook
def ops(db: Session) -> dict:
    row = db.get(Setting, "ops")
    return {**DEFAULT_OPS, **(row.value if row else {})}


def save_ops(db: Session, patch: dict) -> dict:
    cur = ops(db)
    cur.update({k: v for k, v in patch.items() if k in DEFAULT_OPS})
    row = db.get(Setting, "ops")
    if row:
        row.value = cur
        row.updated_at = utcnow()
    else:
        db.add(Setting(key="ops", value=cur))
    return cur


def rules(db: Session) -> list[dict]:
    rows = db.execute(select(PlaybookRule).where(PlaybookRule.tenant == TENANT).order_by(PlaybookRule.id)).scalars().all()
    return [{"id": r.id, "title": r.title, "category": r.category, "handler": r.handler, "params": r.params,
             "preferred_text": r.preferred_text, "comment": r.comment, "internal": r.internal, "severity": r.severity,
             "enabled": r.enabled, "updated_at": r.updated_at.isoformat()} for r in rows]


def positions(db: Session) -> list[dict]:
    rows = db.execute(select(ConfidentialPosition).where(ConfidentialPosition.tenant == TENANT)).scalars().all()
    return [{"id": p.id, "label": p.label, "kind": p.kind, "norm": p.norm, "raw": p.raw, "phrases": p.phrases} for p in rows]


def next_code(db: Session, model, prefix: str, start: int) -> str:
    n = db.execute(select(func.count()).select_from(model)).scalar_one()
    return f"{prefix}-{start + n}"
