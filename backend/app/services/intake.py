"""Intake & Normalization Pipeline.

Bronze: the original file is stored byte for byte under its SHA-256, with arrival time and source record.
Silver: the document is segmented into clauses with the original wording kept, then reconciled against
        Bronze. A record that fails any check is quarantined, never repaired.
"""
from __future__ import annotations

import email
import io
import random
import re
from email import policy as email_policy
from pathlib import Path

from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Document, Negotiation
from ..sig.guards import scan
from ..sig.reconcile import reconcile
from ..sig.segment import segment
from ..sig.text import sha256_bytes
from .ledger import Clock, audit, next_code

TRUST_BY_CHANNEL = {
    "portal_signed": "signature_verified",
    "portal": "authenticated_channel",
    "email_dkim": "authenticated_channel",
    "email": "unverified",
    "upload": "unverified",
    "internal": "internal",
}
MIME = {".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".pdf": "application/pdf",
        ".txt": "text/plain", ".md": "text/markdown", ".eml": "message/rfc822"}


class IntakeError(ValueError):
    pass


def store_bronze(data: bytes, filename: str) -> tuple[str, str]:
    sha = sha256_bytes(data)
    ext = Path(filename).suffix.lower() or ".bin"
    d = get_settings().bronze_dir / sha[:2]
    d.mkdir(parents=True, exist_ok=True)
    p = d / f"{sha}{ext}"
    if not p.exists():  # append-only: an existing object is never overwritten
        p.write_bytes(data)
    return sha, str(p)


def _docx(data: bytes) -> tuple[str, list[dict], dict]:
    from docx import Document as Docx
    from docx.shared import RGBColor

    d = Docx(io.BytesIO(data))
    lines: list[str] = []
    hidden: list[dict] = []
    for para in d.paragraphs:
        lines.append(para.text)
        for r in para.runs:
            why = None
            if r.font.hidden:
                why = "Hidden (vanish) formatting"
            elif r.font.color is not None and r.font.color.type is not None and r.font.color.rgb == RGBColor(0xFF, 0xFF, 0xFF):
                why = "White text"
            elif r.font.size is not None and r.font.size.pt < 2:
                why = f"Text at {r.font.size.pt:.1f} pt"
            if why and r.text.strip():
                hidden.append({"why": why, "text": r.text})
    for t in d.tables:
        for row in t.rows:
            lines.append(" | ".join(c.text for c in row.cells))
    signed = any("signature" in p.partname.lower() for p in d.part.package.iter_parts())
    return "\n".join(lines), hidden, {"parser": "python-docx", "paragraphs": len(d.paragraphs), "signature_part": signed}


def _pdf(data: bytes) -> tuple[str, dict]:
    from pypdf import PdfReader

    r = PdfReader(io.BytesIO(data))
    text = "\n".join((p.extract_text() or "") for p in r.pages)
    return text, {"parser": "pypdf", "pages": len(r.pages), "text_layer": len(text.strip()) > 50}


def _eml(data: bytes) -> tuple[str, dict]:
    msg = email.message_from_bytes(data, policy=email_policy.default)
    body = msg.get_body(preferencelist=("plain", "html"))
    text = body.get_content() if body else ""
    dkim = "dkim-signature" in {k.lower() for k in msg.keys()}
    return text, {"parser": "email", "from": msg.get("from", ""), "subject": msg.get("subject", ""), "dkim_header": dkim}


def parse(data: bytes, filename: str) -> tuple[str, list[dict], dict]:
    ext = Path(filename).suffix.lower()
    if ext == ".docx":
        return _docx(data)
    if ext == ".pdf":
        text, meta = _pdf(data)
        return text, [], meta
    if ext == ".eml":
        text, meta = _eml(data)
        return text, [], meta
    if ext in (".txt", ".md", ""):
        return data.decode("utf-8", errors="replace"), [], {"parser": "text"}
    raise IntakeError(f"Unsupported file type {ext}. Use .docx, .pdf, .txt or .eml")


def simulated_ocr(text: str, rng: random.Random, low_conf_numbers: int = 1) -> list[dict]:
    """Per-token confidences for the demo's scanned-document path (no OCR engine is bundled)."""
    toks = [{"text": t, "numeric": bool(re.search(r"\d", t)), "conf": round(rng.uniform(0.93, 0.995), 3)} for t in text.split()]
    nums = [t for t in toks if t["numeric"]]
    for t in rng.sample(nums, min(low_conf_numbers, len(nums))):
        t["conf"] = round(rng.uniform(0.55, 0.8), 3)
    return toks


CONVERSION_FAULTS = {"number": "Change a number during conversion", "drop": "Drop a clause during conversion",
                     "reword": "Reword a sentence during conversion"}


def conversion_fault(silver: dict, kind: str) -> str:
    cs = [c for c in silver["clauses"] if c["kind"] == "clause"]
    if kind == "number":
        for c in cs:
            m = re.search(r"\((\d+)\)", c["text"])
            if m:
                n = int(m.group(1))
                c["text"] = c["text"][: m.start(1)] + str(n + 15) + c["text"][m.end(1):]
                return f"§{c['number']}: ({n}) → ({n + 15})"
    if kind == "drop" and len(cs) > 2:
        victim = cs[len(cs) // 2]
        silver["clauses"] = [c for c in silver["clauses"] if c["id"] != victim["id"]]
        return f"dropped §{victim['number']}"
    if kind == "reword" and cs:
        c = cs[0]
        c["text"] = c["text"].replace("shall", "will", 1) if "shall" in c["text"] else c["text"] + " (as amended)"
        return f"§{c['number']}: reworded"
    return "none"


def receive(db: Session, neg: Negotiation, data: bytes, filename: str, *, sender: str, channel: str, actor: str,
            direction: str = "inbound", simulate_ocr: bool = False, fault: str | None = None, seed: int = 11) -> tuple[Document, dict | None]:
    """Fingerprint (Bronze) -> parse, scan, normalize -> reconcile (Silver). Returns (document, silver or None)."""
    if not data:
        raise IntakeError("Empty file")
    sha, path = store_bronze(data, filename)
    text, hidden, meta = parse(data, filename)
    trust = TRUST_BY_CHANNEL.get(channel, "unverified")
    if meta.get("signature_part") and trust == "unverified":
        meta["note"] = "Signature part present; certificate not validated, trust left as channel-based"
    code = next_code(db, Document, "DOC", 3001)
    doc = Document(code=code, negotiation_id=neg.id, round=neg.round, direction=direction, filename=filename,
                   mime=MIME.get(Path(filename).suffix.lower(), "application/octet-stream"), size=len(data), sha256=sha,
                   storage_path=path, sender=sender, channel=channel, source_trust=trust, parser=meta, received_at=Clock.now())
    flags = scan(text, hidden)
    doc.scan = flags
    db.add(doc)
    db.flush()
    audit(db, category="intake", action="fingerprint", actor=actor, negotiation_id=neg.id,
          summary=f"{code} {filename} stored ({len(data):,} bytes) · trust {trust}" + (f" · {len(flags)} scan flag(s)" if flags else ""),
          payload={"document": code, "sha256": sha, "channel": channel, "sender": sender, "flags": [f["type"] for f in flags]})

    if meta.get("parser") == "email":
        doc.reconciliation = {"passed": True, "quarantine": False, "correspondence": True, "checks": []}
        doc.status = "accepted"
        return doc, None

    if meta.get("parser") == "pypdf" and not meta.get("text_layer") and not simulate_ocr:
        doc.reconciliation = {"passed": False, "quarantine": True, "checks": [
            {"id": "ocr", "label": "OCR confidence gate", "passed": False, "detail": "No text layer: a scanned document needs OCR and human review"}]}
        doc.status = "quarantined"
        audit(db, category="intake", action="quarantine", actor="SIG reconciliation", negotiation_id=neg.id,
              summary=f"{code} quarantined: scanned PDF without a text layer", payload={"document": code})
        return doc, None

    silver = segment(text)
    applied = conversion_fault(silver, fault) if fault else None
    ocr = simulated_ocr(text, random.Random(seed)) if simulate_ocr else None
    from .ledger import ops

    rec = reconcile(text, silver, ocr, ops(db)["ocr_threshold"])
    if applied:
        rec["simulated_fault"] = applied
    if simulate_ocr:
        rec["simulated_ocr"] = True
    rec["clauses"] = sum(1 for c in silver["clauses"] if c["kind"] != "heading")
    doc.reconciliation = rec
    doc.status = "quarantined" if rec["quarantine"] else "accepted"
    failed = [c["label"] for c in rec["checks"] if not c["passed"]]
    audit(db, category="intake", action="reconcile" if rec["passed"] else "quarantine", actor="SIG reconciliation", negotiation_id=neg.id,
          summary=f"{code} " + ("passed all reconciliation checks" if rec["passed"] else f"quarantined: {', '.join(failed)} failed"),
          payload={"document": code, "checks": {c["id"]: c["passed"] for c in rec["checks"]}, "fault": applied})
    return doc, (None if rec["quarantine"] else silver)
