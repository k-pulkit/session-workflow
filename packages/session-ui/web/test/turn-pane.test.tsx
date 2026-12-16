// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { TurnStory } from "@/components/TurnStory";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

it("Turns page: empty state, then a waiting turn with drift chip, plan, recap and Next buttons", async () => {
  const ws = serveFrom({
    "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [quick]: set up\n- [~] Step 2 [build]: parse things\n",
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const m = await mount(<QueryClientProvider client={qc}><MemoryRouter><TurnStory session="demo" wide /></MemoryRouter></QueryClientProvider>);
  await waitFor(() => m.el.textContent?.includes("No turn reported yet"), "the empty state");
  expect(m.el.querySelector("[data-turn-howto]")!.textContent).toContain("agent_turn.py plan");
  // The files' banner moved to the workflow strip; the pane keeps only the agent's own line.
  expect(m.el.querySelector("[data-banner]")).toBeNull();

  writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({
    version: 1, at: new Date().toISOString(), conversation: "abcdef123456", session: "demo", step: "P1/S1", stage: "BUILD", rules: null,
    plan: [{ text: "write the route", state: "done" }, { text: "pane component", state: "now" }],
    wrap: { recap: "Route is in, 4 tests pass", next: ["commit", "explain"], tests: null, at: new Date().toISOString() },
    interrupted: false,
  }));
  await qc.invalidateQueries({ queryKey: ["turn", "demo"] });
  await waitFor(() => m.el.textContent?.includes("Route is in"), "the wrap-up");
  const text = m.el.textContent!;
  expect(text).toContain("waits for you");
  expect(text).toContain("P1/S1");
  expect(m.el.querySelector("[data-turn-needs]")!.textContent).toContain("What does it need from me?");
  expect(text).toContain("drift");
  expect(text).not.toContain("PLAN ok");
  expect(text).toContain("pane component");
  expect([...m.el.querySelectorAll("[data-turn-needs] button")].map((b) => b.textContent)).toEqual(["commit", "explain"]);
  m.unmount();
});

it("Turns page: lists the other conversations' turns, and a click switches the pane to one", async () => {
  const ws = serveFrom({ "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [~] Step 1 [build]: parse things\n" });
  const at = new Date().toISOString();
  const turn = (conversation: string, step: string, item: string) => ({
    version: 1, at, conversation, session: "demo", step, stage: "BUILD", rules: null,
    plan: [{ text: item, state: "now" }], wrap: null, interrupted: false,
  });
  const latest = turn("bbbbbbbb2222", "P1/S1", "latest item");
  writeFileSync(join(ws.sess, "turn.json"), JSON.stringify({ ...latest, turns: { aaaaaaaa1111: turn("aaaaaaaa1111", "P2/S4", "older item"), bbbbbbbb2222: latest } }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const m = await mount(<QueryClientProvider client={qc}><MemoryRouter><TurnStory session="demo" wide /></MemoryRouter></QueryClientProvider>);
  await waitFor(() => !!m.el.textContent?.includes("latest item"), "the latest turn");
  const list = () => m.el.querySelector("[data-other-turns]")!;
  expect(list().textContent).toContain("aaaaaaaa");
  expect(list().textContent).toContain("P2/S4 BUILD");
  expect(list().textContent).not.toContain("bbbbbbbb");
  (list().querySelector("button") as HTMLButtonElement).click();
  await waitFor(() => !!m.el.querySelector("[aria-label='Turn plan']")?.textContent?.includes("older item"), "the picked turn");
  expect(m.el.querySelector("[aria-label='Turn plan']")!.textContent).not.toContain("latest item");
  expect(list().textContent).toContain("bbbbbbbb");
  m.unmount();
});

it("Turns page: the rules block shows what is required, the message and the events; a refusal shows its error", async () => {
  const ws = serveFrom({ "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [~] Step 1 [build]: parse things\n" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const turn = (rules: object) => JSON.stringify({ version: 1, at: new Date().toISOString(), conversation: "c1", session: "demo", step: "P1/S1", stage: "REVIEW", rules, plan: [], wrap: null, interrupted: false });
  writeFileSync(join(ws.sess, "turn.json"), turn({ ok: true, stage: "REVIEW", required_now: ["commit"], message: "The user reviews the batch.", valid_next_events: ["commit"] }));
  const m = await mount(<QueryClientProvider client={qc}><MemoryRouter><TurnStory session="demo" wide /></MemoryRouter></QueryClientProvider>);
  await waitFor(() => m.el.querySelector("[data-rules=ok]"), "the rules block");
  const ok = m.el.querySelector("[data-rules=ok]")!.textContent!;
  expect(ok).toContain("Required now: commit");
  expect(ok).toContain("The user reviews the batch.");
  writeFileSync(join(ws.sess, "turn.json"), turn({ ok: false, stage: "BUILD", error: "bad_event", required_now: [], message: "event 'go' does not fit stage BUILD.", valid_next_events: ["done", "fail"] }));
  await qc.invalidateQueries({ queryKey: ["turn", "demo"] });
  await waitFor(() => m.el.querySelector("[data-rules=refused]"), "the refusal");
  expect(m.el.querySelector("[data-rules=refused]")!.textContent).toContain("bad_event");
  m.unmount();
});

it("Turns page: says what it needs when it waits, works or was interrupted", async () => {
  const { needs } = await import("@/components/TurnStory");
  const t = (o: object) => ({ version: 1, at: new Date().toISOString(), conversation: "c", session: "demo", step: "P1/S1", stage: "REVIEW", rules: null, plan: [{ text: "a", state: "now" }], wrap: null, interrupted: false, ...o }) as never;
  const wrap = { recap: "r", next: ["commit"], tests: null, at: "" };
  const pair = { type: "build", mode: "pair" };
  expect(needs(t({}), pair)).toEqual({ text: "Nothing: it is working", yours: false });
  expect(needs(t({ at: new Date(Date.now() - 2 * 86_400_000).toISOString() }), pair)).toEqual({ text: "Look at the chat: its last report is 2 d ago", yours: true });
  expect(needs(t({ wrap }), pair)).toEqual({ text: "Read the batch summary in chat, then say commit", yours: true });
  expect(needs(t({ wrap }), { type: "build", mode: "loop" })).toEqual({ text: "Choose what it does next", yours: true });
  expect(needs(t({ interrupted: true }), pair).yours).toBe(true);
});
