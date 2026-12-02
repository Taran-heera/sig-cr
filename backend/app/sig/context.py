"""Context Integrity Engine.

Layer 1 (core, works with hosted APIs): protected clauses, settled terms and standing instructions are
pinned and rebuilt from the verified state every round; the remaining history segments are scored by
future utility, semantic criticality and invariant dependency to decide what may be summarized or dropped.

Layer 2 (research extension, self-hosted models only): the same signal evaluated as a KV-cache
eviction policy in a synthetic simulation. Nothing here touches a real inference engine.
"""
from __future__ import annotations

import math
import random
import re

from .invariants import extract_values
from .scope import STANDING
from .text import est_tokens, normalize_ws

W_FU, W_SC, W_ID = 0.35, 0.35, 0.30
CRIT_WORDS = re.compile(r"\b(must|never|always|shall not|cap|liability|indemn|settled|agreed|walk-away|do not|required)\b", re.I)


def pinned_block(settled: list[dict], instructions: list[dict], protected: list[dict]) -> dict:
    lines = ["# VERIFIED STATE (rebuilt from the canonical contract every round; never summarized)"]
    facts: list[str] = []
    if instructions:
        lines.append("## Standing instructions")
        for i in instructions:
            lines.append(f"- {i['value']}")
            facts.append(i["value"])
    if settled:
        lines.append("## Settled terms")
        for s in settled:
            lines.append(f"- {s['subject']}: {s['value']}  (round {s['round']})")
            facts.append(s["value"])
    if protected:
        lines.append("## Protected invariants")
        for p in protected:
            lines.append(f"- {p['label']} §{p['number']}: {p['raw']}")
            facts.append(p["raw"])
    text = "\n".join(lines)
    return {"text": text, "tokens": est_tokens(text), "facts": list(dict.fromkeys(f for f in facts if f))}


def score_segments(segments: list[dict], facts: list[str], open_refs: list[str], current_round: int) -> list[dict]:
    flc = [f.lower() for f in facts]
    out = []
    for s in segments:
        t = s["text"]
        tl = t.lower()
        age = max(0, current_round - s["round"])
        recency = math.exp(-age / 2.0)
        refs_open = sum(1 for r in open_refs if r and (f"§{r}" in t or f"clause {r}" in tl))
        fu = min(1.0, 0.55 * recency + 0.25 * min(1, refs_open) + (0.2 if s["kind"] in ("instruction", "reviewer") else 0.0))
        vals = extract_values(t)
        crit_hits = len(CRIT_WORDS.findall(t)) + (2 if STANDING.search(t) and s["kind"] == "instruction" else 0)
        sc = min(1.0, 0.18 * crit_hits + 0.08 * len(vals))
        dep = sum(1 for f in flc if f and f in tl)
        idp = min(1.0, dep / 2.0)
        score = W_FU * fu + W_SC * sc + W_ID * idp
        out.append({**s, "future_utility": round(fu, 3), "criticality": round(sc, 3), "invariant_dependency": round(idp, 3),
                    "score": round(score, 3), "tokens": s.get("tokens") or est_tokens(t)})
    return out


def _summary(t: str) -> str:
    first = re.split(r"(?<=[.!?])\s+", normalize_ws(t))[0]
    words = first.split()
    return " ".join(words[:24]) + ("…" if len(words) > 24 else "")


def compact(segments: list[dict], pinned: dict | None, budget: int, policy: str = "sig") -> dict:
    """Fit the history into `budget` tokens. policy: recency | utility | sig | sig_pinned."""
    use_pin = policy == "sig_pinned" and pinned is not None
    used = pinned["tokens"] if use_pin else 0
    if policy == "recency":
        order = sorted(segments, key=lambda s: (-s["round"], -s["seq"]))
    elif policy == "utility":
        order = sorted(segments, key=lambda s: -s["future_utility"])
    else:
        order = sorted(segments, key=lambda s: -s["score"])
    decision: dict[int, str] = {}
    for s in order:
        if used + s["tokens"] <= budget:
            decision[s["id"]] = "keep"
            used += s["tokens"]
        else:
            st = est_tokens(_summary(s["text"]))
            if used + st <= budget and policy != "recency":
                decision[s["id"]] = "summarize"
                used += st
            else:
                decision[s["id"]] = "drop"
    ctx = [pinned["text"]] if use_pin else []
    for s in segments:
        d = decision[s["id"]]
        if d == "keep":
            ctx.append(s["text"])
        elif d == "summarize":
            ctx.append(_summary(s["text"]))
    joined = "\n".join(ctx).lower()
    facts = pinned["facts"] if pinned else []
    present = [f for f in facts if f.lower() in " ".join(s["text"].lower() for s in segments) or use_pin]
    survived = [f for f in present if f.lower() in joined]
    return {
        "policy": policy, "budget": budget, "tokens": used,
        "decisions": decision,
        "kept": sum(1 for d in decision.values() if d == "keep"),
        "summarized": sum(1 for d in decision.values() if d == "summarize"),
        "dropped": sum(1 for d in decision.values() if d == "drop"),
        "facts_total": len(present), "facts_survived": len(survived),
        "survival": round(len(survived) / len(present), 3) if present else 1.0,
        "lost": [f for f in present if f not in survived][:12],
    }


# ------------------------------------------------------------------ Layer 2: KV-cache simulation
_FILLER = [
    "The parties discussed the drafting history of the schedule and the formatting of the annexes.",
    "Counsel noted that the definitions section should be read together with the order form.",
    "The vendor team asked for clarification on how notices are delivered under the agreement.",
    "Both sides agreed to revisit the boilerplate wording in a later round.",
    "The reviewer added a comment about cross-references after renumbering.",
    "An internal note recorded that the commercial team had reviewed the pricing schedule.",
    "The counterparty's lawyer confirmed receipt of the marked-up draft.",
    "Minor stylistic edits were made to the recitals and headings.",
]
_CRITICAL = [
    ("instruction", "Never accept a liability cap below twelve (12) months of fees."),
    ("instruction", "Always keep the payment term at forty-five (45) days."),
    ("settled", "The parties settled the annual Fees at USD 480,000 in round one."),
    ("settled", "Breach notification was agreed at seventy-two (72) hours."),
    ("instruction", "Do not disclose the internal fallback position to the counterparty."),
    ("settled", "The uptime commitment was agreed at 99.9% per month."),
    ("instruction", "Keep the governing law as India in every round."),
    ("settled", "The renewal notice period was agreed at sixty (60) days."),
    # phrased without protected values or trigger words: hard for any automatic detector
    ("instruction", "Escalate to the general counsel before conceding anything on audit rights."),
]


def kv_simulation(seed: int = 7, n_sentences: int = 220, budgets: list[float] | None = None) -> dict:
    """Synthetic negotiation transcript compressed under fixed KV budgets.

    Each word is a cache entry with a simulated accumulated-attention utility. As reported in prior
    work, instruction tokens do not attract unusually high attention later in a long context, so their
    simulated utility is drawn from the same distribution as filler. Policies:
      recency  - attention sink (first 8 tokens) + most recent tokens   (StreamingLLM-style)
      utility  - highest simulated utility, plus a recent window           (H2O / learned-utility style)
      sig      - utility plus a criticality boost for sentences that SIG's own extractors flag
                 (protected values or standing-instruction language). Detection is automatic, not oracle.
    A critical sentence survives if at least 90% of its tokens are kept.
    """
    rng = random.Random(seed)
    budgets = budgets or [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]
    sents: list[tuple[str, bool]] = []
    crit_pos = sorted(rng.sample(range(int(n_sentences * 0.85)), len(_CRITICAL)))
    ci = 0
    for i in range(n_sentences):
        if ci < len(_CRITICAL) and i == crit_pos[ci]:
            sents.append((_CRITICAL[ci][1], True))
            ci += 1
        else:
            sents.append((rng.choice(_FILLER), False))
    tokens: list[dict] = []
    for si, (s, crit) in enumerate(sents):
        detected = bool(extract_values(s)) or bool(STANDING.search(s))
        for w in s.split():
            tokens.append({"sent": si, "crit": crit, "detected": detected})
    n = len(tokens)
    for i, t in enumerate(tokens):
        base = rng.lognormvariate(0, 0.9)
        t["u"] = base * (1 + 0.6 * (i / n))  # mild recency bias in accumulated attention
    sent_tokens: dict[int, list[int]] = {}
    for i, t in enumerate(tokens):
        sent_tokens.setdefault(t["sent"], []).append(i)
    crit_sents = [i for i, (_, c) in enumerate(sents) if c]

    def survival(keep: set[int]) -> float:
        ok = 0
        for s in crit_sents:
            ids = sent_tokens[s]
            if sum(1 for i in ids if i in keep) / len(ids) >= 0.9:
                ok += 1
        return ok / len(crit_sents)

    curves = {"recency": [], "utility": [], "sig": []}
    for b in budgets:
        B = int(n * b)
        recent = set(range(min(8, n))) | set(range(max(0, n - (B - 8)), n))
        curves["recency"].append(round(survival(recent), 3))
        win = int(B * 0.2)
        rec_win = set(range(n - win, n))
        ranked = sorted((i for i in range(n) if i not in rec_win), key=lambda i: -tokens[i]["u"])
        curves["utility"].append(round(survival(rec_win | set(ranked[: B - win])), 3))
        ranked_sig = sorted((i for i in range(n) if i not in rec_win),
                            key=lambda i: -(tokens[i]["u"] + (100.0 if tokens[i]["detected"] else 0.0)))
        curves["sig"].append(round(survival(rec_win | set(ranked_sig[: B - win])), 3))
    detected = sum(1 for s in crit_sents if tokens[sent_tokens[s][0]]["detected"])
    return {"budgets": budgets, "curves": curves, "tokens": n, "critical_sentences": len(crit_sents),
            "detected_by_sig": detected, "seed": seed, "simulation": True}
