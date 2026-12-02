import { useEffect, useState } from "react";
import { Bot, Database, Gauge, Palette, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { clearAsyncCache, useAsync } from "../lib/hooks";
import { THEMES, useTheme } from "../lib/theme";
import { ThemeSwatches } from "../components/shell";
import { Card, CardHead, ErrorState, PageSkeleton, Segmented, Switch, useToast } from "../components/ui";

export default function Settings() {
  const toast = useToast();
  const { theme, density, setTheme, setDensity } = useTheme();
  const s = useAsync(() => api.settings(), []);
  const meta = useAsync(() => api.meta(), []);
  const [v, setV] = useState<Record<string, number | boolean>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (s.data) setV(s.data.values); }, [s.data]);
  if (s.error) return <div className="page"><ErrorState error={s.error} onRetry={s.reload} /></div>;
  if (!s.data) return <PageSkeleton />;
  const dirty = JSON.stringify(v) !== JSON.stringify(s.data.values);
  const set = (k: string, val: number | boolean) => setV((x) => ({ ...x, [k]: val }));

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.saveSettings(v);
      s.setData(r);
      meta.reload();
      toast({ title: "Settings saved", body: "Recorded in the audit log" });
    } catch (e) {
      toast({ title: "Could not save", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  const resetDemo = async () => {
    if (!confirm("Delete all negotiations, documents and audit history, and replay the demo data?")) return;
    setBusy(true);
    try {
      await api.resetDemo();
      clearAsyncCache();
      toast({ title: "Demo data restored" });
      setTimeout(() => location.assign("/"), 500);
    } finally {
      setBusy(false);
    }
  };
  const llm = meta.data?.llm;
  const thr = Number(v.confidence_threshold ?? 0.85);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Configuration</div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Appearance is stored in this browser. Operating parameters apply to every negotiation, and each change is written to the audit log.</p>
        </div>
        <div className="row">
          <button className="btn ghost" disabled={busy} onClick={async () => { s.setData(await api.resetSettings()); toast({ title: "Defaults restored" }); }}><RotateCcw /> Defaults</button>
          <button className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? <span className="spinner" /> : <Save />} Save changes</button>
        </div>
      </div>

      <div className="grid g-1-1">
        <Card>
          <CardHead icon={<Palette />} title="Appearance" sub={THEMES.find((t) => t.id === theme)?.note} />
          <div className="card-body stack">
            <ThemeSwatches value={theme} onPick={(t, e) => setTheme(t, e)} />
            <div className="setting-row">
              <div><b>Density</b><div className="hint">Compact fits more rows on review-heavy days.</div></div>
              <Segmented value={density} onChange={setDensity} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHead icon={<ShieldCheck />} title="Verification gate" sub="How SIG decides between commit, flag and block" />
          <div className="card-body stack">
            <div className="setting-row col">
              <div className="row"><b>Auto-commit confidence threshold</b><span className="spacer" /><span className="tnum threshold">{thr.toFixed(2)}</span></div>
              <input type="range" className="range" min={0.5} max={0.99} step={0.01} value={thr} onChange={(e) => set("confidence_threshold", Number(e.target.value))} />
              <div className="hint">Changes below this confidence are flagged for a human, never auto-committed. The heuristic classifier is capped at 0.74, so with the default it can rank but never approve.</div>
            </div>
            <div className="setting-row">
              <div><b>Block purely out-of-scope hunks</b><div className="hint">Off: route them to the review queue instead of discarding them pre-commit.</div></div>
              <Switch checked={!!v.block_out_of_scope} onChange={(x) => set("block_out_of_scope", x)} label="Block out of scope" />
            </div>
            <div className="setting-row">
              <div><b>OCR confidence gate</b><div className="hint">Numbers read below this confidence quarantine the document.</div></div>
              <input className="input tnum" style={{ width: 90 }} type="number" min={0.5} max={0.99} step={0.01} value={Number(v.ocr_threshold ?? 0.9)} onChange={(e) => set("ocr_threshold", Number(e.target.value))} />
            </div>
          </div>
        </Card>

        <Card>
          <CardHead icon={<Bot />} title="Claude (optional)" sub="SIG-CR runs fully offline; Claude adds LLM redlining, the ambiguous-case classifier and paraphrase leak checks" />
          <div className="card-body stack">
            <div className={`llm-status ${llm?.ready ? "ok" : ""}`}>
              <span className="sys-dot" data-state={llm?.ready ? "ok" : llm?.enabled ? "down" : "degraded"} />
              <div>
                <b>{llm?.ready ? `Connected · ${llm.model}` : llm?.enabled ? "Enabled but not ready" : "Disabled"}</b>
                <div className="hint">{llm?.credential ? "Credential found in the server environment." : "No ANTHROPIC_API_KEY found in the server environment. Set it, or run `ant auth login`, then enable."}{llm?.error ? ` ${llm.error}` : ""}</div>
              </div>
            </div>
            <div className="setting-row"><div><b>Use Claude</b><div className="hint">Generation, regeneration (Experiment 0) and classification calls are billed.</div></div><Switch checked={!!v.llm_enabled} onChange={(x) => set("llm_enabled", x)} label="Use Claude" /></div>
            <div className="setting-row"><div><b>LLM classifier for ambiguous changes</b><div className="hint">Only in-scope changes that rules cannot decide. Low-confidence answers are still flagged.</div></div><Switch checked={!!v.llm_classifier} onChange={(x) => set("llm_classifier", x)} label="LLM classifier" /></div>
            <div className="setting-row"><div><b>LLM paraphrase leak check</b><div className="hint">Runs after deterministic and phrase matching at release.</div></div><Switch checked={!!v.llm_leak_check} onChange={(x) => set("llm_leak_check", x)} label="LLM leak check" /></div>
          </div>
        </Card>

        <Card>
          <CardHead icon={<Gauge />} title="Simulation & context" sub="Parameters for the drift model and context engine" />
          <div className="card-body stack">
            <div className="setting-row">
              <div><b>Regeneration drift probability</b><div className="hint">Per protected value, used by the simulated whole-document regeneration when Claude is off.</div></div>
              <input className="input tnum" style={{ width: 90 }} type="number" min={0} max={0.5} step={0.01} value={Number(v.regen_drift_p ?? 0.04)} onChange={(e) => set("regen_drift_p", Number(e.target.value))} />
            </div>
            <div className="setting-row">
              <div><b>Default context budget (tokens)</b><div className="hint">Starting point for the Context tab.</div></div>
              <input className="input tnum" style={{ width: 90 }} type="number" min={100} max={20000} step={50} value={Number(v.context_budget ?? 900)} onChange={(e) => set("context_budget", Number(e.target.value))} />
            </div>
          </div>
        </Card>
      </div>

      <Card style={{ marginTop: 14 }} className="danger-zone">
        <CardHead icon={<Database />} title="Demo data" sub="Replays five negotiations through the real pipeline: blocked corruptions, an injected instruction, a reopened settled term, a leak stopped at release, a rollback and a quarantined scan." />
        <div className="card-body row">
          <span className="hint">Deletes every negotiation, document and audit event in this database.</span>
          <span className="spacer" />
          <button className="btn danger" disabled={busy} onClick={resetDemo}><RotateCcw /> Reset demo data</button>
        </div>
      </Card>
    </div>
  );
}
