import { useEffect, useState } from "react";

/** True when the window is at least `px` wide; follows resizes. */
export function useWide(px = 900) {
  const q = `(min-width: ${px}px)`;
  const [wide, setWide] = useState(() => typeof window.matchMedia !== "function" || window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, [q]);
  return wide;
}
