import { useEffect, useMemo, useRef, useState } from "react";
import { History, Highlighter, ListTree, X } from "lucide-react";
import { api, type Clause, type Invariant, type NegDetail } from "../../lib/api";
import { ago, KIND_LABEL, TYPE_LABEL } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Badge, Card, DiffText, Empty, Segmented, Skeleton, Switch } from "../../components/ui";

type Hunk = { clause_id: string; op: string; segments: { op: string; text: string }[]; before_text: string | null };

function Highlighted({ text, invs, onHover }: { text: string; invs: Invariant[]; onHover: (i: Invariant | null, e?: React.MouseEvent) => void }) {
  const marks = invs.filter((i) => i.start !== undefined && i.end !== undefined).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const out: React.ReactNode[] = [];
  let pos = 0;
  marks.forEach((m, k) => {
    if ((m.start ?? 0) < pos) return;
    out.push(text.slice(pos, m.start));
    out.push(
      <mark key={k} className="inv" data-kind={m.kind} onMouseEnter={(e) => onHover(m, e)} onMouseLeave={() => onHover(null)}>
        {text.slice(m.start, m.end)}
      </mark>
    );
    pos = m.end ?? pos;
  });
  out.push(text.slice(pos));
  return <>{out}</>;
}

export default function ContractTab({ n }: { n: NegDetail }) {
  const doc = n.current?.doc;
  const invs = n.current?.invariants ?? [];
  const [hl, setHl] = useState(true);
  const [base, setBase] = useState<string>(n.last_sent_seq ? "sent" : n.original_seq && n.original_seq !== n.current?.seq ? "original" : "none");
  const [hunks, setHunks] = useState<Record<string, Hunk>>({});
  const [tip, setTip] = useState<{ inv: Invariant; x: number; y: number } | null>(null);
  const [sel, setSel] = useState<Clause | null>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const baseSeq = base === "sent" ? n.last_sent_seq : base === "original" ? n.original_seq : null;

  useEffect(() => {
    if (!baseSeq || !n.current || baseSeq === n.current.seq) return setHunks({});
    api.compare(n.code, baseSeq, n.current.seq).then((r) => setHunks(Object.fromEntries(r.hunks.map((h) => [h.clause_id, h as unknown as Hunk]))));
  }, [baseSeq, n.code, n.current]);

  const byClause = useMemo(() => {
    const m: Record<string, Invariant[]> = {};
    invs.forEach((i) => { if (i.clause_id) (m[i.clause_id] ||= []).push(i); });
    return m;
  }, [invs]);

  if (!doc) return <Card><Empty icon={<ListTree />} title="No baseline yet">Upload the counterparty's first draft to create the verified baseline.</Empty></Card>;
  const removed = Object.values(hunks).filter((h) => h.op === "remove");
  const changed = Object.keys(hunks).length;
  const kinds = ["money", "percent", "duration", "date", "party", "entity"];

  const jump = (id: string) => {
    document.getElementById(`cl-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div className="contract-layout">
      <aside className="outline">
        <div className="eyebrow" style={{ padding: "0 8px 8px" }}>Outline</div>
        {doc.clauses.filter((c) => c.kind !== "clause" || c.number.split(".").length <= 2).map((c) => (
          <button key={c.id} className={`outline-item ${c.kind} ${hunks[c.id] ? "changed" : ""} ${sel?.id === c.id ? "on" : ""}`} onClick={() => (c.kind === "heading" ? jump(c.id) : (setSel(c), jump(c.id)))}>
            {c.kind === "heading" ? <b>{c.number}. {c.text.charAt(0) + c.text.slice(1).toLowerCase()}</b> : <span>{c.kind === "preamble" ? "Parties" : `${c.number}`}</span>}
            {hunks[c.id] && <i className="dot-changed" title="Changed" />}
          </button>
        ))}
      </aside>

      <div className="paper-col">
        <div className="toolbar paper-tools">
          <span className="row" style={{ gap: 8 }}><Highlighter size={15} className="faint" /><span className="label">Invariants</span><Switch checked={hl} onChange={setHl} label="Highlight invariants" /></span>
          <span className="row" style={{ gap: 8 }}>
            <span className="label">Changes since</span>
            <Segmented value={base} onChange={setBase} options={[
              { value: "none", label: "Off" },
              ...(n.original_seq ? [{ value: "original", label: `Baseline v${n.original_seq}` }] : []),
              ...(n.last_sent_seq ? [{ value: "sent", label: `Sent v${n.last_sent_seq}` }] : []),
            ]} />
          </span>
          <span className="spacer" />
          {baseSeq && <span className="faint" style={{ fontSize: 12 }}>{changed} clause{changed === 1 ? "" : "s"} changed</span>}
        </div>
        {hl && (
          <div className="inv-legend">
            {kinds.map((k) => <span key={k} className="inv-key" data-kind={k}><mark className="inv" data-kind={k}>{KIND_LABEL[k]}</mark></span>)}
          </div>
        )}
        <div className={`paper serif ${hl ? "hl" : ""}`} ref={paperRef}>
          <div className="paper-title">{doc.title}</div>
          <div className="paper-meta mono">v{n.current?.seq} · {n.current?.content_hash.slice(0, 16)}</div>
          {doc.clauses.map((c) => {
            const h = hunks[c.id];
            if (c.kind === "heading") return <h3 key={c.id} id={`cl-${c.id}`} className="p-heading">{c.prefix} {c.text}</h3>;
            return (
              <p key={c.id} id={`cl-${c.id}`} className={`p-clause ${c.kind} ${h ? "changed" : ""} ${sel?.id === c.id ? "sel" : ""}`} onClick={() => setSel(c)}>
                {c.prefix && <span className="p-num">{c.prefix}</span>}
                {h ? <DiffText segments={h.segments} /> : hl ? <Highlighted text={c.text} invs={byClause[c.id] ?? []} onHover={(inv, e) => setTip(inv && e ? { inv, x: e.clientX, y: e.clientY } : null)} /> : c.text}
              </p>
            );
          })}
          {removed.map((h) => (
            <p key={h.clause_id} className="p-clause removed"><span className="p-num">§{h.clause_id.replace(/^c/, "")}</span><del className="d">{h.before_text}</del></p>
          ))}
        </div>
      </div>

      {sel && <ClausePanel n={n} c={sel} invs={byClause[sel.id] ?? []} onClose={() => setSel(null)} />}
      {tip && (
        <div className="inv-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
          <div className="row" style={{ gap: 6 }}><mark className="inv" data-kind={tip.inv.kind}>{tip.inv.label}</mark><span className="faint mono" style={{ fontSize: 10.5 }}>protected</span></div>
          <div style={{ marginTop: 6 }}><b>{tip.inv.raw}</b></div>
          <div className="mono faint" style={{ fontSize: 11 }}>norm: {tip.inv.norm}</div>
          <div className="mono faint" style={{ fontSize: 11 }}>key: {tip.inv.key}</div>
        </div>
      )}
    </div>
  );
}

function ClausePanel({ n, c, invs, onClose }: { n: NegDetail; c: Clause; invs: Invariant[]; onClose: () => void }) {
  const { data } = useAsync(() => api.clauseHistory(n.code, c.id), [n.code, c.id]);
  return (
    <aside className="clause-panel">
      <div className="row">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">{c.kind === "preamble" ? "Preamble" : `Clause ${c.number}`}</div>
          <div style={{ fontWeight: 600 }}>{c.heading || "Parties"}</div>
        </div>
        <button className="btn ghost icon sm" style={{ marginLeft: "auto" }} onClick={onClose} aria-label="Close"><X /></button>
      </div>
      <div className="row wrap" style={{ gap: 6, marginTop: 8 }}><span className="chip">{TYPE_LABEL[c.type] ?? c.type}</span><span className="chip ghost mono">{c.id}</span></div>
      <div className="eyebrow" style={{ margin: "16px 0 6px" }}>Protected here · {invs.filter((i) => i.kind !== "clause").length}</div>
      <div className="stack" style={{ gap: 4 }}>
        {invs.filter((i) => i.kind !== "clause").map((i) => (
          <div key={i.key} className="inv-row"><mark className="inv" data-kind={i.kind}>{i.label}</mark><span className="ellipsis">{i.raw}</span></div>
        ))}
        {invs.filter((i) => i.kind !== "clause").length === 0 && <span className="faint" style={{ fontSize: 12 }}>Clause existence only</span>}
      </div>
      <div className="eyebrow" style={{ margin: "16px 0 6px" }}><History size={11} /> History across verified versions</div>
      {!data ? <Skeleton h={80} /> : (
        <ol className="clause-history">
          {data.slice().reverse().map((h) => (
            <li key={h.seq}>
              <div className="row" style={{ gap: 6 }}><b>v{h.seq}</b><Badge k={h.kind === "rollback" ? "rolled_back" : h.kind === "inbound" ? "counterparty" : "verified"} label={h.kind} /><span className="faint" style={{ fontSize: 11.5, marginLeft: "auto" }}>{ago(h.created_at)}</span></div>
              <div className="faint" style={{ fontSize: 11.5 }}>{h.author}</div>
              <div className="serif hist-text">{h.segments ? <DiffText segments={h.segments} /> : h.text ?? <i className="faint">removed</i>}</div>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
