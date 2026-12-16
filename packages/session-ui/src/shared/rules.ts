/** File rules shared by the server (which enforces them) and the web app (which hides what would fail). */

/** Files a workflow skill owns. The UI never writes, moves or comments on these. */
export const OWNED = new Set([
  "Plan.md", "PlanDone.md", "Requirements.md", "Implementation.md", "ImplementationDone.md", "Design.md", "DesignDone.md", "Journal.md", "Lessons.md", "reference.md", "Session.md",
]);

/** Folders a workflow skill owns as a whole: design/ (feature design, session-plan). */
export const OWNED_DIRS = new Set(["design"]);

/** True for an owned file (by name, at any depth) or anything under an owned folder. */
export function isOwned(rel: string): boolean {
  const parts = rel.replace(/\\/g, "/").split("/").filter((x) => x && x !== ".");
  return OWNED.has(parts[parts.length - 1] ?? "") || OWNED_DIRS.has(parts[0] ?? "");
}

/**
 * Where a dashboard comment (`[COMMENT: ...]`) may be written: the same files the editor may
 * save (canEdit), owned docs included; never the journal, a Done archive, lenses/ or archive/.
 */
export function canComment(rel: string): boolean {
  return canEdit(rel);
}

/** Files the dashboard never edits: the append-only journal and the finished-work archives. */
export const NEVER_EDIT = new Set(["Journal.md", "PlanDone.md", "ImplementationDone.md", "DesignDone.md"]);

/**
 * Where the dashboard's editor may save: a markdown file in the session, not hidden, not the
 * journal or a Done archive (at any depth), and not under lenses/, archive/ or .state/.
 */
export function canEdit(rel: string): boolean {
  const parts = rel.replace(/\\/g, "/").split("/");
  const name = parts[parts.length - 1] ?? "";
  if (!name.endsWith(".md") || parts.some((x) => !x || x === "." || x === ".." || x.startsWith("."))) return false;
  return !NEVER_EDIT.has(name) && !["lenses", "archive"].includes(parts[0]);
}
