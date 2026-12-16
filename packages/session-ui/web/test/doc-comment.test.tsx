// @vitest-environment jsdom
import { act } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeAll, expect, it } from "vitest";
import { routes } from "@/routes";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

const PLAN = "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up\n\n## Phase 2 — Next\n\nSecond phase text here.\n## Phase 3 — Later\n";

async function page(url: string, files: Record<string, string>) {
  const ws = serveFrom(files);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const m = await mount(<QueryClientProvider client={qc}><RouterProvider router={createMemoryRouter(routes, { initialEntries: [url] })} /></QueryClientProvider>);
  return { ws, m };
}

/** Selects the text of the rendered block holding `needle`, then releases the mouse. */
function select(root: HTMLElement, needle: string) {
  const el = [...root.querySelectorAll<HTMLElement>("[data-le]")].filter((e) => e.textContent?.includes(needle)).pop()!;
  const r = document.createRange();
  r.selectNodeContents(el);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} }) as DOMRect;
  act(() => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
}

it("on the Plan tab, a comment under a part after a card lands after the right line", async () => {
  const cards = JSON.stringify({ step: "PLAN", brief: "", repo: "", next_id: 2, commits: [], order: [], notes: [{ id: "n1", file: "Plan.md", line: 5, side: "new", anchor: "- [x] Step 1 [quick]: set up", title: "Why step 1", weight: "minor", flags: [], text: "why step 1", links: [], stale: false, at: "2026-12-13T00:00:00Z", kind: "why", who: "session-plan", in: "session" }] });
  const { ws, m } = await page("/s/demo/plan", { "Plan.md": PLAN, "notes/PLAN.json": cards });
  await waitFor(() => m.el.textContent?.includes("Second phase text here."), "the plan");
  // The card splits Plan.md into parts, so the second part's data-le counts from its own start.
  expect(m.el.querySelectorAll("[data-from]").length).toBeGreaterThan(1);
  select(m.el, "Second phase text here.");
  const btn = await waitFor(() => [...document.querySelectorAll<HTMLButtonElement>("[data-comment-ui] button")].find((b) => b.textContent === "Comment"), "the Comment button");
  act(() => btn.click());
  const ta = await waitFor(() => document.querySelector<HTMLTextAreaElement>("[data-comment-ui] textarea"), "the comment box");
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => { set.call(ta, "say why"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => [...document.querySelectorAll<HTMLButtonElement>("[data-comment-ui] button")].find((b) => b.textContent === "Save")!.click());
  await waitFor(() => readFileSync(join(ws.sess, "Plan.md"), "utf8").includes("[COMMENT: say why]"), "the comment in Plan.md");
  const lines = readFileSync(join(ws.sess, "Plan.md"), "utf8").split("\n");
  // A heading follows the paragraph directly, so an off-by-one would put the comment under the heading.
  const at = lines.indexOf("Second phase text here.");
  expect(lines.slice(at, at + 5)).toEqual(["Second phase text here.", "", "[COMMENT: say why]", "", "## Phase 3 — Later"]);
  expect(readFileSync(join(ws.sess, "Journal.md"), "utf8")).toContain("(user) commented on Plan.md");
  m.unmount();
});

it("the file page has no Edit button any more", async () => {
  const { m } = await page("/s/demo/file?p=Plan.md", { "Plan.md": PLAN });
  await waitFor(() => m.el.textContent?.includes("Second phase"), "the file");
  expect([...m.el.querySelectorAll("button")].some((b) => b.textContent === "Edit")).toBe(false);
  m.unmount();
});
