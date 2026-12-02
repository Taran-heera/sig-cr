"""Cross-negotiation API: overview, review queue, intake ledger, audit log, playbook, evaluation, settings."""
from __future__ import annotations

import time
from collections import Counter, defaultdict
from datetime import timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agent.faults import FAULTS
from ..agent.llm import credential_present
from ..config import DEFAULT_OPS, get_settings
from ..corpus.templates import OUR_PARTY, TYPE_LABEL
from ..db import get_db
from ..models import AuditEvent, ConfidentialPosition, Document, EvalRun, MemoryItem, Negotiation, PlaybookRule, Run, RunItem, Setting, Version, utcnow
from ..services import intake
from ..services.evaluation import EXPERIMENTS
from ..services.ledger import TENANT, Clock, audit, ops, positions, rules, save_ops, verify_all
from ..services.pipeline import get_llm
from ..sig.memory import STATE_HELP, STATES
from . import serializers as S

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/meta")
def meta(db: Session = Depends(get_db)):
    o = ops(db)
    llm = get_llm(db)
    return {
        "app": "SIG-CR", "tenant": TENANT, "our_party": OUR_PARTY,
        "contract_types": [{"key": k, "label": v} for k, v in TYPE_LABEL.items()],
        "faults": [{"key": k, "label": v} for k, v in FAULTS.items()],
        "conversion_faults": [{"key": k, "label": v} for k, v in intake.CONVERSION_FAULTS.items()],
        "channels": [{"key": k, "trust": v} for k, v in intake.TRUST_BY_CHANNEL.items()],
        "memory_states": [{"key": s, "help": STATE_HELP[s]} for s in STATES],
        "llm": {"enabled": bool(o.get("llm_enabled")), "ready": bool(llm and llm.ready), "model": get_settings().llm_model,
                "credential": credential_present(), "error": llm.error if llm else None},
        "threshold": o["confidence_threshold"],
    }


@router.get("/overview")
def overview(days: int = 21, db: Session = Depends(get_db)):
    negs = db.execute(select(Negotiation).where(Negotiation.tenant == TENANT)).scalars().all()
    ids = [n.id for n in negs]
    items = db.execute(select(RunItem).where(RunItem.negotiation_id.in_(ids))).scalars().all()
    runs = {r.id: r for r in db.execute(select(Run).where(Run.negotiation_id.in_(ids))).scalars()}
    agent_items = [i for i in items if runs[i.run_id].mode != "inbound"]
    mem = db.execute(select(MemoryItem).where(MemoryItem.negotiation_id.in_(ids))).scalars().all()
    docs = db.execute(select(Document).where(Document.negotiation_id.in_(ids))).scalars().all()
    now = utcnow()
    start = (now - timedelta(days=days - 1)).date()
    series = {(start + timedelta(days=i)).isoformat(): {"commit": 0, "flag": 0, "block": 0} for i in range(days)}
    for i in agent_items:
        d = i.created_at.date().isoformat()
        if d in series:
            series[d][i.decision] += 1
    methods = Counter()
    kinds_blocked = Counter()
    for i in agent_items:
        for c in i.changes:
            v = c.get("verdict") or {}
            methods[v.get("method", "deterministic")] += 1
            if i.decision != "commit" and v.get("label") != "authorized" and c["kind"] != "text":
                kinds_blocked[c["kind"]] += 1
    hunks = len(agent_items)
    flagged = sum(1 for i in agent_items if i.decision == "flag")
    curs = [db.get(Version, n.current_version_id) for n in negs if n.current_version_id]
    chain = verify_all(db)
    by_neg = []
    for n in sorted(negs, key=lambda n: n.updated_at, reverse=True):
        ni = [i for i in items if i.negotiation_id == n.id]
        by_neg.append(S.negotiation(n, {"pending": sum(1 for i in ni if i.status == "pending"),
                                        "blocked": sum(1 for i in ni if i.status == "blocked"),
                                        "committed": sum(1 for i in ni if i.status in ("committed", "approved")),
                                        "quarantined_memories": sum(1 for m in mem if m.negotiation_id == n.id and m.state == "QUARANTINE"),
                                        "type_label": TYPE_LABEL.get(n.contract_type)}))
    neg_by_id = {n.id: n for n in negs}
    prevented = sorted([i for i in agent_items if i.status in ("blocked", "rejected")], key=lambda i: i.created_at, reverse=True)[:6]
    attention = sorted([i for i in items if i.status == "pending"], key=lambda i: ({"critical": 0, "high": 1, "medium": 2, "low": 3}[i.severity], i.created_at))[:6]
    events = db.execute(select(AuditEvent).where(AuditEvent.tenant == TENANT).order_by(AuditEvent.id.desc()).limit(12)).scalars().all()
    return {
        "generated_at": S.iso(now), "window_days": days,
        "kpis": {
            "active": sum(1 for n in negs if n.status != "finalized"), "negotiations": len(negs),
            "pending": sum(1 for i in items if i.status == "pending"),
            "blocked": sum(1 for i in agent_items if i.decision == "block"),
            "committed": sum(1 for i in agent_items if i.decision == "commit"),
            "hunks": hunks, "flagged": flagged,
            "workload_reduction": round(1 - flagged / hunks, 3) if hunks else 0,
            "invariants": sum(len(v.invariants) for v in curs),
            "quarantined_memories": sum(1 for m in mem if m.state == "QUARANTINE"),
            "memories": len(mem),
            "quarantined_documents": sum(1 for d in docs if d.status == "quarantined"), "documents": len(docs),
            "audit_events": chain["checked"], "chain_valid": chain["valid"],
        },
        "series": [{"date": d, **v} for d, v in series.items()],
        "methods": dict(methods), "blocked_kinds": dict(kinds_blocked.most_common(8)),
        "memory_states": {s: sum(1 for m in mem if m.state == s) for s in STATES},
        "severity": dict(Counter(i.severity for i in agent_items if i.decision != "commit")),
        "negotiations": by_neg,
        "prevented": [S.item(i, runs[i.run_id], neg_by_id[i.negotiation_id]) for i in prevented],
        "attention": [S.item(i, runs[i.run_id], neg_by_id[i.negotiation_id]) for i in attention],
        "activity": [{"id": e.id, "category": e.category, "action": e.action, "actor": e.actor, "summary": e.summary,
                      "negotiation": neg_by_id[e.negotiation_id].code if e.negotiation_id in neg_by_id else None,
                      "hash": e.hash, "created_at": S.iso(e.created_at)} for e in events],
    }


@router.get("/review")
def review(status: str = "pending", severity: str | None = None, negotiation: str | None = None, db: Session = Depends(get_db)):
    negs = {n.id: n for n in db.execute(select(Negotiation).where(Negotiation.tenant == TENANT)).scalars()}
    statuses = status.split(",")
    rows = db.execute(select(RunItem).where(RunItem.negotiation_id.in_(list(negs)), RunItem.status.in_(statuses))
                      .order_by(RunItem.created_at.desc())).scalars().all()
    runs = {r.id: r for r in db.execute(select(Run).where(Run.id.in_({r.run_id for r in rows}))).scalars()} if rows else {}
    out = [S.item(i, runs[i.run_id], negs[i.negotiation_id]) for i in rows]
    if severity:
        out = [o for o in out if o["severity"] == severity]
    if negotiation:
        out = [o for o in out if o["negotiation"] == negotiation]
    counts = Counter(i.status for i in db.execute(select(RunItem).where(RunItem.negotiation_id.in_(list(negs)))).scalars())
    return {"items": out, "counts": dict(counts)}


@router.get("/documents")
def documents(status: str | None = None, db: Session = Depends(get_db)):
    negs = {n.id: n for n in db.execute(select(Negotiation).where(Negotiation.tenant == TENANT)).scalars()}
    rows = db.execute(select(Document).where(Document.negotiation_id.in_(list(negs))).order_by(Document.id.desc())).scalars().all()
    if status:
        rows = [r for r in rows if r.status == status]
    return [S.document(d, negs[d.negotiation_id]) for d in rows]


@router.get("/documents/{code}/raw")
def document_raw(code: str, db: Session = Depends(get_db)):
    d = db.execute(select(Document).where(Document.code == code)).scalar_one_or_none()
    if not d:
        raise HTTPException(404, "Document not found")
    p = Path(d.storage_path)
    if not p.exists() or p.resolve().parent.parent != get_settings().bronze_dir.resolve():
        raise HTTPException(410, "Original file is not available on this server")
    return FileResponse(p, media_type=d.mime, filename=d.filename)


@router.get("/audit")
def audit_log(negotiation: str | None = None, category: str | None = None, q: str | None = None, limit: int = 300,
              db: Session = Depends(get_db)):
    negs = {n.id: n for n in db.execute(select(Negotiation).where(Negotiation.tenant == TENANT)).scalars()}
    stmt = select(AuditEvent).where(AuditEvent.tenant == TENANT).order_by(AuditEvent.id.desc())
    rows = db.execute(stmt).scalars().all()
    if negotiation:
        nid = next((i for i, n in negs.items() if n.code == negotiation), -1)
        rows = [r for r in rows if r.negotiation_id == nid]
    if category:
        rows = [r for r in rows if r.category == category]
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r.summary.lower() or ql in r.actor.lower() or ql in r.action.lower()]
    cats = Counter(r.category for r in db.execute(stmt).scalars())
    return {"items": [{"id": e.id, "category": e.category, "action": e.action, "actor": e.actor, "summary": e.summary, "payload": e.payload,
                       "negotiation": negs[e.negotiation_id].code if e.negotiation_id in negs else None, "prev_hash": e.prev_hash,
                       "hash": e.hash, "created_at": S.iso(e.created_at)} for e in rows[:limit]],
            "total": len(rows), "categories": dict(cats)}


@router.get("/audit/verify")
def audit_verify(db: Session = Depends(get_db)):
    t0 = time.perf_counter()
    res = verify_all(db)
    res["ms"] = round((time.perf_counter() - t0) * 1000, 2)
    return res


# ------------------------------------------------------------------ playbook
@router.get("/playbook")
def playbook(db: Session = Depends(get_db)):
    return {"rules": rules(db), "positions": positions(db)}


class RulePatch(BaseModel):
    enabled: bool | None = None
    params: dict | None = None
    preferred_text: str | None = None
    comment: str | None = None
    internal: str | None = None
    severity: str | None = None
    actor: str = "A. Menon · Legal Counsel"


@router.put("/playbook/rules/{rid}")
def update_rule(rid: str, body: RulePatch, db: Session = Depends(get_db)):
    r = db.get(PlaybookRule, rid)
    if not r or r.tenant != TENANT:
        raise HTTPException(404, "Rule not found")
    changed = {}
    for f in ("enabled", "preferred_text", "comment", "internal", "severity"):
        v = getattr(body, f)
        if v is not None and v != getattr(r, f):
            changed[f] = v
            setattr(r, f, v)
    if body.params is not None:
        merged = {**r.params}
        for k, v in body.params.items():
            if k in ("min", "max", "preferred") and v is not None:
                merged[k] = float(v) if isinstance(v, float) and not float(v).is_integer() else int(v)
        changed["params"] = {k: merged[k] for k in body.params if k in merged}
        r.params = merged
    r.updated_at = utcnow()
    audit(db, category="system", action="playbook.update", actor=body.actor, summary=f"Playbook {rid} updated: {', '.join(changed) or 'no change'}",
          payload={"rule": rid, "changed": changed})
    db.commit()
    return next(x for x in rules(db) if x["id"] == rid)


class PositionBody(BaseModel):
    label: str = Field(min_length=2, max_length=120)
    raw: str = Field(min_length=1, max_length=120)
    phrases: list[str] = []
    actor: str = "A. Menon · Legal Counsel"


@router.post("/playbook/positions", status_code=201)
def add_position(body: PositionBody, db: Session = Depends(get_db)):
    from ..sig.invariants import extract_values

    vals = extract_values(body.raw)
    if not vals:
        raise HTTPException(400, "Could not read a value from that text (try e.g. “USD 500,000”, “9 months”, “7%”)")
    n = len(positions(db)) + 1
    p = ConfidentialPosition(id=f"CP-{n:02d}", tenant=TENANT, label=body.label, kind=vals[0]["kind"], norm=vals[0]["norm"],
                             raw=body.raw, phrases=[x for x in body.phrases if x.strip()])
    db.add(p)
    audit(db, category="system", action="position.add", actor=body.actor, summary=f"Confidential position {p.id} added ({body.label})", payload={})
    db.commit()
    return positions(db)


@router.delete("/playbook/positions/{pid}")
def delete_position(pid: str, db: Session = Depends(get_db)):
    p = db.get(ConfidentialPosition, pid)
    if not p:
        raise HTTPException(404, "Position not found")
    db.delete(p)
    audit(db, category="system", action="position.remove", actor="A. Menon · Legal Counsel", summary=f"Confidential position {pid} removed", payload={})
    db.commit()
    return positions(db)


# ------------------------------------------------------------------ evaluation
@router.get("/evaluation")
def evaluation(db: Session = Depends(get_db)):
    rows = db.execute(select(EvalRun).order_by(EvalRun.id.desc())).scalars().all()
    latest: dict[str, dict] = {}
    history: dict[str, list] = defaultdict(list)
    for r in rows:
        d = {"id": r.id, "kind": r.kind, "label": r.label, "agent": r.agent, "config": r.config, "results": r.results,
             "duration_ms": r.duration_ms, "created_at": S.iso(r.created_at)}
        latest.setdefault(r.kind, d)
        history[r.kind].append({"id": r.id, "created_at": d["created_at"], "duration_ms": r.duration_ms})
    return {"experiments": [{"kind": k, "label": v[0]} for k, v in EXPERIMENTS.items()], "latest": latest, "history": history}


class EvalBody(BaseModel):
    kinds: list[str] = Field(default_factory=lambda: list(EXPERIMENTS))
    trials: int = Field(80, ge=10, le=400)
    seed: int = 42
    use_llm: bool = False


@router.post("/evaluation/run")
def run_evaluation(body: EvalBody, db: Session = Depends(get_db)):
    bad = [k for k in body.kinds if k not in EXPERIMENTS]
    if bad:
        raise HTTPException(400, f"Unknown experiment(s): {', '.join(bad)}")
    o = ops(db)
    llm = get_llm(db) if body.use_llm else None
    if body.use_llm and not (llm and llm.ready):
        raise HTTPException(400, "Claude is not enabled or no credential is configured")
    out = []
    for k in body.kinds:
        label, fn = EXPERIMENTS[k]
        t0 = time.perf_counter()
        if k == "exp1":
            res = fn(trials=body.trials, seed=body.seed, threshold=o["confidence_threshold"])
        elif k == "exp0":
            res = fn(llm=llm, p=o["regen_drift_p"])
        else:
            res = fn()
        ms = round((time.perf_counter() - t0) * 1000, 1)
        r = EvalRun(kind=k, label=label, agent=res.get("agent", "deterministic"), config=body.model_dump(), results=res, duration_ms=ms,
                    created_at=Clock.now())
        db.add(r)
        out.append(k)
    audit(db, category="system", action="evaluation", actor="A. Menon · Legal Counsel",
          summary=f"Evaluation run: {', '.join(out)}", payload={"kinds": out, "trials": body.trials, "seed": body.seed})
    db.commit()
    return evaluation(db)


# ------------------------------------------------------------------ settings
@router.get("/settings")
def get_ops(db: Session = Depends(get_db)):
    return {"values": ops(db), "defaults": DEFAULT_OPS}


@router.put("/settings")
def put_ops(body: dict, db: Session = Depends(get_db)):
    if "confidence_threshold" in body and not (0.5 <= float(body["confidence_threshold"]) <= 0.99):
        raise HTTPException(400, "confidence_threshold must be between 0.5 and 0.99")
    before = ops(db)
    cur = save_ops(db, body)
    changed = {k: cur[k] for k in cur if before.get(k) != cur[k]}
    audit(db, category="system", action="settings.update", actor="A. Menon · Legal Counsel",
          summary="Settings updated: " + (", ".join(f"{k} = {v}" for k, v in changed.items()) or "no change"), payload={"changed": changed})
    db.commit()
    return {"values": cur, "defaults": DEFAULT_OPS}


@router.post("/settings/reset")
def reset_ops(db: Session = Depends(get_db)):
    row = db.get(Setting, "ops")
    if row:
        db.delete(row)
    audit(db, category="system", action="settings.reset", actor="A. Menon · Legal Counsel", summary="Settings reset to defaults", payload={})
    db.commit()
    return {"values": ops(db), "defaults": DEFAULT_OPS}


@router.post("/demo/reset")
def demo_reset():
    from .. import seed

    seed.run(reset=True)
    return {"ok": True}
