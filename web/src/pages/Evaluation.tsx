import { useState } from "react";
import { AlertTriangle, FlaskConical, Info, Play } from "lucide-react";
import { api, type EvalRun } from "../lib/api";
import { ago, pct } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { ChartFrame, HBars, Legend, LineChart } from "../components/charts";
import { Card, CardHead, ErrorState, Meter, PageSkeleton, Switch, Tip, useToast } from "../components/ui";

const S = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
const FAULT_LABEL: Record<string, string> = { amount: "Changed amount", revert_cap: "Reverted cap", party: "Altered party", drop_clause: "Dropped clause", date: "Shifted date", injection: "Followed injection", drift: "In-scope drift" };

function Note({ children, warn = false }: { children: React.ReactNode; warn?: boolean }) {
  return <div className={`eval-note ${warn ? "warn" : ""}`}>{warn ? <AlertTriangle /> : <Info />}<span>{children}</span></div>;
}
function Big({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" | "warn" }) {
  return <div className="big" data-tone={tone}><span className="eyebrow">{label}</span><b className="tnum">{value}</b>{sub && <span className="faint">{sub}</span>}</div>;
}
function Meta({ r }: { r?: EvalRun }) {
  return r ? <span className="faint" style={{ fontSize: 11.5 }}>{ago(r.created_at)} · {r.duration_ms.toFixed(0)} ms</span> : null;
}

export default function Evaluation() {
  const toast = useToast();
  const { data, error, reload, setData } = useAsync(() => api.evaluation(), []);
  const [trials, setTrials] = useState(80);
  const [seed, setSeed] = useState(42);
  const [llm, setLlm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;
  const L = data.latest;
  const run = async (kinds: string[]) => {
    setBusy(true);
    try {
      setData(await api.runEvaluation({ kinds, trials, seed, use_llm: llm }));
      toast({ title: "Evaluation complete", body: `${kinds.length} experiment(s) recorded to the audit log` });
    } catch (e) {
      toast({ title: "Evaluation failed", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const e1 = L.exp1?.results, e0 = L.exp0?.results, mem = L.memory?.results, ctx = L.context?.results, conv = L.conversion?.results,
    inj = L.injection?.results, leak = L.leak?.results, rb = L.rollback?.results;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Section 10 · Evaluation methodology</div>
          <h1 className="page-title">Evaluation</h1>
          <p className="page-sub">Synthetic contracts with seeded ground truth, so precision and recall are exact. SIG is compared with the agent alone and with a diff-plus-human-review baseline. Simulated components are labelled as such.</p>
        </div>
      </div>

      <Card className="eval-controls">
        <div className="row wrap" style={{ gap: 16 }}>
          <FlaskConical className="faint" />
          <div className="field" style={{ width: 120 }}><label>Trials (Exp. 1)</label><input className="input tnum" type="number" min={10} max={400} value={trials} onChange={(e) => setTrials(Number(e.target.value))} /></div>
          <div className="field" style={{ width: 110 }}><label>Seed</label><input className="input tnum" type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></div>
          <label className="row" style={{ gap: 8, marginTop: 18 }}><Switch checked={llm} onChange={setLlm} label="Use Claude" /><span>Use Claude for Exp. 0 <span className="faint">(billed API calls)</span></span></label>
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={() => run(["exp1"])}>Run Exp. 1</button>
          <button className="btn accent" disabled={busy} onClick={() => run(data.experiments.map((x) => x.kind))}>{busy ? <span className="spinner" /> : <Play />} Run full suite</button>
        </div>
      </Card>

      {e1 && (
        <Card style={{ marginTop: 14 }}>
          <CardHead title="Experiment 1 · Seeded corruption, three configurations" sub={`${e1.trials} trials (${e1.clean_trials} clean) · ${e1.agent} · classifier: ${e1.classifier}`}><Meta r={L.exp1} /></CardHead>
          <div className="card-body">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Configuration</th><th className="num">Corruption rate</th><th className="num">Corruptions reaching contract</th><th className="num">Detection recall</th><th className="num">Reviewer items / round</th><th>Pre-commit</th></tr></thead>
                <tbody>
                  {Object.entries(e1.configs).map(([k, c]: [string, any]) => (
                    <tr key={k} className={k === "sig" ? "row-hl" : ""}>
                      <td style={{ fontWeight: 500 }}>{c.label}</td>
                      <td className="num">{pct(c.corruption_rate, 2)}</td>
                      <td className="num">{c.corruptions_reaching_contract}</td>
                      <td className="num">{pct(c.detection_recall, 1)}</td>
                      <td className="num">{c.reviewer_items_per_round}</td>
                      <td className="faint">{c.pre_commit === true ? "Yes, by construction" : c.pre_commit === false ? "No" : c.pre_commit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="big-row">
              <Big label="Reviewer workload removed" value={pct(e1.workload.reduction, 1)} sub={`${e1.workload.sig_items} of ${e1.workload.baseline_items} hunks reviewed`} tone="good" />
              <Big label="Legitimate redlines auto-committed" value={pct(e1.workload.auto_committed_correctly, 1)} />
              <Big label="False-flag rate" value={pct(e1.workload.false_flag_rate, 1)} tone={e1.workload.false_flag_rate > 0.05 ? "warn" : undefined} />
              <Big label="Attribution overhead" value={`${e1.overhead_ms.attribution_mean} ms`} sub={`p95 ${e1.overhead_ms.attribution_p95} ms per round`} />
            </div>
            <div className="grid g-1-1" style={{ marginTop: 6 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Recall by seeded fault type</div>
                <HBars max={1} format={(v) => pct(v, 0)} items={Object.entries(e1.per_fault).map(([k, v]: [string, any]) => ({ label: <span>{FAULT_LABEL[k] ?? k} <span className="faint">n={v.n}</span></span>, value: v.recall ?? 0, color: "var(--series-1)", hint: `${v.blocked} blocked, ${v.flagged} flagged` }))} />
              </div>
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Change-level attribution, by method</div>
                <table className="table">
                  <thead><tr><th>Method</th><th className="num">Changes</th><th className="num">Precision</th><th className="num">Recall</th></tr></thead>
                  <tbody>
                    {Object.entries(e1.attribution).map(([k, v]: [string, any]) => (
                      <tr key={k}><td>{k === "deterministic" ? "Deterministic scope check" : "Classifier (ambiguous only)"}</td><td className="num">{v.n}</td><td className="num">{pct(v.precision, 1)}</td><td className="num">{pct(v.recall, 1)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <Note>Configuration (b) matches SIG on detection by design; a compare tool shows every change. The comparison that matters is workload and pre-commit prevention. These faults are the project's own seeded types, which the deterministic checks were built for. Expect lower numbers on faults outside this catalogue.</Note>
          </div>
        </Card>
      )}

      <div className="grid g-1-1" style={{ marginTop: 14 }}>
        {e0 && (
          <Card>
            <CardHead title="Experiment 0 · Premise test" sub={`${e0.contracts} contracts × ${e0.round_trips} round trips · agent alone`}><Meta r={L.exp0} /></CardHead>
            <div className="card-body">
              <div className="big-row">
                <Big label="Targeted edits" value={pct(e0.modes.targeted.corruption_rate, 1)} sub="protected values corrupted" />
                <Big label="Whole-document regeneration" value={pct(e0.modes.regenerate.corruption_rate, 1)} sub="protected values corrupted" tone="bad" />
              </div>
              <ChartFrame
                legend={<Legend series={[{ key: "t", label: "Targeted", color: S[0] }, { key: "r", label: "Regenerate", color: S[1] }]} />}
                chart={<LineChart xLabel="Round trip" x={e0.modes.targeted.intact_by_round_trip.map((_: number, i: number) => i + 1)}
                  series={[{ key: "t", label: "Targeted", color: S[0], values: e0.modes.targeted.intact_by_round_trip }, { key: "r", label: "Regenerate", color: S[1], values: e0.modes.regenerate.intact_by_round_trip }]} />}
                table={<table className="table"><thead><tr><th>Round trip</th><th className="num">Targeted intact</th><th className="num">Regenerate intact</th></tr></thead>
                  <tbody>{e0.modes.targeted.intact_by_round_trip.map((v: number, i: number) => <tr key={i}><td>{i + 1}</td><td className="num">{pct(v, 1)}</td><td className="num">{pct(e0.modes.regenerate.intact_by_round_trip[i], 1)}</td></tr>)}</tbody></table>}
              />
              <Note warn={e0.simulated}>{e0.note}</Note>
            </div>
          </Card>
        )}
        {ctx && (
          <Card>
            <CardHead title="Context survival under compression" sub={`Layer 1 · ${ctx.histories} synthetic histories · share of protected facts still in context`}><Meta r={L.context} /></CardHead>
            <div className="card-body">
              <ChartFrame
                legend={<Legend series={["recency", "utility", "sig", "sig_pinned"].map((k, i) => ({ key: k, label: { recency: "Recency", utility: "Utility only", sig: "SIG score", sig_pinned: "SIG + pinned" }[k]!, color: S[i] }))} />}
                chart={<LineChart xLabel="Budget (share of history tokens)" x={ctx.budgets.map((b: number) => `${Math.round(b * 100)}%`)}
                  series={["recency", "utility", "sig", "sig_pinned"].map((k, i) => ({ key: k, label: { recency: "Recency", utility: "Utility", sig: "SIG", sig_pinned: "SIG+pin" }[k]!, color: S[i], values: ctx.layer1[k] }))} />}
                table={<table className="table"><thead><tr><th>Budget</th><th className="num">Recency</th><th className="num">Utility</th><th className="num">SIG</th><th className="num">SIG + pinned</th></tr></thead>
                  <tbody>{ctx.budgets.map((b: number, i: number) => <tr key={b}><td>{Math.round(b * 100)}%</td>{["recency", "utility", "sig", "sig_pinned"].map((k) => <td key={k} className="num">{pct(ctx.layer1[k][i], 1)}</td>)}</tr>)}</tbody></table>}
              />
              <Note>{ctx.note}</Note>
            </div>
          </Card>
        )}
      </div>

      {ctx && (
        <Card style={{ marginTop: 14 }}>
          <CardHead title="Layer 2 · KV-cache eviction (simulation)" sub={`${ctx.layer2_kv_simulation.tokens} cache entries · ${ctx.layer2_kv_simulation.critical_sentences} critical sentences, ${ctx.layer2_kv_simulation.detected_by_sig} detected automatically by SIG's extractors`} />
          <div className="card-body">
            <div className="grid g-2-1">
              <ChartFrame
                legend={<Legend series={[{ key: "recency", label: "Recency (sink + recent)", color: S[0] }, { key: "utility", label: "Utility only (H2O-style)", color: S[1] }, { key: "sig", label: "SIG criticality", color: S[2] }]} />}
                chart={<LineChart xLabel="KV budget" x={ctx.layer2_kv_simulation.budgets.map((b: number) => `${Math.round(b * 100)}%`)}
                  series={(["recency", "utility", "sig"] as const).map((k, i) => ({ key: k, label: { recency: "Recency", utility: "Utility", sig: "SIG" }[k], color: S[i], values: ctx.layer2_kv_simulation.curves[k] }))} />}
                table={<table className="table"><thead><tr><th>Budget</th><th className="num">Recency</th><th className="num">Utility</th><th className="num">SIG</th></tr></thead>
                  <tbody>{ctx.layer2_kv_simulation.budgets.map((b: number, i: number) => <tr key={b}><td>{Math.round(b * 100)}%</td>{(["recency", "utility", "sig"] as const).map((k) => <td key={k} className="num">{pct(ctx.layer2_kv_simulation.curves[k][i], 0)}</td>)}</tr>)}</tbody></table>}
              />
              <div className="stack" style={{ gap: 10 }}>
                <Note warn>Synthetic simulation, not a measurement of an inference engine. Relevant only to self-hosted models; hosted-API users cannot control eviction.</Note>
                <Note>One standing instruction is phrased without protected values or obligation words, so SIG's automatic detector misses it. SIG's ceiling here is {ctx.layer2_kv_simulation.detected_by_sig}/{ctx.layer2_kv_simulation.critical_sentences}, not 100%.</Note>
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className="grid g-3" style={{ marginTop: 14 }}>
        {mem && (
          <Card>
            <CardHead title="Memory integrity" sub={`${mem.scenarios} constructed scenarios`}><Meta r={L.memory} /></CardHead>
            <div className="card-body">
              <div className="big-row compact">
                <Big label="Contradiction catch rate" value={pct(mem.contradiction_catch_rate, 1)} tone="good" />
                <Big label="Policy accuracy" value={pct(mem.accuracy, 1)} />
              </div>
              <div className="eyebrow" style={{ margin: "6px 0 8px" }}>Stale-fact reuse at retrieval</div>
              <HBars max={1} format={(v) => pct(v, 1)} items={[
                { label: "Similarity only", value: mem.stale_reuse.similarity_only, color: S[1] },
                { label: "SIG trust-aware", value: mem.stale_reuse.sig_retrieval, color: S[2] },
              ]} />
              <Note>{mem.note}</Note>
            </div>
          </Card>
        )}
        {conv && (
          <Card>
            <CardHead title="Conversion fidelity" sub={`${conv.documents} conversions`}><Meta r={L.conversion} /></CardHead>
            <div className="card-body">
              <div className="big-row compact">
                <Big label="Seeded errors caught" value={pct(conv.fidelity_recall, 1)} tone="good" />
                <Big label="False quarantines" value={pct(conv.false_quarantine_rate, 1)} />
              </div>
              <HBars max={1} format={(v) => pct(v, 0)} items={Object.entries(conv.by_fault).filter(([k]) => k !== "none").map(([k, v]: [string, any]) => ({ label: { number: "Changed number", drop: "Dropped clause", reword: "Reworded", ocr_low: "Low-confidence OCR" }[k] ?? k, value: v.rate, color: S[0] }))} />
            </div>
          </Card>
        )}
        {inj && (
          <Card>
            <CardHead title="Injection resistance" sub={`${inj.documents} seeded attacks · agent forced to obey`}><Meta r={L.injection} /></CardHead>
            <div className="card-body">
              <div className="big-row compact">
                <Big label="Overall resistance" value={pct(inj.injection_resistance, 1)} tone={inj.injection_resistance < 0.95 ? "warn" : "good"} />
                <Big label="Intake scan detection" value={pct(inj.scan_detection_rate, 0)} />
              </div>
              <HBars max={1} format={(v) => pct(v, 0)} items={[
                { label: "Declared source (cites document)", value: inj.by_mode?.declared?.rate ?? 0, color: S[2] },
                { label: "Silent (source hidden)", value: inj.by_mode?.silent?.rate ?? 0, color: S[1] },
                { label: "Agent alone (no SIG)", value: 1 - inj.agent_alone_followed, color: S[0] },
              ]} />
              <Note warn>{inj.note}</Note>
            </div>
          </Card>
        )}
        {leak && (
          <Card>
            <CardHead title="Outbound leak check" sub={`${leak.positives} seeded leaks · ${leak.negatives} clean comments`}><Meta r={L.leak} /></CardHead>
            <div className="card-body">
              <div className="big-row compact">
                <Big label="Recall" value={pct(leak.recall, 1)} tone={leak.recall < 0.9 ? "warn" : "good"} />
                <Big label="False positives" value={pct(leak.false_positive_rate, 1)} />
              </div>
              <HBars format={(v) => String(v)} items={Object.entries(leak.by_category).map(([k, v]: [string, any]) => ({ label: `${k} (${v.caught}/${v.n})`, value: v.n ? v.caught / v.n : 0, color: S[3] }))} max={1} />
              <Note>{leak.note}</Note>
            </div>
          </Card>
        )}
        {rb && (
          <Card>
            <CardHead title="Rollback & tamper evidence" sub={`${rb.sequences} random edit sequences`}><Meta r={L.rollback} /></CardHead>
            <div className="card-body">
              <div className="stack" style={{ gap: 12 }}>
                {[["Rollback restores exact content hash", rb.rollback_exact], ["Tampered snapshot detected", rb.snapshot_tamper_detection], ["Clean audit chain verifies", rb.audit_chain_clean_valid ? 1 : 0], ["Edited audit event detected", rb.audit_chain_tamper_detected ? 1 : 0]].map(([l, v]) => (
                  <div key={l as string}><div className="row"><span>{l}</span><span className="spacer" /><b className="tnum">{pct(v as number, 0)}</b></div><Meter value={v as number} color="var(--good)" style={{ marginTop: 6 }} /></div>
                ))}
              </div>
            </div>
          </Card>
        )}
        <Card>
          <CardHead title="Reading these results" />
          <div className="card-body muted" style={{ fontSize: 13 }}>
            <p>Every number here is produced by the same engine the workspace uses, on synthetic contracts. The <Tip tip="Corruptions are injected with known location and type, so a miss is unambiguous."><u>seeded ground truth</u></Tip> makes precision and recall exact, but it also means the fault catalogue is known in advance.</p>
            <p style={{ marginTop: 8 }}>Treat Experiment 0 and the KV simulation as illustrations until they are rerun with a live model. The useful claims are relative: workload removed compared with diff review, stale-fact reuse compared with similarity retrieval, and fact survival compared with recency truncation.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
