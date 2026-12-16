import { type CSSProperties, createContext, memo, useContext, useEffect, useId, useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { headings } from "@shared/slug";
import { ArrowRight } from "lucide-react";
import { Link, useInRouterContext, useLocation } from "react-router-dom";
import { filePath, get, vscodeHref, type Config } from "@/lib/api";
import { useFound } from "@/lib/find";
import { useQuery } from "@tanstack/react-query";
import { blockLines } from "@/lib/blocks";
import { useIsDark } from "@/lib/theme";
import { codeToHtml } from "@/lib/shiki";
import { StatusBadge, TypePill } from "./Pills";
import type { StepType } from "@shared/plan";

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A fenced code block with a language, coloured by shiki (cognitune's themes); plain text until shiki loads. */
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [html, setHtml] = useState(`<pre><code>${escapeHtml(code)}</code></pre>`);
  useEffect(() => {
    let live = true;
    setHtml(`<pre><code>${escapeHtml(code)}</code></pre>`); // never leave an older block's colours on screen
    codeToHtml(code, lang)
      .then((out) => { if (live && out) setHtml(out); })
      .catch(() => {}); // no highlighting is fine: the plain block is already shown
    return () => { live = false; };
  }, [lang, code]);
  return <div className="code-block" data-lang={lang} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Mermaid colours from the app tokens (tokens.css), so diagrams match the page in both themes. */
// Fallbacks when the CSS tokens cannot be read (tests): tokens.css's light and dark values as hex (Mermaid needs hex).
const LIGHT_VARS = {
  background: "#fdf6e3", mainBkg: "#fffaeb", primaryColor: "#fffaeb", primaryTextColor: "#073642", primaryBorderColor: "#98b7c8",
  nodeBorder: "#98b7c8", lineColor: "#566b72", secondaryColor: "#f1e9d2", tertiaryColor: "#f1e9d2", textColor: "#073642",
  edgeLabelBackground: "#fffaeb", clusterBkg: "#f1e9d2", clusterBorder: "#ddd6c1", fontSize: "13px",
};
const DARK_VARS = {
  background: "#1f1f1f", mainBkg: "#262627", primaryColor: "#262627", primaryTextColor: "#e4e4e4", primaryBorderColor: "#3d6288",
  nodeBorder: "#3d6288", lineColor: "#a6a6a6", secondaryColor: "#303032", tertiaryColor: "#303032", textColor: "#e4e4e4",
  edgeLabelBackground: "#262627", clusterBkg: "#303032", clusterBorder: "#3a3a3c", fontSize: "13px",
};

/** "r g b" token → #rrggbb, mixed toward `bg` by `t` (0 = the token itself). */
function hexOf(rgb: string, bg?: string, t = 0): string | null {
  const a = rgb.trim().split(/\s+/).map(Number);
  if (a.length !== 3 || a.some((x) => Number.isNaN(x))) return null;
  const b = bg?.trim().split(/\s+/).map(Number) ?? a;
  return "#" + a.map((x, i) => Math.round(x * (1 - t) + (b[i] ?? x) * t).toString(16).padStart(2, "0")).join("");
}

/** Mermaid colours read from the live paper tokens (index.css), so diagrams match the page in both themes. */
function mermaidVars(dark: boolean) {
  const base = dark ? DARK_VARS : LIGHT_VARS;
  if (typeof document === "undefined") return base;
  const css = getComputedStyle(document.documentElement);
  const tok = (n: string) => css.getPropertyValue(`--${n}`);
  const bg = hexOf(tok("bg")), panel = hexOf(tok("panel")), raised = hexOf(tok("raised")), line = hexOf(tok("line"));
  const ink = hexOf(tok("ink")), muted = hexOf(tok("muted")), border = hexOf(tok("accent"), tok("panel"), 0.55);
  if (!bg || !panel || !raised || !line || !ink || !muted || !border) return base;
  return {
    ...base, background: bg, mainBkg: panel, primaryColor: panel, primaryTextColor: ink, primaryBorderColor: border, nodeBorder: border,
    lineColor: muted, secondaryColor: raised, tertiaryColor: raised, textColor: ink, edgeLabelBackground: panel, clusterBkg: raised, clusterBorder: line,
  };
}

let mermaidPromise: Promise<typeof import("mermaid").default> | null = null;
const loadMermaid = () => (mermaidPromise ??= import("mermaid").then((m) => m.default));

/** Renders a mermaid block to SVG; shows the source if it does not parse. */
export function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const dark = useIsDark();
  const [svg, setSvg] = useState("");
  const [bad, setBad] = useState("");
  useEffect(() => {
    let live = true;
    loadMermaid().then(async (m) => {
      m.initialize({
        startOnLoad: false,
        theme: "base",
        securityLevel: "strict",
        fontFamily: "Inter Variable, Inter, system-ui, -apple-system, Segoe UI, sans-serif",
        themeVariables: mermaidVars(dark),
        // padding 6 keeps a decision diamond close to its label; it was the biggest shape on the page.
        flowchart: { useMaxWidth: true, curve: "basis", nodeSpacing: 28, rankSpacing: 36, padding: 6, htmlLabels: true },
      });
      try {
        const out = await m.render(`m${id}${dark ? "d" : "l"}`, code);
        if (live) {
          setSvg(out.svg);
          setBad("");
        }
      } catch (e) {
        if (live) setBad(String((e as Error).message ?? e));
      }
    });
    return () => {
      live = false;
    };
  }, [code, dark, id]);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setBig(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [big]);
  const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg);
  const bigStyle = box ? ({ width: `min(${Number(box[1]) * 1.6}px, 90vw)` } as CSSProperties) : undefined;
  if (bad) return <><p className="text-xs text-bad">Diagram did not render: {bad}</p><pre>{code}</pre></>;
  return (
    <>
      <div
        className="md-figure my-4 flex cursor-zoom-in justify-center rounded-md border border-line bg-panel p-4"
        title="Click to enlarge"
        onClick={() => setBig(true)}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {big && (
        <div className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-black/40 p-6" onClick={() => setBig(false)}>
          <div className="md-figure max-h-full overflow-auto rounded-md border border-line bg-panel p-6 [&_svg]:!max-h-none [&_svg]:!w-full" style={bigStyle} onClick={(e) => e.stopPropagation()} dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
      )}
    </>
  );
}

// ---- workflow markers: [DECIDE], [YOU], [ASSUME], [VERIFY], [OK], [COMMENT: ...], [CHANGE: ...] become chips ----

interface MdNode { type: string; value?: string; children?: MdNode[]; data?: Record<string, unknown> }
const MARK_RE = /\[(DECIDE|YOU|ASSUME|VERIFY|OK)\]|\[(CHANGE|COMMENT):([^\]]*)\]/g;

function splitMarks(node: MdNode) {
  if (!node.children) return;
  const out: MdNode[] = [];
  for (const ch of node.children) {
    if (ch.type === "text" && ch.value && MARK_RE.test(ch.value)) {
      MARK_RE.lastIndex = 0;
      let last = 0;
      for (const m of ch.value.matchAll(MARK_RE)) {
        if (m.index! > last) out.push({ type: "text", value: ch.value.slice(last, m.index) });
        const change = m[2] !== undefined;
        out.push({
          type: "mark",
          data: { hName: "span", hProperties: { className: change ? "mk mk-change" : "mk" } },
          children: [{ type: "text", value: change ? `${m[2]}:${m[3]}` : m[1] }],
        });
        last = m.index! + m[0].length;
      }
      if (last < ch.value.length) out.push({ type: "text", value: ch.value.slice(last) });
    } else {
      if (ch.type !== "code" && ch.type !== "inlineCode") splitMarks(ch);
      out.push(ch);
    }
  }
  node.children = out;
}
const remarkMarks = () => (tree: MdNode) => splitMarks(tree);

/** When true, each rendered block carries its source line range, so a selection maps back to source lines. */
export const BlockLines = createContext(false);
/** Where a plan step at this line of the part opens; null on pages where a step row is only text. */
export const StepHref = createContext<((line: number) => string) | null>(null);
/** Heading anchors by source line (GitHub slugs), when the page wants `#anchor` links to land. */
const Anchors = createContext<Map<number, string> | null>(null);

const lines = (node: unknown, tag = "") => blockLines(node, tag);

// Components live at module level: ReactMarkdown uses each one as an element type, so a fresh function
// per render makes React remount it, and every mermaid diagram redraws from blank.
// singleTilde off: "~/.claude ... ~" in session prose is a path, not strikethrough.
const PLUGINS: NonNullable<Parameters<typeof ReactMarkdown>[0]["remarkPlugins"]> = [[remarkGfm, { singleTilde: false }], remarkMarks];
const firstChild = (c: React.ReactNode) => (Array.isArray(c) ? c[0] : c);
const block = <T extends keyof JSX.IntrinsicElements>(Tag: T) =>
  function Block({ node, ...props }: { node?: unknown } & React.HTMLAttributes<HTMLElement>) {
    const on = useContext(BlockLines);
    const anchors = useContext(Anchors);
    const El = Tag as unknown as React.ElementType;
    const at = (node as { position?: { start?: { line?: number } } } | undefined)?.position?.start?.line;
    const id = anchors && at !== undefined ? anchors.get(at) : undefined;
    // h2/h3: a phase, step or step-section heading gets its styled form (data-h says which).
    const h = Tag === "h2" || Tag === "h3" ? headingParts(props.children) : null;
    // The "Repo: …\nStatus: …" lines under a step heading: one muted line each, not one run-on sentence.
    const meta = Tag === "p" && typeof firstChild(props.children) === "string" && /^Repo:/.test(firstChild(props.children) as string);
    const extra = h?.kind ? { "data-h": h.kind, children: h.body } : meta ? { "data-h": "meta" } : {};
    return <El {...props} {...extra} {...(id ? { id, className: "scroll-mt-4" } : {})} {...(on ? lines(node, Tag) : {})} />;
  };

interface HEl { type?: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HEl[] }
// Only bare text in the item (or its first paragraph) counts: "- `[-]` = dropped" documents a marker, it is not one.
const firstText = (n: HEl | undefined, depth = 0): string => {
  for (const c of n?.children ?? []) {
    if (c.type === "text" && c.value?.trim()) return c.value;
    if (c.type === "element" && c.tagName === "p" && depth === 0) return firstText(c, 1);
    if (c.type === "element" && c.tagName !== "input") return "";
  }
  return "";
};
const checkedBox = (n: HEl | undefined): boolean =>
  !!n?.children?.some((c) => (c.tagName === "input" && !!c.properties?.checked) || (c.tagName === "p" && checkedBox(c)));

/** A plan or task line's state from its marker: [x] done, [~] in focus, [-] dropped (design/cards.md § Look). */
export function markOf(node: unknown): "done" | "focus" | "dropped" | undefined {
  const n = node as HEl | undefined;
  if (checkedBox(n)) return "done";
  const t = firstText(n).trimStart();
  return t.startsWith("[~]") ? "focus" : t.startsWith("[-]") ? "dropped" : undefined;
}

// "[~] Step 2 (repo) [build]: title — why ..." after the checkbox: marker, id, repo, type, then the line.
const STEP_LINE = /^\s*(?:\[[~\-x ]\]\s*)?Step\s+([\w.]+)\s*(?:\(([^)]*)\)\s*)?\[([\w+-]+)\]:\s*/;
const COVERS = /\s*\bcovers:\s*(R\d+(?:\.\d+)?(?:\s*,\s*R\d+(?:\.\d+)?)*)\.?/g;
const TYPES: StepType[] = ["build+hole", "build", "quick", "spike"];

/**
 * A Plan.md step drawn as a row like the Now rail (design/cards.md § Look): status, step number and
 * title on line 1 with the criteria and type on the right, the reason and design link on line 2, the outcome below. Returns null for any
 * other list item (or a step whose text is not plain), which then renders as ordinary markdown.
 */
export function stepRow(children: React.ReactNode, mark: "done" | "focus" | "dropped" | undefined, href?: string) {
  const all = (Array.isArray(children) ? children : [children]).filter((c) => !(c && typeof c === "object" && (c as { type?: unknown }).type === "input"));
  // The step's tasks (and any other sub-bullets) are a list of their own under the row, not part of its text.
  const isList = (c: React.ReactNode) => {
    const el = c as { type?: unknown; props?: { node?: HEl } } | null;
    return !!el && typeof el === "object" && /^[uo]l$/.test(typeof el.type === "string" ? el.type : el.props?.node?.tagName ?? "");
  };
  const lists = all.filter(isList);
  const kids = all.filter((c) => !isList(c));
  const first = kids.findIndex((c) => typeof c === "string" && c.trim());
  if (first < 0 || kids.slice(0, first).some((c) => c && typeof c === "object")) return null;
  const text = kids[first] as string;
  const m = STEP_LINE.exec(text);
  if (!m) return null;
  // The title runs to the first " — " (the plan shape's why), across inline code or links before it;
  // with no em dash the whole item is the title.
  const rest: React.ReactNode[] = [text.slice(m[0].length), ...kids.slice(first + 1)];
  const at = rest.findIndex((c) => typeof c === "string" && c.includes(" — "));
  let title: React.ReactNode[] = rest;
  let meta: React.ReactNode[] = [];
  if (at >= 0) {
    const s = rest[at] as string;
    const cut = s.indexOf(" — ");
    title = [...rest.slice(0, at), s.slice(0, cut)];
    meta = [s.slice(cut + 3), ...rest.slice(at + 1)];
  }
  const type = TYPES.find((t) => t === m[3]);
  // "Outcome 2026-12-11: ..." is the result, not the reason: it gets its own line under the why.
  let outcome: React.ReactNode[] = [];
  const oi = meta.findIndex((c) => typeof c === "string" && /\bOutcome\b/.test(c));
  if (oi >= 0) {
    const s = meta[oi] as string;
    const cut = s.search(/\bOutcome\b/);
    outcome = [s.slice(cut).replace(/^Outcome\s*:?\s*/, ""), ...meta.slice(oi + 1)];
    meta = [...meta.slice(0, oi), s.slice(0, cut).replace(/[\s.]+$/, "")];
  }
  // "covers: R2.1, R2.2" becomes chips on the right, and the type pill already says what "why build:" does.
  const covers: string[] = [];
  meta = meta.map((c) => (typeof c === "string" ? c.replace(COVERS, (_, ids: string) => { covers.push(...ids.split(/\s*,\s*/)); return ""; }) : c));
  if (typeof meta[0] === "string") meta[0] = meta[0].replace(/^\s*why(?:\s+[\w+]+)?:\s*/, "");
  // A few ids sit on the right; many get their own line, or they would squeeze the title to a word per line.
  const chips = covers.map((c) => <span key={c} className="req-chip" title={`Covers ${c}`}>{c}</span>);
  const below = covers.length > 3;
  const has = (xs: React.ReactNode[]) => xs.some((x) => (typeof x === "string" ? x.trim() : x));
  return (
    <>
      <span className="step-head">
        <StatusBadge marker={mark ?? "todo"} />
        <span className="step-no">{m[1]}</span>
        <span className="step-title">{title}</span>
        <span className="step-tags">
          {m[2] && <span className="step-repo">{m[2]}</span>}
          {!below && chips}
          {type ? <TypePill type={type} /> : <span className="text-label text-muted">{m[3]}</span>}
          {href && <Link to={href} className="step-open" title={`Open step ${m[1]} on Now`} aria-label={`Open step ${m[1]} on Now`}><ArrowRight className="h-4 w-4" /></Link>}
        </span>
      </span>
      {has(meta) && <span className="step-meta">{meta}</span>}
      {below && <span className="step-covers" aria-label="Covers">{chips}</span>}
      {has(outcome) && <span className="step-outcome" data-step-outcome>{outcome}</span>}
      {lists.length > 0 && <div className="step-tasks">{lists}</div>}
    </>
  );
}

// "Phase 28 — Pane: live" (Plan.md, PlanDone.md) and "[date — ]Phase 28 / Step 12 [build] — title"
// (Implementation.md, ImplementationDone.md): headings drawn with their number and type as chips.
const PHASE_H = /^Phase\s+(\d+)\s*[—–-]\s*(.+)$/;
const STEP_H = /^(?:(\d{4}-\d{2}-\d{2})\s*[—–-]\s*)?Phase\s+(\d+)\s*\/\s*Step\s+([\w.]+)\s*\[([\w+-]+)\]\s*[—–-]\s*(.+)$/;
// The step design's own sections (Implementation.md): small labels, so the step heading stays the title.
const SECTIONS = new Set(["SPEC", "Approach", "Code", "Edge cases", "Tests", "BUILD notes", "Review", "REVIEW notes"]);

/** A heading's content: the chips form for a phase or step heading, else the children as they are. */
export function headingParts(children: React.ReactNode): { kind: "phase" | "step" | "section" | null; body: React.ReactNode } {
  const text = typeof children === "string" ? children : Array.isArray(children) && children.length === 1 && typeof children[0] === "string" ? children[0] : null;
  if (text === null) return { kind: null, body: children };
  const ph = PHASE_H.exec(text);
  if (ph) return { kind: "phase", body: <><span className="h-chip">Phase {ph[1]}</span><span>{ph[2]}</span></> };
  const st = STEP_H.exec(text);
  if (st) {
    const type = TYPES.find((t) => t === st[4]);
    return {
      kind: "step",
      body: <>
        {st[1] && <span className="h-date">{st[1]}</span>}
        <span className="h-chip">P{st[2]} · S{st[3]}</span>
        {type ? <TypePill type={type} /> : <span className="text-label text-muted">{st[4]}</span>}
        <span>{st[5]}</span>
      </>,
    };
  }
  if (SECTIONS.has(text.trim())) return { kind: "section", body: children };
  return { kind: null, body: children };
}

/** "[~] 2.3 text" as a box like the other tasks' checkboxes: GitHub markdown only knows [ ] and [x]. */
function markBox(children: React.ReactNode, mark: "done" | "focus" | "dropped" | undefined): React.ReactNode {
  if (mark !== "focus" && mark !== "dropped") return children;
  const kids = Array.isArray(children) ? children : [children];
  const i = kids.findIndex((c) => typeof c === "string" && c.trim());
  const m = i >= 0 && /^\s*\[[~-]\]\s+(?=\d)/.exec(kids[i] as string);
  if (!m) return children;
  return <><span className="mark-box" role="img" aria-label={mark === "focus" ? "in progress" : "dropped"} />{kids.slice(0, i)}{(kids[i] as string).slice(m[0].length)}{kids.slice(i + 1)}</>;
}

/** A list item, marked by its step marker so Plan.md reads at a glance; a plan step becomes a row. */
function MarkedItem({ node, children, ...props }: { node?: unknown } & React.HTMLAttributes<HTMLElement>) {
  const on = useContext(BlockLines);
  const mark = markOf(node);
  const open = useContext(StepHref);
  const line = (node as { position?: { start?: { line?: number } } } | undefined)?.position?.start?.line;
  const row = stepRow(children, mark, open && line ? open(line) : undefined);
  return (
    <li {...props} {...(mark ? { "data-mark": mark } : {})} {...(row ? { "data-step-row": "" } : {})} {...(on ? lines(node, "li") : {})}>
      {row ?? markBox(children, mark)}
    </li>
  );
}

/** A path in inline code: `design/load.md`, `src/x.ts:12`. Folders and globs stay plain. */
const FILE_RE = /^(?:[\w.@-]+\/)*[\w@-][\w.@-]*\.(?:md|ts|tsx|js|mjs|cjs|py|json|css|html|yml|yaml|toml|sh|txt|sql)(?::(\d+))?$/;

/** Inline code that names a file opens it: a session file on the Files page, code in VS Code, at its line when it has one. */
function FileCode({ text, ...props }: { text: string } & Record<string, unknown>) {
  const m = FILE_RE.exec(text);
  if (!m || !useInRouterContext()) return <code {...props}>{text}</code>;
  return <FileLink text={text} line={m[1]} {...props} />;
}

function FileLink({ text, line, ...props }: { text: string; line?: string } & Record<string, unknown>) {
  const s = /^\/s\/([^/]+)/.exec(useLocation().pathname)?.[1];
  const session = s ? decodeURIComponent(s) : null;
  const path = line ? text.slice(0, text.lastIndexOf(":")) : text;
  const at = useFound(session, path);
  const cfg = useQuery({ queryKey: ["config"], queryFn: () => get<Config>("/api/config"), staleTime: Infinity, enabled: at?.in === "repo" }).data;
  const code = <code {...props}>{text}</code>;
  if (at?.in === "session") return <Link to={`${filePath(session!, at.path)}${line ? `&line=${line}` : ""}`} className="code-link" title={`Open ${at.path}`} data-file-link>{code}</Link>;
  if (at?.in === "repo" && cfg) return <a href={vscodeHref(cfg.vscode, at.abs, Number(line) || undefined)} className="code-link" title={`Open ${path} in VS Code`} data-file-link>{code}</a>;
  return code; // not known yet, or no such file: no link to a page that cannot open
}

const BASE: Components = {
  code({ className, children: c, node: _n, ...props }) {
    const lang = /language-(\w+)/.exec(className ?? "")?.[1];
    if (lang === "mermaid") return <Mermaid code={String(c).trim()} />;
    if (!className && typeof c === "string") return <FileCode text={c} {...props} />;
    return <code className={className} {...props}>{c}</code>;
  },
  pre: function Pre({ children: c, node }) {
    const on = useContext(BlockLines);
    const child = Array.isArray(c) ? c[0] : c;
    const props = (child as { props?: { className?: string; children?: unknown } })?.props;
    const cls = props?.className ?? "";
    if (cls.includes("language-mermaid")) return <div {...(on ? lines(node) : {})}>{c}</div>;
    const lang = /language-([\w+-]+)/.exec(cls)?.[1];
    if (lang) return <div {...(on ? lines(node) : {})}><CodeBlock lang={lang} code={String(props?.children ?? "").replace(/\n$/, "")} /></div>;
    return <pre {...(on ? lines(node) : {})}>{c}</pre>;
  },
  a: ({ href, children: c }) => <a href={href} target="_blank" rel="noreferrer">{c}</a>,
  p: block("p"), li: MarkedItem, h1: block("h1"), h2: block("h2"), h3: block("h3"), h4: block("h4"), h5: block("h5"), h6: block("h6"),
  // Not tr: a comment after one table row would split the table; the whole table maps instead.
  table: block("table"), blockquote: block("blockquote"),
};

export const Markdown = memo(function Markdown({
  children, className, components, lineData, anchors,
}: {
  children: string;
  className?: string;
  /** Overrides (e.g. links that route inside the app). */
  components?: Components;
  /** Put data-ls / data-le (source line range) on each block. */
  lineData?: boolean;
  /** Give headings GitHub-style ids, so `#anchor` links land on them; a map (line → id) when the text is a part of a file. */
  anchors?: boolean | Map<number, string>;
}) {
  const map = useMemo(() => (anchors instanceof Map ? anchors : anchors ? new Map(headings(children).map((h) => [h.line, h.slug])) : null), [anchors, children]);
  return (
    <div className={className ? `prose-g ${className}` : "prose-g"}>
      <BlockLines.Provider value={!!lineData}>
        <Anchors.Provider value={map}>
          <ReactMarkdown remarkPlugins={PLUGINS} components={components ? { ...BASE, ...components } : BASE}>
            {children}
          </ReactMarkdown>
        </Anchors.Provider>
      </BlockLines.Provider>
    </div>
  );
});

const INLINE: Components = {
  p: ({ children: c }) => <>{c}</>,
  a: ({ href, children: c }) => <a href={href} target="_blank" rel="noreferrer" className="text-accent hover:underline">{c}</a>,
};

/** Markdown for one short field (a step title, a journal line): `code`, **bold** and links render inline. */
export const Inline = memo(function Inline({ children, className }: { children: string; className?: string }) {
  return (
    <span className={className ? `md-inline prose-g ${className}` : "md-inline prose-g"} style={{ fontSize: "inherit", lineHeight: "inherit" }}>
      <ReactMarkdown remarkPlugins={PLUGINS} components={INLINE} allowedElements={["p", "code", "strong", "em", "a", "span", "del"]} unwrapDisallowed>
        {children}
      </ReactMarkdown>
    </span>
  );
});
