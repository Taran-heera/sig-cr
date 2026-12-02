import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { api, type NegDetail } from "../../lib/api";
import { KIND_LABEL, TYPE_LABEL } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Card, Empty, MState, Segmented } from "../../components/ui";

const GROUPS: { value: string; label: string; kinds: string[] }[] = [
  { value: "all", label: "All", kinds: [] },
  { value: "numerical", label: "Numerical", kinds: ["money", "percent"] },
  { value: "temporal", label: "Temporal", kinds: ["duration", "date"] },
  { value: "entity", label: "Entities", kinds: ["party", "entity"] },
  { value: "structural", label: "Structural", kinds: ["clause", "required", "term"] },
  { value: "relational", label: "Relational", kinds: ["relation"] },
];

export default function InvariantsTab({ n }: { n: NegDetail }) {
  const invs = n.current?.invariants ?? [];
  const mem = useAsync(() => api.memory(n.code), [n.code]);
  const [g, setG] = useState("numerical");
  const [q, setQ] = useState("");
  const clauses = useMemo(() => Object.fromEntries((n.current?.doc?.clauses ?? []).map((c) => [c.id, c])), [n.current]);
  const memByKey = useMemo(() => {
    const m: Record<string, { state: string; kind: string; round: number }> = {};
    (mem.data?.items ?? []).forEach((i) => { if (i.key && !i.superseded_by) m[i.key] = { state: i.state, kind: i.kind, round: i.round }; });
    return m;
  }, [mem.data]);
  const group = GROUPS.find((x) => x.value === g)!;
  const rows = invs.filter((i) => (g === "all" || group.kinds.includes(i.kind)) && (!q || `${i.label} ${i.raw} ${i.norm} ${i.key}`.toLowerCase().includes(q.toLowerCase())));
  const count = (gg: (typeof GROUPS)[number]) => (gg.value === "all" ? invs.length : invs.filter((i) => gg.kinds.includes(i.kind)).length);

  return (
    <div className="stack">
      <div className="inv-summary">
        {GROUPS.slice(1).map((gg) => (
          <button key={gg.value} className={`inv-sum ${g === gg.value ? "on" : ""}`} onClick={() => setG(gg.value)}>
            <span className="eyebrow">{gg.label}</span>
            <b className="tnum">{count(gg)}</b>
            <span className="faint" style={{ fontSize: 11.5 }}>{gg.kinds.map((k) => KIND_LABEL[k]).join(" · ")}</span>
          </button>
        ))}
      </div>
      <Card>
        <div className="toolbar" style={{ padding: "12px var(--pad) 0", marginBottom: 6 }}>
          <Segmented value={g} onChange={setG} options={GROUPS.map((gg) => ({ value: gg.value, label: gg.label, count: count(gg) }))} />
          <div className="search-input" style={{ width: 260, marginLeft: "auto" }}><Search /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter invariants" /></div>
        </div>
        {rows.length === 0 ? <Empty title="No invariants in this group" /> : (
          <div className="table-wrap" style={{ maxHeight: 620 }}>
            <table className="table">
              <thead><tr><th>Kind</th><th>Clause</th><th>As written</th><th>Normalized</th><th>Memory</th><th>Key</th></tr></thead>
              <tbody>
                {rows.map((i) => {
                  const c = i.clause_id ? clauses[i.clause_id] : null;
                  const m = memByKey[i.key];
                  return (
                    <tr key={i.key}>
                      <td><mark className="inv" data-kind={i.kind}>{KIND_LABEL[i.kind] ?? i.kind}</mark></td>
                      <td>{c ? <><b>§{c.number || "0"}</b> <span className="faint">{c.heading || TYPE_LABEL[c.type]}</span></> : <span className="faint">—</span>}</td>
                      <td className="serif" style={{ maxWidth: 360 }}><span className="ellipsis" style={{ display: "block" }}>{i.raw}</span></td>
                      <td className="mono" style={{ fontSize: 12 }}>{i.norm}</td>
                      <td>{m ? <span className="row" style={{ gap: 6 }}><MState s={m.state as never} /><span className="faint" style={{ fontSize: 11.5 }}>{m.kind.replace("_", " ")}</span></span> : <span className="faint">—</span>}</td>
                      <td className="mono faint" style={{ fontSize: 11 }}>{i.key}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
