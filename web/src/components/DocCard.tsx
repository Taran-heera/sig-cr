import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ChevronDown, Download, FileText, Mail, ScanLine } from "lucide-react";
import type { DocumentRec } from "../lib/api";
import { ago, bytes, CHANNEL_LABEL } from "../lib/format";
import { ReconChecks } from "../pages/ws/Actions";
import { Badge, Hash, Trust } from "./ui";

export function DocCard({ d, showNegotiation = false }: { d: DocumentRec; showNegotiation?: boolean }) {
  const [open, setOpen] = useState(d.status === "quarantined");
  const passed = d.reconciliation?.checks?.filter((c) => c.passed && !c.na).length ?? 0;
  const total = d.reconciliation?.checks?.filter((c) => !c.na).length ?? 0;
  const email = d.parser?.parser === "email";
  return (
    <article className={`doc-card ${open ? "open" : ""}`} data-status={d.status}>
      <button className="doc-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="doc-ic">{email ? <Mail /> : <FileText />}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row" style={{ gap: 8, minWidth: 0 }}>
            <b className="ellipsis">{d.filename}</b>
            <span className="faint mono" style={{ fontSize: 11.5 }}>{d.code}</span>
            {showNegotiation && d.negotiation && <Link to={`/negotiations/${d.negotiation}?tab=documents`} className="chip" onClick={(e) => e.stopPropagation()}>{d.negotiation}</Link>}
          </div>
          <div className="faint" style={{ fontSize: 12 }}>{d.sender} · {CHANNEL_LABEL[d.channel] ?? d.channel} · {bytes(d.size)} · round {d.round} · {ago(d.received_at)}</div>
        </div>
        <div className="row" style={{ gap: 10 }}>
          {d.scan.length > 0 && <span className="chip" style={{ color: "var(--warn-ink)" }}><ScanLine />{d.scan.length}</span>}
          <Trust t={d.source_trust} />
          {email ? <Badge k="checked" label="Correspondence" /> : <span className="faint tnum" style={{ fontSize: 12 }}>{passed}/{total} checks</span>}
          <Badge k={d.status} />
          <ChevronDown className="chev" style={{ transform: open ? "rotate(180deg)" : "" }} />
        </div>
      </button>
      {open && (
        <div className="doc-body">
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="eyebrow">Bronze SHA-256</span><Hash value={d.sha256} n={20} />
            <span className="faint" style={{ fontSize: 12 }}>parser: {String(d.parser?.parser ?? "")}</span>
            <span className="spacer" />
            <a className="btn xs" href={`/api/documents/${d.code}/raw`}><Download /> Original file</a>
          </div>
          {d.scan.length > 0 && (
            <div className="scan-box">
              {d.scan.map((f, i) => <div key={i} className="scan-row"><AlertTriangle /><div><b>{f.detail}</b><div className="mono faint" style={{ fontSize: 11.5 }}>{f.excerpt}</div></div></div>)}
            </div>
          )}
          <ReconChecks d={d} />
        </div>
      )}
    </article>
  );
}
