import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileSignature, FileText, Handshake, Lock, Receipt, Server } from "lucide-react";
import { api } from "../lib/api";
import { Drawer, Switch, useToast } from "./ui";

const TYPES = [
  { key: "msa", label: "Master Services Agreement", icon: Handshake, hint: "Vendor paper, liability and fees" },
  { key: "saas", label: "SaaS Subscription", icon: Server, hint: "Availability, renewals, data" },
  { key: "dpa", label: "Data Processing Addendum", icon: Lock, hint: "Breach notice, sub-processors" },
  { key: "nda", label: "Mutual NDA", icon: FileSignature, hint: "Confidentiality survival" },
  { key: "sow", label: "Statement of Work", icon: Receipt, hint: "Milestones and fees" },
];

export function NewNegotiation({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [type, setType] = useState("msa");
  const [cp, setCp] = useState("");
  const [value, setValue] = useState("");
  const [tpl, setTpl] = useState(true);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const n = await api.createNegotiation({ contract_type: type, counterparty: cp.trim(), value_usd: Number(value) || 0, with_template: tpl });
      toast({ title: `${n.code} opened`, body: tpl ? "Counterparty paper loaded and baselined" : "Upload the counterparty's first draft to baseline it" });
      onClose();
      nav(`/negotiations/${n.code}`);
    } catch (e) {
      toast({ title: "Could not open negotiation", body: (e as Error).message, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      title="New negotiation"
      sub="Open a workspace. SIG baselines the first draft and protects its invariants from round one."
      onClose={onClose}
      foot={
        <>
          <span className="hint">Kestrel Retail Private Limited is the customer side</span>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || cp.trim().length < 2} onClick={submit}>
            {busy ? <span className="spinner" /> : <FileText />} Open workspace
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 18 }}>
        <div className="field">
          <label>Contract type</label>
          <div className="type-grid">
            {TYPES.map((t) => (
              <button key={t.key} className="type-card" aria-pressed={type === t.key} onClick={() => setType(t.key)}>
                <t.icon />
                <span className="type-card-title">{t.label}</span>
                <span className="hint">{t.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="cp">Counterparty legal name</label>
          <input id="cp" className="input" value={cp} onChange={(e) => setCp(e.target.value)} placeholder="e.g. Saltmarsh Software Inc." autoFocus />
        </div>
        <div className="field">
          <label htmlFor="val">Annual contract value (USD)</label>
          <input id="val" className="input tnum" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ""))} placeholder="Optional" />
        </div>
        <label className="check" data-on={tpl}>
          <Switch checked={tpl} onChange={setTpl} label="Load sample paper" />
          <div>
            <div style={{ fontWeight: 500 }}>Load sample counterparty paper</div>
            <div className="hint">A synthetic draft for this contract type is fingerprinted, reconciled and baselined, so you can run the agent straight away. Turn off to upload your own file.</div>
          </div>
        </label>
      </div>
    </Drawer>
  );
}
