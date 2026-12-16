import { allSteps, DESIGN_LINK_TEXT, stripCovers, type Step } from "@shared/plan";
import type { PlanRes } from "./api";

/** "P4/S2a": the id the Now page keeps in `?step=` and the notes files use (upper-cased there). */
export const stepId = (s: { phase?: number | null; step?: string | null; line?: number }) => `P${s.phase ?? "?"}/${s.step ? `S${s.step}` : `L${s.line ?? "?"}`}`;

export const sameStep = (a: string | null | undefined, b: string) => !!a && a.toUpperCase() === b.toUpperCase();

/** The step the Now page shows: the one named, else the one in focus, else the next to do. */
export function pickStep(res: PlanRes, param: string | null): Step | undefined {
  const open = allSteps(res.plan);
  return (
    [...open, ...allSteps(res.done)].find((s) => sameStep(param, stepId(s))) ??
    res.plan.focus ??
    open.find((s) => s.marker === "todo")
  );
}

/** Plan text without its `design:` link and `covers:` ids, which the page draws itself. */
export const plain = (s: string) => stripCovers(s.replace(new RegExp(DESIGN_LINK_TEXT.source, "gi"), " ")).replace(/\s{2,}/g, " ").replace(/[\s.;,]+$/, "").trim();

/** A plan line is "short name: what and why": the name makes the heading, the rest reads as text. */
export function splitTitle(raw: string): { head: string; rest: string } {
  const title = plain(raw);
  const m = /^(.{3,90}?):\s+(\S[\s\S]*)$/.exec(title);
  // A colon inside backticks is code, not the split.
  return m && (m[1].match(/`/g)?.length ?? 0) % 2 === 0 ? { head: m[1], rest: m[2] } : { head: title, rest: "" };
}
