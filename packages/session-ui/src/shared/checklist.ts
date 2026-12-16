// The step checklist's rules, copied from the agent-turn mod (skills/agent-turn/hooks/core.ts: pathMatches,
// checklistOf, stepStartOf) so the dashboard ticks the same items. The mod cannot import from this package.
import type { CodeItem } from "./plan.js";

/** One checklist row: a `### Code` item and whether the evidence ticks it. */
export type CheckItem = { kind: "file" | "tests"; label: string; path?: string; done: boolean };

const norm = (p: string) => p.replace(/^\.\//, "");

/**
 * True when a changed path (relative to the step repo) is the item's path: equal, or one ends with `/` plus
 * the other (an item written from another root). An item ending in `/` is a folder and matches anything under it.
 */
export function pathMatches(item: string, changed: string): boolean {
  const p = norm(item);
  const c = norm(changed);
  if (!p || !c) return false;
  if (p.endsWith("/")) return c.startsWith(p) || c.includes(`/${p}`);
  // A bare file name (`package.json`) is at the repo top: it never ticks a nested item of that name.
  return c === p || c.endsWith(`/${p}`) || (c.includes("/") && p.endsWith(`/${c}`));
}

/** Ticks the items: a file item from the changed paths, the tests item from a passing run (`testsOk`). */
export function checklistOf(items: readonly CodeItem[], changed: readonly string[], testsOk: boolean): CheckItem[] {
  return items.map((i) =>
    i.kind === "tests"
      ? { kind: "tests", label: i.label, done: testsOk }
      : { kind: "file", label: i.label, path: i.path, done: changed.some((c) => pathMatches(i.path ?? "", c)) },
  );
}

const JOURNAL_BOUNDARY = /^\s*[-*]\s*\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)\]\s*(?:code|spike|plan)\b/;

/**
 * When the step in focus started, in epoch ms: one minute after the newest Journal.md line of kind code, spike
 * or plan (the previous step's close or the plan change). Undefined with no such line.
 */
export function stepStartOf(journal: string): number | undefined {
  let at: number | undefined;
  for (const l of journal.split(/\r?\n/)) {
    const m = JOURNAL_BOUNDARY.exec(l);
    if (!m) continue;
    const t = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]! + 1).getTime();
    if (at === undefined || t > at) at = t;
  }
  return at;
}

/**
 * A wrap's test text reads as a pass: it says pass/ok/green and names no failure ("4 fail (pair stubs), 3 pass"
 * is not a pass; "0 failed" is fine). The dashboard sees only this text, not the run itself.
 */
export function testsPassed(text: string | null | undefined): boolean {
  if (!text) return false;
  if (/\b[1-9]\d*\s+(?:fail|failed|failing|errors?)\b/i.test(text) || /\bred\b/i.test(text)) return false;
  return /\b(?:pass(?:ed|es)?|ok|green)\b/i.test(text);
}
