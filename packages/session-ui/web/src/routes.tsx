import { lazy, Suspense, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate, type RouteObject } from "react-router-dom";
import { get, sessionPath, type Config, type SessionRow } from "./lib/api";
import { focusSession } from "./lib/focus";
import { Shell } from "./components/Shell";
import { SessionLayout } from "./components/SessionLayout";
import { PageError } from "./components/PageError";
import { HelpKey } from "./components/HelpKey";
import { Empty, PageSkeleton, Spinner } from "./components/ui";
import { SessionsPage } from "./pages/Sessions";
import { DesignTab, NowPage, OldPage } from "./pages/Now";
import { FilePage } from "./pages/File";
import { DocPage, OverviewPage } from "./pages/Doc";
import { JournalPage } from "./pages/Journal";
import { RequirementsPage } from "./pages/Requirements";
import { MarkerPanel, navExtras } from "./components/Writes";
import { CommentHint, Commenter } from "./components/Comments";
import { TurnPage } from "./pages/Turn";
import { CardsPage } from "./pages/Cards";

// Pages opened less often load on first visit (cognitune's lazy routes).
const HelpPage = lazy(() => import("./pages/Help").then((m) => ({ default: m.HelpPage })));
const AlignmentPage = lazy(() => import("./pages/Alignment").then((m) => ({ default: m.AlignmentPage })));
const SettingsPage = lazy(() => import("./pages/Settings").then((m) => ({ default: m.SettingsPage })));

const later = (el: ReactNode) => <Suspense fallback={<PageSkeleton />}>{el}</Suspense>;

/** "/" opens the session in focus (focusSession) once per tab, else the list; the logo then shows the list. */
function Home() {
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity });
  const rows = useQuery({ queryKey: ["sessions"], queryFn: () => get<SessionRow[]>("/api/sessions"), staleTime: 10_000 });
  if (rows.isError || cfg.isError) return <SessionsPage />; // the list shows its own error
  if (!cfg.data || !rows.data) return <div className="p-8"><Spinner /></div>;
  const go = focusSession(rows.data, cfg.data.session);
  if (go && !sessionStorage.getItem("session-ui.home")) {
    try {
      sessionStorage.setItem("session-ui.home", "1");
    } catch {
      /* ignore */
    }
    return <Navigate to={sessionPath(go)} replace />;
  }
  return <SessionsPage />;
}

/** Every route of the app; main.tsx puts them in a browser router, the tests in a memory router. */
export const routes: RouteObject[] = [
  {
    element: <Shell />,
    errorElement: <PageError />, // the shell itself broke
    children: [{
      element: <HelpKey />, // Ctrl+H: Help at this page's part
      errorElement: <PageError />, // a page broke: keep the shell around it
      children: [
        { path: "/", element: <Home /> },
        { path: "/help", element: later(<HelpPage />) },
        { path: "/settings", element: later(<SettingsPage />) },
        { path: "/alignment", element: later(<AlignmentPage />) },
        {
          path: "/s/:session",
          element: <SessionLayout extras={navExtras} />,
          children: [{
            errorElement: <PageError />, // keep the session header too
            children: [
              // Doc tabs (design/cards.md § View); the old page addresses go to their tab.
              { index: true, element: <NowPage /> },
              { path: "now", element: <NowPage /> },
              { path: "tasks", element: <OldPage to="now" /> },
              { path: "plan", element: <DocPage key="plan" file="Plan.md" done="PlanDone.md" /> },
              { path: "implementation", element: <DocPage key="impl" file="Implementation.md" done="ImplementationDone.md" /> },
              { path: "overview", element: <OverviewPage /> },
              { path: "design", element: <DesignTab /> },
              { path: "requirements", element: <RequirementsPage /> },
              { path: "alignment", element: later(<AlignmentPage />) },
              { path: "review", element: <OldPage to="now" /> }, // review lives in cognitune now
              { path: "journal", element: <JournalPage /> },
              { path: "turn", element: <TurnPage /> },
              { path: "cards", element: <CardsPage /> },
              { path: "file", element: <FilePage above={MarkerPanel} below={Commenter} tools={CommentHint} /> },
            ],
          }],
        },
        { path: "*", element: <Empty title="Page not found" /> },
      ],
    }],
  },
];
