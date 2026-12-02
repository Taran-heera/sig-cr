import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, Cpu, FileQuestion, Gavel, Quote, ScrollText, Undo2, User, X } from "lucide-react";
import { api, type Item } from "../lib/api";
import { ago, KIND_LABEL, METHOD_LABEL } from "../lib/format";
import { Badge, DiffText, Meter, Sev, Tip, useToast, ValueChange, wordDiff } from "./ui";

const AUTH_LABEL: Record<string, string> = { playbook: "Playbook", user: "User instruction", document: "Document text", scope: "In scope", none: "No source", counterparty: "Counterparty" };

export function ItemCard({ item, onChanged, showNegotiation = false, defaultOpen, highlight }: {
  item: Item; onChanged?: (i: Item) => void; showNegotiation?: boolean; defaultOpen?: boolean; highlight?: boolean;
}) {
  const toast = useToast();
  const actionable = item.status === "pending" || item.status === "blocked";
  const [open, setOpen] = useState(defaultOpen ?? item.status === "pending");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const ref = useRef<HTMLElement>(null);
  const inbound = item.run_mode === "inbound" || item.authority === "counterparty";

  useEffect(() => {
    if (highlight) {
      setOpen(true);
      setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
    }
  }, [highlight]);

  const decide = async (action: "approve" | "reject") => {
    setBusy(action);
    try {
      const r = await api.decide(item.id, action, note);
      toast({
        title: action === "approve" ? (item.decision === "block" ? "Override applied" : inbound ? "Counterparty change accepted" : "Redline approved") : inbound ? "Settled wording restored" : "Redline rejected",
        body: `§${item.number || "preamble"} · logged to the audit chain`,
      });
      onChanged?.(r);
    } catch (e) {
      toast({ title: "Decision failed", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(null);
    }
  };

  const segs = wordDiff(item.before_text ?? "", item.after_text ?? "");
  const valueChanges = item.changes.filter((c) => c.kind !== "text");

  return (
    <article ref={ref} className={`item-card ${open ? "open" : ""} ${highlight ? "hl" : ""}`} data-decision={item.decision} data-status={item.status}>
      <button className="item-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="item-rail" />
        <div className="item-title">
          <div className="row" style={{ gap: 8, minWidth: 0 }}>
            <span className="item-num">§{item.number || "0"}</span>
            <span className="ellipsis" style={{ fontWeight: 500 }}>{item.heading || (item.clause_id === "c0" ? "Parties" : "Clause")}</span>
            {item.op !== "modify" && <span className="chip ghost">{item.op === "insert" ? "Insertion" : "Removal"}</span>}
            {showNegotiation && <Link to={`/negotiations/${item.negotiation}?tab=redlines&item=${item.id}`} className="chip" onClick={(e) => e.stopPropagation()}>{item.negotiation}</Link>}
          </div>
          <div className="item-reason ellipsis">{item.reason}</div>
        </div>
        <div className="item-meta">
          <Sev s={item.severity} />
          <Badge k={item.status} />
          <ChevronDown className="chev" />
        </div>
      </button>
      {open && (
        <div className="item-body">
          <div className="item-grid">
            <div>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Proposed change</div>
              <div className="paper-snippet serif"><DiffText segments={segs} /></div>
              {item.proposal && (
                <div className="rationale">
                  <div className="row" style={{ gap: 6 }}>
                    {item.proposal.authority === "document" ? <FileQuestion /> : item.proposal.authority === "user" ? <User /> : <ScrollText />}
                    <b>Agent's stated authority:</b> {AUTH_LABEL[item.proposal.authority] ?? item.proposal.authority}
                    {item.proposal.rule_ids?.length ? <span className="faint mono">{item.proposal.rule_ids.join(", ")}</span> : null}
                  </div>
                  <div className="muted" style={{ marginTop: 4 }}>{item.proposal.rationale}</div>
                  {item.proposal.comment && (
                    <div className="comment"><Quote /> <span>{item.proposal.comment}</span></div>
                  )}
                </div>
              )}
            </div>
            <div>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Attribution · {item.changes.length} change{item.changes.length === 1 ? "" : "s"}</div>
              <div className="changes">
                {item.changes.map((c) => (
                  <div key={c.id} className="change-row" data-v={c.verdict?.label}>
                    <div className="change-top">
                      <span className="change-kind">{KIND_LABEL[c.kind] ?? c.kind}</span>
                      {c.kind !== "text" && (c.before || c.after) ? <ValueChange c={c} /> : <span className="faint" style={{ fontSize: 12 }}>{c.kind === "text" ? "wording" : c.op}</span>}
                      <span className="spacer" />
                      {c.verdict && <Badge k={c.verdict.ambiguous ? "ambiguous" : c.verdict.label} label={c.verdict.ambiguous ? "Ambiguous" : undefined} />}
                    </div>
                    {c.verdict && (
                      <div className="change-why">
                        <span>{c.verdict.reason}</span>
                        <Tip tip={c.verdict.method === "deterministic" ? "Decided by a deterministic rule (scope, settled term, playbook bound)" : c.verdict.method === "llm" ? "LLM classifier, used only for ambiguous in-scope changes" : "Heuristic fallback: capped below the auto-commit threshold"}>
                          <span className="method-pill" data-m={c.verdict.method}>{c.verdict.method === "deterministic" ? <Gavel /> : <Cpu />}{METHOD_LABEL[c.verdict.method]}</span>
                        </Tip>
                        <span className="conf"><Meter value={c.verdict.confidence} color={c.verdict.confidence >= 0.85 ? "var(--good)" : "var(--warn)"} style={{ width: 54 }} /><span className="tnum faint">{Math.round(c.verdict.confidence * 100)}%</span></span>
                      </div>
                    )}
                  </div>
                ))}
                {valueChanges.length === 0 && item.changes.length === 0 && <div className="faint">No invariant changes.</div>}
              </div>
            </div>
          </div>
          {actionable ? (
            <div className="item-actions">
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
                placeholder={item.decision === "block" ? "Justification required to override a block" : "Note for the audit log (optional)"} />
              <button className="btn danger sm" disabled={!!busy} onClick={() => decide("reject")}>
                {busy === "reject" ? <span className="spinner" /> : inbound ? <Undo2 /> : <X />} {inbound ? "Restore settled" : item.decision === "block" ? "Keep blocked" : "Reject"}
              </button>
              <button className="btn good sm" disabled={!!busy || (item.decision === "block" && note.trim().length < 5)} onClick={() => decide("approve")}>
                {busy === "approve" ? <span className="spinner" /> : <Check />} {inbound ? "Accept change" : item.decision === "block" ? "Override & apply" : "Approve & commit"}
              </button>
            </div>
          ) : (
            <div className="item-decided faint">
              {item.decided_by ? <>Decided by {item.decided_by} · {ago(item.decided_at)}{item.note ? ` · “${item.note}”` : ""}</> :
                item.status === "committed" ? <>Committed automatically by the verification gate · {ago(item.created_at)}</> : <>{ago(item.created_at)}</>}
              {item.run_code && <span className="mono"> · {item.run_code}</span>}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
