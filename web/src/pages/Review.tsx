import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, Inbox } from "lucide-react";
import { api, type Item } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { ItemCard } from "../components/ItemCard";
import { Card, Empty, ErrorState, PageSkeleton, Segmented } from "../components/ui";

const TABS = {
  pending: { status: "pending", label: "Needs review" },
  blocked: { status: "blocked", label: "Blocked (prevented)" },
  decided: { status: "approved,rejected,overridden,rolled_back", label: "Decided" },
} as const;
type TabKey = keyof typeof TABS;

export default function Review() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get("tab") as TabKey) || "pending";
  const [sev, setSev] = useState("all");
  const [neg, setNeg] = useState("all");
  const { data, error, reload, setData } = useAsync(() => api.review({ status: TABS[tab].status }), [tab]);
  const items = useMemo(() => (data?.items ?? []).filter((i) => (sev === "all" || i.severity === sev) && (neg === "all" || i.negotiation === neg)), [data, sev, neg]);
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const c = data.counts;
  const negs = Array.from(new Set(data.items.map((i) => i.negotiation!))).sort();
  const onChanged = (it: Item) => setData({ ...data, items: data.items.map((x) => (x.id === it.id ? { ...x, ...it } : x)) });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Reviewer dashboard</div>
          <h1 className="page-title">Review queue</h1>
          <p className="page-sub">Only what the gate could not decide safely reaches you: mixed or low-confidence hunks, and counterparty moves on settled terms. Blocked hunks are listed for transparency and can be overridden with a written justification.</p>
        </div>
      </div>
      <div className="toolbar">
        <Segmented value={tab} onChange={(t) => setSp({ tab: t })} options={[
          { value: "pending", label: TABS.pending.label, count: c.pending ?? 0 },
          { value: "blocked", label: TABS.blocked.label, count: c.blocked ?? 0 },
          { value: "decided", label: TABS.decided.label, count: (c.approved ?? 0) + (c.rejected ?? 0) + (c.overridden ?? 0) + (c.rolled_back ?? 0) },
        ]} />
        <span className="spacer" />
        <select className="select" style={{ width: 170 }} value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Severity">
          <option value="all">All severities</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select className="select" style={{ width: 170 }} value={neg} onChange={(e) => setNeg(e.target.value)} aria-label="Negotiation">
          <option value="all">All negotiations</option>{negs.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
      {items.length === 0 ? (
        <Card><Empty icon={tab === "pending" ? <CheckCircle2 /> : <Inbox />} title={tab === "pending" ? "Queue is clear" : "Nothing here"}>{tab === "pending" ? "Every agent-proposed change has been committed, blocked or decided." : "No items match these filters."}</Empty></Card>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {items.map((i) => <ItemCard key={i.id} item={i} showNegotiation defaultOpen={tab === "pending" && items.length <= 4} onChanged={onChanged} />)}
        </div>
      )}
    </div>
  );
}
