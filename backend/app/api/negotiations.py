"""Negotiation workspace API: contract, versions, redline runs, review, memory, context, intake, outbound, export."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..agent.faults import FAULTS
from ..corpus.templates import OUR_PARTY, REQUIRED, TYPE_LABEL, make
from ..db import get_db
from ..models import Document, MemoryItem, Negotiation, Outbound, Run, RunItem, Version
from ..services import context_svc, export, intake, memory_store, pipeline
from ..services.ledger import TENANT, Clock, audit, ops, verify_versions
from ..sig import memory as mem_policy
from ..sig.attribution import diff
from ..sig.segment import clause_map
from ..sig.text import word_diff
from . import serializers as S

router = APIRouter(prefix="/api", tags=["negotiations"])
MAX_UPLOAD = 15 * 1024 * 1024


def _neg(db: Session, code: str) -> Negotiation:
    n = db.execute(select(Negotiation).where(Negotiation.code == code, Negotiation.tenant == TENANT)).scalar_one_or_none()
    if not n:
        raise HTTPException(404, f"Negotiation {code} not found")
    return n


def _guard(fn, db: Session):
    try:
        out = fn()
        db.commit()
        return out
    except pipeline.Conflict as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e
    except (pipeline.PipelineError, intake.IntakeError) as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e


def _summary(db: Session, n: Negotiation) -> dict:
    pend = db.execute(select(func.count()).select_from(RunItem).where(RunItem.negotiation_id == n.id, RunItem.status == "pending")).scalar_one()
    blocked = db.execute(select(func.count()).select_from(RunItem).where(RunItem.negotiation_id == n.id, RunItem.status == "blocked")).scalar_one()
    quar = db.execute(select(func.count()).select_from(MemoryItem).where(MemoryItem.negotiation_id == n.id, MemoryItem.state == "QUARANTINE")).scalar_one()
    cur = db.get(Version, n.current_version_id) if n.current_version_id else None
    qdocs = db.execute(select(func.count()).select_from(Document).where(Document.negotiation_id == n.id, Document.status == "quarantined")).scalar_one()
    return {"pending": pend, "blocked": blocked, "quarantined_memories": quar, "quarantined_documents": qdocs,
            "version": cur.seq if cur else None, "invariants": len(cur.invariants) if cur else 0,
            "type_label": TYPE_LABEL.get(n.contract_type, n.contract_type)}


# ------------------------------------------------------------------ list / create
@router.get("/negotiations")
def list_negotiations(status: str | None = None, q: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Negotiation).where(Negotiation.tenant == TENANT).order_by(Negotiation.updated_at.desc())
    rows = db.execute(stmt).scalars().all()
    if status:
        rows = [r for r in rows if r.status == status]
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r.title.lower() or ql in r.counterparty.lower() or ql in r.code.lower()]
    return [S.negotiation(r, _summary(db, r)) for r in rows]


class NewNegotiation(BaseModel):
    contract_type: Literal["msa", "dpa", "nda", "saas", "sow"]
    counterparty: str = Field(min_length=2, max_length=160)
    title: str | None = None
    value_usd: float = 0
    owner: str = "A. Menon · Legal Counsel"
    with_template: bool = False


@router.post("/negotiations", status_code=201)
def create_negotiation(body: NewNegotiation, db: Session = Depends(get_db)):
    count = db.execute(select(func.count()).select_from(Negotiation)).scalar_one()
    code = f"NEG-{1041 + count}"
    n = Negotiation(tenant=TENANT, code=code, title=body.title or f"{TYPE_LABEL[body.contract_type]} · {body.counterparty.split()[0]}",
                    contract_type=body.contract_type, counterparty=body.counterparty, our_party=OUR_PARTY, round=1,
                    value_usd=body.value_usd, owner=body.owner, required_types=REQUIRED[body.contract_type],
                    created_at=Clock.now(), updated_at=Clock.now())
    db.add(n)
    db.flush()
    audit(db, category="system", action="negotiation.create", actor=body.owner, negotiation_id=n.id,
          summary=f"{code} opened: {n.title} with {n.counterparty}", payload={"type": body.contract_type})
    if body.with_template:
        def go():
            text = make(body.contract_type, them=body.counterparty)
            doc, silver = intake.receive(db, n, text.encode(), f"{body.contract_type.upper()}_counterparty_paper.txt",
                                         sender=body.counterparty, channel="portal", actor=body.owner)
            if silver:
                pipeline.first_draft(db, n, doc, silver, body.owner)
        _guard(go, db)
    db.commit()
    return S.negotiation(n, _summary(db, n))


@router.get("/negotiations/{code}")
def get_negotiation(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    cur = db.get(Version, n.current_version_id) if n.current_version_id else None
    orig = db.get(Version, n.original_version_id) if n.original_version_id else None
    sent = db.get(Version, n.last_sent_version_id) if n.last_sent_version_id else None
    versions = db.execute(select(Version).where(Version.negotiation_id == n.id).order_by(Version.seq)).scalars().all()
    return {**S.negotiation(n, _summary(db, n)),
            "current": S.version(cur, full=True) if cur else None,
            "original_seq": orig.seq if orig else None, "last_sent_seq": sent.seq if sent else None,
            "chain": verify_versions(list(versions))}


class Patch(BaseModel):
    status: Literal["drafting", "awaiting", "in_review", "finalized"] | None = None
    actor: str = "A. Menon · Legal Counsel"


@router.patch("/negotiations/{code}")
def patch_negotiation(code: str, body: Patch, db: Session = Depends(get_db)):
    n = _neg(db, code)
    if body.status:
        if body.status == "finalized":
            pend = db.execute(select(func.count()).select_from(RunItem).where(RunItem.negotiation_id == n.id, RunItem.status == "pending")).scalar_one()
            if pend:
                raise HTTPException(409, f"{pend} item(s) still await review")
        n.status = body.status
        audit(db, category="system", action=f"status.{body.status}", actor=body.actor, negotiation_id=n.id,
              summary=f"{n.code} marked {body.status}", payload={})
    n.updated_at = Clock.now()
    db.commit()
    return S.negotiation(n, _summary(db, n))


# ------------------------------------------------------------------ versions
@router.get("/negotiations/{code}/versions")
def versions(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    rows = db.execute(select(Version).where(Version.negotiation_id == n.id).order_by(Version.seq)).scalars().all()
    return {"items": [S.version(v) for v in rows], "chain": verify_versions(list(rows)), "current_id": n.current_version_id}


@router.get("/negotiations/{code}/versions/{seq}")
def version_detail(code: str, seq: int, db: Session = Depends(get_db)):
    n = _neg(db, code)
    v = db.execute(select(Version).where(Version.negotiation_id == n.id, Version.seq == seq)).scalar_one_or_none()
    if not v:
        raise HTTPException(404, "Version not found")
    return S.version(v, full=True)


@router.get("/negotiations/{code}/compare")
def compare(code: str, a: int, b: int, db: Session = Depends(get_db)):
    n = _neg(db, code)
    va = db.execute(select(Version).where(Version.negotiation_id == n.id, Version.seq == a)).scalar_one_or_none()
    vb = db.execute(select(Version).where(Version.negotiation_id == n.id, Version.seq == b)).scalar_one_or_none()
    if not va or not vb:
        raise HTTPException(404, "Version not found")
    hunks = diff(va.doc, va.invariants, vb.doc, vb.invariants)
    for h in hunks:
        h["segments"] = word_diff(h["before_text"] or "", h["after_text"] or "")
    return {"a": S.version(va), "b": S.version(vb), "hunks": hunks}


class RollbackBody(BaseModel):
    seq: int
    reason: str = Field(min_length=3, max_length=400)
    actor: str = "A. Menon · Legal Counsel"


@router.post("/negotiations/{code}/rollback")
def do_rollback(code: str, body: RollbackBody, db: Session = Depends(get_db)):
    n = _neg(db, code)
    v = _guard(lambda: pipeline.rollback(db, n, body.seq, body.actor, body.reason), db)
    return S.version(v)


# ------------------------------------------------------------------ redline runs and review
class RunBody(BaseModel):
    instruction: str = Field("", max_length=2000)
    use_playbook: bool = True
    mode: Literal["targeted", "regenerate"] = "targeted"
    faults: list[str] = []
    actor: str = "A. Menon · Legal Counsel"
    seed: int | None = None


@router.post("/negotiations/{code}/runs", status_code=201)
def create_run(code: str, body: RunBody, db: Session = Depends(get_db)):
    n = _neg(db, code)
    if n.status == "finalized":
        raise HTTPException(409, "Negotiation is finalized")
    bad = [f for f in body.faults if f not in FAULTS]
    if bad:
        raise HTTPException(400, f"Unknown fault(s): {', '.join(bad)}")
    if not body.instruction.strip() and not body.use_playbook:
        raise HTTPException(400, "Give an instruction or enable the playbook")
    r = _guard(lambda: pipeline.run_redline(db, n, instruction=body.instruction.strip(), use_playbook=body.use_playbook, mode=body.mode,
                                             faults=body.faults, actor=body.actor, seed=body.seed), db)
    items = db.execute(select(RunItem).where(RunItem.run_id == r.id).order_by(RunItem.id)).scalars().all()
    return S.run(r, items)


@router.get("/negotiations/{code}/runs")
def list_runs(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    rows = db.execute(select(Run).where(Run.negotiation_id == n.id).order_by(Run.id.desc())).scalars().all()
    out = []
    for r in rows:
        items = db.execute(select(RunItem).where(RunItem.run_id == r.id).order_by(RunItem.id)).scalars().all()
        out.append(S.run(r, items))
    return out


class Decision(BaseModel):
    action: Literal["approve", "reject"]
    note: str = Field("", max_length=600)
    actor: str = "A. Menon · Legal Counsel"


@router.post("/items/{item_id}/decision")
def decide(item_id: int, body: Decision, db: Session = Depends(get_db)):
    it = db.get(RunItem, item_id)
    if not it:
        raise HTTPException(404, "Item not found")
    if it.decision == "block" and body.action == "approve" and len(body.note.strip()) < 5:
        raise HTTPException(400, "Overriding a block needs a written justification")
    it = _guard(lambda: pipeline.decide(db, it, body.action, body.actor, body.note), db)
    return S.item(it, db.get(Run, it.run_id), db.get(Negotiation, it.negotiation_id))


# ------------------------------------------------------------------ documents (intake)
@router.post("/negotiations/{code}/documents", status_code=201)
async def upload(code: str, file: UploadFile = File(...), sender: str = Form(""), channel: str = Form("upload"),
                 actor: str = Form("A. Menon · Legal Counsel"), simulate_ocr: bool = Form(False), fault: str = Form(""),
                 db: Session = Depends(get_db)):
    n = _neg(db, code)
    data = await file.read()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File larger than 15 MB")
    if fault and fault not in intake.CONVERSION_FAULTS:
        raise HTTPException(400, "Unknown conversion fault")
    if channel not in intake.TRUST_BY_CHANNEL:
        raise HTTPException(400, "Unknown channel")

    def go():
        doc, silver = intake.receive(db, n, data, file.filename or "upload.txt", sender=sender or n.counterparty, channel=channel,
                                     actor=actor, simulate_ocr=simulate_ocr, fault=fault or None)
        result: dict = {"document": S.document(doc), "outcome": doc.status}
        if silver is None:
            if doc.parser.get("parser") == "email" and n.current_version_id:
                text, _, _ = intake.parse(data, file.filename or "")
                result["claims"] = pipeline.correspondence(db, n, doc, text, actor)
                result["outcome"] = "correspondence"
            return result
        if not n.current_version_id:
            v = pipeline.first_draft(db, n, doc, silver, actor)
            result.update({"outcome": "baseline", "version": v.seq})
        else:
            r = pipeline.inbound_draft(db, n, doc, silver, actor)
            items = db.execute(select(RunItem).where(RunItem.run_id == r.id)).scalars().all()
            result.update({"outcome": "inbound", "run": S.run(r, items)})
        result["document"] = S.document(doc)
        return result

    return _guard(go, db)


@router.get("/negotiations/{code}/documents")
def neg_documents(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    rows = db.execute(select(Document).where(Document.negotiation_id == n.id).order_by(Document.id.desc())).scalars().all()
    return [S.document(d) for d in rows]


# ------------------------------------------------------------------ memory
@router.get("/negotiations/{code}/memory")
def memory(code: str, q: str | None = None, db: Session = Depends(get_db)):
    n = _neg(db, code)
    rows = memory_store.items(db, n)
    out = {"items": [memory_store.view(r) for r in rows], "states": mem_policy.STATES, "help": mem_policy.STATE_HELP}
    if q:
        view = [{"id": r.id, "subject": r.subject, "value": r.value, "detail": r.detail, "state": r.state,
                 "source_trust": r.source_trust, "round": r.round} for r in rows]
        out["retrieval"] = mem_policy.retrieve(q, view, n.round, k=8)
        from ..sig.text import cosine

        sim = sorted(view, key=lambda r: -cosine(q, f"{r['subject']} {r['value']} {r['detail']}"))[:8]
        out["similarity_only"] = [{"id": r["id"], "relevance": round(cosine(q, f"{r['subject']} {r['value']} {r['detail']}"), 3)} for r in sim]
    return out


class Resolve(BaseModel):
    state: Literal["RETAIN", "VERIFY", "DOWNGRADE", "QUARANTINE", "FORGET"] | None = None
    reason: str = Field("", max_length=400)
    actor: str = "A. Menon · Legal Counsel"


@router.post("/memory/{mid}/resolve")
def resolve(mid: int, body: Resolve, db: Session = Depends(get_db)):
    m = db.get(MemoryItem, mid)
    if not m:
        raise HTTPException(404, "Memory not found")
    n = db.get(Negotiation, m.negotiation_id)
    m.resolved_state = body.state
    m.resolved_reason = body.reason or ("Cleared by reviewer" if body.state is None else f"Set to {body.state} by reviewer")
    if body.state == "RETAIN":
        m.verified = True
    audit(db, category="memory", action="resolve", actor=body.actor, negotiation_id=n.id,
          summary=f"Memory “{m.subject}” → {body.state or 'policy'}: {m.resolved_reason}", payload={"memory": mid, "state": body.state})
    memory_store.recompute(db, n, actor=body.actor)
    db.commit()
    return memory_store.view(m)


# ------------------------------------------------------------------ context
@router.get("/negotiations/{code}/context")
def context(code: str, budget: int | None = Query(None, ge=100, le=20000), policy: str = "sig_pinned", db: Session = Depends(get_db)):
    n = _neg(db, code)
    return context_svc.build(db, n, budget or int(ops(db)["context_budget"]), policy)


# ------------------------------------------------------------------ outbound
@router.get("/negotiations/{code}/outbound")
def outbound_draft(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    hist = db.execute(select(Outbound).where(Outbound.negotiation_id == n.id).order_by(Outbound.id.desc())).scalars().all()
    draft = pipeline.outbound_package(db, n) if n.current_version_id else ""
    return {"draft": draft, "history": [{"id": o.id, "round": o.round, "status": o.status, "body": o.body, "findings": o.findings,
                                         "actor": o.actor, "created_at": S.iso(o.created_at)} for o in hist]}


class OutboundBody(BaseModel):
    body: str = Field(min_length=1, max_length=20000)
    send: bool = False
    actor: str = "A. Menon · Legal Counsel"


@router.post("/negotiations/{code}/outbound")
def outbound(code: str, body: OutboundBody, db: Session = Depends(get_db)):
    n = _neg(db, code)
    pend = db.execute(select(func.count()).select_from(RunItem).where(RunItem.negotiation_id == n.id, RunItem.status == "pending")).scalar_one()
    if body.send and pend:
        raise HTTPException(409, f"{pend} item(s) still await review; resolve them before release")
    o = _guard(lambda: pipeline.outbound(db, n, body.body, body.send, body.actor), db)
    return {"id": o.id, "status": o.status, "findings": o.findings, "created_at": S.iso(o.created_at)}


# ------------------------------------------------------------------ exports
@router.get("/negotiations/{code}/export/docx")
def export_docx(code: str, base: int | None = None, db: Session = Depends(get_db)):
    n = _neg(db, code)
    head = pipeline.current(db, n) if n.current_version_id else None
    if not head:
        raise HTTPException(400, "No verified contract yet")
    bv = db.execute(select(Version).where(Version.negotiation_id == n.id, Version.seq == base)).scalar_one_or_none() if base else None
    bv = bv or db.get(Version, n.last_sent_version_id or n.original_version_id)
    data = export.tracked_docx(n, bv, head)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{n.code}_v{head.seq}_tracked.docx"'})


@router.get("/negotiations/{code}/export/text")
def export_text(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    return Response(pipeline.gold_text(db, n), media_type="text/plain; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{n.code}_verified.txt"'})


@router.get("/negotiations/{code}/export/audit")
def export_audit(code: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    if not n.current_version_id:
        raise HTTPException(400, "No verified contract yet")
    data = export.audit_package(db, n)
    audit(db, category="system", action="export", actor="A. Menon · Legal Counsel", negotiation_id=n.id,
          summary=f"Audit package exported for {n.code}", payload={"bytes": len(data)})
    db.commit()
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{n.code}_audit_package.zip"'})


@router.get("/negotiations/{code}/clauses/{clause_id}/history")
def clause_history(code: str, clause_id: str, db: Session = Depends(get_db)):
    n = _neg(db, code)
    rows = db.execute(select(Version).where(Version.negotiation_id == n.id, Version.status == "verified").order_by(Version.seq)).scalars().all()
    out, prev = [], None
    for v in rows:
        c = clause_map(v.doc).get(clause_id)
        text = c["text"] if c else None
        if text != prev:
            out.append({"seq": v.seq, "round": v.round, "kind": v.kind, "author": v.author, "text": text, "created_at": S.iso(v.created_at),
                        "segments": word_diff(prev or "", text or "") if prev is not None else None})
        prev = text
    return out

