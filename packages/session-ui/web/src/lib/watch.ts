import { useEffect, useRef } from "react";
import { enc, get } from "./api";

/**
 * Polls /api/mtime for each file every `ms` and calls `onChange` when one changes, like the Python
 * dashboard's 2-second poll. The first answer only records the baseline.
 */
export function useMtimeWatch(session: string | undefined, paths: string[], onChange: (path: string) => void, ms = 2000) {
  const seen = useRef<Record<string, number>>({});
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = paths.join("\n");
  useEffect(() => {
    if (!session) return;
    seen.current = {};
    let live = true;
    const tick = async () => {
      for (const p of key.split("\n").filter(Boolean)) {
        try {
          const r = await get<{ mtime: number }>(`/api/mtime?s=${enc(session)}&p=${enc(p)}`);
          if (!live) return;
          const before = seen.current[p];
          seen.current[p] = r.mtime;
          if (before !== undefined && before !== r.mtime) cb.current(p);
        } catch {
          // Missing file or server restarting: when it shows up, the next tick counts as a change.
          seen.current[p] ??= -1;
        }
      }
    };
    void tick();
    const t = setInterval(tick, ms);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [session, key, ms]);
}
