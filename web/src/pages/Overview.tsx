import { useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Ban,
  BrainCircuit,
  CheckCircle2,
  Fingerprint,
  Flag,
  Gauge,
  Link2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { api, type MemState } from "../lib/api";
import { ago, CATEGORY_LABEL, KIND_LABEL, pct, shortDate, usd } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { ChartFrame, Distribution, HBars, Legend, StackedBars } from "../components/charts";
import { Badge, Card, CardHead, Empty, ErrorState, PageSkeleton, Sev, Stat, ValueChange } from "../components/ui";

const DECISIONS = [
  { key: "commit", label: "Committed", color: "var(--s-commit)" },
  { key: "flag", label: "Flagged for review", color: "var(--s-flag)" },
  { key: "block", label: "Blocked pre-commit", color: "var(--s-block)" },
];
const MCOLOR: Record<MemState, string> = {
  RETAIN: "var(--m-retain)", VERIFY: "var(--m-verify)", DOWNGRADE: "var(--m-downgrade)", QUARANTINE: "var(--m-quarantine)", FORGET: "var(--m-forget)",
};

export default function Overview() {
  const nav = useNavigate();
  const { data, error, reload } = useAsync(() => api.overview(), []);
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const k = data.kpis as Record<string, number>;
  const methodsTotal = Object.values(data.methods).reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Semantic Integrity Guardian</div>
          <h1 className="page-title">Integrity overview</h1>
          <p className="page-sub">Every redline the agent proposes is staged, attributed to the instruction or playbook rule that authorized it, and gated before it can touch a contract.</p>
        </div>
        <div className="row">
          <span className={`chain-pill ${data.kpis.chain_valid ? "ok" : "bad"}`}>
            {data.kpis.chain_valid ? <ShieldCheck /> : <ShieldAlert />}
            {data.kpis.chain_valid ? "Audit chain verified" : "Audit chain broken"}
            <span className="faint tnum">{k.audit_events} events</span>
          </span>
          <button className="btn" onClick={() => nav("/review")}><Flag /> Open review queue</button>
        </div>
      </div>

      <div className="grid g-kpi">
        <Stat icon={<Ban />} label="Corruptions blocked" value={k.blocked} color="color-mix(in srgb, var(--bad) 60%, transparent)"
          meta={<>never reached a contract</>} onClick={() => nav("/review?tab=blocked")} />
        <Stat icon={<Flag />} label="Awaiting a reviewer" value={k.pending} color="color-mix(in srgb, var(--warn) 60%, transparent)"
          meta={<>{k.flagged} flagged in total</>} onClick={() => nav("/review")} />
        <Stat icon={<CheckCircle2 />} label="Auto-committed redlines" value={k.committed} color="color-mix(in srgb, var(--good) 55%, transparent)"
          meta={<>authorized, confidence ≥ threshold</>} />
        <Stat icon={<Gauge />} label="Reviewer workload removed" value={k.workload_reduction * 100} decimals={1} suffix="%"
          meta={<>{k.flagged} of {k.hunks} changed clauses need eyes</>} />
        <Stat icon={<Fingerprint />} label="Protected invariants" value={k.invariants} meta={<>across {k.active} active negotiations</>} />
        <Stat icon={<BrainCircuit />} label="Quarantined memories" value={k.quarantined_memories} color="color-mix(in srgb, var(--bad) 45%, transparent)"
          meta={<>of {k.memories} negotiation memories</>} />
      </div>

      <div className="grid g-2-1" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Verification gate decisions" sub={`Agent-proposed clause hunks per day · last ${data.window_days} days`} />
          <div className="card-body">
            <ChartFrame
              legend={<Legend series={DECISIONS} />}
              chart={<StackedBars data={data.series.map((d) => ({ label: d.date, values: { commit: d.commit, flag: d.flag, block: d.block } }))} series={DECISIONS} height={270} xFormat={(s) => shortDate(s)} />}
              table={
                <table className="table">
                  <thead><tr><th>Date</th>{DECISIONS.map((s) => <th key={s.key} className="num">{s.label}</th>)}</tr></thead>
                  <tbody>{data.series.filter((d) => d.commit + d.flag + d.block).map((d) => (
                    <tr key={d.date}><td>{shortDate(d.date)}</td><td className="num">{d.commit}</td><td className="num">{d.flag}</td><td className="num">{d.block}</td></tr>
                  ))}</tbody>
                </table>
              }
            />
          </div>
        </Card>
        <div className="stack">
          <Card>
            <CardHead title="Negotiation memory" sub="Retention state of every remembered fact" />
            <div className="card-body">
              <Distribution parts={(Object.keys(MCOLOR) as MemState[]).map((s) => ({ key: s, label: s[0] + s.slice(1).toLowerCase(), value: data.memory_states[s] ?? 0, color: MCOLOR[s] }))} />
            </div>
          </Card>
          <Card>
            <CardHead title="How changes were decided" sub="Rules first; the classifier only sees ambiguous in-scope changes" />
            <div className="card-body">
              <HBars
                format={(v) => pct(v / methodsTotal, 1)}
                items={[
                  { label: "Deterministic rule", value: data.methods.deterministic ?? 0, color: "var(--series-1)" },
                  { label: "Heuristic (routed to human)", value: data.methods.heuristic ?? 0, color: "var(--series-2)" },
                  { label: "LLM classifier", value: data.methods.llm ?? 0, color: "var(--series-3)" },
                ]}
                max={methodsTotal}
              />
              {Object.keys(data.blocked_kinds).length > 0 && (
                <>
                  <div className="divider" />
                  <div className="eyebrow" style={{ marginBottom: 8 }}>What the gate stopped</div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {Object.entries(data.blocked_kinds).map(([kind, n]) => (
                      <span key={kind} className="chip">{KIND_LABEL[kind] ?? kind}<b className="tnum">{n}</b></span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid g-2-1" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Negotiations" sub="Most recently active first">
            <button className="btn sm ghost" onClick={() => nav("/negotiations")}>All negotiations <ArrowUpRight /></button>
          </CardHead>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="table">
              <thead><tr><th>Negotiation</th><th>Status</th><th className="num">Round</th><th className="num">Review</th><th className="num">Blocked</th><th className="num">Value</th><th>Updated</th></tr></thead>
              <tbody>
                {data.negotiations.map((n) => (
                  <tr key={n.code} className="clickable" onClick={() => nav(`/negotiations/${n.code}`)}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{n.title}</div>
                      <div className="faint" style={{ fontSize: 12 }}><span className="mono">{n.code}</span> · {n.counterparty}</div>
                    </td>
                    <td><Badge k={n.status} /></td>
                    <td className="num">{n.round}</td>
                    <td className="num">{n.pending ? <span className="warn-num">{n.pending}</span> : <span className="faint">0</span>}</td>
                    <td className="num">{n.blocked ? <span className="bad-num">{n.blocked}</span> : <span className="faint">0</span>}</td>
                    <td className="num faint">{usd(n.value_usd)}</td>
                    <td className="faint">{ago(n.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardHead title="Needs attention" sub="Pending items, most severe first" />
          <div className="card-body list">
            {data.attention.length === 0 && <Empty icon={<CheckCircle2 />} title="Nothing waiting">Every redline has been decided.</Empty>}
            {data.attention.map((i) => (
              <button key={i.id} className="list-row" onClick={() => nav(`/negotiations/${i.negotiation}?tab=redlines&item=${i.id}`)}>
                <Sev s={i.severity} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="ellipsis" style={{ fontWeight: 500 }}>§{i.number || "0"} {i.heading} <span className="faint">· {i.negotiation}</span></div>
                  <div className="faint ellipsis" style={{ fontSize: 12 }}>{i.reason}</div>
                </div>
                <ArrowUpRight className="row-go" />
              </button>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid g-1-1" style={{ marginTop: 14 }}>
        <Card>
          <CardHead title="Recently prevented" sub="Unintended changes the gate kept out of the canonical contract" />
          <div className="card-body list">
            {data.prevented.length === 0 && <Empty icon={<ShieldCheck />} title="No blocked changes yet" />}
            {data.prevented.map((i) => {
              const c = i.changes.find((c) => c.kind !== "text" && c.verdict?.label !== "authorized") ?? i.changes[0];
              return (
                <button key={i.id} className="list-row" onClick={() => nav(`/negotiations/${i.negotiation}?tab=redlines&item=${i.id}`)}>
                  <Badge k={i.status} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span style={{ fontWeight: 500 }}>§{i.number || "preamble"}</span>
                      {c && c.kind !== "text" && <ValueChange c={c} />}
                    </div>
                    <div className="faint ellipsis" style={{ fontSize: 12 }}>{i.negotiation} · {i.reason}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </Card>
        <Card>
          <CardHead title="Failure-provenance log" sub="Latest hash-chained events">
            <button className="btn sm ghost" onClick={() => nav("/audit")}><Link2 /> Full log</button>
          </CardHead>
          <div className="card-body">
            <ol className="feed">
              {data.activity.map((e) => (
                <li key={e.id} data-cat={e.category}>
                  <span className="feed-dot" />
                  <div style={{ minWidth: 0 }}>
                    <div className="feed-text">{e.summary}</div>
                    <div className="faint feed-meta">
                      <span>{CATEGORY_LABEL[e.category] ?? e.category}</span>·<span>{e.actor}</span>·<span>{ago(e.created_at)}</span>
                      <span className="mono">#{e.hash.slice(0, 8)}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </Card>
      </div>
    </div>
  );
}
