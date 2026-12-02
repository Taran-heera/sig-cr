import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  BrainCircuit,
  Download,
  FileArchive,
  FileStack,
  FileText,
  FileType2,
  Fingerprint,
  GitCommitVertical,
  Layers,
  Link2,
  Lock,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import { api, type NegDetail } from "../lib/api";
import { ago, usd } from "../lib/format";
import { useAsync, useClickOutside } from "../lib/hooks";
import { Badge, ErrorState, Hash, PageSkeleton, Tabs, useToast } from "../components/ui";
import { OutboundDrawer, RunDrawer, UploadDrawer } from "./ws/Actions";
import ContractTab from "./ws/ContractTab";
import RedlinesTab from "./ws/RedlinesTab";
import InvariantsTab from "./ws/InvariantsTab";
import MemoryTab from "./ws/MemoryTab";
import ContextTab from "./ws/ContextTab";
import VersionsTab from "./ws/VersionsTab";
import DocumentsTab from "./ws/DocumentsTab";
import { AuditList } from "../components/AuditList";
import { TYPE_ICON } from "./Negotiations";

type Tab = "contract" | "redlines" | "invariants" | "memory" | "context" | "versions" | "documents" | "audit";

export default function Workspace() {
  const { code = "" } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get("tab") as Tab) || "contract";
  const setTab = (t: Tab) => setSp((p) => { p.set("tab", t); p.delete("item"); return p; }, { replace: true });
  const { data, error, reload } = useAsync(() => api.negotiation(code), [code]);
  const [bump, setBump] = useState(0);
  const [drawer, setDrawer] = useState<null | "run" | "upload" | "send">(null);
  const toast = useToast();

  const refresh = () => {
    reload();
    setBump((b) => b + 1);
  };

  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const n = data;
  const Icon = TYPE_ICON[n.contract_type] ?? FileText;
  const finalized = n.status === "finalized";

  const finalize = async () => {
    try {
      await api.patchNegotiation(n.code, "finalized");
      toast({ title: `${n.code} finalized`, body: "Export the audit package to hand over the verified record" });
      refresh();
    } catch (e) {
      toast({ title: "Cannot finalize", body: (e as Error).message, kind: "error" });
    }
  };

  return (
    <div className="page ws">
      <Link to="/negotiations" className="back-link"><ArrowLeft /> Negotiations</Link>
      <header className="ws-head">
        <span className="ws-icon"><Icon /></span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <h1 className="page-title" style={{ fontSize: 25 }}>{n.title}</h1>
            <Badge k={n.status} />
          </div>
          <div className="ws-sub">
            <span className="mono">{n.code}</span>
            <span>{n.counterparty}</span>
            <span>Round {n.round}</span>
            <span>{usd(n.value_usd)}</span>
            <span>Updated {ago(n.updated_at)}</span>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn" disabled={finalized} onClick={() => setDrawer("upload")}><Upload /> Counterparty draft</button>
          <button className="btn" disabled={finalized || !n.current} onClick={() => setDrawer("send")}><Send /> Release markup</button>
          <ExportMenu n={n} />
          {!finalized && n.pending === 0 && n.current && n.round > 1 && <button className="btn ghost" onClick={finalize}><Lock /> Finalize</button>}
          <button className="btn accent" disabled={finalized || !n.current} onClick={() => setDrawer("run")}><Wand2 /> Run redline agent</button>
        </div>
      </header>

      <div className="ws-strip">
        <div className="strip-item">
          <span className="eyebrow">Canonical</span>
          <span className="strip-val">{n.current ? <>v{n.current.seq} <span className="faint">· {n.current.kind}</span></> : "—"}</span>
        </div>
        <div className="strip-item">
          <span className="eyebrow">Protected invariants</span>
          <span className="strip-val tnum"><Fingerprint />{n.invariants}</span>
        </div>
        <div className="strip-item">
          <span className="eyebrow">Snapshot chain</span>
          <span className={`strip-val ${n.chain.valid ? "ok" : "bad"}`}>{n.chain.valid ? <ShieldCheck /> : <ShieldAlert />}{n.chain.valid ? "Verified" : `Broken at v${n.chain.broken_at}`}</span>
        </div>
        <div className="strip-item">
          <span className="eyebrow">Head hash</span>
          <span className="strip-val">{n.current ? <Hash value={n.current.chain_hash} n={12} /> : "—"}</span>
        </div>
        <div className="strip-item">
          <span className="eyebrow">Last sent</span>
          <span className="strip-val">{n.last_sent_seq ? `v${n.last_sent_seq}` : <span className="faint">not yet</span>}</span>
        </div>
      </div>

      <Tabs value={tab} onChange={setTab} tabs={[
        { value: "contract", label: "Contract", icon: <FileText /> },
        { value: "redlines", label: "Redlines", icon: <Sparkles />, count: n.pending, tone: "warn" },
        { value: "invariants", label: "Invariants", icon: <Fingerprint /> },
        { value: "memory", label: "Memory", icon: <BrainCircuit />, count: n.quarantined_memories, tone: "bad" },
        { value: "context", label: "Context", icon: <Layers /> },
        { value: "versions", label: "Versions", icon: <GitCommitVertical /> },
        { value: "documents", label: "Documents", icon: <FileStack />, count: n.quarantined_documents, tone: "bad" },
        { value: "audit", label: "Audit", icon: <Link2 /> },
      ]} />

      <div className="ws-body" key={`${tab}-${bump}`}>
        {tab === "contract" && <ContractTab n={n} />}
        {tab === "redlines" && <RedlinesTab n={n} onChanged={refresh} focus={Number(sp.get("item")) || undefined} onRun={() => setDrawer("run")} />}
        {tab === "invariants" && <InvariantsTab n={n} />}
        {tab === "memory" && <MemoryTab n={n} onChanged={refresh} />}
        {tab === "context" && <ContextTab n={n} />}
        {tab === "versions" && <VersionsTab n={n} onChanged={refresh} />}
        {tab === "documents" && <DocumentsTab n={n} />}
        {tab === "audit" && <AuditList negotiation={n.code} />}
      </div>

      {drawer === "run" && <RunDrawer n={n} onClose={() => setDrawer(null)} onDone={() => { refresh(); setSp((p) => { p.set("tab", "redlines"); return p; }); }} />}
      {drawer === "upload" && <UploadDrawer n={n} onClose={() => setDrawer(null)} onDone={refresh} />}
      {drawer === "send" && <OutboundDrawer n={n} onClose={() => setDrawer(null)} onDone={refresh} />}
    </div>
  );
}

function ExportMenu({ n }: { n: NegDetail }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  useEffect(() => {
    setOpen(false);
  }, [n.code]);
  const items = [
    { href: `/api/negotiations/${n.code}/export/docx`, icon: FileType2, label: "Word with tracked changes", hint: `Since v${n.last_sent_seq ?? n.original_seq ?? 1}, real w:ins / w:del revisions` },
    { href: `/api/negotiations/${n.code}/export/text`, icon: FileText, label: "Verified contract (text)", hint: "Gold layer, current canonical version" },
    { href: `/api/negotiations/${n.code}/export/audit`, icon: FileArchive, label: "Audit package (.zip)", hint: "Contract, lineage, redlines, memory, hash-chained log" },
  ];
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className="btn" disabled={!n.current} onClick={() => setOpen((o) => !o)} aria-expanded={open}><Download /> Export</button>
      {open && (
        <div className="menu" style={{ right: 0, top: 40, width: 330 }}>
          {items.map((i) => (
            <a key={i.href} className="menu-item" href={i.href} onClick={() => setOpen(false)}>
              <i.icon />
              <div>
                <div style={{ fontWeight: 500 }}>{i.label}</div>
                <div className="hint">{i.hint}</div>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
