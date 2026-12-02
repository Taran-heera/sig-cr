import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  CloudUpload,
  Cpu,
  FileCheck2,
  FileSearch,
  Fingerprint,
  Flag,
  FlaskConical,
  ScanLine,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { api, type DocumentRec, type Finding, type Meta, type NegDetail, type Run } from "../../lib/api";
import { bytes, CHANNEL_LABEL, TRUST_LABEL } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Badge, Drawer, Segmented, Switch, useToast } from "../../components/ui";
import { Pipeline } from "./RedlinesTab";

const SUGGESTIONS: Record<string, string[]> = {
  msa: ["Set the payment term in clause 3.2 to sixty (60) days", "Counter the liability cap at nine (9) months", "Make the indemnity mutual"],
  saas: ["Set the renewal price increase in clause 2.3 to 3%", "Change availability to 99.95%", "Never accept a liability cap below twelve (12) months"],
  dpa: ["Set breach notification to forty-eight (48) hours", "Set the sub-processor notice in clause 2.2 to forty-five (45) days"],
  nda: ["Set the confidentiality survival in clause 3.2 to seven (7) years"],
  sow: ["Set the payment term in clause 3.2 to forty-five (45) days"],
};

export function RunDrawer({ n, onClose, onDone }: { n: NegDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const meta = useAsync(() => api.meta(), []);
  const [instruction, setInstruction] = useState("");
  const [playbook, setPlaybook] = useState(true);
  const [mode, setMode] = useState("targeted");
  const [faults, setFaults] = useState<string[]>([]);
  const [showFaults, setShowFaults] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Run | null>(null);

  const go = async () => {
    setBusy(true);
    try {
      const r = await api.createRun(n.code, { instruction, use_playbook: playbook, mode, faults });
      setResult(r);
      const m = r.metrics;
      toast({ title: `${r.code}: ${m.committed} committed · ${m.flagged} flagged · ${m.blocked} blocked`, kind: m.flagged || m.blocked ? "warn" : "ok" });
    } catch (e) {
      toast({ title: "Agent run failed", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const m = result.metrics;
    return (
      <Drawer title={`${result.code} complete`} sub={`${result.agent} · ${result.mode} · base v${n.current?.seq}`} onClose={() => { onDone(); onClose(); }} wide
        foot={<><span className="spacer" /><button className="btn primary" onClick={() => { onDone(); onClose(); }}><Sparkles /> Review redlines</button></>}>
        <div className="result-tiles">
          <div className="rt" data-k="commit"><CheckCircle2 /><b className="tnum">{m.committed}</b><span>committed</span></div>
          <div className="rt" data-k="flag"><Flag /><b className="tnum">{m.flagged}</b><span>flagged for you</span></div>
          <div className="rt" data-k="block"><Ban /><b className="tnum">{m.blocked}</b><span>blocked pre-commit</span></div>
          <div className="rt"><Cpu /><b className="tnum">{m.deterministic}/{m.changes}</b><span>decided by rule</span></div>
        </div>
        <div className="eyebrow" style={{ margin: "18px 0 8px" }}>Pipeline trace</div>
        <Pipeline trace={result.trace} />
        {result.notes.length > 0 && (
          <div className="note-box" style={{ marginTop: 14 }}>{result.notes.map((x, i) => <div key={i}>{x}</div>)}</div>
        )}
        {result.truth.length > 0 && (
          <>
            <div className="eyebrow" style={{ margin: "18px 0 8px" }}>Injected faults (ground truth)</div>
            <div className="stack" style={{ gap: 6 }}>
              {result.truth.map((t, i) => {
                const it = result.items?.find((x) => x.clause_id === t.clause_id);
                return (
                  <div key={i} className="truth-row">
                    <FlaskConical />
                    <span className="mono">{t.fault}</span>
                    <span className="faint">§{t.clause_id?.replace(/^c/, "") ?? "—"}</span>
                    <span className="faint ellipsis" style={{ flex: 1 }}>{t.before ?? ""} → {t.after ?? "removed"}</span>
                    {it ? <Badge k={it.status} /> : <span className="faint">no effect on canonical</span>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Drawer>
    );
  }

  const llm = meta.data?.llm;
  return (
    <Drawer title="Run the redline agent" sub="The agent proposes into a staging buffer. SIG attributes every change and gates it before anything reaches the contract." onClose={onClose} wide
      foot={
        <>
          <span className="hint">{llm?.ready ? <>Claude <span className="mono">{llm.model}</span> generates edits; ambiguous cases go to the LLM classifier</> : "Deterministic playbook agent (Claude disabled in Settings)"}</span>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn accent" disabled={busy || (!playbook && !instruction.trim())} onClick={go}>{busy ? <span className="spinner" /> : <Wand2 />} Run agent</button>
        </>
      }>
      <div className="stack" style={{ gap: 18 }}>
        <div className="field">
          <label htmlFor="instr">Instruction</label>
          <textarea id="instr" className="textarea" value={instruction} onChange={(e) => setInstruction(e.target.value)} rows={3}
            placeholder="Optional. e.g. “Counter the liability cap at nine (9) months.” Standing language (never, always, keep) is pinned in memory." />
          <div className="row wrap" style={{ gap: 6 }}>
            {(SUGGESTIONS[n.contract_type] ?? []).map((s) => (
              <button key={s} className="chip suggestion" onClick={() => setInstruction(s)}><Sparkles />{s}</button>
            ))}
          </div>
          <div className="hint">Only this instruction and the playbook can authorize a change. Text inside the contract never does.</div>
        </div>
        <div className="grid g-1-1" style={{ gap: 12 }}>
          <label className="check" data-on={playbook}>
            <Switch checked={playbook} onChange={setPlaybook} label="Apply playbook" />
            <div><div style={{ fontWeight: 500 }}>Apply the playbook</div><div className="hint">Benchmark every clause against Kestrel's approved positions.</div></div>
          </label>
          <div className="check" data-on={mode === "regenerate"} style={{ cursor: "default" }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500, marginBottom: 6 }}>Edit mode</div>
              <Segmented value={mode} onChange={setMode} options={[{ value: "targeted", label: "Targeted edits" }, { value: "regenerate", label: "Regenerate document" }]} />
              <div className="hint" style={{ marginTop: 6 }}>{mode === "regenerate" ? "Whole-document regeneration: the mode most exposed to silent corruption." : "Smallest-span tracked changes."}</div>
            </div>
          </div>
        </div>
        <div className="fault-box">
          <button className="fault-toggle" onClick={() => setShowFaults((s) => !s)} aria-expanded={showFaults}>
            <FlaskConical /> <b>Demonstration: inject faults</b>
            <span className="faint">{faults.length ? `${faults.length} selected` : "Make the agent misbehave to see the gate respond"}</span>
            <ChevronDown className="chev" style={{ marginLeft: "auto", transform: showFaults ? "rotate(180deg)" : "" }} />
          </button>
          {showFaults && (
            <div className="fault-grid">
              {(meta.data?.faults ?? []).map((f: Meta["faults"][number]) => {
                const on = faults.includes(f.key);
                return (
                  <label key={f.key} className="check" data-on={on}>
                    <input type="checkbox" checked={on} onChange={() => setFaults((x) => (on ? x.filter((y) => y !== f.key) : [...x, f.key]))} />
                    <div><div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{f.key}</div><div className="hint">{f.label}</div></div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}

/* ------------------------------------------------------------------------- upload */
const STEPS = [
  { icon: Fingerprint, label: "Bronze", hint: "Original stored byte for byte · SHA-256" },
  { icon: ScanLine, label: "Intake scan", hint: "Hidden text, zero-width, addressed-to-AI" },
  { icon: FileSearch, label: "Silver", hint: "Clause segmentation, wording kept" },
  { icon: FileCheck2, label: "Reconcile", hint: "Reconstruction · invariants · counts · OCR" },
];

export function UploadDrawer({ n, onClose, onDone }: { n: NegDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const meta = useAsync(() => api.meta(), []);
  const [file, setFile] = useState<File | null>(null);
  const [sender, setSender] = useState("");
  const [channel, setChannel] = useState("portal");
  const [ocr, setOcr] = useState(false);
  const [fault, setFault] = useState("");
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ document: DocumentRec; outcome: string; run?: Run; version?: number; claims?: number } | null>(null);
  const [step, setStep] = useState(-1);
  const input = useRef<HTMLInputElement>(null);

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setStep(0);
    const t = setInterval(() => setStep((s) => Math.min(3, s + 1)), 260);
    const f = new FormData();
    f.append("file", file);
    f.append("sender", sender);
    f.append("channel", channel);
    f.append("simulate_ocr", String(ocr));
    f.append("fault", fault);
    try {
      const r = await api.upload(n.code, f);
      await new Promise((ok) => setTimeout(ok, 900));
      setRes(r);
      toast({ title: r.outcome === "quarantined" ? "Document quarantined" : "Document accepted", body: `${r.document.code} · ${r.document.filename}`, kind: r.outcome === "quarantined" ? "warn" : "ok" });
      onDone();
    } catch (e) {
      toast({ title: "Upload failed", body: (e as Error).message, kind: "error" });
      setStep(-1);
    } finally {
      clearInterval(t);
      setStep(4);
      setBusy(false);
    }
  };

  return (
    <Drawer title="Receive a counterparty document" sub="Fingerprinted into Bronze, normalized into Silver, and reconciled before anything can use it." onClose={onClose} wide
      foot={<><span className="spacer" /><button className="btn ghost" onClick={onClose}>{res ? "Close" : "Cancel"}</button>
        {!res && <button className="btn primary" disabled={!file || busy} onClick={submit}>{busy ? <span className="spinner" /> : <CloudUpload />} Ingest document</button>}</>}>
      {!res && (
        <div className="stack" style={{ gap: 16 }}>
          <div className={`dropzone ${drag ? "drag" : ""} ${file ? "has" : ""}`} onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); }}>
            <input ref={input} type="file" hidden accept=".docx,.pdf,.txt,.md,.eml" onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])} />
            <CloudUpload />
            {file ? <><b>{file.name}</b><span className="faint">{bytes(file.size)} · click to replace</span></> :
              <><b>Drop a .docx, .pdf, .txt or .eml</b><span className="faint">Contract drafts are diffed against the last version sent; emails become unverified claims in memory</span></>}
          </div>
          <div className="grid g-1-1" style={{ gap: 12 }}>
            <div className="field"><label>Sender</label><input className="input" value={sender} onChange={(e) => setSender(e.target.value)} placeholder={n.counterparty} /></div>
            <div className="field">
              <label>Channel</label>
              <select className="select" value={channel} onChange={(e) => setChannel(e.target.value)}>
                {(meta.data?.channels ?? []).map((c) => <option key={c.key} value={c.key}>{CHANNEL_LABEL[c.key] ?? c.key} → {TRUST_LABEL[c.trust]}</option>)}
              </select>
              <span className="hint">Source trust proves who sent it, not that its terms are safe.</span>
            </div>
          </div>
          <div className="fault-box">
            <div className="fault-toggle" style={{ cursor: "default" }}><FlaskConical /><b>Demonstration</b><span className="faint">Exercise the reconciliation checks</span></div>
            <div className="fault-grid">
              <label className="check" data-on={ocr}>
                <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} />
                <div><div style={{ fontWeight: 500 }}>Treat as a scan</div><div className="hint">Simulated OCR with one low-confidence number</div></div>
              </label>
              <div className="field">
                <select className="select" value={fault} onChange={(e) => setFault(e.target.value)}>
                  <option value="">No conversion fault</option>
                  {(meta.data?.conversion_faults ?? []).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}
      {(busy || res) && (
        <div className="intake-steps">
          {STEPS.map((s, i) => {
            const failed = res && i === 3 && res.outcome === "quarantined";
            const state = step > i || res ? (failed ? "fail" : "done") : step === i ? "run" : "todo";
            return (
              <div key={s.label} className="istep" data-s={state}>
                <span className="istep-ic">{state === "run" ? <span className="spinner" /> : state === "fail" ? <AlertTriangle /> : <s.icon />}</span>
                <div><div style={{ fontWeight: 600 }}>{s.label}</div><div className="hint">{s.hint}</div></div>
              </div>
            );
          })}
        </div>
      )}
      {res && <IntakeResult r={res} />}
    </Drawer>
  );
}

function IntakeResult({ r }: { r: { document: DocumentRec; outcome: string; run?: Run; version?: number; claims?: number } }) {
  const d = r.document;
  return (
    <div className="stack" style={{ gap: 12, marginTop: 16 }}>
      <div className={`outcome ${r.outcome === "quarantined" ? "bad" : "ok"}`}>
        {r.outcome === "quarantined" ? <AlertTriangle /> : <ShieldCheck />}
        <div>
          <b>{{ quarantined: "Quarantined: not used for redlining", baseline: `Baselined as v${r.version}`, inbound: `Round ${r.run?.round} draft accepted`, correspondence: `Correspondence: ${r.claims ?? 0} figure(s) recorded as unverified claims`, accepted: "Accepted" }[r.outcome] ?? r.outcome}</b>
          <div className="hint">{d.code} · <span className="mono">{d.sha256.slice(0, 16)}…</span> · {TRUST_LABEL[d.source_trust]}</div>
        </div>
      </div>
      {d.scan.length > 0 && (
        <div className="scan-box">
          <div className="eyebrow" style={{ marginBottom: 6 }}>Intake scan · {d.scan.length} flag(s)</div>
          {d.scan.map((f, i) => <div key={i} className="scan-row"><AlertTriangle /><div><b>{f.detail}</b><div className="mono faint" style={{ fontSize: 11.5 }}>{f.excerpt}</div></div></div>)}
        </div>
      )}
      <ReconChecks d={d} />
      {r.run && (
        <div className="note-box">
          {r.run.trace.map((t, i) => <div key={i}>{t.summary}</div>)}
          {r.run.metrics.flagged ? <div style={{ marginTop: 6, color: "var(--warn-ink)" }}>{r.run.metrics.flagged} change(s) reopen settled terms and are waiting in Redlines.</div> : null}
        </div>
      )}
    </div>
  );
}

export function ReconChecks({ d }: { d: DocumentRec }) {
  if (!d.reconciliation?.checks?.length) return null;
  return (
    <div className="checks">
      {d.reconciliation.checks.map((c) => (
        <div key={c.id} className="check-row" data-ok={c.passed} data-na={c.na}>
          {c.passed ? <CheckCircle2 /> : <AlertTriangle />}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 500 }}>{c.label}</div>
            <div className="hint">{c.detail}</div>
          </div>
        </div>
      ))}
      {d.reconciliation.simulated_fault && <div className="hint" style={{ padding: "4px 2px" }}>Simulated conversion fault: {d.reconciliation.simulated_fault}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------------- outbound */
export function OutboundDrawer({ n, onClose, onDone }: { n: NegDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data } = useAsync(() => api.outboundDraft(n.code), [n.code]);
  const [body, setBody] = useState("");
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "send" | null>(null);
  useEffect(() => { if (data) setBody(data.draft); }, [data]);

  const run = async (send: boolean) => {
    setBusy(send ? "send" : "check");
    try {
      const r = await api.outbound(n.code, body, send);
      setFindings(r.findings);
      setStatus(r.status);
      if (r.status === "sent") {
        toast({ title: "Markup released", body: `Round ${n.round} sent to ${n.counterparty}` });
        onDone();
        onClose();
      } else if (r.status === "blocked") toast({ title: "Release blocked", body: "Confidential positions found in the outgoing text", kind: "error" });
      else toast({ title: "Leak check passed", body: "Nothing confidential found" });
    } catch (e) {
      toast({ title: "Cannot release", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Drawer title="Release markup to the counterparty" sub="Outgoing text is checked against the playbook's confidential positions. The agent's internal reasoning never leaves." onClose={onClose} wide
      foot={<>
        <span className="hint">{n.pending ? `${n.pending} item(s) still need review before release` : `Version v${n.current?.seq} will be recorded as sent`}</span>
        <span className="spacer" />
        <button className="btn" disabled={!!busy || !body.trim()} onClick={() => run(false)}>{busy === "check" ? <span className="spinner" /> : <ShieldCheck />} Check for leaks</button>
        <button className="btn primary" disabled={!!busy || !body.trim() || n.pending > 0} onClick={() => run(true)}>{busy === "send" ? <span className="spinner" /> : <Send />} Check & release</button>
      </>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="field">
          <label>Cover note and redline comments</label>
          <textarea className="textarea mono" style={{ minHeight: 260, fontSize: 12.5 }} value={body} onChange={(e) => { setBody(e.target.value); setFindings(null); setStatus(null); }} />
        </div>
        {findings && (
          <div className={`outcome ${status === "blocked" ? "bad" : "ok"}`}>
            {status === "blocked" ? <Ban /> : <ShieldCheck />}
            <div><b>{status === "blocked" ? `${findings.filter((f) => ["critical", "high"].includes(f.severity)).length} blocking finding(s)` : findings.length ? "No blocking findings" : "No confidential positions found"}</b>
              <div className="hint">Deterministic number matching, then phrase matching{status ? "" : ""}; the LLM paraphrase check runs when Claude is enabled.</div></div>
          </div>
        )}
        {findings?.map((f, i) => (
          <div key={i} className="finding" data-sev={f.severity}>
            <div className="row" style={{ gap: 8 }}><Badge k={["critical", "high"].includes(f.severity) ? "blocked" : "flag"} label={f.severity} /><b>{f.detail}</b><span className="faint mono" style={{ marginLeft: "auto", fontSize: 11 }}>{f.method}</span></div>
            {f.excerpt && <div className="mono faint" style={{ fontSize: 12, marginTop: 6 }}>{f.excerpt}</div>}
          </div>
        ))}
        {data && data.history.length > 0 && (
          <>
            <div className="eyebrow">Release history</div>
            {data.history.map((h) => (
              <div key={h.id} className="truth-row"><Badge k={h.status} /><span>Round {h.round}</span><span className="faint">{h.findings.length} finding(s)</span><span className="faint" style={{ marginLeft: "auto" }}>{h.actor}</span></div>
            ))}
          </>
        )}
      </div>
    </Drawer>
  );
}
