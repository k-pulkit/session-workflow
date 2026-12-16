// Note types and `relocate` copied from cognitune 0.8.0, src/core/types.ts (GuideNote) and
// src/core/guide.ts (relocate). Changed: notes carry `stale` and `at` (written by agent_turn.py note).

export const GUIDE_WEIGHTS = ["minor", "core", "attention"] as const;
export type GuideWeight = (typeof GUIDE_WEIGHTS)[number];
export const GUIDE_FLAGS = ["behavior", "api", "data", "error", "test", "perf", "security", "todo"] as const;
export type GuideFlag = (typeof GUIDE_FLAGS)[number];

/** A note's anchor is its line's text, trimmed and cut to this length. */
export const ANCHOR_MAX = 120;

export interface GuideNote {
  id: string;
  file: string;
  line: number;
  side: "old" | "new";
  /** The line's text when the note was written, trimmed: finds the line again after an edit. */
  anchor: string;
  /** A committed note: where its line is in the working tree now (an editor opens this one); null when it was rewritten since. */
  now?: number | null;
  /** A committed note whose file is no longer in the working tree. */
  gone?: boolean;
  title: string;
  weight: GuideWeight;
  flags: GuideFlag[];
  text: string;
  links: { to: string; label: string }[];
  /** No line has the anchor's text any more. */
  stale?: boolean;
  at?: string;
  /** What the card is (design/cards.md); an old note's weight read as core / risk / note. */
  kind?: CardKind;
  /** "session": `file` is a markdown file in the session folder; absent: a code file in the repo. */
  in?: "session";
  /** The skill that wrote it, or "user". */
  who?: string;
}

export const CARD_KINDS = ["why", "decision", "core", "risk", "data", "yours", "note"] as const;
export type CardKind = (typeof CARD_KINDS)[number];
/** An old note's weight as a kind, as agent_turn.py reads it. */
export const kindOfWeight = (w: string | undefined): CardKind => (w === "attention" ? "risk" : w === "minor" ? "note" : "core");

/** One step's notes, as `<session>/notes/<step>.json` holds them. */
export interface StepNotes {
  step: string;
  commits: string[];
  brief: string;
  order: { file: string; why: string }[];
  notes: GuideNote[];
  route: string[];
  /** Where the notes' files live, relative to the workspace root; "" = the repo holding the session. */
  repo: string;
  waived?: string;
  /** Ids of notes a commit already covers (agent_turn.py stamps them). */
  committed?: string[];
  /** The agent's trace question per batch id ("staged", or `<sha>:1` once the commit is stamped). */
  checks?: Record<string, string>;
}


export type LineText = (file: string, side: "old" | "new", line: number) => string | undefined;

/**
 * Where a note's line is now: its old line if the text there is still its anchor, else the shown line
 * in the same file and side with that text nearest the old number (the earlier one on a tie) that no
 * other note holds. Undefined when the text is nowhere to be seen.
 */
export function relocate(note: GuideNote, lines: number[], lineText: LineText, taken: Set<string>): number | undefined {
  const at = (line: number) => lineText(note.file, note.side, line)?.trim().slice(0, ANCHOR_MAX) === note.anchor;
  const free = (line: number) => !taken.has(`${note.file}\n${note.side}\n${line}`);
  if (at(note.line) && free(note.line)) return note.line;
  let best: number | undefined;
  for (const line of lines) {
    if (!at(line) || !free(line)) continue;
    const d = Math.abs(line - note.line);
    if (best === undefined || d < Math.abs(best - note.line) || (d === Math.abs(best - note.line) && line < best)) best = line;
  }
  return best;
}

/** Note counts by weight. */
export const weightCounts = (notes: GuideNote[]) =>
  Object.fromEntries(GUIDE_WEIGHTS.map((w) => [w, notes.filter((n) => n.weight === w).length])) as Record<GuideWeight, number>;
