import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/inter";
import "./tokens.css";
import "./index.css";
import { syncUiSettings } from "./lib/settings";
import { applySavedZoom } from "./lib/zoom";
import { applySavedReading } from "./lib/reading";
// Theme, zoom and reading size come from ~/.session-workflow/settings.json; the modules below read the cache it fills.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { filePath, sessionPath } from "./lib/api";
import { Toaster } from "./components/Toast";
import { routes } from "./routes";

// Links from the Python dashboard (and session-flow) look like /#s=<session>&p=<path> or /#help.
// Rewrite them to this app's routes before the router reads the URL.
(() => {
  const h = location.hash.slice(1);
  if (!h) return;
  if (h === "help") return history.replaceState(null, "", "/help");
  const q = new URLSearchParams(h);
  const s = q.get("s");
  if (!s) return;
  const p = q.get("p");
  history.replaceState(null, "", p ? filePath(s, p) : sessionPath(s));
})();

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

const router = createBrowserRouter(routes);

// Pages import zoom and reading statically, so they already ran with the old cache: apply again after the sync.
void syncUiSettings()
  .then(() => {
    applySavedZoom();
    applySavedReading();
  })
  .then(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
));
