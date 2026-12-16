// @vitest-environment jsdom
// The four main tabs answering one question each, and the links between them.
import { act } from "react";
import { beforeAll, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { routes } from "@/routes";
import { outlineOf } from "@/components/Outline";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

const PLAN = `# Plan — demo

## Phase 1 — First

- [x] Step 1 [build]: land files — why: x. design: [load](design/load.md#landing)
- [~] Step 2 [build]: load files — why: y. design: [load § Guard](design/load.md#guard)

## Phase 2 — Second

- [ ] Step 1 [quick]: docs — why quick: z

## Phase 3 — Third

- [ ] Step 1 [build]: replay — why: r
`;
const FILES = {
  "Plan.md": PLAN,
  "design/load.md": "# Load\n\n## Landing\n\nHow files land.\n\n## Guard\n\nA count check.\n",
  "Implementation.md": "# Implementation\n\n## Phase 1 / Step 2 [build] — load files\nRepo: .\nStatus: BUILD\n\n### SPEC\n1. Stop on a bad file? → No.\n\n### Code\n- `a.py` `f` (agent): x.\n\n### Tests\nA → b.\n",
};
async function open(path: string, files: Record<string, string> = FILES) {
  serveFrom(files);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const m = await mount(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  return m;
}

it("Plan: a step's arrow opens that step on Now, and the outline lists the phases", async () => {
  const m = await open("/s/demo/plan");
  await waitFor(() => m.el.querySelectorAll("a.step-open").length === 4, "the step links");
  const href = m.el.querySelectorAll("a.step-open")[2]!.getAttribute("href")!;
  expect(href).toBe("/s/demo/now?file=Plan.md&line=10");
  expect([...m.el.querySelectorAll("[data-outline] button")].map((b) => b.textContent)).toEqual(["1First", "2Second", "3Third"]);
  m.unmount();
});

it("Implementation: the stage, what is settled, and links to the design section and Now", async () => {
  const m = await open("/s/demo/implementation");
  const card = await waitFor(() => m.el.querySelector("[data-build-summary]"), "the summary");
  expect(card.querySelector("[aria-current=step]")!.getAttribute("data-stage")).toBe("BUILD");
  expect(card.textContent).toContain("1 question settled");
  expect([...card.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/s/demo/design?topic=design%2Fload.md#guard", "/s/demo/now?step=P1%2FS2"]);
  m.unmount();
});

it("Design: the steps that use a topic, each opening on Now; a topic no step links has no row", async () => {
  const m = await open("/s/demo/design", { ...FILES, "design/zoo.md": "# Zoo\n" });
  await waitFor(() => m.el.querySelector("[data-used-by]"), "the steps");
  expect([...m.el.querySelectorAll("[data-used-by]")].map((a) => [a.getAttribute("data-used-by"), a.getAttribute("href")])).toEqual([["P1/S1", "/s/demo/now?step=P1%2FS1"], ["P1/S2", "/s/demo/now?step=P1%2FS2"]]);
  m.unmount();
  const z = await open("/s/demo/design?topic=design%2Fzoo.md", { ...FILES, "design/zoo.md": "# Zoo\n" });
  await waitFor(() => z.el.querySelector("[data-inline-doc] h1")?.textContent === "Zoo", "the other topic");
  expect(z.el.querySelector("[data-used-by-list]")).toBeNull();
  z.unmount();
});

it("Now: the agent's live task shows for a running turn on this step only", async () => {
  const turn = (over: object) => ({ ...FILES, "turn.json": JSON.stringify({ version: 1, at: "2026-12-01T10:00:00Z", conversation: "c", session: "demo", step: "P1/S2", stage: "BUILD", rules: null, wrap: null, plan: [{ text: "Write the loop", state: "done" }, { text: "Add the guard", state: "now" }, { text: "Run the tests", state: "todo" }], ...over }) });
  const m = await open("/s/demo/now", turn({}));
  const row = await waitFor(() => m.el.querySelector("[data-agent-now]"), "the live task");
  expect(row.textContent).toBe("Agent: Add the guardTask 2 of 3");
  // While it works there is nothing to say: no words to copy.
  expect(m.el.querySelector("[data-your-move]")!.textContent).toContain("Wait: the agent is working");
  expect(m.el.querySelector("[data-your-move] .copy-chip")).toBeNull();
  m.unmount();
  for (const over of [{ step: "P1/S1" }, { wrap: { recap: "x", next: [] } }, { interrupted: true }]) {
    const o = await open("/s/demo/now", turn(over));
    await waitFor(() => o.el.querySelector("[data-your-move]"), "the step card");
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(o.el.querySelector("[data-agent-now]")).toBeNull();
    o.unmount();
  }
});

it("outlineOf: archive entries by number and title; short files have none; fences are skipped", () => {
  const done = ["2026-12-09 — Phase 1 / Step 1 [build] — takes mode", "Phase 1 / Step 2 [quick] — docs", "Phase 2 / Step 1 [build] — tools"].map((h) => `## ${h}\n\n### SPEC\n`).join("\n");
  expect(outlineOf(done).map((i) => [i.num, i.label])).toEqual([["1.1", "takes mode"], ["1.2", "docs"], ["2.1", "tools"]]);
  expect(outlineOf("## A\n\n## B\n\n```\n## C\n```\n")).toEqual([]);
});

it("Journal: a step named in a line opens on Now; Files with nothing picked lists what changed last, design topics too", async () => {
  const m = await open("/s/demo/journal", { ...FILES, "Journal.md": "# J\n\n- [2026-12-01 10:00] code: Phase 1/Step 2 [build] done: `x` works; mode loop.\n- [2026-12-01 11:00] note: nothing here\n" });
  const a = await waitFor(() => m.el.querySelector("li[id^=jl-] a"), "the step link");
  expect([a.textContent, a.getAttribute("href")]).toEqual(["Phase 1/Step 2", "/s/demo/now?step=P1%2FS2"]);
  expect(m.el.querySelectorAll("li[id^=jl-] a").length).toBe(1);
  m.unmount();
  const f = await open("/s/demo/file");
  await waitFor(() => f.el.querySelector("[data-recent-files]")?.textContent?.includes("design/load.md"), "the recent files");
  expect(f.el.querySelector("[aria-label='Session files']")!.textContent).toContain("load.md");
  f.unmount();
});

it("Design: an anchor with a stray % opens the topic instead of crashing the page", async () => {
  const m = await open("/s/demo/design?topic=design%2Fload.md#50%-done", FILES);
  await waitFor(() => m.el.querySelector("[data-inline-doc] h1"), "the topic");
  m.unmount();
});
