from __future__ import annotations

from ..models import Document, Negotiation, Run, RunItem, Version
from ..sig.segment import TYPE_LABEL


def iso(d):
    return d.isoformat() + "Z" if d else None


def negotiation(n: Negotiation, extra: dict | None = None) -> dict:
    return {"code": n.code, "title": n.title, "contract_type": n.contract_type, "counterparty": n.counterparty, "our_party": n.our_party,
            "status": n.status, "round": n.round, "value_usd": n.value_usd, "owner": n.owner, "required_types": n.required_types,
            "created_at": iso(n.created_at), "updated_at": iso(n.updated_at), **(extra or {})}


def version(v: Version, full: bool = False) -> dict:
    out = {"id": v.id, "seq": v.seq, "round": v.round, "kind": v.kind, "status": v.status, "author": v.author,
           "content_hash": v.content_hash, "prev_chain_hash": v.prev_chain_hash, "chain_hash": v.chain_hash,
           "parent_id": v.parent_id, "run_id": v.run_id, "document_id": v.document_id, "note": v.note, "created_at": iso(v.created_at),
           "clauses": sum(1 for c in v.doc["clauses"] if c["kind"] != "heading"), "invariant_count": len(v.invariants)}
    if full:
        out["doc"] = v.doc
        out["invariants"] = v.invariants
    return out


def item(i: RunItem, run: Run | None = None, neg: Negotiation | None = None) -> dict:
    out = {"id": i.id, "run_id": i.run_id, "clause_id": i.clause_id, "number": i.number, "heading": i.heading, "op": i.op,
           "before_text": i.before_text, "after_text": i.after_text, "proposal": i.proposal, "changes": i.changes, "decision": i.decision,
           "status": i.status, "severity": i.severity, "confidence": i.confidence, "reason": i.reason, "authority": i.authority,
           "decided_by": i.decided_by, "decided_at": iso(i.decided_at), "note": i.note, "created_at": iso(i.created_at)}
    if run:
        out.update({"run_code": run.code, "run_mode": run.mode, "round": run.round})
    if neg:
        out.update({"negotiation": neg.code, "negotiation_title": neg.title, "counterparty": neg.counterparty})
    return out


def run(r: Run, items: list[RunItem] | None = None) -> dict:
    out = {"id": r.id, "code": r.code, "round": r.round, "instruction": r.instruction, "use_playbook": r.use_playbook, "mode": r.mode,
           "faults": r.faults, "agent": r.agent, "base_version_id": r.base_version_id, "staged_version_id": r.staged_version_id,
           "result_version_id": r.result_version_id, "scope": r.scope, "trace": r.trace, "metrics": r.metrics, "truth": r.truth,
           "notes": r.notes, "actor": r.actor, "created_at": iso(r.created_at)}
    if items is not None:
        out["items"] = [item(i) for i in items]
    return out


def document(d: Document, neg: Negotiation | None = None) -> dict:
    out = {"id": d.id, "code": d.code, "round": d.round, "direction": d.direction, "filename": d.filename, "mime": d.mime, "size": d.size,
           "sha256": d.sha256, "sender": d.sender, "channel": d.channel, "source_trust": d.source_trust, "parser": d.parser, "scan": d.scan,
           "reconciliation": d.reconciliation, "status": d.status, "version_id": d.version_id, "received_at": iso(d.received_at)}
    if neg:
        out.update({"negotiation": neg.code, "negotiation_title": neg.title})
    return out


CLAUSE_TYPE_LABEL = TYPE_LABEL
