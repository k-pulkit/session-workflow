import type { DesignDoc, DesignEntry } from "@shared/design";
import type { RequirementsModel, StepRef } from "@shared/requirements";
import type { PairedStep, PlanModel } from "@shared/plan";
import type { HeadingRef } from "@shared/slug";

/** Thin fetch wrapper: JSON in, JSON out, server `{error}` becomes a thrown Error. */
export async function api<T>(path: string, json?: unknown): Promise<T> {
  const init: RequestInit = json === undefined
    ? {}
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json) };
  const r = await fetch(path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `${r.status} ${r.statusText}`);
  return data as T;
}

export const enc = encodeURIComponent;
export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, json: unknown) => api<T>(path, json);

/** App route for a session page; session names may hold "/" so they are encoded. */
export const sessionPath = (s: string, sub = "") => `/s/${enc(s)}${sub ? `/${sub}` : ""}`;
export const filePath = (s: string, p: string) => `${sessionPath(s, "file")}?p=${enc(p)}`;

export interface Config { root: string; vscode: string; session: string; repo?: string; branch?: string }
export interface PlanStats { done: number; total: number; types: Record<string, number>; next: string; focus: string; mode: string }
export interface SessionRow { name: string; plan: PlanStats }
export interface FileEntry { path: string; mtime: number }
export interface FileList { core: string[]; core_mtime: Record<string, number>; learnings: FileEntry[]; drafts: FileEntry[]; lenses: FileEntry[] }
export interface SessionSummary { name: string; plan: PlanStats; journal_tail: string[]; decisions: number; files: FileList }
export interface UnknownRef { id: string; phase: number | null; step: string | null; line: number; file: string }
export interface CoverageRes { hasRequirements: boolean; uncovered: string[]; unknown: UnknownRef[]; total: number }
export interface FileRes { text: string; mtime: number; abs: string }
export interface SaveRes { mtime: number; journaled: boolean }

/** workflow_next.py's answer (see its docstring). */
export interface RulesOut { ok: boolean; stage: string; required_now: string[]; message: string; valid_next_events: string[]; error?: string }
export interface WorkflowStepRef { phase: number | null; step: string | null; type?: PlanModel["phases"][number]["steps"][number]["type"]; title: string; status?: string }
/** /api/workflow: the strip under the session header (shape: src/server/workflow.ts). */
export interface WorkflowRes {
  mode: PlanModel["mode"];
  focus: WorkflowStepRef | null;
  next: WorkflowStepRef | null;
  state: { type: string; stage: string; mode: string; open_pair_items: number; spec_written?: boolean } | null;
  rules: RulesOut | null;
  note?: string;
}
export interface PlanRes { plan: PlanModel; done: PlanModel }
/** `file` / `doneFile`: Implementation.md / ImplementationDone.md, or the old Design.md pair when only it exists. */
export interface DesignRes { current: DesignDoc; done: DesignEntry[]; hasDone: boolean; file: string; doneFile: string }
export interface DesignTopic { path: string; title: string; mtime: number; headings: HeadingRef[]; text: string }
export interface DesignTopicsRes { topics: DesignTopic[] }
export interface RequirementsRes extends CoverageRes { model: RequirementsModel; by: Record<string, StepRef[]> }

export type HitKind = "session" | "step" | "requirement" | "design" | "journal" | "file";
export interface SearchTarget { tab: "overview" | "tasks" | "requirements" | "design" | "journal" | "file"; file?: string; line?: number; hash?: string }
export interface SearchHit { kind: HitKind; session: string; title: string; sub?: string; target: SearchTarget; score: number }

/** The app route a search hit opens. */
export function targetPath(session: string, t: SearchTarget): string {
  const qs = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined) p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  switch (t.tab) {
    case "requirements": return `${sessionPath(session, "requirements")}${t.hash ? `#${t.hash}` : ""}`;
    case "file": return `${sessionPath(session, "file")}${qs({ p: t.file, line: t.line })}`;
    case "overview": return `${sessionPath(session, "now")}${t.hash ? `#${t.hash}` : ""}`;
    case "design":
      // A design/ topic opens in the topic reader; Implementation.md and ImplementationDone.md lines on Now.
      if (t.file?.startsWith("design/")) return `${sessionPath(session, "design")}${qs({ topic: t.file })}${t.hash ? `#${t.hash}` : ""}`;
      // The step cards moved to Now; ?file=&line= unfold the finished one or scroll to the hero.
      return `${sessionPath(session, "now")}${qs({ file: t.file ?? "Implementation.md", line: t.line })}`;
    default: return `${sessionPath(session, t.tab)}${qs({ file: t.file, line: t.line })}`;
  }
}

export type Severity = "error" | "warn" | "info";
export interface AlignIssue { kind: string; severity: Severity; file: string; line: number; message: string; owner: string | null; fix: string; prompt: string }
export interface AlignCounts { error: number; warn: number; info: number }
export interface PlanSize { stepWords: number; otherWords: number; headerWords: number; headerPlanWords: number; steps: number; bigSteps: number }
export interface AlignmentRes { sessions: { session: string; counts: AlignCounts; issues: AlignIssue[]; planSize?: PlanSize }[]; lastPairedStep?: PairedStep | null }

/** A link that opens a file in VS Code, at a line when there is one; names with spaces or # still open. */
/** The line an editor opens for a card: today's; none when the line was rewritten since the commit. */
export const openLine = (n: { line: number; now?: number | null }) => (n.now === null ? undefined : n.now ?? n.line);

export const vscodeHref = (prefix: string, abs: string, line?: number) => `${prefix}${abs.split("/").map(encodeURIComponent).join("/")}${line ? `:${line}` : ""}`;
