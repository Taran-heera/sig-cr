import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";

/** Last successful result per call site + deps, so revisiting a page renders instantly while it revalidates. */
const asyncCache = new Map<string, unknown>();
export function clearAsyncCache() {
  asyncCache.clear();
}

export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList = [], cacheKey?: string | false) {
  const key = cacheKey === false ? null : cacheKey ?? `${fn.toString()}|${JSON.stringify(deps)}`;
  const cached = key !== null && asyncCache.has(key) ? (asyncCache.get(key) as T) : null;
  const [data, setDataState] = useState<T | null>(cached);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(cached === null);
  const seq = useRef(0);
  const keyRef = useRef(key);
  keyRef.current = key;

  const setData = useCallback((v: T | null | ((prev: T | null) => T | null)) => {
    setDataState((prev) => {
      const next = typeof v === "function" ? (v as (p: T | null) => T | null)(prev) : v;
      if (keyRef.current !== null && next !== null) asyncCache.set(keyRef.current, next);
      return next;
    });
  }, []);

  const run = useCallback(() => {
    const id = ++seq.current;
    const k = keyRef.current;
    // keep showing the previous (or cached) data while refreshing; only a cold load shows a skeleton
    if (k !== null && asyncCache.has(k)) setDataState(asyncCache.get(k) as T);
    else setLoading(true);
    return fn()
      .then((d) => {
        if (k !== null) asyncCache.set(k, d);
        if (id === seq.current) {
          setDataState(d);
          setError(null);
        }
        return d;
      })
      .catch((e) => {
        if (id === seq.current) setError(e);
      })
      .finally(() => id === seq.current && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    run();
  }, [run]);

  return { data, error, loading, reload: run, setData };
}

export function useCountUp(target: number, duration = 850) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    const start = performance.now();
    const f = from.current;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const e = 1 - Math.pow(1 - p, 4);
      setV(f + (target - f) * e);
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return v;
}

/** Pointer-follow spotlight for .spot elements (one delegated listener). */
export function installSpotlight() {
  const onMove = (e: PointerEvent) => {
    const el = (e.target as HTMLElement | null)?.closest?.(".spot") as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  };
  window.addEventListener("pointermove", onMove, { passive: true });
  return () => window.removeEventListener("pointermove", onMove);
}

export function useInterval(cb: () => void, ms: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function useHotkey(key: string, cb: (e: KeyboardEvent) => void, mod = false) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (mod && !(e.metaKey || e.ctrlKey)) return;
      if (!mod && (e.metaKey || e.ctrlKey || e.altKey)) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (!mod && (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT")) return;
      if (e.key.toLowerCase() === key.toLowerCase()) ref.current(e);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [key, mod]);
}

export function useClickOutside(ref: React.RefObject<HTMLElement>, cb: () => void, active = true) {
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cbRef.current();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && cbRef.current();
    setTimeout(() => document.addEventListener("mousedown", h), 0);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [ref, active]);
}

export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(v));
  }, [key, v]);
  return [v, setV] as const;
}
