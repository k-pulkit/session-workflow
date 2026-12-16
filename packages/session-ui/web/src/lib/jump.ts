import { useEffect } from "react";

/** Scrolls to and flashes the row the URL names (?line=N), once the rows exist. */
export function useJumpTo(id: string | null, ready: boolean) {
  useEffect(() => {
    if (!id || !ready) return;
    const t = setTimeout(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
    }, 60);
    return () => clearTimeout(t);
  }, [id, ready]);
}
