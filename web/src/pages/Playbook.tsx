import { useState } from "react";
import { EyeOff, Lock, Plus, Save, ScrollText, Trash2 } from "lucide-react";
import { api, type Position, type Rule } from "../lib/api";
import { ago, TYPE_LABEL } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { Card, CardHead, Drawer, ErrorState, PageSkeleton, Sev, Switch, useToast } from "../components/ui";

const HANDLER: Record<string, string> = { duration_bound: "Period bound", percent_bound: "Percentage bound", replace_text: "Standard wording", required_clause: "Required clause" };

export default function Playbook() {
  const { data, error, reload, setData } = useAsync(() => api.playbook(), []);
  const [edit, setEdit] = useState<Rule | null>(null);
  const [addPos, setAddPos] = useState(false);
  const toast = useToast();
  if (error) return <div className="page"><ErrorState error={error} onRetry={reload} /></div>;
  if (!data) return <PageSkeleton />;

  const toggle = async (r: Rule, enabled: boolean) => {
    const u = await api.updateRule(r.id, { enabled });
    setData({ ...data, rules: data.rules.map((x) => (x.id === r.id ? u : x)) });
    toast({ title: `${r.id} ${enabled ? "enabled" : "disabled"}`, body: "Takes effect on the next agent pass" });
  };
  const delPos = async (p: Position) => {
    setData({ ...data, positions: await api.deletePosition(p.id) });
    toast({ title: `${p.id} removed` });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Playbook manager</div>
          <h1 className="page-title">Playbook</h1>
          <p className="page-sub">Approved positions the agent redlines towards. Each rule hit defines exactly which clause and which values it authorizes; that scope is derived here, independently of what the agent claims.</p>
        </div>
      </div>
      <div className="rule-grid">
        {data.rules.map((r) => (
          <Card key={r.id} className={`rule-card ${r.enabled ? "" : "off"}`}>
            <div className="rule-top">
              <span className="mono rule-id">{r.id}</span>
              <Sev s={r.severity} />
              <span className="spacer" />
              <Switch checked={r.enabled} onChange={(v) => toggle(r, v)} label={`Enable ${r.id}`} />
            </div>
            <div className="rule-title serif">{r.title}</div>
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="chip">{TYPE_LABEL[r.category] ?? r.category}</span>
              <span className="chip ghost">{HANDLER[r.handler] ?? r.handler}</span>
              {"min" in r.params && <span className="chip ghost mono">≥ {String(r.params.min)} {String(r.params.unit ?? "%").replace("%", "")}</span>}
              {"max" in r.params && <span className="chip ghost mono">≤ {String(r.params.max)} {String(r.params.unit ?? "%").replace("%", "")}</span>}
            </div>
            {r.comment && <p className="rule-comment">“{r.comment}”</p>}
            {r.internal && <p className="rule-internal"><EyeOff size={12} /> {r.internal}</p>}
            <div className="rule-foot">
              <span className="faint">Updated {ago(r.updated_at)}</span>
              <button className="btn xs" onClick={() => setEdit(r)}><ScrollText /> Edit</button>
            </div>
          </Card>
        ))}
      </div>

      <Card style={{ marginTop: 18 }}>
        <CardHead title={<><Lock size={14} style={{ verticalAlign: -2 }} /> Confidential positions</>} sub="Fallbacks and walk-away limits. Outgoing text is checked against these before release; they never appear in counterparty comments.">
          <button className="btn sm" onClick={() => setAddPos(true)}><Plus /> Add position</button>
        </CardHead>
        <div className="table-wrap" style={{ marginTop: 6 }}>
          <table className="table">
            <thead><tr><th>ID</th><th>Position</th><th>Value</th><th>Normalized</th><th>Linked phrases</th><th /></tr></thead>
            <tbody>
              {data.positions.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.id}</td>
                  <td style={{ fontWeight: 500 }}>{p.label}</td>
                  <td className="serif">{p.raw}</td>
                  <td className="mono faint" style={{ fontSize: 12 }}>{p.kind} · {p.norm}</td>
                  <td>{p.phrases.map((ph) => <span key={ph} className="chip ghost" style={{ marginRight: 4 }}>{ph}</span>)}</td>
                  <td className="num"><button className="btn ghost xs" onClick={() => delPos(p)} aria-label={`Remove ${p.id}`}><Trash2 /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {edit && <RuleDrawer r={edit} onClose={() => setEdit(null)} onSaved={(u) => { setData({ ...data, rules: data.rules.map((x) => (x.id === u.id ? u : x)) }); setEdit(null); }} />}
      {addPos && <PositionDrawer onClose={() => setAddPos(false)} onSaved={(ps) => { setData({ ...data, positions: ps }); setAddPos(false); }} />}
    </div>
  );
}

function RuleDrawer({ r, onClose, onSaved }: { r: Rule; onClose: () => void; onSaved: (r: Rule) => void }) {
  const toast = useToast();
  const p = r.params as Record<string, number | string>;
  const [min, setMin] = useState(p.min !== undefined ? String(p.min) : "");
  const [max, setMax] = useState(p.max !== undefined ? String(p.max) : "");
  const [pref, setPref] = useState(p.preferred !== undefined ? String(p.preferred) : "");
  const [text, setText] = useState(r.preferred_text);
  const [comment, setComment] = useState(r.comment);
  const [internal, setInternal] = useState(r.internal);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const params: Record<string, number> = {};
      if (min !== "") params.min = Number(min);
      if (max !== "") params.max = Number(max);
      if (pref !== "") params.preferred = Number(pref);
      const u = await api.updateRule(r.id, { params, preferred_text: text, comment, internal });
      toast({ title: `${r.id} saved`, body: "Change recorded in the audit log" });
      onSaved(u);
    } catch (e) {
      toast({ title: "Could not save", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  const bounded = r.handler.endsWith("_bound");
  return (
    <Drawer title={r.title} sub={`${r.id} · ${HANDLER[r.handler]}`} onClose={onClose}
      foot={<><span className="spacer" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}><Save /> Save rule</button></>}>
      <div className="stack" style={{ gap: 16 }}>
        {bounded && (
          <div className="grid g-3" style={{ gap: 10 }}>
            {"min" in p && <div className="field"><label>Minimum {String(p.unit ?? "")}</label><input className="input tnum" value={min} onChange={(e) => setMin(e.target.value)} /></div>}
            {"max" in p && <div className="field"><label>Maximum {String(p.unit ?? "")}</label><input className="input tnum" value={max} onChange={(e) => setMax(e.target.value)} /></div>}
            <div className="field"><label>Preferred</label><input className="input tnum" value={pref} onChange={(e) => setPref(e.target.value)} /></div>
          </div>
        )}
        {r.handler === "replace_text" && <div className="field"><label>Standard wording</label><textarea className="textarea serif" value={text} onChange={(e) => setText(e.target.value)} /></div>}
        <div className="field"><label>Comment to counterparty</label><textarea className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} /><span className="hint">Goes out with the markup after the leak check.</span></div>
        <div className="field"><label>Internal note (never sent)</label><textarea className="textarea" value={internal} onChange={(e) => setInternal(e.target.value)} /><span className="hint">Fallbacks belong here and in Confidential positions.</span></div>
      </div>
    </Drawer>
  );
}

function PositionDrawer({ onClose, onSaved }: { onClose: () => void; onSaved: (p: Position[]) => void }) {
  const toast = useToast();
  const [label, setLabel] = useState("");
  const [raw, setRaw] = useState("");
  const [phrases, setPhrases] = useState("");
  const save = async () => {
    try {
      onSaved(await api.addPosition({ label, raw, phrases: phrases.split(",").map((s) => s.trim()) }));
      toast({ title: "Confidential position added" });
    } catch (e) {
      toast({ title: "Could not add", body: (e as Error).message, kind: "error" });
    }
  };
  return (
    <Drawer title="Add confidential position" sub="The value is normalized with the same extractors SIG uses for invariants, so “USD 500k” and “USD 500,000” match." onClose={onClose}
      foot={<><span className="spacer" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={label.length < 2 || !raw} onClick={save}><Plus /> Add</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="field"><label>Label</label><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Minimum acceptable uptime" /></div>
        <div className="field"><label>Value</label><input className="input" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="e.g. 99.5%, nine (9) months, USD 500,000" /></div>
        <div className="field"><label>Linked phrases (comma separated)</label><input className="input" value={phrases} onChange={(e) => setPhrases(e.target.value)} placeholder="e.g. floor on uptime, lowest uptime" /></div>
      </div>
    </Drawer>
  );
}
