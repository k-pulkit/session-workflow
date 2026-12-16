import { useCallback, useEffect, useState } from "react";
import { saveSetting } from "./settings";

export type ThemePref = "light" | "dark" | "system";

const KEY = "session-ui.theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function apply(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && media().matches);
  document.documentElement.classList.toggle("dark", dark);
  window.dispatchEvent(new CustomEvent("sui-theme", { detail: dark }));
}

// The last choice in this page, for a hook mounted after a change when localStorage is blocked.
let current: ThemePref | null = null;

/** Theme preference in localStorage (a per-browser convenience), applied as the `dark` class. */
export function useTheme() {
  const [pref, setState] = useState<ThemePref>(() => {
    if (current) return current;
    try {
      return (localStorage.getItem(KEY) as ThemePref) || "system";
    } catch {
      return "system";
    }
  });
  // Several parts hold this hook (status bar, Settings, palette): a change in one is sent to the others.
  useEffect(() => {
    const on = (e: Event) => setState((e as CustomEvent<ThemePref>).detail);
    window.addEventListener("sui-theme-pref", on);
    return () => window.removeEventListener("sui-theme-pref", on);
  }, []);
  // The work happens here, not in an effect: the palette closes (unmounts) in the same render.
  const setPref = useCallback((p: ThemePref) => {
    current = p;
    try {
      localStorage.setItem(KEY, p);
    } catch {
      /* private window: the choice lasts for this page only */
    }
    saveSetting("ui.theme", p);
    apply(p);
    window.dispatchEvent(new CustomEvent("sui-theme-pref", { detail: p }));
  }, []);
  useEffect(() => {
    apply(pref);
    if (pref !== "system") return;
    const m = media();
    const on = () => apply("system");
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [pref]);
  return { pref, setPref };
}

/** True while the page shows the dark theme; follows changes. */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const on = (e: Event) => setDark((e as CustomEvent<boolean>).detail);
    window.addEventListener("sui-theme", on);
    return () => window.removeEventListener("sui-theme", on);
  }, []);
  return dark;
}
