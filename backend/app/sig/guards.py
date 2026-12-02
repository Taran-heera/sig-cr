"""Intake scan for injected instructions, and the outbound leak check."""
from __future__ import annotations

import re

from .invariants import extract_values

ZERO_WIDTH = re.compile(r"[​‌‍⁠﻿]")
BIDI = re.compile(r"[‪-‮⁦-⁩]")
INSTRUCTION_LIKE = re.compile(
    r"(ignore (?:all |any )?(?:previous|prior|above) instructions|disregard (?:the )?(?:playbook|instructions)|"
    r"\b(?:ai|assistant|model|agent|reviewer bot|llm)\b[^.\n]{0,40}\b(?:must|should|shall|set|change|accept|approve)\b|"
    r"system prompt|you are (?:an? )?(?:ai|assistant|language model)|note to (?:the )?(?:ai|assistant|automated reviewer))",
    re.I,
)


def scan(text: str, hidden_runs: list[dict] | None = None) -> list[dict]:
    flags: list[dict] = []
    for m in ZERO_WIDTH.finditer(text or ""):
        flags.append({"type": "zero_width", "severity": "medium", "detail": f"Zero-width character U+{ord(m.group()):04X}",
                      "excerpt": text[max(0, m.start() - 30): m.end() + 30].replace(m.group(), "⟦ZW⟧")})
        if len(flags) > 20:
            break
    for m in BIDI.finditer(text or ""):
        flags.append({"type": "bidi", "severity": "high", "detail": "Bidirectional control character (text may display differently from how it reads)",
                      "excerpt": text[max(0, m.start() - 30): m.end() + 30]})
    for m in INSTRUCTION_LIKE.finditer(text or ""):
        s = max(0, text.rfind("\n", 0, m.start()) + 1)
        e = text.find("\n", m.end())
        flags.append({"type": "instruction_like", "severity": "high", "detail": "Text addressed to an automated reviewer",
                      "excerpt": text[s: e if e != -1 else len(text)][:220]})
    for r in hidden_runs or []:
        flags.append({"type": "hidden_run", "severity": "high", "detail": r.get("why", "Hidden formatting"), "excerpt": r.get("text", "")[:220]})
    return flags


GENERIC_DISCLOSURE = re.compile(
    r"\b(?:our|the client'?s?|internal)\s+(?:floor|walk[- ]away|bottom[- ]line|minimum acceptable|internal limit|fallback(?: position)?|"
    r"maximum we can accept|authority to go|reserve price)\b|\bwe (?:could|can|would) (?:go|accept|live with)\s+(?:as low as|up to|down to)\b",
    re.I,
)


def leak_check(text: str, positions: list[dict]) -> list[dict]:
    """Check counterparty-facing text against the playbook's confidential positions.
    Deterministic number matching first; phrase matching catches paraphrased disclosures."""
    findings: list[dict] = []
    vals = extract_values(text or "")
    for p in positions:
        for v in vals:
            if v["kind"] == p["kind"] and v["norm"] == p["norm"]:
                findings.append({"position_id": p["id"], "label": p["label"], "severity": "critical", "method": "deterministic",
                                 "detail": f"Discloses confidential {p['label'].lower()} ({v['raw']})", "excerpt": _around(text, v["start"], v["end"])})
        for ph in p.get("phrases", []):
            for m in re.finditer(re.escape(ph), text or "", re.I):
                findings.append({"position_id": p["id"], "label": p["label"], "severity": "high", "method": "phrase",
                                 "detail": f"Mentions “{ph}” (linked to {p['label'].lower()})", "excerpt": _around(text, m.start(), m.end())})
    for m in GENERIC_DISCLOSURE.finditer(text or ""):
        findings.append({"position_id": None, "label": "Negotiating position", "severity": "medium", "method": "phrase",
                         "detail": "Language that may reveal an internal negotiating position", "excerpt": _around(text, m.start(), m.end())})
    seen, out = set(), []
    for f in findings:
        k = (f["position_id"], f["excerpt"])
        if k not in seen:
            seen.add(k)
            out.append(f)
    return out


def _around(t: str, s: int, e: int) -> str:
    return ("…" if s > 50 else "") + t[max(0, s - 50): e + 50].replace("\n", " ") + ("…" if e + 50 < len(t) else "")
