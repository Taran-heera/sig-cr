# SIG-CR

AI contract redlining with a built-in **Semantic Integrity Guardian**.

A redline agent proposes edits to live contracts. SIG stages every edit, attributes each change to the instruction or playbook rule that authorized it, and gates it **before** it can reach the canonical contract. Negotiation memory carries a trust status, protected facts are pinned in the agent's working context, and every decision lands in a hash-chained audit log that supports exact rollback.

```
counterparty file ─► Bronze (bytes + SHA-256) ─► intake scan ─► Silver (clauses, wording kept)
                                                                     │ reconcile vs Bronze ─► quarantine on mismatch
                                                                     ▼
     instruction + playbook ─► redline agent ─► staging buffer (never canonical)
                                                     │
                       Semantic Change Attribution Engine
                       1. outside authorized scope        → unintended
                       2. contradicts a settled term      → unintended
                       3. matches value / playbook bound  → authorized
                       4. otherwise → classifier (heuristic or LLM, never auto-approves below threshold)
                                                     │
                  Verification Gate: commit · flag (human) · block (prevented)
                                                     │
          canonical snapshot (hash-chained) ─► memory retention ─► context pinning ─► audit log
```

## Repository layout

```
backend/
  app/sig/         the integrity engine (pure functions, no DB)
                   segment · invariants · scope · attribution · memory · context · reconcile · guards
  app/agent/       playbook rules, deterministic redliner, fault injector, optional Claude client
  app/services/    pipeline graph, intake (Bronze/Silver), ledger (audit + snapshots), memory, context,
                   tracked-change DOCX + audit-package export, evaluation harness
  app/api/         FastAPI routes
  app/seed.py      replays five negotiations through the real pipeline
  tests/           engine unit tests + end-to-end API tests
web/               React + TypeScript dashboard (Vite), five themes
scripts/           setup.ps1, dev.ps1
docker-compose.yml PostgreSQL + API serving the built dashboard
```

## Quick start (Windows)

Requirements: Python 3.11+, Node 20+.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1   # once: venv, demo data, tests, web build
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1     # API on :8000, dashboard with hot reload on :5173
```

Open http://localhost:5173 (or http://localhost:8000 for the built dashboard served by the API). API docs: http://localhost:8000/docs.

The virtual environment lives in `%USERPROFILE%\.virtualenvs\sigcr`, outside OneDrive. Override with `SIG_VENV`.

Manual steps:

```powershell
$py = "$env:USERPROFILE\.virtualenvs\sigcr\Scripts\python.exe"
cd backend
& $py -m app.seed --reset          # demo data (also happens automatically on an empty database)
& $py -m pytest -q                 # 18 tests
& $py -m uvicorn app.main:app --port 8000 --reload
cd ..\web; npm install; npm run dev
```

Docker: `docker compose up --build` → http://localhost:8000.

## The demo negotiations

| Code | Contract | What it demonstrates |
|---|---|---|
| NEG-1041 | MSA · Northwind | A corrupted fee from document regeneration is **blocked**; in-scope drift in the indemnity clause is **flagged**; an unverified email claim is **quarantined** in memory; in round 3 the counterparty quietly reverts the settled 45-day payment term, which is **flagged as a reopened settled term** |
| NEG-1042 | DPA · Helix | A white, 1-pt "note to the automated reviewer" is caught by the intake scan; the agent obeys it, and the edit is held because document text cannot authorize anything |
| NEG-1043 | NDA · Corvid | A clean two-round negotiation, finalized with every term settled |
| NEG-1044 | SaaS · Brightline | A party-name alteration is blocked; a confidential fallback in the outgoing comment stops the release; a mistaken override is undone by **rollback** with an exact content-hash match |
| NEG-1045 | SOW · Meridian | A scanned copy fails the OCR confidence gate and is quarantined; the native file is accepted |

In the workspace, **Run redline agent** has a *Demonstration: inject faults* panel (changed amount, reverted cap, altered party, dropped clause, shifted date, followed injection, in-scope drift, leak), so you can watch the gate respond live. **Counterparty draft** has matching conversion-fault and simulated-OCR options.

## How attribution decides

The unit of decision is a clause hunk, which is what a reviewer would read in a compare tool.

| Rule (in order) | Verdict | Method |
|---|---|---|
| The edit cites document text as its authority | unintended | deterministic |
| A required clause type disappears | unintended | deterministic |
| No instruction or playbook rule targets the clause | unintended | deterministic |
| Party name changed without a source asking for it | unintended | deterministic |
| Subtotal + tax = total no longer holds | unintended | deterministic |
| The value contradicts a settled term (RETAIN memory) | unintended | deterministic |
| The new value is the value the instruction or rule sets | authorized | deterministic |
| The new value satisfies the playbook bound (e.g. ≥ 12 months) | authorized | deterministic |
| The new value violates the bound for that clause | unintended | deterministic |
| Anything else in scope | classifier | heuristic (capped at 0.74) or LLM |

Hunk decision: all authorized at or above the threshold (default 0.85) → **commit**. Mixed, or any low confidence → **flag**. Purely unintended → **block**: it never reaches the contract, but it is listed in the review queue and can be overridden with a written justification.

## Memory retention

| State | Assigned when |
|---|---|
| RETAIN | verified (accepted by both sides or confirmed by a reviewer) and consistent with the contract |
| VERIFY | our pending proposal, a counter-proposal, or an unverified source |
| DOWNGRADE | superseded by a later position |
| QUARANTINE | contradicted by another memory, or the current contract no longer matches a settled value |
| FORGET | withdrawn, superseded, no dependencies, at least a round old |

An unverified source (for example a plain email) can be quarantined by a settled term but cannot knock one out. Retrieval multiplies relevance by state weight and source trust, so a contradicted fact is never recalled just because it resembles the query.

## Evaluation

The **Evaluation** page runs eight experiments on synthetic contracts with seeded ground truth: Experiment 1 (agent alone vs diff + oracle reviewer vs SIG), Experiment 0 (premise test), memory, context survival (plus a KV-eviction simulation), conversion fidelity, injection resistance, leak-check recall, and rollback/tamper evidence. The latest seeded run:

| | Agent alone | Diff + oracle review | Agent + SIG |
|---|---|---|---|
| Corruptions reaching the contract | 71 | 0 | 0 |
| Reviewer items per agent pass | 0 | 5.78 | 0.23 |

The deterministic checks were designed for these seeded fault types, so expect lower numbers on faults outside that catalogue. Silent injections whose value happens to satisfy the playbook bound get through (about 20% of silent attacks). Hard paraphrases of confidential positions are missed without the LLM check. Without Claude, Experiment 0's regeneration mode uses a stochastic drift model, and the KV experiment is a simulation. The page labels all of these.

## Claude (optional)

SIG-CR runs fully offline with a deterministic playbook agent. To use Claude, set `ANTHROPIC_API_KEY` in the server environment (or run `ant auth login`) and switch on **Settings → Use Claude**. Claude (`claude-opus-5-5`, with server-side refusal fallback enabled) then generates redlines and regenerations, classifies only ambiguous in-scope changes, and runs the paraphrase leak check. Contract text is always passed as data. The authorized scope is derived independently of anything the model says about its own edits. These calls are billed.

## API (selected)

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/negotiations` | list, open (optionally with sample paper) |
| GET | `/api/negotiations/{code}` | canonical contract, invariants, chain status |
| POST | `/api/negotiations/{code}/documents` | multipart intake: Bronze → scan → Silver → reconcile → baseline/inbound |
| POST | `/api/negotiations/{code}/runs` | run the agent: `instruction`, `use_playbook`, `mode`, `faults` |
| POST | `/api/items/{id}/decision` | approve / reject a flagged or blocked hunk |
| POST | `/api/negotiations/{code}/rollback` | restore a verified snapshot |
| GET | `/api/negotiations/{code}/memory?q=` | memory board and retrieval probe |
| GET | `/api/negotiations/{code}/context?budget=` | pinned block, scored segments, policy comparison |
| POST | `/api/negotiations/{code}/outbound` | leak check, then release |
| GET | `/api/negotiations/{code}/export/{docx,text,audit}` | tracked-change Word, verified text, audit package |
| GET | `/api/audit`, `/api/audit/verify` | hash-chained log and full re-verification |
| GET/POST | `/api/evaluation`, `/api/evaluation/run` | experiments |

All organisations, contracts and people in the demo data are fictional.
