import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Ban,
  CheckCircle2,
  CircleDashed,
  Copy,
  Eye,
  FileWarning,
  Flag,
  Lock,
  Mail,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type { Change, MemState, Severity } from "../lib/api";
import { STATUS_LABEL, TRUST_LABEL } from "../lib/format";
import { useCountUp } from "../lib/hooks";

/* -------------------------------------------------------------- card */
export function Card({
  children, className = "", spot = true, lift = false, style, as: As = "section", ...rest
}: { children: ReactNode; className?: string; spot?: boolean; lift?: boolean; style?: CSSProperties; as?: "section" | "div" | "article" } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={`card ${spot ? "spot" : ""} ${lift ? "lift" : ""} ${className}`} style={style} {...rest}>
      {children}
    </As>
  );
}

export function CardHead({ title, sub, children, icon }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; icon?: ReactNode }) {
  return (
    <header className="card-head">
      {icon && <span className="card-icon">{icon}</span>}
      <div style={{ minWidth: 0 }}>
        <h3 className="card-title">{title}</h3>
        {sub && <div className="card-sub">{sub}</div>}
      </div>
      {children && <div className="row" style={{ marginLeft: "auto", gap: 8 }}>{children}</div>}
    </header>
  );
}

export function CountUp({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const v = useCountUp(value);
  return <>{v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</>;
}

export function Stat({ icon, label, value, suffix, decimals = 0, meta, color, onClick }: {
  icon: ReactNode; label: string; value: number; suffix?: string; decimals?: number; meta?: ReactNode; color?: string; onClick?: () => void;
}) {
  return (
    <Card className="stat" lift={!!onClick} onClick={onClick} style={{ ["--c" as string]: color }}>
      <span className="stat-accent" />
      <div className="stat-label">{icon}{label}</div>
      <div className="stat-value"><CountUp value={value} decimals={decimals} />{suffix && <small>{suffix}</small>}</div>
      {meta && <div className="stat-meta">{meta}</div>}
    </Card>
  );
}

/* -------------------------------------------------------------- badges */
const BADGE_ICON: Record<string, typeof Flag> = {
  commit: CheckCircle2, committed: CheckCircle2, approved: BadgeCheck, verified: ShieldCheck, authorized: CheckCircle2, accepted: ShieldCheck, sent: CheckCircle2,
  flag: Flag, pending: Flag, staged: CircleDashed, ambiguous: Flag, in_review: Flag,
  block: Ban, blocked: Ban, quarantined: FileWarning, unintended: ShieldAlert, rejected: X,
  overridden: AlertTriangle, rolled_back: Undo2, finalized: Lock, awaiting: Mail, checked: Eye, counterparty: ArrowRight,
};
export function Badge({ k, label, title }: { k: string; label?: string; title?: string }) {
  const Icon = BADGE_ICON[k] as (typeof Flag) | undefined;
  return (
    <span className={`badge ${Icon ? "" : "dotted"}`} data-k={k} title={title}>
      {Icon && <Icon />}
      {label ?? STATUS_LABEL[k] ?? k}
    </span>
  );
}

export function Sev({ s }: { s: Severity }) {
  return <span className="sev" data-s={s}><i />{s[0].toUpperCase() + s.slice(1)}</span>;
}

const M_ICON: Record<MemState, typeof Flag> = { RETAIN: ShieldCheck, VERIFY: Eye, DOWNGRADE: Undo2, QUARANTINE: ShieldAlert, FORGET: Trash2 };
export function MState({ s }: { s: MemState }) {
  const Icon = M_ICON[s];
  return <span className="mstate" data-s={s}><Icon />{s}</span>;
}

export function Trust({ t }: { t: string }) {
  const Icon = t === "unverified" ? AlertTriangle : t === "authenticated_channel" ? Lock : ShieldCheck;
  return <span className="trust" data-t={t}><Icon />{TRUST_LABEL[t] ?? t}</span>;
}

export function Hash({ value, n = 10 }: { value: string; n?: number }) {
  const toast = useToast();
  return (
    <button
      className="hash"
      title={`${value}\nClick to copy`}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value);
        toast({ title: "Hash copied", body: value.slice(0, 32) + "…" });
      }}
    >
      <Copy />
      {value.slice(0, n)}
    </button>
  );
}

export function Tip({ children, tip }: { children: ReactNode; tip: ReactNode }) {
  return (
    <span className="tip" tabIndex={0}>
      {children}
      <span className="tip-box" role="tooltip">{tip}</span>
    </span>
  );
}

export function Meter({ value, color, style }: { value: number; color?: string; style?: CSSProperties }) {
  return (
    <div className="meter" style={style}>
      <span style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, ["--c" as string]: color }} />
    </div>
  );
}

export function ValueChange({ c }: { c: Pick<Change, "before" | "after"> }) {
  return (
    <span className="vchange">
      {c.before ? <span className="from">{c.before.raw}</span> : <span className="faint">none</span>}
      <ArrowRight />
      {c.after ? <span className="to">{c.after.raw}</span> : <span className="faint">removed</span>}
    </span>
  );
}

export function DiffText({ segments }: { segments: { op: string; text: string }[] }) {
  return (
    <>
      {segments.map((s, i) =>
        s.op === "insert" ? <ins key={i} className="d">{s.text}</ins> : s.op === "delete" ? <del key={i} className="d">{s.text}</del> : <span key={i}>{s.text}</span>
      )}
    </>
  );
}

/** Client-side word diff (mirrors the backend's word_diff) for live previews. */
type DiffPart = { op: string; text: string };
const diffMemo = new Map<string, DiffPart[]>();

/** Word-level diff. Redlines usually touch a few words, so the shared head and tail are peeled off
 * before the LCS table is built on what remains; results are memoized because the same pair is
 * rendered by several views. */
export function wordDiff(a: string, b: string): DiffPart[] {
  const memoKey = `${a}\u0000${b}`;
  const hit = diffMemo.get(memoKey);
  if (hit) return hit;
  const wa = a.match(/\S+|\s+/g) ?? [];
  const wb = b.match(/\S+|\s+/g) ?? [];
  const out: DiffPart[] = [];
  const push = (op: string, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ op, text });
  };
  let head = 0;
  while (head < wa.length && head < wb.length && wa[head] === wb[head]) head++;
  let tail = 0;
  while (tail < wa.length - head && tail < wb.length - head && wa[wa.length - 1 - tail] === wb[wb.length - 1 - tail]) tail++;
  push("equal", wa.slice(0, head).join(""));
  const xa = wa.slice(head, wa.length - tail);
  const xb = wb.slice(head, wb.length - tail);
  const n = xa.length, m = xb.length, w = m + 1;
  const dp = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i * w + j] = xa[i] === xb[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (xa[i] === xb[j]) { push("equal", xa[i]); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) push("delete", xa[i++]);
    else push("insert", xb[j++]);
  }
  while (i < n) push("delete", xa[i++]);
  while (j < m) push("insert", xb[j++]);
  push("equal", wa.slice(wa.length - tail).join(""));
  if (diffMemo.size > 2000) diffMemo.clear();
  diffMemo.set(memoKey, out);
  return out;
}

/* -------------------------------------------------------------- segmented & tabs */
export function Segmented<T extends string>({ options, value, onChange }: {
  options: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>(`button[data-v="${CSS.escape(value)}"]`);
    if (el) setThumb({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value, options.length, options.map((o) => o.count).join()]);
  return (
    <div className="seg" ref={ref} role="group">
      {thumb && <span className="seg-thumb" style={{ transform: `translateX(${thumb.x - 3}px)`, width: thumb.w, left: 3 }} />}
      {options.map((o) => (
        <button key={o.value} data-v={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="count tnum">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: {
  tabs: { value: T; label: string; icon?: ReactNode; count?: number; tone?: "warn" | "bad" }[]; value: T; onChange: (v: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>(`button[data-v="${CSS.escape(value)}"]`);
    if (el) setInk({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value, tabs.map((t) => t.count).join()]);
  return (
    <div className="tabs" ref={ref} role="tablist">
      {tabs.map((t) => (
        <button key={t.value} data-v={t.value} role="tab" aria-selected={t.value === value} onClick={() => onChange(t.value)}>
          {t.icon}
          {t.label}
          {t.count ? <span className={`tab-count ${t.tone ?? ""}`}>{t.count}</span> : null}
        </button>
      ))}
      {ink && <span className="tab-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} />}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Skeleton({ h = 14, w = "100%", style }: { h?: number; w?: number | string; style?: CSSProperties }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} />;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <div style={{ color: "var(--text-2)", fontWeight: 500 }}>{title}</div>
      {children && <div style={{ fontSize: 12.5, maxWidth: 420 }}>{children}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <Card spot={false} style={{ padding: 8 }}>
      <Empty icon={<AlertTriangle style={{ color: "var(--bad-ink)" }} />} title="Could not load this view">
        {error.message}
        {onRetry && (
          <div style={{ marginTop: 12 }}>
            <button className="btn sm" onClick={onRetry}><RotateCcw /> Retry</button>
          </div>
        )}
      </Empty>
    </Card>
  );
}

export function PageSkeleton() {
  return (
    <div className="page">
      <Skeleton h={30} w={280} />
      <Skeleton h={14} w={460} style={{ marginTop: 10 }} />
      <div className="grid g-kpi" style={{ marginTop: 26 }}>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} h={112} style={{ borderRadius: 13 }} />)}
      </div>
      <Skeleton h={320} style={{ marginTop: 14, borderRadius: 13 }} />
    </div>
  );
}

/* -------------------------------------------------------------- drawer */
export function Drawer({ title, sub, onClose, children, foot, wide = false }: {
  title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className={`drawer ${wide ? "wide" : ""}`} role="dialog" aria-modal="true">
        <header className="drawer-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="drawer-title">{title}</div>
            {sub && <div className="muted" style={{ marginTop: 3, fontSize: 12.5 }}>{sub}</div>}
          </div>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        <div className="drawer-body">{children}</div>
        {foot && <footer className="drawer-foot">{foot}</footer>}
      </aside>
    </>
  );
}

/* -------------------------------------------------------------- toasts */
type Toast = { id: number; title: string; body?: string; kind?: "ok" | "error" | "warn" };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4600);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="toast" data-kind={t.kind ?? "ok"}>
            {t.kind === "error" ? <AlertTriangle /> : t.kind === "warn" ? <Flag /> : <CheckCircle2 />}
            <div style={{ minWidth: 0 }}>
              <div className="toast-title">{t.title}</div>
              {t.body && <div className="toast-body">{t.body}</div>}
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
