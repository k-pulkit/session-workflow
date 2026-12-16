// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeAll, expect, it } from "vitest";
import { DesignTab, NowPage } from "@/pages/Now";
import { targetPath } from "@/lib/api";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

const PLAN = "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up. Outcome 2026-01-01: commit abc1234\n- [~] Step 2 [build]: parse things\n- [ ] Step 3 [build]: render\n";
const FOCUS = "## Phase 1 / Step 2 [build] — parse things\nStatus: BUILD, hole not yet filled\n\n### SPEC\n1. Which parser? → hand-rolled\n";
const DONE = "# Done\n\n## 2026-01-01 — Phase 1 / Step 1 [quick] — set up\nStatus: REVIEW, last batch committed\n\n### SPEC\n1. x → y\n";
const FILES = { "Plan.md": PLAN, "Implementation.md": `# I\n\n${FOCUS}`, "ImplementationDone.md": DONE };

async function render(files: Record<string, string>, at: string) {
  serveFrom(files);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return mount(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/s/:session/now" element={<NowPage />} />
          <Route path="/s/:session/design" element={<DesignTab />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const title = (el: HTMLElement) => el.querySelector("[data-step-view] h1")?.textContent;

it("Now: the plan, the step in focus with your move, its docs as tabs, and its files", async () => {
  const m = await render(FILES, "/s/demo/now");
  await waitFor(() => m.el.querySelector('[data-doc-tab="Implementation.md"]'), "the step's doc tabs");
  expect(title(m.el)).toContain("parse things");
  expect(m.el.querySelectorAll("h1")).toHaveLength(1);
  expect(m.el.querySelector("[data-plan-rail] [aria-current=step]")!.getAttribute("data-step")).toBe("P1/S2");
  // A plan row shows the whole title; the phase header counts its steps.
  const row = m.el.querySelector<HTMLElement>("[data-plan-rail] [aria-current=step]")!;
  expect(row.getAttribute("title")).toContain("parse things");
  expect(row.querySelector(".truncate")).toBeNull();
  expect(m.el.querySelector("[data-plan-rail] [data-phase-count]")!.textContent).toBe("1/3");
  expect(m.el.querySelector("[data-your-move]")).not.toBeNull();
  // Implementation first, the plan line last; no files and no cards, so no tabs for them.
  expect([...m.el.querySelectorAll("[data-doc-tab]")].map((b) => b.textContent)).toEqual(["Implementation", "Plan"]);
  expect(m.el.querySelector("[data-doc-tab][aria-pressed=true]")!.textContent).toBe("Implementation");
  // Each fact once: the step's title as a heading, the stage, the move.
  await waitFor(() => m.el.querySelector("[data-doc-panel]")?.textContent?.includes("Which parser?"), "the Implementation part");
  expect([...m.el.querySelectorAll("h1, h2, h3")].filter((h) => h.textContent!.includes("parse things"))).toHaveLength(1);
  expect(m.el.querySelectorAll("[data-stepper]")).toHaveLength(1);
  expect(m.el.querySelectorAll("[data-your-move]")).toHaveLength(1);
  m.unmount();
});

it("a click on a finished step shows its outcome and no move; an unknown ?step= shows the step in focus", async () => {
  const m = await render({ ...FILES, "Plan.md": PLAN }, "/s/demo/now?step=P9/S9");
  await waitFor(() => title(m.el)?.includes("parse things"), "the focus step");
  const row = m.el.querySelector<HTMLButtonElement>('[data-step="P1/S1"]')!;
  await act(async () => row.click());
  await waitFor(() => title(m.el)?.includes("set up"), "the finished step");
  expect(m.el.querySelector("[data-step-view]")!.textContent).toContain("commit abc1234");
  expect(m.el.querySelector("[data-your-move]")).toBeNull();
  expect(m.el.querySelector("[data-turn]")).toBeNull();
  m.unmount();
});

it("with nothing in focus, Now shows the next step and the phrase to start it", async () => {
  const m = await render({ "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up\n- [ ] Step 2 [build]: parse things\n" }, "/s/demo/now");
  await waitFor(() => title(m.el), "the step");
  expect(title(m.el)).toContain("parse things");
  expect(m.el.textContent).toContain("design Phase 1 / Step 2");
  m.unmount();
});

it("an old link into ImplementationDone.md lands on that step; Design has no In focus", async () => {
  const m = await render(FILES, "/s/demo/design?file=ImplementationDone.md&line=3");
  await waitFor(() => title(m.el)?.includes("set up"), "the linked step");
  m.unmount();

  const d = await render(FILES, "/s/demo/design");
  await waitFor(() => d.el.textContent?.includes("Feature design"), "the Design page");
  expect(d.el.textContent).not.toContain("In focus");
  d.unmount();

  // An old link naming a design topic by file stays on Design, not Now.
  const t = await render(FILES, "/s/demo/design?file=design%2Fa.md");
  await waitFor(() => t.el.textContent?.includes("Feature design"), "the Design page for a topic link");
  expect(t.el.querySelector("[data-step-view]")).toBeNull();
  t.unmount();
});

it("an old link to a plan line lands on that step", async () => {
  const m = await render(FILES, "/s/demo/now?file=Plan.md&line=7");
  await waitFor(() => title(m.el)?.includes("render"), "the linked step");
  m.unmount();
});

it("targetPath sends step-card and overview targets to Now", () => {
  expect(targetPath("demo", { tab: "design", file: "ImplementationDone.md", line: 3 })).toBe("/s/demo/now?file=ImplementationDone.md&line=3");
  expect(targetPath("demo", { tab: "overview", hash: "session-md" })).toBe("/s/demo/now#session-md");
  expect(targetPath("demo", { tab: "design", file: "design/a.md" })).toContain("/design?topic=");
});

it("Now: before Implementation.md has an entry, the step links its design starter", async () => {
  const m = await render({ "Plan.md": PLAN, "Implementation.md": "# I\n\n_Empty._\n", "drafts/Implementation-P1S2.draft.md": "Status: DRAFT\n" }, "/s/demo/now");
  const link = await waitFor(() => m.el.querySelector("a[data-starter]"), "the starter link");
  expect(link.getAttribute("title")).toBe("drafts/Implementation-P1S2.draft.md");
  expect(link.textContent).toContain("Open the design starter");
  m.unmount();
});

it("withoutStepHeading: cuts the step's heading and keeps the line numbers; other text is left whole", async () => {
  const { withoutStepHeading } = await import("@/components/StepDoc");
  expect(withoutStepHeading({ from: 3, text: "## Phase 1 / Step 2 [build] — x\n\nRepo: ." })).toEqual({ from: 5, text: "Repo: ." });
  expect(withoutStepHeading({ from: 9, text: "## 2026-01-01 — Phase 1 / Step 2 [build] — x\nRepo: ." })).toEqual({ from: 10, text: "Repo: ." });
  const plan = { from: 1, text: "## Phase 1 — Start\n\n- [ ] Step 1" };
  expect(withoutStepHeading(plan)).toBe(plan);
});

it("starterOf: the step's draft in its usual spellings, never another step's", async () => {
  const { starterOf } = await import("@/components/StepView");
  const s = { phase: 1, step: "2" };
  expect(["drafts/Implementation-P1S2.draft.md", "drafts/Implementation-P1-S2.draft.md", "drafts/Implementation-1.2.draft.md"].map((p) => starterOf(p, s))).toEqual([true, true, true]);
  expect(["drafts/Implementation-P1S20.draft.md", "drafts/Implementation-P2S2.draft.md", "drafts/Plan.draft.md"].map((p) => starterOf(p, s))).toEqual([false, false, false]);
});
