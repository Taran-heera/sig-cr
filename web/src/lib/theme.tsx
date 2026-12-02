import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

export type ThemeId = "ink" | "harbor" | "contrast" | "vellum" | "linen";
export type Density = "comfortable" | "compact";

export const THEMES: { id: ThemeId; label: string; mode: "dark" | "light"; bg: string; surface: string; accent: string; ink: string; note: string }[] = [
  { id: "ink", label: "Ink", mode: "dark", bg: "#0b0c0f", surface: "#161920", accent: "#d6b26e", ink: "#eceae5", note: "Graphite with brass" },
  { id: "harbor", label: "Harbor", mode: "dark", bg: "#08111c", surface: "#112031", accent: "#38d6c4", ink: "#e7eef6", note: "Deep navy with teal" },
  { id: "contrast", label: "Contrast", mode: "dark", bg: "#000000", surface: "#121212", accent: "#ffd400", ink: "#ffffff", note: "High contrast" },
  { id: "vellum", label: "Vellum", mode: "light", bg: "#f4f1ea", surface: "#fffdf8", accent: "#84212e", ink: "#1e1a15", note: "Warm paper with oxblood" },
  { id: "linen", label: "Linen", mode: "light", bg: "#f3f4f7", surface: "#ffffff", accent: "#4338ca", ink: "#141821", note: "Cool light with indigo" },
];

type Ctx = {
  theme: ThemeId;
  mode: "dark" | "light";
  density: Density;
  setTheme: (t: ThemeId, e?: { clientX: number; clientY: number }) => void;
  setDensity: (d: Density) => void;
};
const ThemeCtx = createContext<Ctx>({ theme: "ink", mode: "dark", density: "comfortable", setTheme: () => {}, setDensity: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const root = document.documentElement;
  const [theme, setT] = useState<ThemeId>(() => (root.getAttribute("data-theme") as ThemeId) || "ink");
  const [density, setD] = useState<Density>(() => (root.getAttribute("data-density") as Density) || "comfortable");
  const mode = THEMES.find((t) => t.id === theme)?.mode ?? "dark";

  const apply = useCallback((t: ThemeId) => {
    const m = THEMES.find((x) => x.id === t)!.mode;
    root.setAttribute("data-theme", t);
    root.setAttribute("data-mode", m);
    localStorage.setItem("sig-theme", t);
    setT(t);
  }, [root]);

  const setTheme = useCallback(
    (t: ThemeId, e?: { clientX: number; clientY: number }) => {
      if (t === theme) return;
      const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!doc.startViewTransition || reduce || !e) return apply(t);
      const { clientX: x, clientY: y } = e;
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      const vt = doc.startViewTransition(() => flushSync(() => apply(t)));
      vt.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" }
        );
      });
    },
    [theme, apply]
  );

  const setDensity = useCallback((d: Density) => {
    root.setAttribute("data-density", d);
    localStorage.setItem("sig-density", d);
    setD(d);
  }, [root]);

  return <ThemeCtx.Provider value={{ theme, mode, density, setTheme, setDensity }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
