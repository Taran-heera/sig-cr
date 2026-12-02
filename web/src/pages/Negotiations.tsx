import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, BrainCircuit, FileSignature, Flag, Handshake, LayoutGrid, List, Lock, Receipt, Search, Server } from "lucide-react";
import { api, type NegSummary } from "../lib/api";
import { ago, usd } from "../lib/format";
import { useAsync, useLocal } from "../lib/hooks";
import { Badge, Card, Empty, ErrorState, PageSkeleton, Segmented, Tip } from "../components/ui";

export const TYPE_ICON: Record<string, typeof Lock> = { msa: Handshake, saas: Server, dpa: Lock, nda: FileSignature, sow: Receipt };

export default function Negotiations() {
  const nav = useNavigate();
  const { data, error, reload } = useAsync(() => api.negotiations(), []);
  const [status, setStatus] = useState("all");
  const [q, setQ] = useState("");
  const [view, setView] = useLocal<"grid" | "list">("sig-neg-view", "grid");
  const rows = useMemo(() => (data ?? []).filter((n) => (status === "all" || n.status === status) &&
    (!q || `${n.code} ${n.title} ${n.counterparty}`.toLowerCase().includes(q.toLowerCase()))), [data, status, q]);
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const count = (s: string) => data.filter((n) => s === "all" || n.status === s).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1 className="page-title">Negotiations</h1>
          <p className="page-sub">Each negotiation keeps its own canonical contract, snapshot chain, memory and context, partitioned from every other.</p>
        </div>
      </div>
      <div className="toolbar">
        <Segmented value={status} onChange={setStatus} options={[
          { value: "all", label: "All", count: count("all") },
          { value: "in_review", label: "In review", count: count("in_review") },
          { value: "drafting", label: "Drafting", count: count("drafting") },
          { value: "awaiting", label: "Awaiting", count: count("awaiting") },
          { value: "finalized", label: "Finalized", count: count("finalized") },
        ]} />
        <div className="search-input" style={{ width: 280 }}>
          <Search />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by code, title or counterparty" />
        </div>
        <span className="spacer" />
        <Segmented value={view} onChange={setView} options={[{ value: "grid", label: <LayoutGrid aria-label="Grid" /> }, { value: "list", label: <List aria-label="List" /> }]} />
      </div>
      {rows.length === 0 && <Card><Empty title="No negotiations match">Try another status or search.</Empty></Card>}
      {view === "grid" ? (
        <div className="neg-grid">
          {rows.map((n, i) => <NegCard key={n.code} n={n} i={i} onOpen={() => nav(`/negotiations/${n.code}`)} />)}
        </div>
      ) : (
        <Card>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Negotiation</th><th>Type</th><th>Status</th><th className="num">Round</th><th className="num">Version</th><th className="num">Invariants</th><th className="num">Review</th><th className="num">Blocked</th><th className="num">Value</th><th>Updated</th></tr></thead>
              <tbody>
                {rows.map((n) => (
                  <tr key={n.code} className="clickable" onClick={() => nav(`/negotiations/${n.code}`)}>
                    <td><div style={{ fontWeight: 500 }}>{n.title}</div><div className="faint mono" style={{ fontSize: 11.5 }}>{n.code}</div></td>
                    <td className="muted">{n.type_label}</td>
                    <td><Badge k={n.status} /></td>
                    <td className="num">{n.round}</td>
                    <td className="num">{n.version ? `v${n.version}` : "—"}</td>
                    <td className="num">{n.invariants}</td>
                    <td className="num">{n.pending || <span className="faint">0</span>}</td>
                    <td className="num">{n.blocked || <span className="faint">0</span>}</td>
                    <td className="num faint">{usd(n.value_usd)}</td>
                    <td className="faint">{ago(n.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function NegCard({ n, i, onOpen }: { n: NegSummary; i: number; onOpen: () => void }) {
  const Icon = TYPE_ICON[n.contract_type] ?? FileSignature;
  return (
    <Card lift className="neg-card" onClick={onOpen} style={{ animationDelay: `${i * 40}ms` }}>
      <div className="neg-card-top">
        <span className="neg-icon"><Icon /></span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="neg-title serif">{n.title}</div>
          <div className="faint" style={{ fontSize: 12 }}><span className="mono">{n.code}</span> · {n.type_label}</div>
        </div>
        <Badge k={n.status} />
      </div>
      <div className="neg-cp">{n.counterparty}</div>
      <div className="neg-rounds" aria-label={`Round ${n.round}`}>
        {Array.from({ length: Math.max(3, n.round) }, (_, r) => (
          <span key={r} className={r < n.round ? "done" : ""} title={`Round ${r + 1}`} />
        ))}
        <span className="faint" style={{ fontSize: 11.5, marginLeft: 6 }}>Round {n.round}</span>
      </div>
      <div className="neg-stats">
        <Tip tip="Clause hunks waiting for a reviewer"><span className={`neg-stat ${n.pending ? "warn" : ""}`}><Flag />{n.pending}</span></Tip>
        <Tip tip="Unintended changes blocked before commit"><span className={`neg-stat ${n.blocked ? "bad" : ""}`}><Ban />{n.blocked}</span></Tip>
        <Tip tip="Memories quarantined (contradicted or unverified)"><span className={`neg-stat ${n.quarantined_memories ? "bad" : ""}`}><BrainCircuit />{n.quarantined_memories}</span></Tip>
        <span className="spacer" />
        <span className="faint" style={{ fontSize: 12 }}>{n.version ? `v${n.version} · ${n.invariants} invariants` : "No baseline"}</span>
      </div>
      <div className="neg-foot">
        <span>{usd(n.value_usd)}</span>
        <span className="spacer" />
        <span>Updated {ago(n.updated_at)}</span>
      </div>
    </Card>
  );
}
