import { useState } from "react";
import { saveSetting } from "./settings";

/**
 * Reading size: the font size of rendered markdown (--read-size), 14 to 22 px, kept per browser in
 * localStorage. The Files page's A-/A+ buttons and Settings both change it.
 */
const KEY = "session-ui.fs";
export const READ_MIN = 14; // below this prose is too small to read; an older saved 12 or 13 falls back to the default
export const READ_MAX = 22;
export const READ_DEFAULT = 16;

function read(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v >= READ_MIN && v <= READ_MAX ? v : READ_DEFAULT;
  } catch {
    return READ_DEFAULT;
  }
}

function apply(v: number) {
  document.documentElement.style.setProperty("--read-size", `${v}px`);
}

// Before React renders, so the first paint uses the saved size; main.tsx calls it again after the settings sync.
export const applySavedReading = () => apply(read());
if (typeof document !== "undefined") applySavedReading();

export function useReadingSize() {
  const [size, setSizeState] = useState(read);
  const setSize = (v: number) => {
    const n = Math.min(READ_MAX, Math.max(READ_MIN, v));
    setSizeState(n);
    apply(n);
    saveSetting("ui.reading", n);
    try {
      localStorage.setItem(KEY, String(n));
    } catch {
      /* private window: this page only */
    }
  };
  return { size, setSize, change: (d: number) => setSize(size + d) };
}
