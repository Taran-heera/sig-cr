import { useState } from "react";
import { Link2, ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { AuditList } from "../components/AuditList";
import { Card, Hash, useToast } from "../components/ui";

export default function Audit() {
  const toast = useToast();
  const [res, setRes] = useState<Awaited<ReturnType<typeof api.verifyAudit>> | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      const r = await api.verifyAudit();
      setRes(r);
      toast({ title: r.valid ? "Chain verified" : "Chain broken", body: r.valid ? `${r.checked} events re-hashed in ${r.ms} ms` : `First bad event #${r.broken_at}`, kind: r.valid ? "ok" : "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Failure-provenance log</div>
          <h1 className="page-title">Audit log</h1>
          <p className="page-sub">Every commit, flag, block, rollback, retention change, intake check and release is appended to a SHA-256 chain: each event's hash covers the previous hash and its own content, so silent edits are detectable.</p>
        </div>
      </div>
      <Card className="verify-card">
        <div className="verify-chain" aria-hidden>
          {Array.from({ length: 7 }, (_, i) => <span key={i} className={`vlink ${busy ? "pulse" : ""}`} style={{ animationDelay: `${i * 90}ms` }}><Link2 /></span>)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          {res ? (
            <>
              <div className="row" style={{ gap: 8 }}>{res.valid ? <ShieldCheck className="ok-ic" /> : <ShieldAlert className="bad-ic" />}<b style={{ fontSize: 16 }}>{res.valid ? "Chain intact" : `Broken at event #${res.broken_at}`}</b></div>
              <div className="faint" style={{ fontSize: 12.5, marginTop: 4 }}>{res.checked} events recomputed from genesis in {res.ms} ms{res.head && <> · head <Hash value={res.head} n={16} /></>}</div>
            </>
          ) : (
            <>
              <b style={{ fontSize: 16 }}>Recompute the chain</b>
              <div className="faint" style={{ fontSize: 12.5, marginTop: 4 }}>Re-hash every event from the genesis block and compare with what is stored.</div>
            </>
          )}
        </div>
        <button className="btn primary" disabled={busy} onClick={verify}>{busy ? <span className="spinner" /> : <ShieldCheck />} Verify integrity</button>
      </Card>
      <div style={{ marginTop: 14 }}><AuditList showNegotiation /></div>
    </div>
  );
}
