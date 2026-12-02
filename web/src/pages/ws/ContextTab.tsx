import { useEffect, useState } from "react";
import { Pin } from "lucide-react";
import { api, type ContextView, type NegDetail } from "../../lib/api";
import { pct } from "../../lib/format";
import { Badge, Card, CardHead, Meter, Segmented, Skeleton, Tip } from "../../components/ui";

const POLICIES: { key: string; label: string; hint: string; color: string }[] = [
  { key: "recency", label: "Recency", hint: "Keep the newest history, drop the oldest (typical truncation)", color: "var(--series-1)" },
  { key: "utility", label: "Utility only", hint: "Rank by predicted future use (efficiency-oriented policies)", color: "var(--series-2)" },
  { key: "sig", label: "SIG score", hint: "Future utility + semantic criticality + invariant dependency", color: "var(--series-3)" },
  { key: "sig_pinned", label: "SIG + pinned", hint: "SIG score plus the verified-state block rebuilt every round", color: "var(--series-4)" },
];

export default function ContextTab({ n }: { n: NegDetail }) {
  const [budget, setBudget] = useState(900);
  const [policy, setPolicy] = useState("sig_pinned");
  const [data, setData] = useState<ContextView | null>(null);
  useEffect(() => {
    const t = setTimeout(() => api.context(n.code, budget, policy).then(setData).catch(() => {}), 120);
    return () => clearTimeout(t);
  }, [n.code, budget, policy]);
  if (!data) return <Skeleton h={420} style={{ borderRadius: 13 }} />;
  const total = data.history_tokens + data.pinned.tokens;

  return (
    <div className="stack">
      <Card>
        <CardHead title="Context budget" sub="Simulate how much negotiation history fits in the agent's window, and which protected facts survive compaction." />
        <div className="card-body">
          <div className="budget-row">
            <input type="range" min={150} max={Math.max(1600, total + 200)} step={10} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="range" aria-label="Token budget" />
            <span className="budget-val tnum"><b>{budget}</b> tokens</span>
            <span className="faint tnum" style={{ fontSize: 12 }}>history {data.history_tokens} · pinned {data.pinned.tokens}</span>
          </div>
          <div className="policy-grid">
            {POLICIES.map((p) => {
              const r = data.policies[p.key];
              return (
                <button key={p.key} className={`policy ${policy === p.key ? "on" : ""}`} onClick={() => setPolicy(p.key)}>
                  <div className="row" style={{ gap: 8 }}><i className="pdot" style={{ background: p.color }} /><b>{p.label}</b><span className="spacer" /><span className="tnum policy-val">{pct(r.survival)}</span></div>
                  <Meter value={r.survival} color={p.color} style={{ marginTop: 8 }} />
                  <div className="hint" style={{ marginTop: 6 }}>{p.hint}</div>
                  <div className="faint tnum" style={{ fontSize: 11.5, marginTop: 4 }}>{r.facts_survived}/{r.facts_total} protected facts · {r.kept} kept · {r.summarized} summarized · {r.dropped} dropped</div>
                </button>
              );
            })}
          </div>
          {data.policies[policy]?.lost.length > 0 && (
            <div className="note-box bad" style={{ marginTop: 12 }}><b>Lost under {POLICIES.find((p) => p.key === policy)?.label}:</b> {data.policies[policy].lost.join(" · ")}</div>
          )}
        </div>
      </Card>

      <div className="grid g-1-2">
        <Card>
          <CardHead title={<><Pin size={14} style={{ verticalAlign: -2 }} /> Pinned verified state</>} sub={`${data.pinned.tokens} tokens · rebuilt from the canonical contract each round`} />
          <div className="card-body"><pre className="pinned">{data.pinned.text}</pre></div>
        </Card>
        <Card>
          <CardHead title="History segments" sub={`Scored by future utility (${data.weights.future_utility}), criticality (${data.weights.criticality}) and invariant dependency (${data.weights.invariant_dependency})`}>
            <Segmented value={policy} onChange={setPolicy} options={POLICIES.map((p) => ({ value: p.key, label: p.label }))} />
          </CardHead>
          <div className="card-body segs">
            {data.segments.slice().reverse().map((s) => (
              <div key={s.id} className="seg-row" data-d={s.decision}>
                <div className="seg-top">
                  <span className="chip ghost">R{s.round} · {s.kind}</span>
                  <span className="faint" style={{ fontSize: 12 }}>{s.author}</span>
                  <span className="spacer" />
                  <Badge k={s.decision === "keep" ? "committed" : s.decision === "summarize" ? "flag" : "blocked"} label={s.decision === "keep" ? "Kept" : s.decision === "summarize" ? "Summarized" : "Dropped"} />
                  <span className="score tnum">{s.score.toFixed(2)}</span>
                </div>
                <div className="seg-text">{s.text}</div>
                <div className="seg-bars">
                  <Tip tip="Future utility: recency, open review items, instructions"><span className="sb"><span>Utility</span><Meter value={s.future_utility} color="var(--series-1)" /></span></Tip>
                  <Tip tip="Semantic criticality: protected values, obligation language"><span className="sb"><span>Criticality</span><Meter value={s.criticality} color="var(--series-2)" /></span></Tip>
                  <Tip tip="Invariant dependency: mentions of pinned protected facts"><span className="sb"><span>Dependency</span><Meter value={s.invariant_dependency} color="var(--series-3)" /></span></Tip>
                  <span className="faint tnum" style={{ fontSize: 11 }}>{s.tokens} tok</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
