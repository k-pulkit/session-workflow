// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { beforeAll, expect, it, vi } from "vitest";
import { Stepper } from "@/components/SessionPane";
import { mount, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

const marks = (el: HTMLElement) => [...el.querySelectorAll("[data-stage]")].map((s) => `${s.getAttribute("data-stage")}:${s.getAttribute("data-at")}`);

it("the stepper marks done, current and later stages, and DEBUG as BUILD", async () => {
  const m = await mount(<Stepper type="build" stage="REVIEW" outstanding="commit" />);
  expect(marks(m.el)).toEqual(["SPEC:done", "BUILD:done", "REVIEW:now", "CLOSE:todo"]);
  expect(m.el.textContent).toContain("waits on: commit");
  // Every segment is a centred pill from the shared class, not padding tuned per label.
  expect([...m.el.querySelectorAll("[data-stage]")].every((e) => e.classList.contains("stage-seg"))).toBe(true);
  m.unmount();
  const q = await mount(<Stepper type="quick" stage="BUILD" />);
  expect(marks(q.el)).toEqual(["BUILD:now", "CLOSE:todo"]);
  q.unmount();
  const d = await mount(<Stepper type="build" stage="DEBUG" />);
  expect(marks(d.el)).toEqual(["SPEC:done", "BUILD:now", "REVIEW:todo", "CLOSE:todo"]);
  d.unmount();
});

it("code rows: the review order first with its why, then other noted files by path; kinds distinct, at most 3", async () => {
  const { codeRows } = await import("@/components/SessionPane");
  const note = (file: string, kind: string, weight = "core") => ({ id: file + kind, file, line: 1, side: "new", anchor: "", title: "", weight, flags: [], text: "", links: [], kind }) as never;
  const rows = codeRows({
    order: [{ file: "b.ts", why: "the loop" }, { file: "a.ts", why: "" }],
    notes: [note("b.ts", "risk"), note("b.ts", "core"), note("b.ts", "risk"), note("b.ts", "why"), note("b.ts", "data"), note("z.ts", "note"), note("c.ts", "core")],
  });
  expect(rows.map((r) => [r.file, r.n ?? null, r.why ?? null])).toEqual([["b.ts", 1, "the loop"], ["a.ts", 2, null], ["c.ts", null, null], ["z.ts", null, null]]);
  expect(rows[0]!.kinds).toEqual(["risk", "core", "why"]);
  expect(rows[0]!.count).toBe(5);
  expect(rows[1]!.count).toBe(0);
  expect(rows[0]!.first).toBe("b.tsrisk");
  expect(rows[1]!.first).toBeUndefined();
});

it("visibleSteps folds a list to 4 rows from one before the current one, sliding at the ends", async () => {
  const { visibleSteps } = await import("@/components/SessionPane");
  const ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  expect(visibleSteps(ten, 0)).toEqual([0, 1, 2, 3]);
  expect(visibleSteps(ten, 9)).toEqual([6, 7, 8, 9]);
  expect(visibleSteps(ten, 5)).toEqual([4, 5, 6, 7]);
  expect(visibleSteps(ten, -1)).toEqual([0, 1, 2, 3]);
  expect(visibleSteps([0, 1, 2, 3], 2)).toEqual([0, 1, 2, 3]);
});

const card = (id: string, step: string, kind: string, at: string, more = {}) => ({ id, step, file: "src/a.ts", line: 1, side: "new", anchor: "", title: `${step} ${id}`, weight: "core", flags: [], text: "t", links: [], kind, at, ...more });

/** Mounts `el` with /api/cards answering `cards`, and /api/notes `notes`, and every other route null. */
async function withCards(cards: unknown[], el: ReactElement, notes: unknown = null) {
  globalThis.fetch = (async (u: string) => new Response(JSON.stringify(String(u).includes("/api/cards") ? cards : String(u).includes("/api/notes") ? notes : null))) as typeof fetch;
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { MemoryRouter } = await import("react-router-dom");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, m: await mount(<QueryClientProvider client={qc}><MemoryRouter>{el}</MemoryRouter></QueryClientProvider>) };
}

it("the Cards tab keeps the order the agent posted; labels filter without renumbering", async () => {
  const { CardFeed } = await import("@/components/PaneCards");
  const T = "2026-12-11T12:00:00Z";
  const { m } = await withCards([
    card("n10", "P2/S2", "risk", T), card("n2", "P2/S2", "why", T), card("n11", "P2/S2", "note", "2026-12-11T13:00:00Z"), card("n1", "P2/S1", "core", "2026-12-11T09:00:00Z"),
  ], <CardFeed session="order" step="P2/S2" />);
  await waitFor(() => m.el.querySelector("[data-feed-card]"), "the cards");
  const ids = () => [...m.el.querySelectorAll("[data-feed-card]")].map((x) => x.getAttribute("data-feed-card"));
  const click = (q: string) => act(async () => m.el.querySelector<HTMLButtonElement>(q)!.click());
  expect(ids()).toEqual(["P2-S2#n2", "P2-S2#n10", "P2-S2#n11"]);
  await click("[data-feed-filter=risk]");
  expect(ids()).toEqual(["P2-S2#n10"]);
  expect(m.el.querySelector("[data-feed-card]")!.textContent).toMatch(/^2risk/);
  await click("[data-feed-filter=all]");
  expect(ids()).toHaveLength(3);
  await click("[data-feed-scope=all]");
  expect(ids()).toEqual(["P2-S1#n1", "P2-S2#n2", "P2-S2#n10", "P2-S2#n11"]);
  expect([...m.el.querySelectorAll("[data-feed-step]")].map((x) => x.textContent)).toEqual(["P2/S1", "P2/S2"]);
  m.unmount();
});

it("the Cards tab draws the last 40 of a long session, earlier ones on request", async () => {
  const { CardFeed } = await import("@/components/PaneCards");
  const { m } = await withCards(Array.from({ length: 50 }, (_, i) => card(`n${i + 1}`, "P1/S1", "core", "2026-12-11T12:00:00Z")), <CardFeed session="long" step="P1/S1" />);
  await waitFor(() => m.el.querySelector("[data-feed-card]"), "the cards");
  expect(m.el.querySelectorAll("[data-feed-card]")).toHaveLength(40);
  const more = m.el.querySelector<HTMLButtonElement>("[data-feed-earlier]")!;
  expect(more.textContent).toBe("Show 10 earlier");
  await act(async () => more.click());
  expect(m.el.querySelectorAll("[data-feed-card]")).toHaveLength(50);
  m.unmount();
});

it("the reader walks the step's cards with the buttons and its own arrow keys, and stays put when a card arrives", async () => {
  const { CardReader } = await import("@/components/PaneCards");
  const cards = [card("n1", "P2/S2", "why", "2026-12-11T12:00:00Z"), card("n2", "P2/S2", "risk", "2026-12-11T12:01:00Z"), card("n1", "P2/S1", "core", "2026-12-11T09:00:00Z")];
  const { m, qc } = await withCards(cards, <CardReader session="walk" step="P2/S2" />);
  const at = () => m.el.querySelector("[data-pane-reader]")?.getAttribute("data-pane-reader");
  const pos = () => m.el.querySelector("[data-reader-pos]")?.textContent;
  await waitFor(() => at() === "P2-S2#n1", "the first card");
  expect(pos()).toBe("1 of 2");
  await act(async () => m.el.querySelector<HTMLButtonElement>("[aria-label='Next card']")!.click());
  expect(at()).toBe("P2-S2#n2");
  const page = vi.fn();
  window.addEventListener("keydown", page);
  await act(async () => m.el.querySelector("[aria-label='Next card']")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  window.removeEventListener("keydown", page);
  expect(at()).toBe("P2-S2#n1");
  expect(page).not.toHaveBeenCalled(); // the page's own cards do not move with it
  await act(async () => { qc.setQueryData(["cards", "walk"], [card("n0", "P2/S2", "core", "2026-12-11T11:00:00Z"), ...cards]); });
  await waitFor(() => pos() === "2 of 3", "the new count");
  expect(at()).toBe("P2-S2#n1");
  m.unmount();
});

it("the reader ignores a file row of another step, and leaves the arrow keys to the code window", async () => {
  const { CardReader } = await import("@/components/PaneCards");
  const c = [card("n1", "P2/S2", "why", "2026-12-11T12:00:00Z"), card("n2", "P2/S2", "why", "2026-12-11T12:01:00Z")];
  const notes = { step: "P2/S2", brief: "", repo: "", route: [], order: [], commits: [], notes: c };
  const scroll = vi.fn();
  const old = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  const { m } = await withCards(c, <CardReader session="keep" step="P2/S2" want={{ key: "P2-S1#n1", at: 1 }} />, notes);
  const at = () => m.el.querySelector("[data-pane-reader]")?.getAttribute("data-pane-reader");
  const peek = await waitFor(() => m.el.querySelector(".peek-body"), "the code");
  expect(at()).toBe("P2-S2#n1");
  expect(scroll).not.toHaveBeenCalled();
  await act(async () => peek.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
  expect(at()).toBe("P2-S2#n1");
  Element.prototype.scrollIntoView = old;
  m.unmount();
});

it("a code card shows the line its code is on now, not the line it was written for", async () => {
  const { CardReader, CardFeed } = await import("@/components/PaneCards");
  const c = card("n1", "P2/S2", "why", "2026-12-11T12:00:00Z", { line: 263 });
  const notes = { step: "P2/S2", brief: "", repo: "", route: [], order: [], commits: [], notes: [{ ...c, line: 272 }] };
  const { m } = await withCards([c], <><CardReader session="line" step="P2/S2" /><CardFeed session="line" step="P2/S2" /></>, notes);
  const where = (q: string) => m.el.querySelector(`${q} [data-card-where]`)?.textContent;
  await waitFor(() => where("[data-pane-reader]") === "a.ts:272", "the placed line");
  expect(where("[data-feed-card]")).toBe("a.ts"); // no line it has not checked
  await act(async () => m.el.querySelector<HTMLButtonElement>("[data-feed-code]")!.click());
  await waitFor(() => where("[data-feed-card]") === "a.ts:272", "the line, once its code is open");
  m.unmount();
});

it("file rows: each file once, with its line counts; the working tree counts only for the step in focus", async () => {
  const { fileRows } = await import("@/components/SessionPane");
  const n = (id: string, file: string) => ({ id, file, line: 1, side: "new", anchor: "", title: "", weight: "core", flags: [], text: "", links: [], kind: "core" });
  const g = { step: "P1/S1", brief: "", repo: "", route: [], commits: ["abcdef1"], order: [{ file: "b.ts", why: "first" }], notes: [n("n1", "b.ts"), { ...n("n2", "Plan.md"), in: "session" }],
    changed: [{ path: "a.ts", add: 5, del: 1 }, { path: "b.ts", add: 2, del: 0 }], dirty: [{ path: "a.ts", add: 1, del: 0 }, { path: "old.ts", add: 0, del: 9, gone: true }] } as never;
  const live = fileRows(g, true);
  expect(live.map((r) => [r.file, r.add, r.del, r.fresh])).toEqual([["b.ts", 2, 0, false], ["a.ts", 6, 1, true], ["old.ts", 0, 9, true]]);
  expect(live[2]!.gone).toBe(true);
  expect(fileRows(g, false).map((r) => [r.file, r.add])).toEqual([["b.ts", 2], ["a.ts", 5]]);
});

it("checklist notes mark paths, line refs and calls as code", async () => {
  const { codePaths } = await import("@/components/SessionPane");
  expect(codePaths("seed_release (:46) creates; see engine/state/x.py and batch_get(ids)")).toBe("seed_release `(:46)` creates; see `engine/state/x.py` and `batch_get(ids)`");
});
