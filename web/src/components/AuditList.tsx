import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Search } from "lucide-react";
import { api, type AuditEvent } from "../lib/api";
import { ago, CATEGORY_LABEL, dateTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { Card, Empty, ErrorState, Hash, Segmented, Skeleton } from "./ui";

export function AuditList({ negotiation, showNegotiation = false }: { negotiation?: string; showNegotiation?: boolean }) {
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { data, error, reload } = useAsync(() => api.audit({ negotiation, category: cat === "all" ? undefined : cat, q: query || undefined }), [negotiation, cat, query]);
  const [open, setOpen] = useState<number | null>(null);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const cats = data ? Object.keys(data.categories) : [];

  return (
    <Card spot={false}>
      <div className="toolbar" style={{ padding: "12px var(--pad) 4px", marginBottom: 0 }}>
        <Segmented value={cat} onChange={setCat} options={[{ value: "all", label: "All" }, ...cats.map((c) => ({ value: c, label: CATEGORY_LABEL[c] ?? c, count: data?.categories[c] }))]} />
        <form className="search-input" style={{ width: 260, marginLeft: "auto" }} onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
          <Search /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => setQuery(q)} placeholder="Search summaries and actors" />
        </form>
      </div>
      {!data ? <div style={{ padding: 16 }}><Skeleton h={240} /></div> : data.items.length === 0 ? <Empty title="No events match" /> : (
        <ol className="audit-list">
          {data.items.map((e: AuditEvent) => (
            <li key={e.id} data-cat={e.category} className={open === e.id ? "open" : ""}>
              <button className="audit-row" onClick={() => setOpen(open === e.id ? null : e.id)}>
                <span className="audit-seq mono">#{e.id}</span>
                <span className="audit-cat">{CATEGORY_LABEL[e.category] ?? e.category}</span>
                <span className="audit-sum">{e.summary}</span>
                {showNegotiation && e.negotiation && <Link className="chip" to={`/negotiations/${e.negotiation}?tab=audit`} onClick={(ev) => ev.stopPropagation()}>{e.negotiation}</Link>}
                <span className="faint audit-actor ellipsis">{e.actor}</span>
                <span className="faint audit-time" title={dateTime(e.created_at)}>{ago(e.created_at)}</span>
                <ChevronDown className="chev" />
              </button>
              {open === e.id && (
                <div className="audit-detail">
                  <div className="kv">
                    <span>Action</span><span className="mono">{e.category}.{e.action}</span>
                    <span>Recorded</span><span>{dateTime(e.created_at)}</span>
                    <span>Hash</span><Hash value={e.hash} n={24} />
                    <span>Previous</span>{e.prev_hash ? <Hash value={e.prev_hash} n={24} /> : <span>—</span>}
                  </div>
                  {e.payload && Object.keys(e.payload).length > 0 && <pre className="payload">{JSON.stringify(e.payload, null, 2)}</pre>}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {data && data.total > data.items.length && <div className="card-foot">Showing {data.items.length} of {data.total}</div>}
    </Card>
  );
}
