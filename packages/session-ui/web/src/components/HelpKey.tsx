import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { helpFor } from "@/lib/help";

/** Ctrl+H on any page opens Help at the part for that page (cognitune's shortcut); renders the page below. */
export function HelpKey() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl only: Cmd+H hides the browser on macOS. Text fields keep Ctrl+H (delete back on macOS).
      if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "h") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      const id = helpFor(pathname);
      nav(id ? `/help?s=${id}` : "/help");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav, pathname]);
  return <Outlet />;
}
