/**
 * Phase review: commit references in a step's outcome line, and the cut of a phase's commits into
 * review batches. Pure and dependency-free; the server adds the git calls.
 */

/** A full or short commit hash, as git prints it. Checked before a hash goes to git. */
export const HASH = /^[0-9a-f]{7,40}$/;

/** The hash and id of the "Staged, not committed" batch (the step in focus's `git diff --cached`). */
export const STAGED = "staged";

export interface CommitRef {
  /** A single commit, or the first commit of a range. */
  from: string;
  /** The last commit of a range `from..to`. */
  to?: string;
}

/**
 * Hashes and ranges in an outcome line: "commit 2e6c7b7", "commits 314677b, c48782e",
 * "4 commits 7817e26..25e18f5". A token counts as a hash only with a digit and a letter in it,
 * so plain numbers ("1234567 rows") and hex-only words ("defaced") are not read as commits.
 */
export function commitRefs(text: string): CommitRef[] {
  const out: CommitRef[] = [];
  const isHash = (s: string) => /\d/.test(s) && /[a-f]/.test(s);
  for (const m of text.matchAll(/(?<![\w/.-])([0-9a-f]{7,40})(?:\.{2,3}([0-9a-f]{7,40}))?(?![\w/-])/g)) {
    if (!isHash(m[1])) continue;
    if (m[2] && isHash(m[2])) out.push({ from: m[1], to: m[2] });
    else out.push({ from: m[1] });
  }
  return out;
}

export interface CommitFile { path: string; add: number; del: number }
export interface Commit {
  hash: string;
  subject: string;
  /** The commit message after the subject line. */
  body: string;
  files: CommitFile[];
}

/** One step of the phase with the commits its outcome line names, oldest first. */
export interface StepCommits {
  phase: number;
  step: string | null;
  title: string;
  commits: Commit[];
}

export interface Batch {
  /** Stable key for "Mark read": the commit hash and the part number. */
  id: string;
  phase: number;
  step: string | null;
  hash: string;
  subject: string;
  files: CommitFile[];
}

/**
 * One batch per commit, in commit order: at REVIEW the agent commits each batch on its own, cut
 * by idea, so a commit already is one batch. A step with no commit gives no batch (the caller
 * lists it as "no commit found"). A commit that changed no file (a merge) still gets one batch.
 */
export function cutBatches(steps: StepCommits[]): Batch[] {
  const out: Batch[] = [];
  const seen = new Set<string>();
  for (const s of steps) {
    for (const c of s.commits) {
      // Two steps may name the same commit; it is read once, under the first.
      if (seen.has(c.hash)) continue;
      seen.add(c.hash);
      out.push({ id: `${c.hash}:1`, phase: s.phase, step: s.step, hash: c.hash, subject: c.subject, files: c.files });
    }
  }
  return out;
}
