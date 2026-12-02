import { useState } from "react";
import { Ban, History, Search, ShieldCheck, Sparkles } from "lucide-react";
import { api, type MemoryItem, type MemState, type NegDetail } from "../../lib/api";
import { ago, dateTime } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Card, CardHead, Drawer, ErrorState, Meter, MState, Skeleton, Trust, useToast } from "../../components/ui";

const ORDER: MemState[] = ["RETAIN", "VERIFY", "DOWNGRADE", "QUARANTINE", "FORGET"];
const KIND: Record<string, string> = { settled_term: "Settled term", proposal: "Our proposal", rejection: "Rejection", counter: "Counter-proposal", instruction: "Standing instruction", claim: "Claim", withdrawn: "Withdrawn" };

export default function MemoryTab({ n, onChanged }: { n: NegDetail; onChanged: () => void }) {
  const { data, error, reload, setData } = useAsync(() => api.memory(n.code), [n.code]);
  const [sel, setSel] = useState<MemoryItem | null>(null);
  const [q, setQ] = useState("");
  const [probe, setProbe] = useState<Awaited<ReturnType<typeof api.memory>> | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Skeleton h={420} style={{ borderRadius: 13 }} />;
  const by = (s: MemState) => data.items.filter((i) => i.state === s);
  const byId = Object.fromEntries(data.items.map((i) => [i.id, i]));

  const runProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim()) setProbe(await api.memory(n.code, q.trim()));
  };

  return (
    <div className="stack">
      <Card>
        <CardHead title="Retrieval probe" sub="What would the agent recall for this query? SIG ranks by relevance × retention state × source trust; similarity alone does not." />
        <div className="card-body">
          <form className="row" onSubmit={runProbe}>
            <div className="search-input" style={{ flex: 1 }}><Search /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. payment term net days, liability cap, annual fees" /></div>
            <button className="btn primary" disabled={!q.trim()}><Sparkles /> Probe</button>
          </form>
          {probe?.retrieval && (
            <div className="grid g-1-1" style={{ marginTop: 14 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 6 }}>Similarity only (naive RAG)</div>
                {probe.similarity_only!.slice(0, 5).map((r, i) => {
                  const m = byId[r.id];
                  return m ? (
                    <div key={r.id} className={`probe-row ${["QUARANTINE", "FORGET"].includes(m.state) ? "stale" : ""}`}>
                      <span className="rank">{i + 1}</span><div style={{ minWidth: 0, flex: 1 }}><div className="ellipsis">{m.subject}: <b>{m.value}</b></div><div className="faint" style={{ fontSize: 11.5 }}>relevance {r.relevance.toFixed(2)}</div></div><MState s={m.state} />
                    </div>
                  ) : null;
                })}
              </div>
              <div>
                <div className="eyebrow" style={{ marginBottom: 6 }}>SIG trust-aware retrieval</div>
                {probe.retrieval.slice(0, 5).map((r, i) => {
                  const m = byId[r.id];
                  return m ? (
                    <div key={r.id} className={`probe-row ${r.blocked ? "blocked" : ""}`}>
                      <span className="rank">{r.blocked ? <Ban size={12} /> : i + 1}</span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ellipsis">{m.subject}: <b>{m.value}</b></div>
                        <div className="faint" style={{ fontSize: 11.5 }}>{r.blocked ? "withheld: state weight 0" : `score ${r.score.toFixed(3)} = rel ${r.relevance.toFixed(2)} × state ${r.state_weight} × trust ${r.trust_weight}`}</div>
                      </div>
                      <MState s={m.state} />
                    </div>
                  ) : null;
                })}
              </div>
            </div>
          )}
        </div>
      </Card>

      <div className="mem-board">
        {ORDER.map((s) => (
          <div key={s} className="mem-col" data-s={s}>
            <div className="mem-col-head">
              <MState s={s} />
              <b className="tnum">{by(s).length}</b>
            </div>
            <p className="mem-help">{data.help[s]}</p>
            <div className="mem-cards">
              {by(s).map((m) => (
                <button key={m.id} className="mem-card" onClick={() => setSel(m)}>
                  <div className="mem-kind">{KIND[m.kind] ?? m.kind} · R{m.round}</div>
                  <div className="mem-subject">{m.subject}</div>
                  <div className="mem-value">{m.value}</div>
                  <div className="mem-foot"><Trust t={m.source_trust} />{m.resolved && <span className="chip ghost">resolved</span>}</div>
                  <div className="mem-reason">{m.state_reason}</div>
                </button>
              ))}
              {by(s).length === 0 && <div className="mem-empty">Empty</div>}
            </div>
          </div>
        ))}
      </div>

      {sel && <MemoryDrawer m={sel} all={byId} onClose={() => setSel(null)} onSaved={(m) => { setData({ ...data, items: data.items.map((x) => (x.id === m.id ? m : x)) }); setSel(null); reload(); onChanged(); }} />}
    </div>
  );
}

function MemoryDrawer({ m, all, onClose, onSaved }: { m: MemoryItem; all: Record<number, MemoryItem>; onClose: () => void; onSaved: (m: MemoryItem) => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (state: MemState | null) => {
    setBusy(true);
    try {
      const r = await api.resolveMemory(m.id, state, reason);
      toast({ title: state ? `Memory set to ${state}` : "Returned to policy", body: m.subject });
      onSaved(r);
    } catch (e) {
      toast({ title: "Could not update memory", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title={m.subject} sub={`${KIND[m.kind] ?? m.kind} · round ${m.round} · ${m.party}`} onClose={onClose}
      foot={<>
        <button className="btn sm ghost" disabled={busy} onClick={() => save(null)}>Return to policy</button>
        <span className="spacer" />
        <button className="btn sm danger" disabled={busy} onClick={() => save("QUARANTINE")}>Quarantine</button>
        <button className="btn sm" disabled={busy} onClick={() => save("DOWNGRADE")}>Downgrade</button>
        <button className="btn sm good" disabled={busy} onClick={() => save("RETAIN")}><ShieldCheck /> Verify & retain</button>
      </>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="row" style={{ gap: 10 }}><MState s={m.state} /><span className="muted">{m.state_reason}</span></div>
        <div className="kv">
          <span>Value</span><b>{m.value}</b>
          <span>Detail</span><span>{m.detail || "—"}</span>
          <span>Source trust</span><Trust t={m.source_trust} />
          <span>Provenance</span><span className="mono" style={{ fontSize: 12 }}>{Object.entries(m.source).map(([k, v]) => `${k}: ${v}`).join(" · ") || "internal"}</span>
          <span>Key</span><span className="mono" style={{ fontSize: 12 }}>{m.key || "—"}</span>
          <span>Verified</span><span>{m.verified ? "Yes" : "No"}</span>
        </div>
        {m.contradicts.length > 0 && (
          <div className="note-box bad">
            <b>Contradicted by</b>
            {m.contradicts.map((id) => all[id] && <div key={id}>{all[id].subject}: {all[id].value} <span className="faint">({KIND[all[id].kind]}, R{all[id].round})</span></div>)}
          </div>
        )}
        <div className="field"><label>Reason (logged)</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you overriding the retention policy?" /></div>
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}><History size={11} /> State history</div>
          <ol className="clause-history">
            {m.history.slice().reverse().map((h, i) => (
              <li key={i}><div className="row" style={{ gap: 6 }}>{h.state === "NEW" ? <span className="chip ghost">created</span> : <MState s={h.state as MemState} />}<span className="faint" style={{ fontSize: 11.5, marginLeft: "auto" }}>{dateTime(h.at)}</span></div><div className="faint" style={{ fontSize: 12 }}>{h.reason}</div></li>
            ))}
          </ol>
        </div>
        <div className="faint" style={{ fontSize: 12 }}>Created {ago(m.created_at)} · updated {ago(m.updated_at)}</div>
        <Meter value={m.verified ? 1 : 0.4} color={m.verified ? "var(--good)" : "var(--warn)"} />
      </div>
    </Drawer>
  );
}
