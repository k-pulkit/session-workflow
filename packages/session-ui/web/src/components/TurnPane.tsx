import clsx from "clsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { enc, get } from "@/lib/api";
import { useMtimeWatch } from "@/lib/watch";
import { Badge } from "./ui";

/** `<sessions>/.state/<session>/turn.json` as `agent-turn` writes it (version 1; tools/agent-turn/agent_turn.py). */
export interface TurnItem { text: string; state: "done" | "now" | "todo" }
export interface TurnRules { ok?: boolean; stage?: string; required_now?: string[]; message?: string; valid_next_events?: string[] }
export interface TurnWrap { recap: string; next: string[]; tests?: string | null; at: string }
export interface Turn {
  version: number;
  at: string;
  conversation: string;
  session: string;
  step: string | null;
  stage: string | null;
  rules: TurnRules | null;
  plan: TurnItem[];
  wrap: TurnWrap | null;
  interrupted: boolean;
  /** The latest turn of each conversation (at most 5), keyed by conversation; the top level is the latest of all. */
  turns?: Record<string, Turn>;
}

export type TurnState = "none" | "working" | "waiting" | "interrupted";

export function turnState(t: Turn | null | undefined): TurnState {
  if (!t) return "none";
  if (t.interrupted) return "interrupted";
  return t.wrap ? "waiting" : "working";
}

/** The turn of a session; refetched within a second of a turn.json change (the /api/mtime poll). */
export function useTurn(session: string | undefined, watch = true) {
  const qc = useQueryClient();
  // Shell watches for every page; the pane passes watch=false so the poll does not double up.
  useMtimeWatch(watch ? session : undefined, ["turn.json"], () => void qc.invalidateQueries({ queryKey: ["turn", session] }), 1000);
  return useQuery({ queryKey: ["turn", session], queryFn: () => get<Turn | null>(`/api/turn?s=${enc(session ?? "")}`), enabled: !!session });
}

/** "12 s ago", "3 min ago", "2 h ago", "4 d ago". */
export function ago(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return "unknown time";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** The time, again every `ms`: for "4 min ago". */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const STATE_LABEL: Record<TurnState, string> = { none: "no turn", working: "agent working", waiting: "waits for you", interrupted: "interrupted" };
export const STATE_TONE = { none: "muted", working: "accent", waiting: "warn", interrupted: "bad" } as const;

/** The stage rules the agent's last call got back: what is required now, the message, the next events. */
export function RulesBlock({ rules }: { rules: TurnRules }) {
  const bad = rules.ok === false;
  return (
    <details open={bad || (rules.required_now ?? []).length > 0} className="group" data-rules={bad ? "refused" : "ok"}>
      <summary className="flex cursor-pointer select-none list-none items-center gap-2 text-body font-semibold text-ink">
        <ChevronRight className="h-3.5 w-3.5 text-muted transition-transform group-open:rotate-90" />
        Workflow rules{rules.stage ? ` at ${rules.stage}` : ""}
        {bad ? <Badge tone="bad">{(rules as { error?: string }).error ?? "refused"}</Badge> : !(rules.required_now ?? []).length && <span className="text-small font-normal text-muted">nothing required now</span>}
      </summary>
      <div className="mt-1 pl-[22px]">
      {(rules.required_now ?? []).length > 0 && <div className="mt-1 text-small"><span className="text-muted">Required now: </span>{rules.required_now!.join(", ")}</div>}
      {rules.message && <p className={clsx("mt-1", bad ? "text-bad" : "text-muted")}>{rules.message}</p>}
      {(rules.valid_next_events ?? []).length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          <span className="text-small text-muted">Next events:</span>
          {rules.valid_next_events!.map((e) => <code key={e} className="rounded bg-line/50 px-1 font-mono text-label">{e}</code>)}
        </div>
      )}
      </div>
    </details>
  );
}
