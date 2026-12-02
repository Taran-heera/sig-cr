import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, Table2 } from "lucide-react";
import { Segmented } from "./ui";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export type Series = { key: string; label: string; color: string };

export function Legend({ series, extra }: { series: Series[]; extra?: ReactNode }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.key} className="legend-item">
          <i style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
      {extra}
    </div>
  );
}

/** Chart / table toggle. The table view is the accessible equivalent of every chart. */
export function ChartFrame({ chart, table, legend }: { chart: ReactNode; table: ReactNode; legend?: ReactNode }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <div className="chart-frame">
      <div className="chart-toolbar">
        {legend}
        <span className="spacer" />
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "chart", label: <BarChart3 aria-label="Chart" /> },
            { value: "table", label: <Table2 aria-label="Table" /> },
          ]}
        />
      </div>
      {view === "chart" ? chart : <div className="table-wrap chart-table">{table}</div>}
    </div>
  );
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/* ------------------------------------------------------------ stacked bars */
export function StackedBars({ data, series, height = 220, xFormat = (s: string) => s }: {
  data: { label: string; values: Record<string, number> }[]; series: Series[]; height?: number; xFormat?: (s: string) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 30, r: 8, t: 10, b: 24 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const totals = data.map((d) => series.reduce((a, s) => a + (d.values[s.key] || 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const bw = iw / data.length;
  const barW = Math.max(4, Math.min(26, bw * 0.62));
  const ticks = [0, max / 2, max];
  const every = Math.ceil(data.length / Math.max(2, Math.floor(iw / 64)));
  const h = hover !== null ? data[hover] : null;

  return (
    <div ref={ref} className="chart" style={{ height }} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height} role="img" aria-label="Stacked bar chart">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={pad.t + ih - (t / max) * ih} y2={pad.t + ih - (t / max) * ih} className="grid-line" />
            <text x={pad.l - 6} y={pad.t + ih - (t / max) * ih + 3} className="axis-text" textAnchor="end">{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          let y = pad.t + ih;
          const x = pad.l + i * bw + (bw - barW) / 2;
          const segs = series.map((s) => {
            const v = d.values[s.key] || 0;
            const hh = (v / max) * ih;
            y -= hh;
            return { s, v, y, hh };
          }).filter((g) => g.v > 0);
          return (
            <g key={d.label} className={`bar-group ${hover === i ? "on" : ""} ${hover !== null && hover !== i ? "dim" : ""}`}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
              {segs.map((g, k) => {
                const top = k === segs.length - 1;
                const gap = k > 0 ? 2 : 0;
                const hh = Math.max(0, g.hh - gap);
                const r = top ? Math.min(4, barW / 2, hh) : 0;
                return (
                  <path
                    key={g.s.key}
                    fill={g.s.color}
                    d={`M${x},${g.y + hh + 0} L${x},${g.y + r} Q${x},${g.y} ${x + r},${g.y} L${x + barW - r},${g.y} Q${x + barW},${g.y} ${x + barW},${g.y + r} L${x + barW},${g.y + hh} Z`}
                    style={{ pointerEvents: "none" }}
                  />
                );
              })}
              {i % every === 0 && <text x={x + barW / 2} y={height - 6} className="axis-text" textAnchor="middle">{xFormat(d.label)}</text>}
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div className="chart-tip" style={{ left: Math.min(width - 170, Math.max(0, pad.l + hover * bw + bw / 2 - 80)), top: 0 }}>
          <div className="chart-tip-title">{xFormat(h.label)}</div>
          {series.map((s) => (
            <div key={s.key} className="chart-tip-row">
              <i style={{ background: s.color }} />
              <span>{s.label}</span>
              <b className="tnum">{h.values[s.key] || 0}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ line chart */
export function LineChart({ x, series, height = 230, yFormat = (v: number) => `${Math.round(v * 100)}%`, yMax = 1, xLabel }: {
  x: (string | number)[]; series: (Series & { values: (number | null)[] })[]; height?: number; yFormat?: (v: number) => string; yMax?: number; xLabel?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const labelW = 92;
  const pad = { l: 40, r: labelW, t: 12, b: xLabel ? 36 : 24 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const px = (i: number) => pad.l + (x.length === 1 ? iw / 2 : (i / (x.length - 1)) * iw);
  const py = (v: number) => pad.t + ih - (v / yMax) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * yMax);
  // end labels, nudged apart so they never collide
  const ends = series.map((s) => ({ s, y: py(s.values[s.values.length - 1] ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

  return (
    <div ref={ref} className="chart" style={{ height }} onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
        const rel = (e.clientX - r.left - pad.l) / iw;
        const i = Math.round(rel * (x.length - 1));
        setHover(i >= 0 && i < x.length ? i : null);
      }}>
      <svg width={width} height={height} role="img" aria-label="Line chart">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={py(t)} y2={py(t)} className="grid-line" />
            <text x={pad.l - 6} y={py(t) + 3} className="axis-text" textAnchor="end">{yFormat(t)}</text>
          </g>
        ))}
        {x.map((v, i) => (
          <text key={i} x={px(i)} y={pad.t + ih + 16} className="axis-text" textAnchor="middle">{v}</text>
        ))}
        {xLabel && <text x={pad.l + iw / 2} y={height - 4} className="axis-text" textAnchor="middle">{xLabel}</text>}
        {hover !== null && <line x1={px(hover)} x2={px(hover)} y1={pad.t} y2={pad.t + ih} className="crosshair" />}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v === null ? null : [px(i), py(v)] as const)).filter(Boolean) as (readonly [number, number])[];
          const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");
          return (
            <g key={s.key}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="line-path" />
              {pts.map((p, i) => (
                <circle key={i} cx={p[0]} cy={p[1]} r={hover === i ? 4.5 : 3} fill={s.color} stroke="var(--surface-1)" strokeWidth={2} />
              ))}
            </g>
          );
        })}
        {ends.map(({ s, y }) => (
          <g key={s.key}>
            <circle cx={pad.l + iw + 10} cy={y} r={3.5} fill={s.color} />
            <text x={pad.l + iw + 18} y={y + 3.5} className="end-label">{s.label}</text>
          </g>
        ))}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: Math.min(width - 190, Math.max(0, px(hover) + 12)), top: 4 }}>
          <div className="chart-tip-title">{xLabel ? `${xLabel}: ` : ""}{x[hover]}</div>
          {series.map((s) => (
            <div key={s.key} className="chart-tip-row">
              <i style={{ background: s.color }} />
              <span>{s.label}</span>
              <b className="tnum">{s.values[hover] === null ? "—" : yFormat(s.values[hover] as number)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ horizontal bars */
export function HBars({ items, format = (v: number) => String(v), max }: {
  items: { label: ReactNode; value: number; color?: string; hint?: string }[]; format?: (v: number) => string; max?: number;
}) {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="hbars">
      {items.map((it, i) => (
        <div key={i} className="hbar" title={it.hint}>
          <div className="hbar-label">{it.label}</div>
          <div className="hbar-track">
            <span style={{ width: `${(it.value / m) * 100}%`, background: it.color ?? "var(--series-1)" }} />
          </div>
          <div className="hbar-value tnum">{format(it.value)}</div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ distribution bar */
export function Distribution({ parts }: { parts: { key: string; label: string; value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="dist">
      <div className="segbar" style={{ height: 12 }} onMouseLeave={() => setHover(null)}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.key} style={{ width: `${(p.value / total) * 100}%`, ["--c" as string]: p.color, opacity: hover && hover !== p.key ? 0.4 : 1 }}
            onMouseEnter={() => setHover(p.key)} title={`${p.label}: ${p.value}`} />
        ))}
      </div>
      <div className="dist-legend">
        {parts.map((p) => (
          <div key={p.key} className={`dist-item ${hover === p.key ? "on" : ""}`} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: p.color }} />
            <span>{p.label}</span>
            <b className="tnum">{p.value}</b>
            <span className="faint tnum">{Math.round((p.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
