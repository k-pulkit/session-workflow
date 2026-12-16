// Layout copied from cognitune 0.7.3, web/src/pages/Help.tsx (searchable index on the left, one section per part,
// ?s=<id> scrolls to a part, Ctrl+H opens it). Changed: the parts are not in code but read from help.md (plus
// session-flow's skill tables), one part per `##` heading, grouped by `#` heading; each body is markdown.
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { LifeBuoy, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { get } from "@/lib/api";
import { parseHelp } from "@/lib/help";
import { Inline, Markdown } from "@/components/Markdown";
import { ErrorNote, PageSkeleton } from "@/components/ui";

/** help.md as a searchable index of parts. */
export function HelpPage() {
  const q = useQuery({ queryKey: ["help"], queryFn: () => get<{ text: string; abs: string }>("/api/help") });
  const [params] = useSearchParams();
  const loc = useLocation();
  const target = params.get("s");
  const [find, setFind] = useState("");
  const [active, setActive] = useState(target ?? "");
  const all = useMemo(() => parseHelp(q.data?.text ?? ""), [q.data]);
  const groups = useMemo(() => {
    const t = find.trim().toLowerCase();
    if (!t) return all;
    return all
      .map((g) => ({ ...g, intro: "", parts: g.parts.filter((p) => `${p.title}\n${p.body}`.toLowerCase().includes(t)) }))
      .filter((g) => g.parts.length);
  }, [all, find]);

  useEffect(() => {
    if (!target || !all.length) return;
    setActive(target);
    requestAnimationFrame(() => document.getElementById(`help-${target}`)?.scrollIntoView({ block: "start" }));
  }, [target, loc.key, all.length]);

  const go = (id: string) => {
    setActive(id);
    document.getElementById(`help-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const search = (cls: string) => (
    <div className={clsx("relative", cls)}>
      <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted" />
      <input className="input h-8 pl-8 text-body" placeholder="Search help" aria-label="Search help" value={find} onChange={(e) => setFind(e.target.value)} />
    </div>
  );

  if (!q.data && !q.error) return <PageSkeleton rows={6} />;
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto flex max-w-6xl gap-10 px-8 py-10">
        <nav className="sticky top-0 hidden h-fit max-h-[calc(100vh-6rem)] w-56 shrink-0 overflow-auto lg:block" aria-label="Help index">
          {search("")}
          <div className="mt-4 space-y-4">
            {groups.map((g) => (
              <div key={g.title}>
                <div className="px-2 text-label font-semibold uppercase tracking-wide text-muted">{g.title}</div>
                <ul className="mt-1">
                  {g.parts.map((p) => (
                    <li key={p.id}>
                      <button
                        onClick={() => go(p.id)}
                        className={clsx("w-full rounded-sm px-2 py-1 text-left text-body hover:bg-raised", active === p.id ? "bg-accent/10 font-medium text-accent" : "text-ink")}
                      >
                        {p.title.replace(/`/g, "")}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <main className="min-w-0 flex-1">
          <h1 className="page-title"><span className="page-icon"><LifeBuoy /></span>Help</h1>
          <p className="page-sub max-w-2xl">
            How the workflow runs and what every page does. Press <span className="kbd">Ctrl H</span> on any page to open this at the matching part.
          </p>
          {search("mt-4 lg:hidden")}
          {q.error && <ErrorNote error={(q.error as Error).message} />}
          {groups.map((g) => (
            <div key={g.title}>
              <h2 className="mt-10 border-b border-line pb-2 text-small font-semibold uppercase tracking-wide text-muted">{g.title}</h2>
              {g.intro && <div className="mt-4 max-w-3xl"><Markdown>{g.intro}</Markdown></div>}
              {g.parts.map((p) => (
                <section key={p.id} id={`help-${p.id}`} className="max-w-3xl scroll-mt-6 pt-8">
                  <h3 className="text-xl font-semibold tracking-tight"><Inline>{p.title}</Inline></h3>
                  {p.body && <div className="mt-2"><Markdown>{p.body}</Markdown></div>}
                </section>
              ))}
            </div>
          ))}
          {!groups.length && <p className="mt-10 text-muted">Nothing matches "{find}".</p>}
          <div className="h-24" />
        </main>
      </div>
    </div>
  );
}
