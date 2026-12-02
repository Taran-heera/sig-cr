import { useEffect, useState } from "react";
import { GitCompare, Link as LinkIcon, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { api, type NegDetail, type Version } from "../../lib/api";
import { ago, dateTime, KIND_LABEL } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Badge, Card, CardHead, DiffText, Drawer, Empty, ErrorState, Hash, Skeleton, useToast, ValueChange } from "../../components/ui";

const KIND_TONE: Record<string, string> = { intake: "verified", inbound: "counterparty", staged: "staged", commit: "committed", approval: "approved", rollback: "rolled_back" };

export default function VersionsTab({ n, onChanged }: { n: NegDetail; onChanged: () => void }) {
  const { data, error, reload } = useAsync(() => api.versions(n.code), [n.code]);
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [cmp, setCmp] = useState<Awaited<ReturnType<typeof api.compare>> | null>(null);
  const [rb, setRb] = useState<Version | null>(null);

  useEffect(() => {
    if (!data) return;
    const verified = data.items.filter((v) => v.status === "verified");
    setB(verified[verified.length - 1]?.seq ?? null);
    setA(verified[Math.max(0, verified.length - 2)]?.seq ?? null);
  }, [data]);
  useEffect(() => {
    if (a && b && a !== b) api.compare(n.code, a, b).then(setCmp).catch(() => setCmp(null));
    else setCmp(null);
  }, [a, b, n.code]);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Skeleton h={420} style={{ borderRadius: 13 }} />;
  const items = data.items.slice().reverse();

  return (
    <div className="grid g-1-2" style={{ alignItems: "start" }}>
      <Card>
        <CardHead title="Snapshot chain" sub="H(prev ‖ content) per version · staged snapshots are kept for audit but never canonical">
          <span className={`chain-pill ${data.chain.valid ? "ok" : "bad"}`}>{data.chain.valid ? <ShieldCheck /> : <ShieldAlert />}{data.chain.valid ? "Intact" : "Broken"}</span>
        </CardHead>
        <div className="card-body">
          <ol className="vchain">
            {items.map((v) => {
              const cur = v.id === data.current_id;
              return (
                <li key={v.id} data-status={v.status} className={cur ? "current" : ""}>
                  <span className="vnode">{v.seq}</span>
                  <div className="vcard">
                    <div className="row wrap" style={{ gap: 6 }}>
                      <b>v{v.seq}</b>
                      <Badge k={KIND_TONE[v.kind] ?? "verified"} label={v.kind} />
                      {cur && <span className="chip" style={{ color: "var(--accent-ink)" }}>canonical</span>}
                      <span className="faint" style={{ fontSize: 11.5, marginLeft: "auto" }} title={dateTime(v.created_at)}>{ago(v.created_at)}</span>
                    </div>
                    <div className="faint" style={{ fontSize: 12, marginTop: 2 }}>{v.author} · round {v.round}</div>
                    {v.note && <div style={{ fontSize: 12.5, marginTop: 4 }}>{v.note}</div>}
                    <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                      <Hash value={v.chain_hash} n={10} />
                      <span className="faint" style={{ fontSize: 11 }}><LinkIcon size={10} /> prev {v.prev_chain_hash.slice(0, 8)}</span>
                      <span className="spacer" />
                      {v.status === "verified" && (
                        <>
                          <button className={`btn xs ${a === v.seq ? "on-a" : ""}`} onClick={() => setA(v.seq)}>A</button>
                          <button className={`btn xs ${b === v.seq ? "on-b" : ""}`} onClick={() => setB(v.seq)}>B</button>
                          {!cur && n.status !== "finalized" && <button className="btn xs" onClick={() => setRb(v)}><RotateCcw /> Restore</button>}
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </Card>
      <Card>
        <CardHead title={<><GitCompare size={14} style={{ verticalAlign: -2 }} /> Compare {a ? `v${a}` : "—"} → {b ? `v${b}` : "—"}</>} sub="Deterministic whole-document diff with invariant-level changes" />
        <div className="card-body">
          {!cmp ? <Empty title="Pick two verified versions">Use the A and B buttons on the chain.</Empty> : cmp.hunks.length === 0 ? <Empty title="Identical contract text" /> : (
            <div className="stack" style={{ gap: 10 }}>
              {cmp.hunks.map((h) => (
                <div key={h.clause_id} className="cmp-hunk">
                  <div className="row" style={{ gap: 8 }}>
                    <b>§{h.number || "preamble"}</b><span className="faint">{h.heading}</span>
                    {h.op !== "modify" && <span className="chip ghost">{h.op}</span>}
                  </div>
                  <div className="paper-snippet serif" style={{ marginTop: 6 }}><DiffText segments={h.segments} /></div>
                  <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                    {h.changes.filter((c) => c.kind !== "text").map((c) => (
                      <span key={c.id} className="chip"><mark className="inv" data-kind={c.kind}>{KIND_LABEL[c.kind]}</mark> <ValueChange c={c} /></span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
      {rb && <RollbackDrawer n={n} v={rb} onClose={() => setRb(null)} onDone={() => { setRb(null); reload(); onChanged(); }} />}
    </div>
  );
}

function RollbackDrawer({ n, v, onClose, onDone }: { n: NegDetail; v: Version; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.rollback(n.code, v.seq, reason);
      toast({ title: `Restored v${v.seq} as v${r.seq}`, body: r.content_hash === v.content_hash ? "Content hash matches exactly" : "Hash mismatch: investigate", kind: r.content_hash === v.content_hash ? "ok" : "error" });
      onDone();
    } catch (e) {
      toast({ title: "Rollback failed", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title={`Restore v${v.seq}`} sub="Creates a new head version whose content is byte-identical to the chosen snapshot. Nothing is deleted; the chain grows." onClose={onClose}
      foot={<><span className="spacer" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn danger" disabled={busy || reason.trim().length < 3} onClick={go}>{busy ? <span className="spinner" /> : <RotateCcw />} Restore snapshot</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="kv">
          <span>Snapshot</span><b>v{v.seq} · {v.kind}</b>
          <span>Author</span><span>{v.author}</span>
          <span>Content hash</span><Hash value={v.content_hash} n={16} />
          <span>Created</span><span>{dateTime(v.created_at)}</span>
        </div>
        <div className="field">
          <label>Reason (written to the audit log)</label>
          <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Override applied in error: the hunk changed a protected value" />
        </div>
        <div className="note-box">Redlines committed after v{v.seq} are marked rolled back, and negotiation memory is re-evaluated against the restored text.</div>
      </div>
    </Drawer>
  );
}
