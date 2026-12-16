import { useQuery } from "@tanstack/react-query";
import { enc, get } from "./api";

export type Found = { in: "session"; path: string } | { in: "repo"; abs: string } | null;

// A page asks for many paths at once: the ones asked for in the same moment go in one request.
let waiting: { session: string; path: string; done: (f: Found) => void; fail: (e: unknown) => void }[] = [];
function ask(session: string, path: string): Promise<Found> {
  return new Promise((done, fail) => {
    waiting.push({ session, path, done, fail });
    if (waiting.length > 1) return;
    setTimeout(() => {
      const all = waiting;
      waiting = [];
      for (const s of new Set(all.map((w) => w.session))) {
        const mine = all.filter((w) => w.session === s);
        for (let i = 0; i < mine.length; i += 40) {
          const part = mine.slice(i, i + 40);
          get<Record<string, Found>>(`/api/find?s=${enc(s)}&${part.map((w) => `p=${enc(w.path)}`).join("&")}`)
            .then((r) => part.forEach((w) => w.done(r[w.path] ?? null)), (e) => part.forEach((w) => w.fail(e)));
        }
      }
    }, 10);
  });
}

/** Where a path named in a session file is; undefined until known, null when there is no such file. */
export function useFound(session: string | null, path: string): Found | undefined {
  return useQuery({ queryKey: ["find", session, path], queryFn: () => ask(session!, path), enabled: !!session, staleTime: 30_000, retry: false }).data;
}
