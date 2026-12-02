import { lazy } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { NewNegotiation } from "./components/NewNegotiation";
import { AppShell } from "./components/shell";
import { Empty, ToastProvider } from "./components/ui";
import { ThemeProvider } from "./lib/theme";
import Overview from "./pages/Overview";

const loaders = {
  Negotiations: () => import("./pages/Negotiations"),
  Workspace: () => import("./pages/Workspace"),
  Review: () => import("./pages/Review"),
  Intake: () => import("./pages/Intake"),
  Audit: () => import("./pages/Audit"),
  Evaluation: () => import("./pages/Evaluation"),
  Playbook: () => import("./pages/Playbook"),
  Settings: () => import("./pages/Settings"),
};
const Negotiations = lazy(loaders.Negotiations);
const Workspace = lazy(loaders.Workspace);
const Review = lazy(loaders.Review);
const Intake = lazy(loaders.Intake);
const Audit = lazy(loaders.Audit);
const Evaluation = lazy(loaders.Evaluation);
const Playbook = lazy(loaders.Playbook);
const Settings = lazy(loaders.Settings);

/** Fetch every page chunk once the first screen is idle, so navigation never waits on the network. */
function preloadPages() {
  const run = () => Object.values(loaders).forEach((load) => load().catch(() => {}));
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 600);
}
preloadPages();

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Routes>
              <Route element={<AppShell newDialog={(open, close) => open && <NewNegotiation onClose={close} />} />}>
                <Route index element={<Overview />} />
                <Route path="negotiations" element={<Negotiations />} />
                <Route path="negotiations/:code" element={<Workspace />} />
                <Route path="review" element={<Review />} />
                <Route path="intake" element={<Intake />} />
                <Route path="audit" element={<Audit />} />
                <Route path="evaluation" element={<Evaluation />} />
                <Route path="playbook" element={<Playbook />} />
                <Route path="settings" element={<Settings />} />
                <Route path="*" element={<div className="page"><Empty title="Page not found">That address does not match any view.</Empty></div>} />
              </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}
