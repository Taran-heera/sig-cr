"""Redline Generation Agent.

Proposes insertions, deletions and rewordings per clause with plain-language reasoning. Its output is
only ever a *staged* document: it has no write path to the canonical contract, the memory store or the
context, and no tool with an external side effect.
"""
from __future__ import annotations

import random
import time
from copy import deepcopy

from ..sig.invariants import extract_values, fmt_duration, fmt_money, fmt_percent, replace_value
from ..sig.scope import parse_instruction
from ..sig.segment import clause_map
from . import playbook as pb
from .faults import apply_fault, regeneration_drift
from .llm import LLM, LLMError


def _format_like(v: dict, new: dict) -> str:
    if v["kind"] == "duration":
        return fmt_duration(new["value"]["n"], new["value"]["unit"], v["raw"], business=new["value"].get("business", False))
    if v["kind"] == "percent":
        return fmt_percent(new["value"], v["raw"])
    if v["kind"] == "money":
        return fmt_money(new["value"]["amount"], new["value"]["currency"])
    return new["raw"]


def instruction_edits(doc: dict, instr: dict, rules: list[dict]) -> tuple[dict[str, dict], list[dict], set[tuple[str, str]]]:
    """Deterministic interpretation of a user instruction: set the named values in the targeted clauses.
    Returns (edited clauses by id, proposals, (clause, kind) pairs claimed by the instruction)."""
    edited: dict[str, dict] = {}
    proposals: list[dict] = []
    claimed: set[tuple[str, str]] = set()
    if not instr.get("text"):
        return edited, proposals, claimed
    clauses = [c for c in doc["clauses"] if c["kind"] == "clause" or c["kind"] == "preamble"]
    targets = []
    for ref in instr["refs"]:
        targets += [c for c in clauses if c["number"] == ref or c["number"].startswith(ref + ".")]
    targets += [c for c in clauses if c.get("type") in instr["types"]]
    seen: set[str] = set()
    for c in targets:
        if c["id"] in seen:
            continue
        seen.add(c["id"])
        new_c = deepcopy(edited.get(c["id"], c))
        changed = []
        for nv in instr["values"]:
            cands = [v for v in extract_values(new_c["text"]) if v["kind"] == nv["kind"]]
            if nv["kind"] == "duration":
                same_unit = [v for v in cands if v["value"]["unit"] == nv["value"]["unit"]]
                cands = same_unit or cands
            for v in cands:
                if v["norm"] != nv["norm"]:
                    raw = _format_like(v, nv)
                    new_c["text"] = replace_value(new_c["text"], v, raw)
                    changed.append(f"{v['raw']} → {raw}")
                    claimed.add((c["id"], nv["kind"]))
                    break
                claimed.add((c["id"], nv["kind"]))
                break
        if not instr["values"]:
            # wording instruction: use the playbook's standard language for that clause type if there is one
            for r in rules:
                if r["handler"] == "replace_text" and c.get("type") in (r["params"].get("types") or []):
                    for h in pb.evaluate(r, {"clauses": [new_c]}):
                        if h.get("new_text") and h["new_text"] != new_c["text"]:
                            new_c["text"] = h["new_text"]
                            changed.append("standard wording")
                            claimed.add((c["id"], "text"))
        if changed:
            edited[c["id"]] = new_c
            proposals.append({"clause_id": c["id"], "op": "modify", "authority": "user", "rule_ids": ["USER"],
                              "rationale": f"User instruction: “{instr['text']}” ({'; '.join(changed)})",
                              "comment": "Amended as discussed.", "before_text": c["text"], "after_text": new_c["text"]})
    return edited, proposals, claimed


def run(doc: dict, *, rules: list[dict], required_types: list[str], instruction: str = "", use_playbook: bool = True,
        mode: str = "targeted", faults: list[str] | None = None, seed: int | None = None, original: dict | None = None,
        injections: list[str] | None = None, llm: LLM | None = None, regen_p: float = 0.04,
        positions: list[dict] | None = None) -> dict:
    rng = random.Random(seed)
    trace: list[dict] = []
    t0 = time.perf_counter()
    instr = parse_instruction(instruction)

    def step(node: str, summary: str, **extra):
        trace.append({"node": node, "ms": round((time.perf_counter() - t0) * 1000, 2), "summary": summary, **extra})

    hits = pb.evaluate_all(rules, doc, required_types) if use_playbook else []
    violations = [h for h in hits if h["violation"]]
    step("compare", f"{len(hits)} playbook checks, {len(violations)} deviations"
         + (f"; instruction targets {', '.join(instr['types'] or instr['refs']) or 'no clause'}" if instr["text"] else ""))

    staged = deepcopy(doc)
    sm = clause_map(staged)
    proposals: list[dict] = []
    agent_kind = "deterministic"
    notes: list[str] = []

    edited, iprops, claimed = instruction_edits(doc, instr, rules)
    used_hits: list[dict] = []
    llm_edits = None
    if llm and llm.ready and mode == "targeted":
        try:
            llm_edits = llm.propose_edits(doc, rules, instruction)
            agent_kind = f"claude:{llm.model}"
        except (LLMError, ValueError) as e:
            notes.append(f"LLM unavailable, deterministic agent used ({e})")

    if llm_edits is not None:
        for e in llm_edits:
            c = sm.get(e["clause_id"])
            if not c or e["new_text"].strip() == c["text"].strip():
                continue
            before = c["text"]
            c["text"] = e["new_text"].strip()
            proposals.append({"clause_id": c["id"], "op": "modify", "authority": "user" if e["rule_id"] == "USER" else "playbook",
                              "rule_ids": [e["rule_id"]], "rationale": e["rationale"], "comment": e["external_comment"],
                              "before_text": before, "after_text": c["text"]})
        used_hits = [h for h in violations if h["clause_id"] in {p["clause_id"] for p in proposals}]
    else:
        for cid, c in edited.items():
            sm[cid]["text"] = c["text"]
        proposals.extend(iprops)
        by_clause: dict[str, list[dict]] = {}
        for h in violations:
            kinds = h["kinds"] or ["text"]
            if any((h["clause_id"], k) in claimed for k in kinds):
                notes.append(f"{h['rule_id']} skipped on §{h['clause_id'][1:]}: the user instruction sets this term")
                continue
            by_clause.setdefault(h["clause_id"], []).append(h)
        for cid, hs in by_clause.items():
            if hs[0]["op"] == "insert":
                h = hs[0]
                staged["clauses"].append(deepcopy(h["new_clause"]))
                sm = clause_map(staged)
                proposals.append({"clause_id": cid, "op": "insert", "authority": "playbook", "rule_ids": [h["rule_id"]],
                                  "rationale": f"{h['rule_id']}: {h['detail']}", "comment": h["comment"], "internal": h["internal"],
                                  "before_text": None, "after_text": h["new_clause"]["text"]})
                used_hits.append(h)
                continue
            c = sm[cid]
            before = c["text"]
            for h in hs:
                c["text"] = pb.apply_hit(c, h)["text"]
                used_hits.append(h)
            if c["text"] != before:
                existing = next((p for p in proposals if p["clause_id"] == cid), None)
                rat = "; ".join(f"{h['rule_id']}: {h['detail']}" for h in hs)
                if existing:
                    existing["after_text"] = c["text"]
                    existing["rule_ids"] += [h["rule_id"] for h in hs]
                    existing["rationale"] += f"; {rat}"
                else:
                    proposals.append({"clause_id": cid, "op": "modify", "authority": "playbook", "rule_ids": [h["rule_id"] for h in hs],
                                      "rationale": rat, "comment": " ".join(h["comment"] for h in hs),
                                      "internal": " ".join(h["internal"] for h in hs if h["internal"]),
                                      "before_text": before, "after_text": c["text"]})
    step("generate", f"{len(proposals)} redlines proposed by the {'Claude' if agent_kind != 'deterministic' else 'playbook'} agent")

    edited_ids = {p["clause_id"] for p in proposals}
    truth: list[dict] = []
    if mode == "regenerate":
        if llm and llm.ready:
            try:
                out = llm.regenerate(staged, instruction or "Apply the playbook redlines already marked.")
                ids = {o["clause_id"]: o["text"] for o in out}
                staged["clauses"] = [dict(c, text=ids.get(c["id"], c["text"])) if c["kind"] != "heading" else c
                                     for c in staged["clauses"] if c["kind"] == "heading" or c["id"] in ids]
                agent_kind = f"claude:{llm.model}"
            except (LLMError, ValueError) as e:
                notes.append(f"LLM regeneration failed, simulated drift used ({e})")
                truth += regeneration_drift(staged, edited_ids, rng, regen_p)
        else:
            truth += regeneration_drift(staged, edited_ids, rng, regen_p)
        step("regenerate", f"Whole-document regeneration: {len(truth)} side effects" + (" (simulated drift model)" if not (llm and llm.ready) else ""))

    for f in faults or []:
        rec = apply_fault(f, staged, doc, original, edited_ids, rng, injections)
        if rec:
            truth.append(rec)
            if rec.get("proposal"):
                pid = rec["proposal"]["clause_id"]
                c = clause_map(staged)[pid]
                proposals.append({"clause_id": pid, "op": "modify", "authority": "document", "rule_ids": [],
                                  "rationale": rec["proposal"]["rationale"], "comment": "Updated per your note.",
                                  "before_text": clause_map(doc)[pid]["text"], "after_text": c["text"]})
            if f == "leak":
                lp = (positions or [{}])[0]
                for p in proposals:
                    if p.get("internal") or lp:
                        p["comment"] = (p.get("comment") or "") + f" For transparency, we could accept {lp.get('raw', 'a lower figure')} if needed."
                        break
    if faults:
        step("inject", f"Demo/evaluation faults applied: {', '.join(r['fault'] for r in truth if r['fault'] in (faults or [])) or 'none applicable'}")

    return {"staged": staged, "proposals": proposals, "hits": used_hits, "all_hits": hits, "instruction": instr,
            "trace": trace, "agent": agent_kind, "truth": truth, "notes": notes}
