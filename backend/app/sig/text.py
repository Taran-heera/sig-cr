"""Text helpers shared by the integrity engine: whitespace normalisation, number words,
tokenisation and lightweight similarity. Nothing here rewrites legal meaning."""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from typing import Any

_WS = re.compile(r"\s+")
_WORD = re.compile(r"[a-z0-9]+(?:[.'][a-z0-9]+)*")

ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
NUMBER_WORDS = set(ONES) | set(TENS[2:]) | {"hundred", "thousand", "and"}

STOP = {
    "the", "a", "an", "of", "to", "and", "or", "in", "on", "for", "by", "with", "is", "are", "be", "this",
    "that", "any", "each", "shall", "will", "may", "its", "it", "as", "at", "from", "under", "such", "other",
    "party", "parties", "agreement", "all", "not", "no", "than", "within", "which", "has", "have",
}


def normalize_ws(s: str) -> str:
    return _WS.sub(" ", s or "").strip()


def squash(s: str) -> str:
    """Whitespace-insensitive form used for lossless reconstruction checks."""
    return _WS.sub("", s or "")


def int_to_words(n: int) -> str:
    if n < 0:
        return "minus " + int_to_words(-n)
    if n < 20:
        return ONES[n]
    if n < 100:
        t, o = divmod(n, 10)
        return TENS[t] + ("-" + ONES[o] if o else "")
    if n < 1000:
        h, r = divmod(n, 100)
        return ONES[h] + " hundred" + (" and " + int_to_words(r) if r else "")
    if n < 1_000_000:
        th, r = divmod(n, 1000)
        return int_to_words(th) + " thousand" + ((" and " if r < 100 else " ") + int_to_words(r) if r else "")
    return str(n)


def tokens(s: str, stop: bool = True) -> list[str]:
    toks = _WORD.findall((s or "").lower())
    return [t for t in toks if not stop or (t not in STOP and len(t) > 1)]


def jaccard(a: str, b: str) -> float:
    ta, tb = set(tokens(a)), set(tokens(b))
    if not ta and not tb:
        return 1.0
    return len(ta & tb) / max(1, len(ta | tb))


def cosine(a: str, b: str) -> float:
    ca, cb = Counter(tokens(a)), Counter(tokens(b))
    if not ca or not cb:
        return 0.0
    dot = sum(ca[t] * cb[t] for t in ca.keys() & cb.keys())
    na = math.sqrt(sum(v * v for v in ca.values()))
    nb = math.sqrt(sum(v * v for v in cb.values()))
    return dot / (na * nb) if na and nb else 0.0


def est_tokens(s: str) -> int:
    """Rough token estimate (about 4 characters per token for English legal prose)."""
    return max(1, round(len(s or "") / 4))


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_text(s: str) -> str:
    return sha256_bytes(s.encode("utf-8"))


def sha256_obj(obj: Any) -> str:
    return sha256_text(canonical_json(obj))


def word_diff(a: str, b: str) -> list[dict]:
    """Word-level diff as a list of {op: equal|insert|delete, text} segments (for tracked changes)."""
    from difflib import SequenceMatcher

    wa = re.findall(r"\S+|\s+", a or "")
    wb = re.findall(r"\S+|\s+", b or "")
    out: list[dict] = []
    for op, i1, i2, j1, j2 in SequenceMatcher(None, wa, wb, autojunk=False).get_opcodes():
        if op == "equal":
            out.append({"op": "equal", "text": "".join(wa[i1:i2])})
        else:
            if i2 > i1:
                out.append({"op": "delete", "text": "".join(wa[i1:i2])})
            if j2 > j1:
                out.append({"op": "insert", "text": "".join(wb[j1:j2])})
    # merge adjacent segments of the same op
    merged: list[dict] = []
    for seg in out:
        if merged and merged[-1]["op"] == seg["op"]:
            merged[-1]["text"] += seg["text"]
        else:
            merged.append(dict(seg))
    return merged
