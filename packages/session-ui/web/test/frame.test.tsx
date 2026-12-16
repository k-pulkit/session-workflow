// @vitest-environment jsdom
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import { Shell } from "@/components/Shell";
import { PageError } from "@/components/PageError";
import { routes } from "@/routes";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

function app(rs: RouteObject[], at: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}><RouterProvider router={createMemoryRouter(rs, { initialEntries: [at] })} /></QueryClientProvider>;
}

function Boom(): never {
  throw new Error("kaboom in the page");
}

it("PageError replaces a page that throws, inside the shell", async () => {
  serveFrom();
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const m = await mount(app([{ element: <Shell />, children: [{ errorElement: <PageError />, children: [{ path: "/x", element: <Boom /> }] }] }], "/x"));
  await waitFor(() => m.el.textContent?.includes("This page broke"), "the error page");
  expect(m.el.textContent).toContain("kaboom in the page");
  expect(m.el.querySelector("aside[aria-label=App]")).not.toBeNull();
  err.mockRestore();
  m.unmount();
});

it("the Files page draws in the 48 px rail, zoom status bar and a foldable Split", async () => {
  serveFrom();
  const m = await mount(app(routes, "/s/demo/file?p=Plan.md"));
  await waitFor(() => m.el.querySelector("aside[aria-label='Session files']") && m.el.textContent?.includes("Phase 1"), "the file page");
  expect(m.el.querySelector("aside[aria-label=App]")!.className).toContain("w-12");
  expect(m.el.querySelector("footer")!.textContent).toContain("100%");
  expect(m.el.querySelector("[title^='Drag to resize'] button")).not.toBeNull();
  expect(m.el.textContent).not.toContain("This page broke");
  m.unmount();
});

it("the header holds search, progress and the page tabs; no step strip repeats under it", async () => {
  serveFrom();
  const m = await mount(app(routes, "/s/demo/plan"));
  await waitFor(() => m.el.querySelector("[data-session-header] [role=progressbar]"), "the header");
  const head = m.el.querySelector("[data-session-header]")!;
  expect(head.querySelector("nav[aria-label='Session pages']")).not.toBeNull();
  expect(head.querySelector("[aria-label=Search]")).not.toBeNull();
  expect(head.querySelector("[aria-current=page]")!.textContent).toContain("Plan");
  expect([...head.querySelectorAll("nav[aria-label='Session pages'] a")].map((x) => x.textContent)).toContain("Turns");
  m.unmount();
  const d = await mount(app(routes, "/s/demo/journal"));
  await waitFor(() => d.el.querySelector("[data-session-header] [aria-current=page]")?.textContent?.includes("Journal"), "the journal tab");
  expect(d.el.querySelector("[aria-label=Workflow]")).toBeNull();
  d.unmount();
});

it("the Session pane is closed until its button opens it, stays open on the other tabs, and fills in once a turn is reported (wide window)", async () => {
  const ws = serveFrom();
  const mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...mm(q), matches: true })) as typeof window.matchMedia;
  try {
    localStorage.removeItem("sui:session-pane");
    const m = await mount(app(routes, "/s/demo/journal"));
    const toggle = await waitFor(() => m.el.querySelector<HTMLButtonElement>("[data-pane-toggle]"), "the pane button");
    expect(m.el.querySelector("[data-session-pane]")).toBeNull();
    const page = await waitFor(() => m.el.querySelector("#page-scroll h1"), "the page");
    toggle.click();
    await waitFor(() => m.el.querySelector("[data-session-pane] [data-pane-turn]"), "the pane with no turn");
    expect(m.el.querySelector("#page-scroll h1")).toBe(page); // opening the pane does not remount the page
    expect(localStorage.getItem("sui:session-pane")).toBe("open");
    expect(m.el.querySelector("[data-pane-turn]")!.textContent).toContain("No turn yet");
    // One segmented nav: the pane's tabs and the header's pages, the selected item marked by aria state.
    const tabs = m.el.querySelector("[data-session-pane] [role=tablist]")!;
    expect(tabs.classList.contains("seg")).toBe(true);
    expect(tabs.querySelector(".seg-item[aria-selected=true]")!.textContent).toBe("turn");
    expect(m.el.querySelector("[data-session-header] nav .tab[aria-current=page]")!.textContent).toContain("Journal");
    m.unmount();
    writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), conversation: "c1", session: "demo", step: "P1/S1", stage: "BUILD", rules: null,
      plan: [{ text: "first", state: "done" }, { text: "second", state: "now" }], wrap: { recap: "**built** it", next: ["commit", "explain"], at: new Date().toISOString() }, interrupted: false }));
    const m2 = await mount(app(routes, "/s/demo/plan"));
    await waitFor(() => m2.el.querySelector("[data-pane-turn] li[data-state=now]"), "the turn items");
    const turn = m2.el.querySelector("[data-pane-turn]")!;
    expect(turn.textContent).toContain("This turn 1/2");
    expect(turn.textContent).toContain("built it");
    expect([...m2.el.querySelectorAll("[data-pane-next] button")].map((b) => b.textContent)).toEqual(["commit", "explain"]);
    // The recap renders inline markdown; the first Next option is the filled one.
    expect(turn.querySelector("[data-pane-recap] strong")?.textContent).toBe("built");
    expect([...m2.el.querySelectorAll("[data-pane-next] button")].map((b) => b.hasAttribute("data-primary"))).toEqual([true, false]);
    m2.unmount();
    const now = await mount(app(routes, "/s/demo/now"));
    // Now has the pane too, left open as the user had it; its button closes it.
    await waitFor(() => now.el.querySelector("[data-session-pane]"), "the pane on Now");
    await act(async () => now.el.querySelector<HTMLButtonElement>("[data-pane-toggle]")!.click());
    expect(now.el.querySelector("[data-session-pane]")).toBeNull();
    now.unmount();
  } finally {
    window.matchMedia = mm;
  }
});

it("no black selected pills are left: toggles use the segmented nav", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");
  for (const f of ["components/StepDoc.tsx", "pages/File.tsx", "components/SessionLayout.tsx", "components/SessionPane.tsx"]) {
    expect(src(f), f).not.toContain("bg-ink text-bg");
  }
});

it("the rail unfolds into the docked panel (sessions, this session's pages) and remembers it", async () => {
  serveFrom();
  localStorage.removeItem("sui:rail");
  const m = await mount(app(routes, "/s/demo/plan"));
  await waitFor(() => m.el.querySelector("[aria-label='Unfold the rail']"), "the folded rail");
  expect(m.el.querySelector("[data-rail-docked]")).toBeNull();
  (m.el.querySelector("[aria-label='Unfold the rail']") as HTMLButtonElement).click();
  await waitFor(() => m.el.querySelector("[data-rail-docked] .nav-on"), "the docked panel");
  const rail = m.el.querySelector("[data-rail-docked]")!;
  expect(rail.textContent).toContain("demo");
  expect(rail.querySelector("[data-rail-page].nav-on")!.textContent).toContain("Plan");
  expect([...rail.querySelectorAll(".nav-on")].length).toBe(2); // the session row and its page
  m.unmount();
  const again = await mount(app(routes, "/s/demo/plan"));
  await waitFor(() => again.el.querySelector("[data-rail-docked]"), "docked after a remount");
  (again.el.querySelector("[aria-label='Fold the rail']") as HTMLButtonElement).click();
  await waitFor(() => !again.el.querySelector("[data-rail-docked]"), "folded again");
  expect(localStorage.getItem("sui:rail")).toBe("folded");
  again.unmount();
});

it("the status bar shows the tests from the last wrap, and the turn once, in the widget", async () => {
  const ws = serveFrom();
  writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), conversation: "c1", session: "demo", step: null, stage: null, rules: null,
    plan: [{ text: "a", state: "done" }, { text: "b", state: "now" }], wrap: { recap: "r", next: [], tests: "5 pass", at: new Date().toISOString() }, interrupted: false }));
  const m = await mount(app(routes, "/s/demo/journal"));
  await waitFor(() => m.el.querySelector("[data-status-tests]"), "the tests segment");
  expect(m.el.querySelector("footer")!.textContent!.match(/task \d\/2/g)).toEqual(["task 2/2"]);
  expect(m.el.querySelector("[data-status-tests]")!.textContent).toContain("5 pass");
  m.unmount();
});

it("Plan opens with the progress card: dropped steps are not in the total; Done has no card", async () => {
  serveFrom({ "Plan.md": "# P\n\n## Phase 1 — A\n\n- [x] Step 1 [build]: a\n- [~] Step 2 [build]: b\n- [ ] Step 3 [build]: c\n- [-] Step 4 [build]: d\n", "PlanDone.md": "# Done\n\n## Phase 0 — Old\n\n- [x] Step 1 [quick]: z\n" });
  const m = await mount(app(routes, "/s/demo/plan"));
  const card = await waitFor(() => m.el.querySelector("[data-plan-summary]"), "the progress card");
  expect(card.textContent).toContain("2of 4 steps done");
  expect(card.textContent).toContain("Dropped 1");
  m.unmount();
  const d = await mount(app(routes, "/s/demo/plan?done=1"));
  await waitFor(() => d.el.querySelector("[data-inline-doc] li[data-step-row]"), "PlanDone.md");
  expect(d.el.querySelector("[data-plan-summary]")).toBeNull();
  d.unmount();
});

it("plan?line=N (the Session pane's step links) scrolls to that step's block and flashes it", async () => {
  serveFrom();
  const m = await mount(app(routes, "/s/demo/plan?line=6"));
  await waitFor(() => m.el.querySelector("[data-inline-doc] .flash"), "the flashed block");
  expect(m.el.querySelector("[data-inline-doc] .flash")!.textContent).toContain("parse things");
  m.unmount();
});

it("the agent widget counts the turn and opens the Session tab as a hover card; Escape closes it", async () => {
  const ws = serveFrom();
  writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), conversation: "c1", session: "demo", step: null, stage: null, rules: null,
    plan: [{ text: "a", state: "done" }, { text: "b", state: "now" }], wrap: null, interrupted: false }));
  const m = await mount(app(routes, "/s/demo/journal"));
  await waitFor(() => m.el.querySelector("[data-agent-widget] button")?.textContent?.includes("Agent working") || !!m.el.querySelector("[data-agent-widget] button")?.textContent?.includes("task 2/2"), "the widget");
  const w = m.el.querySelector<HTMLElement>("[data-agent-widget]")!;
  w.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await waitFor(() => m.el.querySelector("[data-agent-card] [data-progress-card]"), "the hover card");
  w.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => !m.el.querySelector("[data-agent-card]"), "closed");
  m.unmount();
});

it("page tabs: Now and the documents, the history, then the tools at the right edge", async () => {
  serveFrom();
  const m = await mount(app(routes, "/s/demo/journal"));
  await waitFor(() => m.el.querySelector("[data-session-header] nav [data-tab-divider]"), "the divider");
  const nav = m.el.querySelector("[data-session-header] nav")!;
  const order = [...nav.children].map((c) => (c.hasAttribute("data-tab-divider") ? "|" : c.hasAttribute("data-tab-space") ? ">" : c.textContent!.trim()));
  expect(order.join(",")).toMatch(/^Now,Turns,Cards,\|,(Requirements,)?Plan,Design,Implementation,\|,Journal,>,Files,Rules,Checks\d*$/);
  m.unmount();
});

it("the Turns page puts each changed file beside its own cards, and a card link opens the Cards tab", async () => {
  const ws = serveFrom();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(ws.sess, "notes"), { recursive: true });
  const note = (id: string, file: string, kind: string, at: string) => ({ id, file, line: 3, side: "new", anchor: "x", title: `title ${id}`, weight: "core", flags: [], text: "t", links: [], at, kind });
  writeFileSync(join(ws.sess, "notes", "P1-S1.json"), JSON.stringify({ step: "P1/S1", commits: [], notes: [note("n1", "src/a.ts", "risk", "2026-12-01T10:00:00Z"), note("n2", "src/b.ts", "core", "2026-12-01T10:01:00Z"), note("n3", "src/a.ts", "why", "2026-12-01T10:02:00Z")] }));
  let m = await mount(app(routes, "/s/demo/turn"));
  const row = (f: string) => m.el.querySelector(`[data-changed-file="${f}"]`);
  await waitFor(() => row("src/a.ts") && row("src/b.ts"), "the files");
  expect(row("src/a.ts")!.textContent).toContain("title n1");
  expect(row("src/a.ts")!.textContent).toContain("title n3");
  expect(row("src/a.ts")!.textContent).not.toContain("title n2");
  // The app's data router cannot navigate in jsdom: go on from the card's address in a plain one.
  const href = [...row("src/b.ts")!.querySelectorAll("a")].find((a) => a.textContent!.includes("title n2"))!.getAttribute("href")!;
  m.unmount();
  const { MemoryRouter, Route, Routes } = await import("react-router-dom");
  const { CardsPage } = await import("@/pages/Cards");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  m = await mount(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[href]}><Routes><Route path="/s/:session/cards" element={<CardsPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  await waitFor(() => m.el.querySelector("[data-card-reader]"), "the Cards tab");
  const open = () => m.el.querySelector("[data-card-reader] h2")!.textContent;
  expect(open()).toBe("title n2");
  // A label hides cards: the arrow goes to the next card that shows, and numbers stay.
  const body = (k: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  await act(async () => m.el.querySelector<HTMLButtonElement>("[data-feed-filter=risk]")!.click());
  expect([...m.el.querySelectorAll("[data-card-row]")].length).toBe(1);
  expect(open()).toBe("title n2");
  await body("ArrowLeft");
  expect(open()).toBe("title n1");
  await act(async () => m.el.querySelector<HTMLButtonElement>("[data-feed-filter=all]")!.click());
  await body("ArrowRight");
  await body("ArrowRight");
  expect(open()).toBe("title n3");
  expect(m.el.querySelector("[data-card-pos]")!.textContent).toBe("Card 3 of 3");
  await body("ArrowRight");
  expect(open()).toBe("title n3");
  m.unmount();
});

it("the Cards page: a card posted while you read does not move you, the next card opens at its top, a folded step unfolds and scrolls", async () => {
  const { MemoryRouter, Route, Routes } = await import("react-router-dom");
  const { CardsPage } = await import("@/pages/Cards");
  const c = (id: string, step: string, at: string) => ({ id, step, file: "Plan.md", in: "session", line: 1, side: "new", anchor: "", title: `title ${id}`, weight: "core", flags: [], text: "t", links: [], kind: "why", at });
  const media = window.matchMedia;
  window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  let cards = [c("n1", "P1/S1", "2026-12-01T10:00:00Z"), c("n2", "P1/S2", "2026-12-01T10:01:00Z")];
  globalThis.fetch = (async (u: string) => new Response(JSON.stringify(String(u).includes("/api/cards") ? cards : null))) as typeof fetch;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const m = await mount(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/s/fresh/cards"]}><Routes><Route path="/s/:session/cards" element={<CardsPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  await waitFor(() => m.el.querySelector("[data-card-reader]"), "a card");
  const open = () => m.el.querySelector("[data-card-reader] h2")!.textContent;
  const first = open();
  cards = [...cards, c("n3", "P1/S2", new Date(Date.now() + 60_000).toISOString())];
  await act(async () => { await qc.invalidateQueries(); });
  await waitFor(() => m.el.querySelector("[data-feed-filter=all]")!.textContent!.includes("3"), "the new card");
  expect(open()).toBe(first);
  const scrolled: string[] = [];
  const old = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.getAttribute("data-card-row") ?? ""); };
  const key = (k: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  await key("ArrowLeft");
  await key("ArrowLeft");
  expect(open()).toBe("title n1");
  // One card in this step: nothing to glance at.
  expect(m.el.querySelector("[data-card-glance]")).toBeNull();
  expect(m.el.querySelector("[data-card-columns]")!.getAttribute("data-card-columns")).toBe("2");
  // Fold the next step by hand, then walk into it.
  const fold = () => m.el.querySelector<HTMLButtonElement>("[data-card-step-group='P1/S2'] button")!;
  if (fold().getAttribute("aria-expanded") === "false") await act(async () => fold().click());
  await act(async () => fold().click());
  expect(m.el.querySelector("[data-card-row='P1-S2#n2']")).toBeNull();
  m.el.querySelector("[data-card-scroll]")!.scrollTop = 300;
  scrolled.length = 0;
  await key("ArrowRight");
  expect(open()).toBe("title n2");
  expect(scrolled).toContain("P1-S2#n2");
  expect([...m.el.querySelectorAll("[data-glance-card]")].map((e) => e.getAttribute("data-glance-card"))).toEqual(["P1-S2#n2", "P1-S2#n3"]);
  expect(m.el.querySelector("[data-card-columns]")!.getAttribute("data-card-columns")).toBe("3");
  expect(m.el.querySelector("[data-card-scroll]")!.scrollTop).toBe(0);
  Element.prototype.scrollIntoView = old;
  window.matchMedia = media;
  m.unmount();
});

it("the file tree lists only the folders that lead to the file, the repo first", async () => {
  const { PathTree } = await import("@/pages/Cards");
  const m = await mount(<PathTree root="repo" file="src/jobs/extract.py" line="26" />);
  expect([...m.el.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["repo", "src", "jobs", "extract.pyline 26"]);
  m.unmount();
  // Six rows at most as they are; a longer path keeps the repo, its top folder, the file's own folder and the file.
  const { treeRows } = await import("@/pages/Cards");
  expect(treeRows(["repo", "a", "b", "c", "d", "f.ts"])).toEqual(["repo", "a", "b", "c", "d", "f.ts"]);
  expect(treeRows(["repo", "src", "x", "y", "z", "rest", "f.ts"])).toEqual(["repo", "src", "x/y/z", "rest", "f.ts"]);
  expect(treeRows(["repo", "src", "main", "java", "com", "example", "payments", "settlement", "impl", "F.java"])).toEqual(["repo", "src", "main/java/…/settlement", "impl", "F.java"]);
});

it("the widget's hover card is progress only: turn bar, no code", async () => {
  const ws = serveFrom();
  writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), conversation: "c1", session: "demo", step: null, stage: null, rules: null,
    plan: [{ text: "a", state: "done" }, { text: "b", state: "now" }], wrap: null, interrupted: false }));
  const m = await mount(app(routes, "/s/demo/journal"));
  await waitFor(() => m.el.querySelector("[data-agent-widget] button"), "the widget");
  m.el.querySelector<HTMLElement>("[data-agent-widget]")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await waitFor(() => m.el.querySelector("[data-agent-card] [data-progress-card] [data-progress=Turn]"), "the turn bar");
  expect(m.el.querySelector("[data-agent-card] [data-progress=Turn]")!.textContent).toContain("● b");
  expect(m.el.querySelector("[data-agent-card] [data-pane-code]")).toBeNull();
  m.unmount();
});

it("pane: the reader opens on the first new card; the Cards tab counts new cards until opened, and can still filter to them", async () => {
  const ws = serveFrom();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(ws.sess, "notes"), { recursive: true });
  const c = (id: string, at: string, title: string) => ({ id, file: "src/a.ts", line: 3, side: "new", anchor: "x", title, weight: "core", flags: [], text: "t", links: [], at, kind: "why" });
  writeFileSync(join(ws.sess, "notes", "P1-S1.json"), JSON.stringify({ step: "P1/S1", commits: [], notes: [
    c("n10", "2026-12-01T10:00:02Z", "ten"), c("n2", "2026-12-01T10:00:02Z", "two"), c("n1", "2026-12-01T10:00:00Z", "one"),
    c("n11", "2026-12-01T10:00:03Z", "eleven"), c("n12", "2026-12-01T10:00:04Z", "twelve"),
  ] }));
  localStorage.setItem("sui:cards-seen:demo", "2026-12-01T10:00:02Z");
  localStorage.setItem("sui:pane-tab", "turn");
  localStorage.setItem("sui:session-pane", "open");
  const mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...mm(q), matches: true })) as typeof window.matchMedia;
  try {
    const m = await mount(app(routes, "/s/demo/journal"));
    await waitFor(() => m.el.querySelector("[data-session-pane] [data-pane-reader='P1-S1#n11']"), "the first new card");
    expect(m.el.querySelector("[data-session-pane] [data-reader-pos]")!.textContent).toBe("4 of 5");
    const badge = () => m.el.querySelector("[data-session-pane] [data-cards-new]");
    expect(badge()?.textContent).toBe("2 new");
    const cardsTab = [...m.el.querySelectorAll<HTMLButtonElement>("[data-session-pane] [role=tab]")].find((b) => b.textContent!.startsWith("cards"))!;
    cardsTab.click();
    await waitFor(() => !badge(), "the badge clears once the Cards tab is open");
    expect(localStorage.getItem("sui:cards-seen:demo")).toBe("2026-12-01T10:00:04Z");
    await act(async () => m.el.querySelector<HTMLButtonElement>("[data-feed-filter=new]")!.click());
    expect([...m.el.querySelectorAll("[data-feed-card]")].map((x) => x.getAttribute("data-feed-card"))).toEqual(["P1-S1#n11", "P1-S1#n12"]);
    m.unmount();
  } finally {
    window.matchMedia = mm;
    localStorage.removeItem("sui:cards-seen:demo");
    localStorage.removeItem("sui:pane-tab");
  }
});
