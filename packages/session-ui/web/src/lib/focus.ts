import type { SessionRow } from "./api";

/**
 * The session the dashboard opens on (design/dashboard.md "One-repo layout"): the --session one, else the only
 * session, else the only one with a step in focus. Several in focus, or none: undefined (the list decides).
 */
export function focusSession(rows: SessionRow[] | undefined, given: string): string | undefined {
  if (given) return given;
  if (!rows?.length) return undefined;
  if (rows.length === 1) return rows[0]!.name;
  const live = rows.filter((r) => r.plan.focus);
  return live.length === 1 ? live[0]!.name : undefined;
}
