import { useState } from "react";
import {
  ArrowDownToLine,
  BrainCircuit,
  ChevronDown,
  Database,
  FileInput,
  GitCompare,
  Inbox,
  Layers,
  Link2,
  Lock,
  Scale,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { api, type NegDetail, type Run, type TraceStep } from "../../lib/api";
import { ago } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { ItemCard } from "../../components/ItemCard";
import { Badge, Card, Empty, ErrorState, Segmented, Skeleton, Tip } from "../../components/ui";

const NODE_ICON: Record<string, typeof Lock> = {
  load: Database, compare: Scale, generate: Wand2, regenerate: Wand2, inject: Sparkles, stage: Inbox, attribute: GitCompare,
  gate: ShieldCheck, commit: ArrowDownToLine, memory: BrainCircuit, context: Layers, audit: Link2,
};

export function Pipeline({ trace }: { trace: TraceStep[] }) {
  return (
    <ol className="pipeline">
      {trace.map((t, i) => {
        const Icon = NODE_ICON[t.node] ?? FileInput;
        return (
          <li key={i} style={{ animationDelay: `${i * 60}ms` }} data-node={t.node}>
            <Tip tip={<><b style={{ textTransform: "capitalize" }}>{t.node}</b><br />{t.summary}<br /><span className="faint">{t.ms} ms</span></>}>
              <span className="pipe-node"><Icon /></span>
            </Tip>
            <div className="pipe-label">{t.node}</div>
            <div className="pipe-sum">{t.summary}</div>
          </li>
        );
      })}
    </ol>
  );
}

export default function RedlinesTab({ n, onChanged, focus, onRun }: { n: NegDetail; onChanged: () => void; focus?: number; onRun: () => void }) {
  const { data, error, reload, setData } = useAsync(() => api.runs(n.code), [n.code]);
  const [filter, setFilter] = useState<"all" | "attention">("all");
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <div className="stack">{[0, 1].map((i) => <Skeleton key={i} h={160} style={{ borderRadius: 13 }} />)}</div>;
  if (!data.length) return <Card><Empty icon={<Wand2 />} title="No agent passes yet">Run the redline agent to propose edits against the playbook.<div style={{ marginTop: 12 }}><button className="btn accent sm" onClick={onRun}><Wand2 /> Run redline agent</button></div></Empty></Card>;

  const focusRun = focus ? data.find((r) => r.items?.some((i) => i.id === focus))?.id : undefined;
  return (
    <div className="stack">
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <Segmented value={filter} onChange={setFilter} options={[
          { value: "all", label: "All passes", count: data.length },
          { value: "attention", label: "Needs attention", count: data.reduce((a, r) => a + (r.items?.filter((i) => i.status === "pending").length ?? 0), 0) },
        ]} />
        <span className="spacer" />
        <span className="hint">Each pass: staged → attributed → gated. Blocked hunks never reached the contract.</span>
      </div>
      {data.filter((r) => filter === "all" || r.items?.some((i) => i.status === "pending")).map((r, idx) => (
        <RunCard key={r.id} r={r} open={idx === 0 || r.id === focusRun || (filter === "attention")} focus={focus}
          onItem={(it) => { setData(data.map((x) => (x.id === r.id ? { ...x, items: x.items?.map((i) => (i.id === it.id ? { ...i, ...it } : i)) } : x))); onChanged(); }} />
      ))}
    </div>
  );
}

function RunCard({ r, open: initial, focus, onItem }: { r: Run; open: boolean; focus?: number; onItem: (i: import("../../lib/api").Item) => void }) {
  const [open, setOpen] = useState(initial);
  const m = r.metrics;
  const inbound = r.mode === "inbound";
  const items = (r.items ?? []).slice().sort((a, b) => ["pending", "blocked", "committed"].indexOf(a.status) - ["pending", "blocked", "committed"].indexOf(b.status));
  return (
    <Card className="run-card" spot={false}>
      <button className="run-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`run-ic ${inbound ? "in" : ""}`}>{inbound ? <FileInput /> : <Wand2 />}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <b className="mono">{r.code}</b>
            <span className="chip ghost">{inbound ? "Counterparty draft" : r.mode === "regenerate" ? "Regeneration" : "Targeted"}</span>
            <span className="chip ghost">Round {r.round}</span>
            {!inbound && <span className="faint" style={{ fontSize: 12 }}>{r.agent}</span>}
            {r.faults.map((f) => <span key={f} className="chip fault">fault: {f}</span>)}
          </div>
          <div className="faint ellipsis" style={{ fontSize: 12.5, marginTop: 3 }}>
            {inbound ? (r.trace[1]?.summary ?? "Compared with the last version sent") : r.instruction ? <>“{r.instruction}”{r.use_playbook ? " + playbook" : ""}</> : "Playbook pass"} · {r.actor} · {ago(r.created_at)}
          </div>
        </div>
        <div className="run-metrics">
          <span className="rm" data-k="commit" title="Committed">{m.committed ?? 0}</span>
          <span className="rm" data-k="flag" title="Flagged">{m.flagged ?? 0}</span>
          <span className="rm" data-k="block" title="Blocked">{m.blocked ?? 0}</span>
        </div>
        <ChevronDown className="chev" style={{ transform: open ? "rotate(180deg)" : "" }} />
      </button>
      {open && (
        <div className="run-body">
          {!inbound && <Pipeline trace={r.trace} />}
          {!inbound && Object.keys(r.scope?.clauses ?? {}).length > 0 && (
            <div className="scope-line">
              <span className="eyebrow">Authorized scope</span>
              {Object.entries(r.scope.clauses).map(([cid, e]) => (
                <Tip key={cid} tip={<>{e.sources.map((s) => s.ref === "instruction" ? "User instruction" : s.ref).join(", ")}<br />{e.kinds.length ? `Kinds: ${e.kinds.join(", ")}` : "Wording only"}{e.predicates.length ? <><br />{e.predicates.map((p) => `${p.rule} ${p.text}`).join("; ")}</> : null}</>}>
                  <span className="chip">§{cid.replace(/^c/, "")}</span>
                </Tip>
              ))}
              {m.workload_reduction !== undefined && <span className="faint" style={{ marginLeft: "auto", fontSize: 12 }}>Reviewer workload {m.sig_workload}/{m.baseline_workload} clauses</span>}
            </div>
          )}
          {r.notes.length > 0 && <div className="note-box">{r.notes.map((x, i) => <div key={i}>{x}</div>)}</div>}
          <div className="stack" style={{ gap: 8 }}>
            {items.length === 0 && <div className="faint" style={{ padding: 8 }}>No changes in this pass.</div>}
            {items.map((it) => <ItemCard key={it.id} item={{ ...it, run_code: r.code, run_mode: r.mode }} highlight={it.id === focus} onChanged={onItem} />)}
          </div>
          {r.result_version_id && <div className="faint" style={{ fontSize: 12, marginTop: 10 }}><Badge k="verified" label="Canonical updated" /> by this pass</div>}
        </div>
      )}
    </Card>
  );
}
