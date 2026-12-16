// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeAll, expect, it } from "vitest";
import { FilePage } from "@/pages/File";
import { NowPage } from "@/pages/Now";
import { DocPage } from "@/pages/Doc";
import { cutAfter, linkKey } from "@/lib/cards";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

const PLAN = "# Plan — demo\n\n## Phase 2 — Glue job\n\n- [~] Step 4 [build]: per-entity extract\n";
const LOAD = "# Load\n\nintro line\n\n## Failures\nEach entity alone.\nA failure is logged.\nThe run raises at the end.\n\n## Data\nwatermark is optional\n";
const card = (id: string, extra: object) => ({ id, side: "new", title: id, text: `why ${id}`, links: [], flags: [], ...extra });
const NOTES = JSON.stringify({ step: "P2/S4", commits: [], notes: [
  card("n1", { in: "session", file: "design/load.md", line: 5, anchor: "## Failures", kind: "risk", who: "session-design", title: "Zero rows fail", links: [{ to: "n2", label: "" }] }),
  card("n2", { in: "session", file: "Plan.md", line: 5, anchor: "- [~] Step 4 [build]: per-entity extract", kind: "why", title: "Why a step of its own", links: [{ to: "P2-S4#n1", label: "" }] }),
  card("n3", { file: "glue/extract.py", line: 3, anchor: "x", weight: "attention", title: "No retry on a 429" }),
] });
const FILES = { "Plan.md": PLAN, "design/load.md": LOAD, "notes/P2-S4.json": NOTES };

async function render(at: string, files: Record<string, string> = FILES) {
  serveFrom(files);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return mount(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/s/:session/file" element={<FilePage />} />
          <Route path="/s/:session/now" element={<NowPage />} />
          <Route path="/s/:session/plan" element={<DocPage file="Plan.md" done="PlanDone.md" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("cutAfter: a card sits under its whole block (paragraph, top-level list item, fence)", () => {
  const cut = (t: string, at: number[]) => cutAfter(t, at).map((x) => [x.from, x.text]);
  // Line 6 is in the paragraph 6-8: the cut comes after line 8, not mid-paragraph.
  expect(cutAfter(LOAD, [6]).map((x) => x.from)).toEqual([1, 9]);
  // A heading: right under it.
  expect(cutAfter(LOAD, [5]).map((x) => x.from)).toEqual([1, 6]);
  // A nested item: under its top-level item, so the next part never starts indented.
  expect(cut("- a\n  - b\n  - c\n- d", [2])).toEqual([[1, "- a\n  - b\n  - c"], [4, "- d"]]);
  // Inside a fence: after the closing fence.
  expect(cut("x\n```\n1\n2\n```\ny", [3])).toEqual([[1, "x\n```\n1\n2\n```"], [6, "y"]]);
  // A top-level item keeps its indented body across a blank line (review finding).
  expect(cut("- a\n\n    para\n- b", [1])).toEqual([[1, "- a\n\n    para"], [4, "- b"]]);
  expect(cut("1. run\n\n   ```bash\n   x\n   ```\n2. next", [1]).map((x) => x[0])).toEqual([1, 6]);
  // Past the end (a shrunk file): one part, the card goes under it.
  expect(cutAfter("a\nb", [9]).length).toBe(1);
  expect(linkKey("n3", "P2/S4")).toBe("P2-S4#n3");
  expect(linkKey("p3-s1#n2", "P2/S4")).toBe("P3-S1#n2");
});

it("File page: the whole text with cards in place, focus, links to the doc tab, fold and Cards off", async () => {
  const m = await render("/s/demo/file?p=design/load.md&card=P2-S4%23n1");
  const doc = await waitFor(() => m.el.querySelector("[data-inline-doc]"), "the inline doc");
  expect(doc.textContent).toContain("The run raises at the end.");
  const c = doc.querySelector("[data-card]")!;
  expect(c.getAttribute("data-card")).toBe("P2-S4#n1");
  // Right under the "## Failures" heading, before the paragraph under it.
  expect(c.closest(".cards-under")!.previousElementSibling!.textContent).toMatch(/Failures$/);
  expect(c.getAttribute("data-focused")).toBe("1");
  expect(m.el.querySelector("[data-card-count]")!.textContent).toBe("card 1 of 1");
  const link = c.querySelector("a")!;
  expect(link.textContent).toContain("Why a step of its own (Plan.md)");
  expect(link.getAttribute("href")).toBe("/s/demo/plan?card=P2-S4%23n2");
  // Fold the card: one row left.
  await act(async () => c.querySelector("button")!.click());
  expect(c.getAttribute("data-folded")).toBe("1");
  expect(c.textContent).not.toContain("why n1");
  // Cards off: the text stays, the cards go.
  const off = [...m.el.querySelectorAll("button")].find((b) => b.textContent === "Off")!;
  await act(async () => off.click());
  expect(m.el.querySelector("[data-card]")).toBeNull();
  expect(m.el.querySelector("[data-inline-doc]")!.textContent).toContain("Each entity alone.");
  const on = [...m.el.querySelectorAll("button")].find((b) => b.textContent === "Cards")!;
  await act(async () => on.click());
  m.unmount();
});

it("Now: the Cards tab lists the cards in the documents, each linking where it sits, over the code trail", async () => {
  const m = await render("/s/demo/now?step=P2%2FS4&tab=code%3ACode");
  const list = await waitFor(() => m.el.querySelector("[data-step-cards]"), "the step's cards");
  expect(m.el.querySelector("[data-doc-tab='code:Code']")!.textContent).toBe("Cards3");
  const hrefs = [...list.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(hrefs).toHaveLength(2);
  expect(hrefs[0]).toContain("/now?step=P2%2FS4&card=P2-S4%23n1");
  await waitFor(() => m.el.querySelector("[data-trail-card=n3]"), "the code card on the trail");
  m.unmount();
});

it("Now: a code card link opens the trail at that card; the Changed files tab shows its note", async () => {
  const m = await render("/s/demo/now?step=P2%2FS4&card=P2-S4%23n3");
  const on = await waitFor(() => m.el.querySelector("[data-trail-card]"), "the trail");
  expect(on.getAttribute("data-trail-card")).toBe("n3");
  await act(async () => m.el.querySelector<HTMLButtonElement>("[data-doc-tab=files]")!.click());
  const row = await waitFor(() => m.el.querySelector('[data-step-files] [id="card-P2-S4#n3"]'), "the file's note");
  expect(row.textContent).toContain("risk");
  m.unmount();
});

it("Plan tab: the whole file, its card under the step line, and ← → step through the cards", async () => {
  const m = await render("/s/demo/plan");
  const c = await waitFor(() => m.el.querySelector('[data-doc-page="Plan.md"] [data-card]'), "the plan's card");
  expect(c.getAttribute("data-card")).toBe("P2-S4#n2");
  expect(c.closest(".cards-under")!.previousElementSibling!.querySelector(".step-title")!.textContent).toBe("per-entity extract");
  expect(m.el.querySelector("[data-card-count]")!.textContent).toBe("1 card");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })));
  expect(c.getAttribute("data-focused")).toBe("1");
  expect(m.el.querySelector("[data-card-count]")!.textContent).toBe("card 1 of 1");
  m.unmount();
});

it("arrow keys are left alone on a page with no cards or with cards off", async () => {
  const m = await render("/s/demo/file?p=Plan.md");
  await waitFor(() => m.el.querySelector("[data-card]"), "the plan's card");
  const off = [...m.el.querySelectorAll("button")].find((b) => b.textContent === "Off")!;
  await act(async () => off.click());
  const e = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  await act(async () => window.dispatchEvent(e));
  expect(e.defaultPrevented).toBe(false);
  expect(m.el.querySelector("[data-card]")).toBeNull(); // still off
  const on = [...m.el.querySelectorAll("button")].find((b) => b.textContent === "Cards")!;
  await act(async () => on.click());
  m.unmount();
});

it("Plan lines carry their marker state", async () => {
  const m = await render("/s/demo/plan");
  const li = await waitFor(() => m.el.querySelector('[data-doc-page="Plan.md"] li[data-mark]'), "a marked plan line");
  expect(li.getAttribute("data-mark")).toBe("focus");
  m.unmount();
});

it("markOf: bare markers only, not ones inside code or bold", async () => {
  const { markOf } = await import("@/components/Markdown");
  const li = (children: object[]) => ({ type: "element", tagName: "li", children });
  const t = (value: string) => ({ type: "text", value });
  expect(markOf(li([t("[~] Step 2")]))).toBe("focus");
  expect(markOf(li([{ type: "element", tagName: "p", children: [t("[-] Step 3")] }]))).toBe("dropped");
  expect(markOf(li([{ type: "element", tagName: "code", children: [t("[-]")] }, t(" = dropped")]))).toBeUndefined();
  expect(markOf(li([{ type: "element", tagName: "input", properties: { checked: true } }, t(" Step 1")]))).toBe("done");
});

it("a link to the card already in the URL still jumps back to it after ← → moved away", async () => {
  const { useCardView } = await import("@/components/Cards");
  const { Link, useSearchParams } = await import("react-router-dom");
  const cards = [card("a", { step: "P1/S1", file: "Plan.md", line: 1 }), card("b", { step: "P1/S1", file: "Plan.md", line: 2 })] as never[];
  function Probe() {
    const [sp] = useSearchParams();
    const v = useCardView(cards, sp.get("card"));
    return <div><span data-cur>{v.cur}</span><Link to="/x?card=P1-S1%23a" state={{ jump: Date.now() }}>back</Link></div>;
  }
  const m = await mount(<MemoryRouter initialEntries={["/x?card=P1-S1%23a"]}><Routes><Route path="/x" element={<Probe />} /></Routes></MemoryRouter>);
  const cur = () => m.el.querySelector("[data-cur]")!.textContent;
  expect(cur()).toBe("P1-S1#a");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })));
  expect(cur()).toBe("P1-S1#b");
  await act(async () => m.el.querySelector("a")!.click());
  expect(cur()).toBe("P1-S1#a");
  m.unmount();
});

it("trailOrder and isNewCard: write time then id number; new only after a seen time", async () => {
  const { trailOrder, isNewCard } = await import("@/lib/cards");
  const k = (id: string, at?: string) => ({ id, at, step: "P1/S1" }) as unknown as import("@/lib/cards").Card;
  const order = trailOrder([k("n10", "2026-12-01T10:00:02Z"), k("n3", "2026-12-01T10:00:05Z"), k("n2", "2026-12-01T10:00:02Z"), k("n9")]);
  expect(order.map((x) => x.id)).toEqual(["n9", "n2", "n10", "n3"]);
  expect(isNewCard(k("n1", "2026-12-01T10:00:05Z"), null)).toBe(false);
  expect(isNewCard(k("n1", "2026-12-01T10:00:05Z"), "2026-12-01T10:00:02Z")).toBe(true);
  expect(isNewCard(k("n1", "2026-12-01T10:00:02Z"), "2026-12-01T10:00:02Z")).toBe(false);
  expect(isNewCard(k("n1"), "2026-12-01T10:00:02Z")).toBe(false);
});

it("stepTrail and trailTree: the route first, then write order; files in review order inside their folder", async () => {
  const { stepTrail, trailTree } = await import("@/lib/cards");
  const k = (id: string, file: string, at: string) => ({ id, file, at, line: 1, step: "P1/S1" }) as unknown as import("@/lib/cards").Card;
  const cards = [k("n1", "src/a.ts", "t1"), k("n2", "src/b.ts", "t2"), k("n3", "lib/c.ts", "t3")];
  expect(stepTrail(cards, ["n3", "gone", "n1"]).map((c) => c.id)).toEqual(["n3", "n1", "n2"]);
  const tree = trailTree(stepTrail(cards), [{ file: "src/b.ts", why: "entry" }, { file: "src/a.ts", why: "helper" }]);
  expect(tree.map((d) => [d.dir, d.files.map((f) => [f.name, f.n, f.cards.map((c) => c.n)])])).toEqual([
    ["src/", [["b.ts", 1, [2]], ["a.ts", 2, [1]]]],
    ["lib/", [["c.ts", null, [3]]]],
  ]);
});

it("Now trail: the route's walk, ← → move the card and the URL, a kind chip dims the rest, Order shows link labels", async () => {
  const trailNotes = JSON.stringify({ step: "P2/S4", commits: [], route: ["n4", "n3"], order: [{ file: "glue/load.py", why: "entry" }], notes: [
    card("n3", { file: "glue/extract.py", line: 3, anchor: "x", kind: "risk", title: "No retry on a 429", at: "2026-12-01T10:00:00Z" }),
    card("n4", { file: "glue/load.py", line: 7, anchor: "y", kind: "why", title: "Load after extract", at: "2026-12-01T10:00:01Z", links: [{ to: "n3", label: "then the extract it waits on" }] }),
  ] });
  localStorage.removeItem("sui:trail-map");
  const m = await render("/s/demo/now?step=P2%2FS4&tab=code%3ACode", { ...FILES, "notes/P2-S4.json": trailNotes });
  await waitFor(() => m.el.querySelector("[data-trail-card]"), "the trail");
  expect(m.el.querySelector("[data-doc-tab='code:Code']")!.textContent).toBe("Cards2");
  // The route puts n4 first; the tree lists load.py (review order 1) before extract.py.
  expect(m.el.querySelector("[data-trail-card]")!.getAttribute("data-trail-card")).toBe("n4");
  expect(m.el.querySelector("[data-trail-pos]")!.textContent).toBe("card 1 of 2");
  expect([...m.el.querySelectorAll("[data-trail-tree] [data-trail-row]")].map((r) => r.getAttribute("data-trail-row"))).toEqual(["n4", "n3"]);
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })));
  await waitFor(() => m.el.querySelector("[data-trail-card]")?.getAttribute("data-trail-card") === "n3", "the next card");
  expect(m.el.querySelector("[data-trail-pos]")!.textContent).toBe("card 2 of 2");
  // A kind chip: the other kind dims and the walk skips it.
  await act(async () => (m.el.querySelector("[data-trail-kind=risk]") as HTMLButtonElement).click());
  expect(m.el.querySelector("[data-trail-row=n4]")!.className).toContain("opacity-40");
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" })));
  expect(m.el.querySelector("[data-trail-card]")!.getAttribute("data-trail-card")).toBe("n3");
  await act(async () => (m.el.querySelector("[data-trail-map=order]") as HTMLButtonElement).click());
  expect(m.el.querySelector("[data-trail-order] [data-trail-link]")!.textContent).toBe("then the extract it waits on");
  m.unmount();
  localStorage.removeItem("sui:trail-map");
});
