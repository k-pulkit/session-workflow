// Copied from cognitune 0.7.3, web/src/lib/zoom.ts. Changed: the localStorage key (session-ui.zoom).
import { useCallback, useEffect, useState } from "react";
import { saveSetting } from "./settings";

/**
 * App zoom, like Ctrl+/- in VS Code: scales the whole app (text, spacing, code) at once. Applied as CSS zoom on
 * #root, so popovers portalled to <body> keep their screen positions. Kept per browser in localStorage.
 */
const KEY = "session-ui.zoom";
export const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];

function read(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return ZOOM_STEPS.includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

function apply(z: number) {
  const root = document.getElementById("root");
  if (root) root.style.zoom = z === 1 ? "" : String(z);
}

// Before React renders, so the first paint is at the saved zoom; main.tsx calls it again after the settings sync.
export const applySavedZoom = () => apply(read());
applySavedZoom();

export function useZoom() {
  const [zoom, setZoomState] = useState(read);
  const setZoom = useCallback((z: number) => {
    setZoomState(z);
    apply(z);
    saveSetting("ui.zoom", z);
    try {
      localStorage.setItem(KEY, String(z));
    } catch {
      /* ignore */
    }
  }, []);
  const step = useCallback((dir: 1 | -1) => {
    setZoomState((cur) => {
      const i = ZOOM_STEPS.indexOf(cur);
      const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? ZOOM_STEPS.indexOf(1) : i) + dir))];
      apply(next);
      if (next !== cur) saveSetting("ui.zoom", next);
      try {
        localStorage.setItem(KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  // Ctrl/Cmd + = (or +) zooms in, Ctrl/Cmd + - zooms out, Ctrl/Cmd + 0 resets. Inside VS Code the panel is an
  // iframe, so these keys reach the app first and VS Code's own window zoom is left alone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "=" || e.key === "+") step(1);
      else if (e.key === "-" || e.key === "_") step(-1);
      else if (e.key === "0") setZoom(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, setZoom]);

  return { zoom, setZoom, step };
}
