import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpenCheck,
  ChevronRight,
  CornerDownLeft,
  FileStack,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  Link2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rows3,
  Rows4,
  Scale,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { api, type NegSummary } from "../lib/api";
import { useAsync, useClickOutside, useHotkey, useInterval } from "../lib/hooks";
import { THEMES, useTheme, type ThemeId } from "../lib/theme";
import { Badge, PageSkeleton, Segmented } from "./ui";

export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }}>
      <svg width={size - 10} height={size - 10} viewBox="0 0 24 24" fill="none">
        <path d="M12 2.5 19.5 5.4v5.5c0 4.6-3.1 8.1-7.5 9.6-4.4-1.5-7.5-5-7.5-9.6V5.4L12 2.5Z" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" />
        <path className="check" d="m8.6 11.6 2.5 2.5 4.6-5" stroke="var(--accent)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

const NAV = [
  {
    group: "Workspace",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, kbd: "G O" },
      { to: "/negotiations", label: "Negotiations", icon: Scale, kbd: "G N" },
      { to: "/review", label: "Review queue", icon: Inbox, kbd: "G R", badge: "pending" as const },
      { to: "/intake", label: "Intake ledger", icon: FileStack, kbd: "G I", badge: "quarantine" as const },
    ],
  },
  {
    group: "Integrity",
    items: [
      { to: "/audit", label: "Audit log", icon: Link2, kbd: "G A" },
      { to: "/evaluation", label: "Evaluation", icon: FlaskConical, kbd: "G E" },
    ],
  },
  {
    group: "Configuration",
    items: [
      { to: "/playbook", label: "Playbook", icon: BookOpenCheck, kbd: "G P" },
      { to: "/settings", label: "Settings", icon: SlidersHorizontal, kbd: "G S" },
    ],
  },
];

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const loc = useLocation();
  const ref = useRef<HTMLElement>(null);
  const [ind, setInd] = useState<{ y: number; h: number } | null>(null);
  const health = useAsync(() => api.health(), []);
  const ov = useAsync(() => api.overview(), [loc.pathname], "shell:overview");
  useInterval(() => health.reload(), 30000);

  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".nav-item.active");
    if (el && ref.current) {
      const r = ref.current.getBoundingClientRect();
      const e = el.getBoundingClientRect();
      setInd({ y: e.top - r.top, h: e.height });
    } else setInd(null);
  }, [loc.pathname, collapsed]);

  const h = health.data;
  const state = health.error ? "down" : h?.status === "ok" ? "ok" : "degraded";
  const k = ov.data?.kpis;
  const badge = (b?: "pending" | "quarantine") => {
    if (!b || !k) return null;
    const n = b === "pending" ? Number(k.pending) : Number(k.quarantined_documents);
    return n > 0 ? <span className={`nav-badge ${b === "quarantine" ? "bad" : ""}`}>{n}</span> : null;
  };

  return (
    <aside className="sidebar" ref={ref}>
      <NavLink to="/" className="brand">
        <LogoMark />
        <div className="brand-text" style={{ transition: "opacity var(--t-med)" }}>
          <div className="brand-name">SIG<em>·</em>CR</div>
          <div className="brand-sub">Kestrel Legal · Contract integrity</div>
        </div>
      </NavLink>
      {ind && <span className="nav-indicator" style={{ transform: `translateY(${ind.y}px)`, height: ind.h }} />}
      {NAV.map((g) => (
        <nav key={g.group} className="nav-group" aria-label={g.group}>
          <div className="nav-label eyebrow">{g.group}</div>
          {g.items.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.to === "/"} className="nav-item" title={collapsed ? it.label : undefined}>
              <it.icon />
              <span className="nav-text">{it.label}</span>
              <span className="nav-meta">{badge("badge" in it ? it.badge : undefined) ?? <span className="nav-kbd">{it.kbd}</span>}</span>
            </NavLink>
          ))}
        </nav>
      ))}
      <div className="sidebar-foot">
        <NavLink to="/audit" className="sys-card" title={health.error ? "API unreachable" : `API ${h?.version ?? ""}`}>
          <span className="sys-dot" data-state={state} />
          <div className="sys-text">
            <span style={{ fontWeight: 500 }}>{state === "ok" ? "Audit chain intact" : state === "down" ? "API unreachable" : "Chain verification failed"}</span>
            <span className="faint">{h ? `${h.events} events · ${h.database}` : "Checking"}</span>
          </div>
        </NavLink>
        <div className="user-row">
          <span className="avatar">AM</span>
          <div className="sys-text">
            <span style={{ fontWeight: 500 }}>A. Menon</span>
            <span className="faint">Legal Counsel · Reviewer</span>
          </div>
          <button className="btn ghost sm icon" style={{ marginLeft: "auto" }} onClick={onToggle} aria-label="Toggle sidebar">
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>
      </div>
    </aside>
  );
}

const TITLES: Record<string, string> = {
  "": "Overview", negotiations: "Negotiations", review: "Review queue", intake: "Intake ledger", audit: "Audit log",
  evaluation: "Evaluation", playbook: "Playbook", settings: "Settings",
};

function ThemeMenu() {
  const { theme, density, setTheme, setDensity } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className="btn ghost icon" onClick={() => setOpen((o) => !o)} aria-label="Appearance" title="Appearance" aria-expanded={open}>
        <Palette />
      </button>
      {open && (
        <div className="menu" style={{ right: 0, top: 42, width: 360 }}>
          <div className="eyebrow" style={{ padding: "6px 8px 2px" }}>Theme</div>
          <ThemeSwatches value={theme} onPick={(t, e) => setTheme(t, e)} />
          <div className="divider" style={{ margin: "6px 4px" }} />
          <div className="row" style={{ padding: "4px 8px 6px" }}>
            <span className="eyebrow">Density</span>
            <span className="spacer" />
            <Segmented value={density} onChange={setDensity} options={[
              { value: "comfortable", label: <><Rows3 /> Comfortable</> },
              { value: "compact", label: <><Rows4 /> Compact</> },
            ]} />
          </div>
        </div>
      )}
    </div>
  );
}

export function ThemeSwatches({ value, onPick }: { value: ThemeId; onPick: (t: ThemeId, e: { clientX: number; clientY: number }) => void }) {
  return (
    <div className="theme-grid">
      {THEMES.map((t) => (
        <button key={t.id} className="theme-swatch" aria-pressed={value === t.id} onClick={(e) => onPick(t.id, e)} title={t.note}>
          <span className="sw" style={{ background: t.bg }}>
            <i style={{ left: 6, top: 6, right: 6, height: 9, borderRadius: 3, background: t.surface }} />
            <i style={{ left: 6, top: 19, width: 22, height: 4, borderRadius: 2, background: t.ink, opacity: 0.8 }} />
            <i style={{ left: 6, top: 26, width: 14, height: 4, borderRadius: 2, background: t.ink, opacity: 0.4 }} />
            <i style={{ right: 6, bottom: 6, width: 12, height: 12, borderRadius: 6, background: t.accent }} />
          </span>
          {t.label}
        </button>
      ))}
    </div>
  );
}

function Topbar({ onSearch, onNew }: { onSearch: () => void; onNew: () => void }) {
  const loc = useLocation();
  const parts = loc.pathname.split("/").filter(Boolean);
  return (
    <header className="topbar">
      <div className="crumbs">
        <span>Kestrel Legal</span>
        <ChevronRight />
        {parts.length > 1 ? (
          <>
            <NavLink to={`/${parts[0]}`}>{TITLES[parts[0]]}</NavLink>
            <ChevronRight />
            <b className="mono">{decodeURIComponent(parts[1])}</b>
          </>
        ) : (
          <b>{TITLES[parts[0] ?? ""] ?? ""}</b>
        )}
      </div>
      <button className="search-trigger" onClick={onSearch}>
        <Search />
        <span>Search negotiations, pages, themes</span>
        <kbd className="kbd">Ctrl K</kbd>
      </button>
      <ThemeMenu />
      <button className="btn primary" onClick={onNew}>
        <Plus />
        New negotiation
      </button>
    </header>
  );
}

/* ------------------------------------------------------------- command palette */
function CommandPalette({ onClose, onNew }: { onClose: () => void; onNew: () => void }) {
  const nav = useNavigate();
  const { setTheme } = useTheme();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [negs, setNegs] = useState<NegSummary[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    api.negotiations().then(setNegs).catch(() => {});
  }, []);
  const ql = q.toLowerCase();
  const items: { key: string; icon: ReactNode; label: ReactNode; hint?: ReactNode; go: () => void; group: string }[] = useMemo(
    () => [
      ...NAV.flatMap((g) => g.items).filter((p) => p.label.toLowerCase().includes(ql)).map((p) => ({
        key: p.to, group: "Pages", icon: <p.icon />, label: p.label, hint: <span className="kbd">{p.kbd}</span>, go: () => nav(p.to),
      })),
      ...negs.filter((n) => !q || `${n.code} ${n.title} ${n.counterparty}`.toLowerCase().includes(ql)).slice(0, 7).map((n) => ({
        key: n.code, group: "Negotiations", icon: <Scale />,
        label: <span>{n.title} <span className="faint">· {n.counterparty}</span></span>,
        hint: <span className="row" style={{ gap: 8 }}><Badge k={n.status} /><span className="mono faint">{n.code}</span></span>,
        go: () => nav(`/negotiations/${n.code}`),
      })),
      ...("new negotiation".includes(ql) ? [{ key: "new", group: "Actions", icon: <Plus />, label: "Open a new negotiation", go: onNew }] : []),
      ...THEMES.filter((t) => !q || `theme ${t.label} ${t.note}`.toLowerCase().includes(ql)).map((t) => ({
        key: `theme-${t.id}`, group: "Appearance", icon: <span className="dot" style={{ width: 12, height: 12, borderRadius: 6, background: t.accent, boxShadow: `0 0 0 2px ${t.bg}` }} />,
        label: `Theme: ${t.label}`, hint: <span className="faint">{t.note}</span>, go: () => setTheme(t.id),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, negs]
  );
  useEffect(() => {
    setActive(0);
  }, [q]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && items[active]) { items[active].go(); onClose(); }
    else if (e.key === "Escape") onClose();
  };
  let lastGroup = "";
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="palette" role="dialog" aria-label="Command palette" onKeyDown={onKey}>
        <div className="palette-input">
          <Search />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a negotiation, page or theme" />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list">
          {items.length === 0 && <div className="empty">No matches for “{q}”</div>}
          {items.map((it, idx) => {
            const head = it.group !== lastGroup ? ((lastGroup = it.group), <div className="palette-group eyebrow">{it.group}</div>) : null;
            return (
              <div key={it.key}>
                {head}
                <button className="palette-item" data-active={idx === active} onMouseEnter={() => setActive(idx)} onClick={() => { it.go(); onClose(); }}>
                  {it.icon}
                  <span style={{ flex: 1, minWidth: 0 }} className="ellipsis">{it.label}</span>
                  {it.hint}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span className="row" style={{ gap: 6 }}><span className="kbd">↑</span><span className="kbd">↓</span> navigate</span>
          <span className="row" style={{ gap: 6 }}><span className="kbd"><CornerDownLeft size={11} /></span> open</span>
        </div>
      </div>
    </>
  );
}

export function AppShell({ newDialog }: { newDialog: (open: boolean, close: () => void) => ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sig-sidebar") === "1");
  const [palette, setPalette] = useState(false);
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  const contentRef = useRef<HTMLDivElement>(null);
  const gAt = useRef(0);

  useHotkey("k", (e) => { e.preventDefault(); setPalette((p) => !p); }, true);
  useHotkey("g", () => (gAt.current = Date.now()));
  const go = (p: string) => () => Date.now() - gAt.current < 900 && nav(p);
  useHotkey("o", go("/"));
  useHotkey("n", go("/negotiations"));
  useHotkey("r", go("/review"));
  useHotkey("i", go("/intake"));
  useHotkey("a", go("/audit"));
  useHotkey("e", go("/evaluation"));
  useHotkey("p", go("/playbook"));
  useHotkey("s", go("/settings"));

  // braces matter: scrollTo() returns a Promise in current Chromium, and an effect must not return anything but a cleanup
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [loc.pathname]);

  return (
    <div className="shell" data-collapsed={collapsed}>
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => { localStorage.setItem("sig-sidebar", c ? "0" : "1"); return !c; })} />
      <div className="main">
        <Topbar onSearch={() => setPalette(true)} onNew={() => setCreating(true)} />
        <div className="content" ref={contentRef}>
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
      {palette && <CommandPalette onClose={() => setPalette(false)} onNew={() => setCreating(true)} />}
      {newDialog(creating, () => setCreating(false))}
    </div>
  );
}
