import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { canComment } from "../src/shared/rules.js";
import { insertComment } from "../src/server/writes.js";
import { blockLines } from "../web/src/lib/blocks.js";
import { makeRoot } from "./helpers.js";

/** Renders like the file reader does: each block carries data-ls / data-le. */
function render(md: string): string {
  const tags = ["p", "li", "h1", "h2", "h3", "table", "blockquote", "pre"] as const;
  const components = Object.fromEntries(
    tags.map((t) => [t, ({ node, children }: { node?: unknown; children?: ReactNode }) => createElement(t, blockLines(node, t) as Record<string, unknown>, children)]),
  );
  return renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], components }, md));
}

/** data-le of the innermost block whose rendered text contains `needle` (what a selection there maps to). */
function endLineOf(html: string, needle: string): number {
  const re = /<(\w+) data-ls="(\d+)" data-le="(\d+)">/g;
  let best = -1;
  for (const m of html.matchAll(re)) {
    const start = m.index! + m[0].length;
    const close = html.indexOf(`</${m[1]}>`, start);
    const nextOpen = html.slice(start).search(/<(p|li|h\d|table|blockquote|pre) data-ls/);
    const own = html.slice(start, nextOpen >= 0 ? Math.min(close, start + nextOpen) : close);
    if (own.includes(needle)) best = Number(m[3]);
  }
  if (best < 0) throw new Error(`not found: ${needle}`);
  return best;
}

const DOC = [
  "# Title",                       // 1
  "",                              // 2
  "First paragraph line one",      // 3
  "and line two.",                 // 4
  "",                              // 5
  "- parent item",                 // 6
  "  - child item",                // 7
  "- second item",                 // 8
  "  wrapped onto two lines",      // 9
  "",                              // 10
  "> quoted text",                 // 11
  "",                              // 12
  "| a | b |",                     // 13
  "|---|---|",                     // 14
  "| 1 | 2 |",                     // 15
  "",                              // 16
  "```",                           // 17
  "code",                          // 18
  "```",                           // 19
  "Last paragraph.",               // 20
].join("\n");

describe("selection to source line, then insertion (react-markdown positions)", () => {
  const html = render(DOC);
  const cases: [string, number, string][] = [
    ["First paragraph line one", 4, "p"],
    ["parent item", 6, "li"],
    ["child item", 7, "li"],
    ["second item", 9, "li"],
    ["quoted text", 11, "blockquote"],
    ["Title", 1, "h1"],
    ["Last paragraph.", 20, "p"],
  ];
  for (const [needle, line, tag] of cases) {
    it(`a selection in "${needle}" maps to line ${line} and the comment renders in that ${tag}`, () => {
      expect(endLineOf(html, needle)).toBe(line);
      const out = insertComment(DOC, line, "fix this");
      const again = render(out.text);
      // The comment shows inside the same block, or right after it as its own paragraph.
      const where = endLineOf(again, "[COMMENT: fix this]");
      expect(out.text.split("\n")[out.line - 1].replace(/^\s*>\s?/, "").trim()).toBe("[COMMENT: fix this]");
      if (tag === "li" || tag === "blockquote") expect(endLineOf(again, needle)).toBe(where);
    });
  }

  it("keeps a nested list under its parent when the parent gets a comment", () => {
    const out = insertComment(DOC, 6, "c");
    expect(out.text.split("\n").slice(5, 8)).toEqual(["- parent item", "  [COMMENT: c]", "  - child item"]);
    expect(render(out.text)).toMatch(/<li[^>]*>parent item\n\[COMMENT: c\]\n<ul>/);
  });

  it("puts a table comment after the whole table, as its own paragraph", () => {
    expect(endLineOf(html, "<td>1</td>")).toBe(15);
    const out = insertComment(DOC, 15, "t");
    expect(out.text.split("\n").slice(14, 18)).toEqual(["| 1 | 2 |", "", "[COMMENT: t]", ""]);
    expect(render(out.text)).toContain("<p data-ls=\"17\" data-le=\"17\">[COMMENT: t]</p>");
    // The blank line after the table already separates what follows, so only two lines are added.
    expect(out).toMatchObject({ line: 17, inserted: 2 });
  });

  it("puts a code block comment after the closing fence with blank lines", () => {
    const out = insertComment(DOC, 19, "k");
    expect(out.text.split("\n").slice(18, 22)).toEqual(["```", "", "[COMMENT: k]", ""]);
  });

  it("adds no trailing blank at the end of the file", () => {
    const out = insertComment(DOC, 20, "e");
    expect(out.text.endsWith("Last paragraph.\n\n[COMMENT: e]")).toBe(true);
  });

  it("refuses a line outside the file", () => {
    expect(() => insertComment(DOC, 0, "x")).toThrow();
    expect(() => insertComment(DOC, 21, "x")).toThrow();
  });
});

describe("canComment", () => {
  it("allows session markdown, owned docs included, never the journal, archives or lenses", () => {
    for (const ok of ["drafts/x.draft.md", "learnings/a/b.md", "Spec.md", "notes.md", "Plan.md", "Design.md", "reference.md", "other/x.md"]) expect(canComment(ok), ok).toBe(true);
    for (const bad of ["Journal.md", "PlanDone.md", "lenses/x.md", "archive/2026/x.md", "drafts/x.txt", "drafts/.pending-review.md", "../x.md", "drafts/../Plan.md", ""]) {
      expect(canComment(bad), bad).toBe(false);
    }
  });
});

describe("POST /api/comment and /api/pending-review", () => {
  const DRAFT = "## Notes\n\nA paragraph.\n\n- item one\n- item two\n";

  async function load(req: ReturnType<typeof makeRoot>["req"], p: string) {
    return (await (await req(`/api/file?s=demo&p=${encodeURIComponent(p)}`)).json()) as { text: string; mtime: number };
  }

  it("inserts the comment and returns the new line and mtime", async () => {
    const { req, sess } = makeRoot({ "drafts/n.draft.md": DRAFT });
    const f = await load(req, "drafts/n.draft.md");
    const r = await req("/api/comment", { s: "demo", p: "drafts/n.draft.md", line: 5, mtime: f.mtime, comment: "split\nthis [now]" });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ line: 6, inserted: 1 });
    expect(readFileSync(join(sess, "drafts/n.draft.md"), "utf8").split("\n")[5]).toBe("  [COMMENT: split this (now)]");
  });

  it("refuses a stale file", async () => {
    const { req } = makeRoot({ "drafts/n.draft.md": DRAFT });
    const f = await load(req, "drafts/n.draft.md");
    const r = await req("/api/comment", { s: "demo", p: "drafts/n.draft.md", line: 3, mtime: f.mtime - 5, comment: "x" });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/changed since/);
  });

  it("refuses owned files, lenses, escapes and symlinks", async () => {
    const { req, sess, root } = makeRoot({ "lenses/l.md": "x", "notes.md": "n", "drafts/n.draft.md": DRAFT });
    symlinkSync(join(root, "secret.txt"), join(sess, "drafts", "out.md"));
    symlinkSync(join(sess, "notes.md"), join(sess, "alias.md"));
    for (const p of ["Plan.md", "Journal.md", "Design.md", "lenses/l.md", "../../../secret.md", "drafts/out.md", "alias.md", "drafts/../Plan.md"]) {
      const r = await req("/api/comment", { s: "demo", p, line: 1, mtime: 0, comment: "x" });
      expect(r.status, p).toBe(400);
    }
    expect(readFileSync(join(root, "secret.txt"), "utf8")).toBe("outside");
  });

  it("writes drafts/.pending-review.md and appends on a second send", async () => {
    const { req, sess } = makeRoot({ "drafts/n.draft.md": DRAFT });
    const items = [{ p: "drafts/n.draft.md", line: 6, quote: 'item "one"\n', comment: "split this" }];
    const r = await (await req("/api/pending-review", { s: "demo", items })).json();
    expect(r).toEqual({ path: "drafts/.pending-review.md", count: 1 });
    await req("/api/pending-review", { s: "demo", items: [{ ...items[0], line: 3, comment: "second" }] });
    const text = readFileSync(join(sess, "drafts/.pending-review.md"), "utf8");
    expect(text.match(/^# Pending review/gm)).toHaveLength(1);
    expect(text).toContain("- `drafts/n.draft.md` line 6: \"item 'one'\" -> split this");
    expect(text).toContain("line 3:");
    for (const bad of [[], [{ p: "Journal.md", line: 1, quote: "", comment: "" }], [{ p: "drafts/n.draft.md", line: 0, quote: "", comment: "" }]]) {
      expect((await req("/api/pending-review", { s: "demo", items: bad })).status).toBe(400);
    }
  });
});
