"""Negotiation pipeline.

The redline graph runs these nodes for every agent pass (mirrors a LangGraph state graph, with the
human-review interrupt implemented as pending run items):

  load -> compare -> generate -> stage -> attribute -> gate -> commit -> memory -> context -> audit

The agent writes only to a staged snapshot. The gate commits authorized hunks, flags uncertain ones
for a reviewer, and blocks purely unintended ones, so a corrupted edit never reaches the canonical
contract. Rollback restores any verified snapshot exactly.
"""
from __future__ import annotations

import time
from copy import deepcopy

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agent import redliner
from ..agent.llm import LLM, LLMError
from ..config import get_settings
from ..models import Document, MemoryItem, Negotiation, Outbound, Run, RunItem, Version
from ..sig import attribution as attr
from ..sig.guards import leak_check
from ..sig.invariants import extract
from ..sig.scope import build_scope
from ..sig.segment import align, clause_map, render
from . import context_svc, memory_store
from .ledger import Clock, audit, next_code, ops, positions, rules, snapshot

_llm_cache: dict[str, LLM] = {}


class PipelineError(ValueError):
    pass


class Conflict(PipelineError):
    pass


def get_llm(db: Session) -> LLM | None:
    o = ops(db)
    if not o.get("llm_enabled"):
        return None
    model = get_settings().llm_model
    if model not in _llm_cache or not _llm_cache[model].ready:
        _llm_cache[model] = LLM(model, True)
    return _llm_cache[model]


def current(db: Session, neg: Negotiation) -> Version:
    if not neg.current_version_id:
        raise PipelineError("This negotiation has no verified contract yet. Upload the first draft.")
    return db.get(Version, neg.current_version_id)


def _injections(db: Session, neg: Negotiation) -> list[str]:
    docs = db.execute(select(Document).where(Document.negotiation_id == neg.id)).scalars()
    return [f["excerpt"] for d in docs for f in (d.scan or []) if f["type"] in ("instruction_like", "hidden_run")]


def _settled(db: Session, neg: Negotiation) -> dict[str, dict]:
    rows = db.execute(select(MemoryItem).where(MemoryItem.negotiation_id == neg.id, MemoryItem.kind == "settled_term",
                                               MemoryItem.state == "RETAIN")).scalars()
    return {r.key: {"value": r.value, "round": r.round} for r in rows}


def make_classifier(db: Session, instruction: str):
    llm = get_llm(db)
    if not (llm and llm.ready and ops(db).get("llm_classifier")):
        return None, None

    def classify(change, hunk, proposal):
        try:
            srcs = [s for s in (proposal or {}).get("rule_ids", [])]
            out = llm.classify(change, hunk, proposal, instruction, srcs)
            return {"label": out["label"], "confidence": round(out["confidence"], 3), "method": "llm", "reason": f"LLM: {out['reason']}"}
        except (LLMError, ValueError, KeyError) as e:
            res = attr.heuristic_classifier(change, hunk, proposal)
            res["reason"] += f" (LLM failed: {e})"
            return res

    return classify, llm


# ------------------------------------------------------------------------------------------ redline run
def run_redline(db: Session, neg: Negotiation, *, instruction: str = "", use_playbook: bool = True, mode: str = "targeted",
                faults: list[str] | None = None, actor: str = "agent", seed: int | None = None) -> Run:
    t_start = time.perf_counter()
    o = ops(db)
    base = current(db, neg)
    original = db.get(Version, neg.original_version_id) if neg.original_version_id else None
    llm = get_llm(db)
    rl = rules(db)

    out = redliner.run(deepcopy(base.doc), rules=rl, required_types=neg.required_types, instruction=instruction,
                       use_playbook=use_playbook, mode=mode, faults=faults or [], seed=seed, original=original.doc if original else None,
                       injections=_injections(db, neg), llm=llm, regen_p=o["regen_drift_p"], positions=positions(db))
    trace = [{"node": "load", "ms": 0.0, "summary": f"Canonical v{base.seq} · {sum(1 for c in base.doc['clauses'] if c['kind'] != 'heading')} clauses · {len(base.invariants)} invariants"}]
    t_agent = time.perf_counter()
    trace += out["trace"]

    code = next_code(db, Run, "RUN", 5001)
    run = Run(code=code, negotiation_id=neg.id, round=neg.round, instruction=instruction, use_playbook=use_playbook, mode=mode,
              faults=faults or [], agent=out["agent"], base_version_id=base.id, actor=actor, truth=out["truth"], notes=out["notes"],
              created_at=Clock.now())
    db.add(run)
    db.flush()

    staged_inv = extract(out["staged"], neg.required_types)
    staged = snapshot(db, neg, out["staged"], staged_inv, kind="staged", status="staged", author=f"agent · {out['agent']}",
                      parent_id=base.id, run_id=run.id, note="Agent output held in the staging buffer")
    run.staged_version_id = staged.id
    trace.append({"node": "stage", "ms": _ms(t_start), "summary": f"Staged as v{staged.seq}; canonical untouched"})

    t_attr = time.perf_counter()
    scope = build_scope(base.doc, out["instruction"], out["hits"])
    classifier, _ = make_classifier(db, instruction)
    res = attr.attribute(base.doc, base.invariants, out["staged"], staged_inv, scope, out["proposals"], _settled(db, neg),
                         classifier, o["confidence_threshold"], o["block_out_of_scope"])
    attr_ms = (time.perf_counter() - t_attr) * 1000
    m = res["metrics"]
    trace.append({"node": "attribute", "ms": _ms(t_start),
                  "summary": f"{m['changes']} changes in {m['hunks']} clauses · {m['deterministic']} decided by rule, {m['classifier']} by classifier"})
    trace.append({"node": "gate", "ms": _ms(t_start),
                  "summary": f"{m['committed']} commit · {m['flagged']} flag · {m['blocked']} block (threshold {o['confidence_threshold']:.2f})"})

    commit_ids = {h["clause_id"] for h in res["hunks"] if h["decision"] == "commit"}
    result = None
    if commit_ids:
        new_doc = attr.apply_hunks(base.doc, out["staged"], commit_ids)
        result = snapshot(db, neg, new_doc, extract(new_doc, neg.required_types), kind="commit", status="verified",
                          author=f"SIG gate · {code}", parent_id=base.id, run_id=run.id,
                          note=f"{len(commit_ids)} authorized hunk(s) committed")
        neg.current_version_id = result.id
        run.result_version_id = result.id
    trace.append({"node": "commit", "ms": _ms(t_start),
                  "summary": f"Canonical → v{result.seq}" if result else "Nothing committed; canonical unchanged"})

    for h in res["hunks"]:
        status = {"commit": "committed", "flag": "pending", "block": "blocked"}[h["decision"]]
        db.add(RunItem(run_id=run.id, negotiation_id=neg.id, clause_id=h["clause_id"], number=h["number"], heading=h["heading"] or "",
                       op=h["op"], before_text=h["before_text"], after_text=h["after_text"], proposal=h["proposal"],
                       changes=h["changes"], decision=h["decision"], status=status, severity=h["severity"], confidence=h["confidence"],
                       reason=h["reason"], authority=h["authority"], created_at=Clock.now(),
                       version_id=result.id if result and h["decision"] == "commit" else None))

    committed = [h for h in res["hunks"] if h["decision"] == "commit"]
    memory_store.on_commit(db, neg, committed, result.doc if result else base.doc,
                           "user" if instruction and not use_playbook else "playbook", code)
    if instruction and out["instruction"]["standing"]:
        memory_store.instruction(db, neg, instruction, code)
    db.flush()
    changes = memory_store.recompute(db, neg)
    trace.append({"node": "memory", "ms": _ms(t_start), "summary": f"{len(committed)} proposal(s) recorded · {len(changes)} retention change(s)"})

    if instruction:
        context_svc.add_segment(db, neg, "instruction", actor, f"Instruction for round {neg.round}: {instruction}")
    lines = [f"Agent pass {code} ({mode}, {out['agent']})."]
    for h in res["hunks"]:
        p = h["proposal"] or {}
        lines.append(f"§{h['number'] or '0'} {h['decision'].upper()}: {p.get('rationale') or h['reason']}")
    context_svc.add_segment(db, neg, "agent", "redline agent", " ".join(lines))
    trace.append({"node": "context", "ms": _ms(t_start), "summary": "History segment written; pinned block rebuilt from verified state"})

    m.update({"agent_ms": round((t_agent - t_start) * 1000, 2), "attribution_ms": round(attr_ms, 2), "total_ms": _ms(t_start)})
    run.metrics, run.scope, run.trace = m, scope, trace
    audit(db, category="redline", action="run", actor=actor, negotiation_id=neg.id,
          summary=f"{code}: {m['committed']} committed, {m['flagged']} flagged, {m['blocked']} blocked" + (f" · faults {', '.join(faults)}" if faults else ""),
          payload={"run": code, "base": base.seq, "staged": staged.seq, "result": result.seq if result else None, "metrics": m,
                   "decisions": [{"clause": h["clause_id"], "decision": h["decision"], "reason": h["reason"]} for h in res["hunks"]]})
    trace.append({"node": "audit", "ms": _ms(t_start), "summary": "Decisions appended to the hash-chained log"})
    run.trace = trace
    neg.status = "in_review" if m["flagged"] else "drafting"
    neg.updated_at = Clock.now()
    db.flush()
    return run


def _ms(t0: float) -> float:
    return round((time.perf_counter() - t0) * 1000, 2)


# ------------------------------------------------------------------------------------------ review decisions
def decide(db: Session, item: RunItem, action: str, actor: str, note: str = "") -> RunItem:
    if item.status not in ("pending", "blocked"):
        raise PipelineError(f"Item is already {item.status}")
    neg = db.get(Negotiation, item.negotiation_id)
    run = db.get(Run, item.run_id)
    cur = current(db, neg)
    cm = clause_map(cur.doc)
    inbound = run.mode == "inbound"

    def write_clause(text: str | None, kind: str, note_: str) -> Version:
        doc = deepcopy(cur.doc)
        if text is None:
            doc["clauses"] = [c for c in doc["clauses"] if c["id"] != item.clause_id]
        elif item.clause_id in cm:
            for c in doc["clauses"]:
                if c["id"] == item.clause_id:
                    c["text"] = text
        else:
            staged = db.get(Version, run.staged_version_id) if run.staged_version_id else None
            src = clause_map(staged.doc).get(item.clause_id) if staged else None
            if not src:
                raise Conflict("Cannot locate the clause to insert")
            doc = attr.apply_hunks(doc, staged.doc, {item.clause_id})
        v = snapshot(db, neg, doc, extract(doc, neg.required_types), kind=kind, status="verified", author=f"reviewer · {actor}",
                     parent_id=cur.id, run_id=run.id, note=note_)
        neg.current_version_id = v.id
        return v

    if action not in ("approve", "reject"):
        raise PipelineError("action must be approve or reject")
    if not inbound:
        if action == "approve":
            existing = cm.get(item.clause_id)
            if existing is not None and item.before_text is not None and existing["text"] != item.before_text:
                raise Conflict(f"§{item.number} changed since this redline was proposed; re-run the agent")
            v = write_clause(item.after_text, "approval", f"Reviewer {'overrode the block on' if item.decision == 'block' else 'approved flagged'} hunk §{item.number}")
            item.status = "overridden" if item.decision == "block" else "approved"
            item.version_id = v.id
            memory_store.on_commit(db, neg, [{"clause_id": item.clause_id, "number": item.number, "heading": item.heading, "op": item.op,
                                              "after_text": item.after_text, "changes": item.changes}], v.doc, "user", run.code)
            summary = f"§{item.number} {'override applied' if item.decision == 'block' else 'approved'} → v{v.seq}"
        else:
            item.status = "rejected"
            summary = f"§{item.number} rejected; canonical unchanged"
    else:
        # inbound: the counterparty's change is already in the working draft
        if action == "approve":
            item.status = "approved"
            for r in memory_store.items(db, neg):
                for ch in item.changes:
                    if r.key == ch.get("key") and r.kind == "settled_term" and not r.superseded_by:
                        r.resolved_state, r.resolved_reason = "DOWNGRADE", f"Reviewer accepted the counterparty's change in round {neg.round}"
                    if r.key == ch.get("key") and r.kind == "counter" and not r.superseded_by:
                        r.kind, r.verified = "settled_term", True
                        r.detail = f"{(ch.get('after') or {}).get('raw', r.value)} accepted by reviewer"
            summary = f"Accepted counterparty change to §{item.number}"
        else:
            v = write_clause(item.before_text, "approval", f"Reviewer restored §{item.number} to the settled wording")
            item.status = "rejected"
            item.version_id = v.id
            for r in memory_store.items(db, neg):
                for ch in item.changes:
                    if r.key == ch.get("key") and r.kind == "counter" and not r.superseded_by:
                        r.resolved_state, r.resolved_reason = "DOWNGRADE", "Counterparty change rejected by reviewer; settled term restored"
            summary = f"Rejected counterparty change; §{item.number} restored → v{v.seq}"
    item.decided_by, item.decided_at, item.note = actor, Clock.now(), note
    db.flush()
    memory_store.recompute(db, neg)
    context_svc.add_segment(db, neg, "reviewer", actor, f"Reviewer {action}d §{item.number}: {note or item.reason}")
    audit(db, category="redline", action=f"review.{action}", actor=actor, negotiation_id=neg.id, summary=summary,
          payload={"item": item.id, "run": run.code, "clause": item.clause_id, "decision": item.decision, "note": note})
    pending = db.execute(select(RunItem).where(RunItem.negotiation_id == neg.id, RunItem.status == "pending")).first()
    if not pending and neg.status == "in_review":
        neg.status = "drafting"
    neg.updated_at = Clock.now()
    db.flush()
    return item


# ------------------------------------------------------------------------------------------ rollback
def rollback(db: Session, neg: Negotiation, seq: int, actor: str, reason: str) -> Version:
    target = db.execute(select(Version).where(Version.negotiation_id == neg.id, Version.seq == seq)).scalar_one_or_none()
    if not target:
        raise PipelineError(f"Version v{seq} not found")
    if target.status != "verified":
        raise PipelineError("Only verified snapshots can be restored; staged versions never reached the contract")
    cur = current(db, neg)
    v = snapshot(db, neg, deepcopy(target.doc), deepcopy(target.invariants), kind="rollback", status="verified",
                 author=f"rollback · {actor}", parent_id=cur.id, note=f"Restored v{target.seq}: {reason}")
    exact = v.content_hash == target.content_hash
    neg.current_version_id = v.id
    undone = 0
    applied = db.execute(select(RunItem).where(RunItem.negotiation_id == neg.id, RunItem.version_id.is_not(None),
                                               RunItem.status.in_(("committed", "approved", "overridden")))).scalars()
    for it in applied:
        rv = db.get(Version, it.version_id)
        if rv and rv.seq > target.seq and rv.kind != "rollback":
            it.status = "rolled_back"
            undone += 1
    db.flush()
    memory_store.recompute(db, neg)
    context_svc.add_segment(db, neg, "system", actor, f"Rollback to v{target.seq}: {reason}")
    audit(db, category="rollback", action="restore", actor=actor, negotiation_id=neg.id,
          summary=f"Restored v{target.seq} as v{v.seq} · content hash {'matches exactly' if exact else 'MISMATCH'} · {undone} hunk(s) undone",
          payload={"target": target.seq, "new": v.seq, "content_hash": v.content_hash, "exact": exact, "reason": reason})
    neg.updated_at = Clock.now()
    return v


# ------------------------------------------------------------------------------------------ inbound draft
def first_draft(db: Session, neg: Negotiation, document: Document, silver: dict, actor: str) -> Version:
    inv = extract(silver, neg.required_types)
    v = snapshot(db, neg, silver, inv, kind="intake", status="verified", author=f"counterparty · {document.sender or 'upload'}",
                 document_id=document.id, note=f"Initial draft from {document.filename}")
    document.version_id = v.id
    neg.original_version_id = neg.original_version_id or v.id
    neg.current_version_id = v.id
    context_svc.add_segment(db, neg, "counterparty", document.sender or "counterparty",
                            f"Received initial draft {document.filename} ({sum(1 for c in silver['clauses'] if c['kind'] == 'clause')} clauses) via {document.channel}.")
    audit(db, category="document", action="baseline", actor=actor, negotiation_id=neg.id,
          summary=f"Baseline v{v.seq}: {len(inv)} protected invariants extracted from {document.code}",
          payload={"version": v.seq, "document": document.code, "invariants": len(inv)})
    return v


def inbound_draft(db: Session, neg: Negotiation, document: Document, silver: dict, actor: str) -> Run:
    base = current(db, neg)
    sent = db.get(Version, neg.last_sent_version_id) if neg.last_sent_version_id else base
    neg.round += 1
    aligned = align(silver, base.doc)
    inv = extract(aligned, neg.required_types)
    code = next_code(db, Run, "RUN", 5001)
    run = Run(code=code, negotiation_id=neg.id, round=neg.round, instruction="", use_playbook=False, mode="inbound", faults=[],
              agent="counterparty", base_version_id=base.id, actor=actor, created_at=Clock.now())
    db.add(run)
    db.flush()
    v = snapshot(db, neg, aligned, inv, kind="inbound", status="verified", author=f"counterparty · {document.sender or 'upload'}",
                 parent_id=base.id, document_id=document.id, run_id=run.id, note=f"Round {neg.round} draft from {document.filename}")
    document.version_id = v.id
    run.result_version_id = v.id
    neg.current_version_id = v.id

    settled = _settled(db, neg)
    hunks = attr.diff(base.doc, base.invariants, aligned, inv)
    mem = memory_store.on_inbound(db, neg, sent, v, document.source_trust, document.code, neg.round)
    flagged = 0
    for h in hunks:
        reopened = [c for c in h["changes"] if (c.get("before") or {}).get("key") in settled]
        req = [c for c in h["changes"] if c["kind"] == "required"]
        if reopened or req:
            decision, status, flagged = "flag", "pending", flagged + 1
            reason = ("Counterparty reopened a settled term: " + ", ".join(f"{c['before']['raw']} → {(c.get('after') or {}).get('raw', 'removed')}" for c in reopened)) \
                if reopened else "Counterparty removed a required clause"
            sev = "critical"
        else:
            decision, status, sev = "commit", "committed", attr.worst([c["severity"] for c in h["changes"]])
            reason = "Counterparty change (untracked changes are exposed by comparison with the last version sent)"
        for c in h["changes"]:
            c["verdict"] = {"label": "counterparty", "confidence": 1.0, "method": "deterministic", "reason": reason}
        db.add(RunItem(run_id=run.id, negotiation_id=neg.id, clause_id=h["clause_id"], number=h["number"], heading=h["heading"] or "",
                       op=h["op"], before_text=h["before_text"], after_text=h["after_text"], proposal=None, changes=h["changes"],
                       decision=decision, status=status, severity=sev, confidence=1.0, reason=reason, authority="counterparty",
                       created_at=Clock.now()))
    run.metrics = {"hunks": len(hunks), "flagged": flagged, "committed": len(hunks) - flagged, "blocked": 0, **{k: v_ for k, v_ in mem.items() if k != "reopened"},
                   "reopened": len(mem["reopened"]), "baseline_workload": len(hunks), "sig_workload": flagged}
    run.trace = [{"node": "compare", "ms": 0, "summary": f"Compared with v{sent.seq} (last sent): {len(hunks)} changed clauses"},
                 {"node": "memory", "ms": 0, "summary": f"{mem['accepted']} accepted · {mem['countered']} countered · {mem['settled']} newly settled · {len(mem['reopened'])} reopened"}]
    db.flush()
    memory_store.recompute(db, neg)
    neg.status = "in_review" if flagged else "drafting"
    neg.updated_at = Clock.now()
    summary = f"Round {neg.round} draft: {len(hunks)} changed clauses; {mem['accepted']} of our proposals accepted, {mem['countered']} countered"
    if mem["reopened"]:
        summary += f"; reopened settled term(s): " + ", ".join(f"{r['before']} → {r['after']}" for r in mem["reopened"])
    context_svc.add_segment(db, neg, "counterparty", document.sender or "counterparty", summary + ".")
    audit(db, category="document", action="inbound", actor=actor, negotiation_id=neg.id, summary=summary,
          payload={"run": code, "version": v.seq, "document": document.code, "memory": mem, "flagged": flagged})
    return run


def correspondence(db: Session, neg: Negotiation, document: Document, text: str, actor: str) -> int:
    """An email from the counterparty: figures it mentions become unverified claims in memory."""
    from ..sig.invariants import extract_values
    from ..sig.scope import parse_instruction

    cur = current(db, neg)
    parsed = parse_instruction(text)
    n = 0
    for v in extract_values(text):
        if v["kind"] not in ("money", "percent", "duration", "date"):
            continue
        key = ""
        for i in cur.invariants:
            c = clause_map(cur.doc).get(i["clause_id"])
            if i["kind"] == v["kind"] and c and c.get("type") in parsed["types"]:
                key = i["key"]
                break
        memory_store.add(db, neg, key=key, subject=f"Email claim · {v['kind']}", value=v["norm"],
                         detail=f"“…{text[max(0, v['start'] - 60): v['end'] + 40].strip()}…”", kind="claim", party="counterparty",
                         source={"document": document.code, "channel": document.channel, "from": document.sender},
                         source_trust=document.source_trust, verified=False)
        n += 1
    context_svc.add_segment(db, neg, "email", document.sender or "counterparty", text[:1200])
    db.flush()
    memory_store.recompute(db, neg)
    audit(db, category="memory", action="claims", actor=actor, negotiation_id=neg.id,
          summary=f"{document.code}: {n} figure(s) from correspondence recorded as unverified claims", payload={"document": document.code})
    return n


# ------------------------------------------------------------------------------------------ outbound
def outbound_package(db: Session, neg: Negotiation) -> str:
    cur = current(db, neg)
    items = db.execute(select(RunItem).join(Run, Run.id == RunItem.run_id)
                       .where(RunItem.negotiation_id == neg.id, Run.round == neg.round, Run.mode != "inbound",
                              RunItem.status.in_(("committed", "approved", "overridden")))).scalars().all()
    lines = [f"Please find attached our marked-up draft of the {neg.title} (version {cur.seq}).", ""]
    for it in items:
        c = (it.proposal or {}).get("comment") or "Amended."
        lines.append(f"Clause {it.number or 'preamble'} ({it.heading or 'General'}): {c}")
    lines += ["", "Kind regards,", "Kestrel Legal"]
    return "\n".join(lines)


def outbound(db: Session, neg: Negotiation, body: str, send: bool, actor: str) -> Outbound:
    pos = positions(db)
    findings = leak_check(body, pos)
    llm = get_llm(db)
    if llm and llm.ready and ops(db).get("llm_leak_check"):
        try:
            for f in llm.leak_paraphrase(body, pos):
                findings.append({"position_id": f["position_id"], "label": "LLM paraphrase check", "severity": "high", "method": "llm",
                                 "detail": f["reason"], "excerpt": f["excerpt"]})
        except (LLMError, ValueError) as e:
            findings.append({"position_id": None, "label": "LLM check unavailable", "severity": "info", "method": "llm", "detail": str(e), "excerpt": ""})
    blocking = [f for f in findings if f["severity"] in ("critical", "high")]
    status = "blocked" if blocking else ("sent" if send else "checked")
    ob = Outbound(negotiation_id=neg.id, round=neg.round, version_id=neg.current_version_id, body=body, findings=findings,
                  status=status, actor=actor, created_at=Clock.now())
    db.add(ob)
    if status == "sent":
        neg.last_sent_version_id = neg.current_version_id
        neg.status = "awaiting"
        context_svc.add_segment(db, neg, "agent", actor, f"Sent round {neg.round} markup to {neg.counterparty}: {body[:600]}")
    audit(db, category="outbound", action=status, actor=actor, negotiation_id=neg.id,
          summary=(f"Release blocked: {len(blocking)} confidential-position finding(s)" if blocking else
                   ("Markup released to counterparty after leak check" if send else "Leak check passed")),
          payload={"findings": findings[:10], "version": db.get(Version, neg.current_version_id).seq if neg.current_version_id else None})
    neg.updated_at = Clock.now()
    db.flush()
    return ob


def gold_text(db: Session, neg: Negotiation) -> str:
    return render(current(db, neg).doc)
