// Copied from cognitune 0.7.3, web/src/lib/zoom.ts. Changed: the localStorage key (session-ui.zoom) and the steps.
import { useCallback, useEffect, useState } from "react";
import { saveSetting } from "./settings";

/**
 * App zoom, like Ctrl+/- in VS Code: scales the whole app (text, spacing, code) at once. Applied as CSS zoom on
 * #root, so popovers portalled to <body> keep their screen positions. Kept per browser in localStorage.
 */
const KEY = "session-ui.zoom";
const MIN = 50, MAX = 200; // percent; the settings file takes the same range

/** The next zoom level: 1% steps from 90% to 110%, where a small change shows, and 5% steps outside. */
export function nextZoom(zoom: number, dir: 1 | -1): number {
  const p = Math.round(zoom * 100);
  const next = dir === 1
    ? (p >= 90 && p < 110 ? p + 1 : Math.floor(p / 5) * 5 + 5)
    : (p > 90 && p <= 110 ? p - 1 : Math.ceil(p / 5) * 5 - 5);
  return Math.max(MIN, Math.min(MAX, next)) / 100;
}

function read(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v >= MIN / 100 && v <= MAX / 100 ? v : 1;
  } catch {
    return 1;
  }
}

let saving: ReturnType<typeof setTimeout> | undefined;
/** One write to the settings file after the last step: a held key makes many small steps, and only the last one counts. */
function saveSoon(z: number) {
  clearTimeout(saving);
  saving = setTimeout(() => saveSetting("ui.zoom", z), 300);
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
    saveSoon(z);
    try {
      localStorage.setItem(KEY, String(z));
    } catch {
      /* ignore */
    }
  }, []);
  const step = useCallback((dir: 1 | -1) => {
    setZoomState((cur) => {
      const next = nextZoom(cur, dir);
      apply(next);
      if (next !== cur) saveSoon(next);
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
