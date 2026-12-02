"""Playbook Manager: approved positions, fallbacks and the rule handlers that check a draft against them.

Rules are data (stored in the database and editable in the UI); handlers are code. Each hit carries the
exact scope it authorizes (clause, kinds, values, predicates), which the attribution engine uses
independently of whatever the redline agent claims about its own edits.
"""
from __future__ import annotations

import re
from copy import deepcopy

from ..sig.invariants import extract_values, fmt_duration, fmt_percent, replace_value

DEFAULT_RULES: list[dict] = [
    {"id": "PB-PAY-01", "title": "Payment term at least 45 days", "category": "payment", "handler": "duration_bound",
     "params": {"types": ["payment"], "clause": r"pay|invoice", "near": r"pay|payable|within|invoice", "unit": "day", "min": 45, "preferred": 45},
     "comment": "Kestrel pays undisputed invoices within 45 days to align with its accounts-payable cycle.",
     "internal": "Standard position 45 days. Do not go below 30 days.", "severity": "high"},
    {"id": "PB-PRICE-01", "title": "Annual price increase capped at 5%", "category": "payment", "handler": "percent_bound",
     "params": {"types": ["payment"], "clause": r"increase", "near": r"up to|increase", "max": 5, "preferred": 5},
     "comment": "Price increases are limited to 5% per year in line with Kestrel's procurement policy.",
     "internal": "Fallback (confidential): accept up to 7% only with a multi-year commitment.", "severity": "high"},
    {"id": "PB-SLA-01", "title": "Availability at least 99.9%", "category": "sla", "handler": "percent_bound",
     "params": {"types": None, "clause": r"availab|uptime", "near": r"at least|availability of|uptime", "min": 99.9, "preferred": 99.9},
     "comment": "Kestrel's store systems require 99.9% monthly availability.", "internal": "", "severity": "medium"},
    {"id": "PB-CONF-01", "title": "Confidentiality survives at least 5 years", "category": "confidentiality", "handler": "duration_bound",
     "params": {"types": None, "clause": r"confidential", "near": r"surviv", "unit": "year", "min": 5, "preferred": 5},
     "comment": "Confidentiality obligations should survive for five years.", "internal": "", "severity": "medium"},
    {"id": "PB-DPA-01", "title": "Breach notification within 72 hours", "category": "data_protection", "handler": "duration_bound",
     "params": {"types": None, "clause": r"breach", "near": r"breach\b.*within|within", "unit": "hour", "max": 72, "preferred": 72, "hours_mode": True},
     "comment": "Personal data breaches must be notified within 72 hours so Kestrel can meet its own regulatory deadlines.",
     "internal": "", "severity": "critical"},
    {"id": "PB-DPA-02", "title": "Sub-processor notice at least 30 days", "category": "data_protection", "handler": "duration_bound",
     "params": {"types": None, "clause": r"sub-processor", "near": r"sub-processors? on|on", "unit": "day", "min": 30, "preferred": 30},
     "comment": "Kestrel needs 30 days' notice of new sub-processors to complete its vendor review.", "internal": "", "severity": "high"},
    {"id": "PB-LIAB-01", "title": "Liability cap at least 12 months' fees", "category": "liability", "handler": "duration_bound",
     "params": {"types": ["liability"], "clause": r"liabilit", "near": r"paid in the|fees paid", "unit": "month", "min": 12, "preferred": 12},
     "comment": "A liability cap of twelve months' fees reflects the value at risk under this agreement.",
     "internal": "Fallback (confidential): nine (9) months if the vendor accepts 45-day payment terms.", "severity": "critical"},
    {"id": "PB-TERM-01", "title": "Termination for convenience on no more than 90 days' notice", "category": "termination", "handler": "duration_bound",
     "params": {"types": ["termination"], "clause": r"convenience", "near": r"convenience on|on", "unit": "day", "max": 90, "preferred": 90},
     "comment": "Kestrel needs the ability to exit for convenience on 90 days' notice.", "internal": "", "severity": "medium"},
    {"id": "PB-IND-01", "title": "Indemnities must be mutual", "category": "indemnity", "handler": "replace_text",
     "params": {"types": ["indemnity"], "detect": r"^\s*(?:Customer|Client|Controller) shall indemnify", "unless": r"each party"},
     "preferred_text": "Each party shall indemnify the other party against losses arising from its breach of this Agreement or its negligence, subject to the limitation of liability in this Agreement.",
     "comment": "Indemnities should be mutual.", "internal": "", "severity": "high"},
    {"id": "PB-GOV-01", "title": "Governing law: India (courts at Chennai)", "category": "governing_law", "handler": "replace_text",
     "params": {"types": ["governing_law"], "detect": r"governed by", "unless": r"laws of India"},
     "preferred_text": "{This} is governed by the laws of India, and the courts at Chennai have exclusive jurisdiction.",
     "comment": "Kestrel contracts under Indian law with courts at Chennai.", "internal": "Fallback: Singapore law with SIAC arbitration.", "severity": "medium"},
    {"id": "PB-REQ-01", "title": "Required clauses must be present", "category": "structure", "handler": "required_clause",
     "params": {}, "comment": "Kestrel's standard terms require this provision.", "internal": "", "severity": "critical"},
]

DEFAULT_POSITIONS: list[dict] = [
    {"id": "CP-01", "label": "Liability cap fallback", "kind": "duration", "norm": "9 month", "raw": "nine (9) months",
     "phrases": ["fallback on the cap", "nine months"]},
    {"id": "CP-02", "label": "Maximum price increase", "kind": "percent", "norm": "7%", "raw": "7%", "phrases": ["seven percent"]},
    {"id": "CP-03", "label": "Walk-away annual fee", "kind": "money", "norm": "USD 520,000.00", "raw": "USD 520,000",
     "phrases": ["walk-away", "walk away"]},
]

REQUIRED_TEXT = {
    "confidentiality": "Each party shall keep the other party's confidential information secret; these obligations survive for five (5) years after termination.",
    "liability": "Each party's aggregate liability is limited to the fees paid in the twelve (12) months preceding the claim.",
    "data_protection": "Each party shall comply with applicable data protection law, and personal data breaches shall be notified within seventy-two (72) hours.",
    "governing_law": "This Agreement is governed by the laws of India, and the courts at Chennai have exclusive jurisdiction.",
    "termination": "Either party may terminate this Agreement for material breach not remedied within thirty (30) days of written notice.",
    "payment": "Undisputed invoices are payable within forty-five (45) days of receipt.",
}

WINDOW = 48


def _types_ok(rule: dict, c: dict) -> bool:
    t = rule["params"].get("types")
    return not t or c.get("type") in t


def _to_hours(v: dict) -> float | None:
    u, n = v["value"]["unit"], v["value"]["n"]
    return {"hour": n, "day": n * 24, "week": n * 168}.get(u)


def evaluate(rule: dict, doc: dict, required_types: list[str] | None = None) -> list[dict]:
    p = rule.get("params") or {}
    hits: list[dict] = []
    h = rule["handler"]
    if h in ("duration_bound", "percent_bound"):
        kind = "duration" if h == "duration_bound" else "percent"
        for c in doc["clauses"]:
            if c["kind"] != "clause" or not _types_ok(rule, c):
                continue
            if p.get("clause") and not re.search(p["clause"], c["text"], re.I):
                continue
            text = c["text"]
            for v in extract_values(text):
                if v["kind"] != kind:
                    continue
                win = text[max(0, v["start"] - WINDOW): v["start"]]
                if p.get("near") and not re.search(p["near"], win, re.I):
                    continue
                if kind == "duration":
                    if p.get("hours_mode"):
                        cur = _to_hours(v)
                        if cur is None:
                            continue
                        unit = "hour"
                    else:
                        if v["value"]["unit"] != p["unit"]:
                            continue
                        cur, unit = v["value"]["n"], p["unit"]
                    bad = ("min" in p and cur < p["min"]) or ("max" in p and cur > p["max"]) or (p.get("hours_mode") and v["value"]["unit"] != "hour" and cur > p["max"])
                    new_raw = fmt_duration(p["preferred"], unit, v["raw"] if "(" in v["raw"] or v["raw"].lower().startswith("net") else "")
                    if v["raw"].lower().startswith("net") and unit != "day":
                        new_raw = fmt_duration(p["preferred"], unit, "x (x)")
                    norm = f"{p['preferred']} {unit}"
                    bound = ("≥ " + str(p["min"]) if "min" in p else "≤ " + str(p["max"])) + f" {unit}s"
                    pred = {"kind": "duration", "unit": unit, **({"min": p["min"]} if "min" in p else {}), **({"max": p["max"]} if "max" in p else {}),
                            "rule": rule["id"], "text": bound}
                else:
                    cur = v["value"]
                    bad = ("min" in p and cur < p["min"]) or ("max" in p and cur > p["max"])
                    new_raw = fmt_percent(p["preferred"], v["raw"])
                    norm = f"{p['preferred']:g}%"
                    bound = ("≥ " + f"{p['min']:g}%" if "min" in p else "≤ " + f"{p['max']:g}%")
                    pred = {"kind": "percent", **({"min": p["min"]} if "min" in p else {}), **({"max": p["max"]} if "max" in p else {}),
                            "rule": rule["id"], "text": bound}
                hit = {"rule_id": rule["id"], "title": rule["title"], "clause_id": c["id"], "op": "modify", "kinds": [kind],
                       "values": {kind: [norm]}, "predicates": [pred], "violation": bool(bad),
                       "target": {"kind": kind, "norm": v["norm"], "raw": v["raw"]}, "new_raw": new_raw,
                       "detail": f"{v['raw']} → {new_raw}" if bad else f"{v['raw']} complies ({bound})"}
                hits.append(hit)
                break
    elif h == "replace_text":
        for c in doc["clauses"]:
            if c["kind"] != "clause" or not _types_ok(rule, c):
                continue
            if p.get("detect") and not re.search(p["detect"], c["text"], re.I):
                continue
            bad = not (p.get("unless") and re.search(p["unless"], c["text"], re.I))
            m = re.match(r"\s*(This\s+\w+)", c["text"])
            pref = (rule.get("preferred_text") or "").replace("{This}", m.group(1) if m else "This Agreement")
            hits.append({"rule_id": rule["id"], "title": rule["title"], "clause_id": c["id"], "op": "modify", "kinds": [],
                         "values": {}, "predicates": [], "violation": bad, "new_text": pref,
                         "detail": "Replace with standard wording" if bad else "Complies"})
    elif h == "required_clause":
        for typ in required_types or []:
            present = any(c.get("type") == typ and c["kind"] == "clause" for c in doc["clauses"])
            if present:
                continue
            tops = [int(c["number"].split(".")[0]) for c in doc["clauses"] if c["number"] and c["number"].split(".")[0].isdigit()]
            num = f"{(max(tops) if tops else 0) + 1}.1"
            hits.append({"rule_id": rule["id"], "title": f"{rule['title']}: {typ.replace('_', ' ')}", "clause_id": f"c{num}", "op": "insert",
                         "kinds": [], "values": {}, "predicates": [], "violation": True, "insert_type": typ,
                         "new_clause": {"id": f"c{num}", "kind": "clause", "number": num, "prefix": num,
                                        "heading": typ.replace("_", " ").title(), "section": typ.replace("_", " ").title(),
                                        "text": REQUIRED_TEXT.get(typ, f"[{typ} clause]"), "type": typ},
                         "detail": f"Insert missing {typ.replace('_', ' ')} clause"})
    return hits


def evaluate_all(rules: list[dict], doc: dict, required_types: list[str] | None = None) -> list[dict]:
    out: list[dict] = []
    for r in rules:
        if r.get("enabled", True):
            for hit in evaluate(r, doc, required_types):
                hit["severity"] = r.get("severity", "medium")
                hit["comment"] = r.get("comment", "")
                hit["internal"] = r.get("internal", "")
                out.append(hit)
    return out


def apply_hit(clause: dict, hit: dict) -> dict:
    c = deepcopy(clause)
    if "new_text" in hit:
        c["text"] = hit["new_text"]
    elif "target" in hit:
        for v in extract_values(c["text"]):
            if v["kind"] == hit["target"]["kind"] and v["norm"] == hit["target"]["norm"]:
                c["text"] = replace_value(c["text"], v, hit["new_raw"])
                break
    return c
