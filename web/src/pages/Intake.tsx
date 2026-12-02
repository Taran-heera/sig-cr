import { useMemo, useState } from "react";
import { Database, FileCheck2, FileWarning, Layers3, ScanLine, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { DocCard } from "../components/DocCard";
import { Card, Empty, ErrorState, PageSkeleton, Segmented, Stat } from "../components/ui";

export default function Intake() {
  const { data, error, reload } = useAsync(() => api.documents(), []);
  const [f, setF] = useState("all");
  const rows = useMemo(() => (data ?? []).filter((d) => f === "all" || (f === "flags" ? d.scan.length > 0 : d.status === f)), [data, f]);
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const q = data.filter((d) => d.status === "quarantined").length;
  const flags = data.filter((d) => d.scan.length).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Intake & normalization</div>
          <h1 className="page-title">Intake ledger</h1>
          <p className="page-sub">Every document received, stored byte for byte under its SHA-256 and reconciled before use. Structure may change; meaning may not.</p>
        </div>
      </div>
      <div className="layers">
        <div className="layer" data-l="bronze"><Database /><div><b>Bronze</b><span>Original bytes, hash, source record, raw scan. Append-only.</span></div></div>
        <div className="layer-arrow" />
        <div className="layer" data-l="silver"><Layers3 /><div><b>Silver</b><span>Clauses with original wording kept; invariant schema; snapshots.</span></div></div>
        <div className="layer-arrow" />
        <div className="layer" data-l="gold"><Sparkles /><div><b>Gold</b><span>Verified contract, dashboards, audit export.</span></div></div>
      </div>
      <div className="grid g-kpi" style={{ marginTop: 14 }}>
        <Stat icon={<Database />} label="Documents received" value={data.length} meta="across all negotiations" />
        <Stat icon={<FileCheck2 />} label="Passed reconciliation" value={data.filter((d) => d.status === "accepted").length} color="color-mix(in srgb, var(--good) 55%, transparent)" meta="text, invariants, counts, OCR" />
        <Stat icon={<FileWarning />} label="Quarantined" value={q} color="color-mix(in srgb, var(--bad) 55%, transparent)" meta="never repaired automatically" />
        <Stat icon={<ScanLine />} label="With scan flags" value={flags} color="color-mix(in srgb, var(--warn) 55%, transparent)" meta="hidden or AI-addressed text" />
      </div>
      <div className="toolbar" style={{ marginTop: 18 }}>
        <Segmented value={f} onChange={setF} options={[
          { value: "all", label: "All", count: data.length },
          { value: "accepted", label: "Accepted", count: data.length - q },
          { value: "quarantined", label: "Quarantined", count: q },
          { value: "flags", label: "Scan flags", count: flags },
        ]} />
      </div>
      {rows.length === 0 ? <Card><Empty title="No documents match" /></Card> : <div className="stack" style={{ gap: 8 }}>{rows.map((d) => <DocCard key={d.id} d={d} showNegotiation />)}</div>}
    </div>
  );
}
