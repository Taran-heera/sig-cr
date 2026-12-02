"""Gold-layer exports: a Word document with real tracked changes, and the audit package."""
from __future__ import annotations

import io
import json
import zipfile
from datetime import datetime, timezone

from docx import Document as Docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AuditEvent, Document, MemoryItem, Negotiation, Run, RunItem, Version
from ..sig.segment import clause_map, render
from ..sig.text import word_diff
from .ledger import verify_chain, verify_versions

AUTHOR = "Kestrel Legal (SIG-CR)"
_rev = [1000]


def _rid() -> str:
    _rev[0] += 1
    return str(_rev[0])


def _run(text: str, deleted: bool = False, bold: bool = False):
    r = OxmlElement("w:r")
    if bold:
        rpr = OxmlElement("w:rPr")
        rpr.append(OxmlElement("w:b"))
        r.append(rpr)
    t = OxmlElement("w:delText" if deleted else "w:t")
    t.set(qn("xml:space"), "preserve")
    t.text = text
    r.append(t)
    return r


def _tracked(tag: str, text: str, when: str):
    el = OxmlElement(tag)
    el.set(qn("w:id"), _rid())
    el.set(qn("w:author"), AUTHOR)
    el.set(qn("w:date"), when)
    el.append(_run(text, deleted=tag == "w:del"))
    return el


def tracked_docx(neg: Negotiation, base: Version, head: Version) -> bytes:
    when = datetime.now(timezone.utc).replace(tzinfo=None).strftime("%Y-%m-%dT%H:%M:%SZ")
    d = Docx()
    st = d.styles["Normal"]
    st.font.name = "Georgia"
    st.font.size = Pt(10.5)
    title = d.add_paragraph()
    title.add_run(head.doc.get("title") or neg.title).bold = True
    meta = d.add_paragraph()
    r = meta.add_run(f"{neg.code} · round {neg.round} · tracked changes from v{base.seq} to v{head.seq} · verified chain {head.chain_hash[:16]}")
    r.font.size = Pt(8)
    r.font.color.rgb = RGBColor(0x70, 0x70, 0x70)

    bmap = clause_map(base.doc)
    hids = [c["id"] for c in head.doc["clauses"]]
    order = list(hids) + [cid for cid in bmap if cid not in hids]
    hmap = clause_map(head.doc)
    for cid in order:
        b, h = bmap.get(cid), hmap.get(cid)
        ref = h or b
        p = d.add_paragraph()
        if ref["kind"] == "heading":
            p.add_run(f"{ref['prefix']} {ref['text']}").bold = True
            continue
        if ref["prefix"]:
            p._p.append(_run(ref["prefix"] + " ", bold=True))
        if b and h:
            for seg in word_diff(b["text"], h["text"]):
                if seg["op"] == "equal":
                    p._p.append(_run(seg["text"]))
                else:
                    p._p.append(_tracked("w:ins" if seg["op"] == "insert" else "w:del", seg["text"], when))
        elif h:
            p._p.append(_tracked("w:ins", h["text"], when))
        else:
            p._p.append(_tracked("w:del", b["text"], when))
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def audit_package(db: Session, neg: Negotiation) -> bytes:
    versions = list(db.execute(select(Version).where(Version.negotiation_id == neg.id).order_by(Version.seq)).scalars())
    head = db.get(Version, neg.current_version_id)
    events = list(db.execute(select(AuditEvent).where(AuditEvent.tenant == neg.tenant).order_by(AuditEvent.id)).scalars())
    chain = verify_chain(events)
    mine = [e for e in events if e.negotiation_id == neg.id]
    docs = list(db.execute(select(Document).where(Document.negotiation_id == neg.id)).scalars())
    runs = list(db.execute(select(Run).where(Run.negotiation_id == neg.id)).scalars())
    items = list(db.execute(select(RunItem).where(RunItem.negotiation_id == neg.id)).scalars())
    mem = list(db.execute(select(MemoryItem).where(MemoryItem.negotiation_id == neg.id)).scalars())
    manifest = {
        "negotiation": neg.code, "title": neg.title, "counterparty": neg.counterparty, "round": neg.round,
        "exported_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z",
        "verified_contract": {"version": head.seq, "content_hash": head.content_hash, "chain_hash": head.chain_hash},
        "audit_chain": chain, "snapshot_chain": verify_versions(versions),
        "lineage": [{"document": d.code, "file": d.filename, "sha256": d.sha256, "received_at": d.received_at.isoformat(),
                     "trust": d.source_trust, "status": d.status, "version": next((v.seq for v in versions if v.id == d.version_id), None)} for d in docs],
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest, indent=2))
        z.writestr("contract_verified.txt", render(head.doc))
        z.writestr("versions.json", json.dumps([{"seq": v.seq, "round": v.round, "kind": v.kind, "status": v.status, "author": v.author,
                                                  "content_hash": v.content_hash, "chain_hash": v.chain_hash, "created_at": v.created_at.isoformat(),
                                                  "note": v.note} for v in versions], indent=2))
        z.writestr("redlines.json", json.dumps([{"run": next(r.code for r in runs if r.id == i.run_id), "clause": i.number, "op": i.op,
                                                  "decision": i.decision, "status": i.status, "severity": i.severity, "reason": i.reason,
                                                  "before": i.before_text, "after": i.after_text, "decided_by": i.decided_by,
                                                  "changes": [{"kind": c["kind"], "before": (c.get("before") or {}).get("raw"),
                                                               "after": (c.get("after") or {}).get("raw"), "verdict": c.get("verdict")} for c in i.changes]}
                                                 for i in items], indent=2, default=str))
        z.writestr("memory.json", json.dumps([{"subject": m.subject, "value": m.value, "kind": m.kind, "state": m.state,
                                                "reason": m.state_reason, "round": m.round, "trust": m.source_trust, "history": m.history} for m in mem], indent=2))
        z.writestr("audit_log.jsonl", "\n".join(json.dumps({"id": e.id, "at": e.created_at.isoformat(), "category": e.category, "action": e.action,
                                                             "actor": e.actor, "summary": e.summary, "prev_hash": e.prev_hash, "hash": e.hash})
                                                 for e in mine))
        if neg.original_version_id:
            z.writestr("contract_tracked_changes.docx", tracked_docx(neg, db.get(Version, neg.original_version_id), head))
    return buf.getvalue()
