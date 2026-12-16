// @vitest-environment jsdom
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { AgentRule, StageMove } from "@/components/WorkflowStrip";
import { yourMove } from "@/lib/stage";
import type { WorkflowRes } from "@/lib/api";
import { mount } from "./dom";

const base = {
  mode: "pair" as const,
  focus: { phase: 3, step: "4", type: "build" as const, title: "Workflow strip" },
  next: null,
  state: { type: "build", stage: "BUILD", mode: "pair", open_pair_items: 1 },
};

const Strip = ({ w, turn }: { w: WorkflowRes; turn?: Parameters<typeof StageMove>[0]["turn"] }) =>
  <StageMove id={`P${w.focus!.phase}/S${w.focus!.step}`} type={w.state!.type} mode={w.mode ?? "pair"} w={w} turn={turn} />;

it("draws the stage bars, Your move and the words to say, the agent rule folded apart; an ok: false answer as a warning", async () => {
  const ok = { ok: true, stage: "BUILD", required_now: ["move (1 pair item open)"], message: "Wait for the move.", valid_next_events: ["move_done", "enter"] };
  const m = await mount(<Strip w={{ ...base, rules: ok }} />);
  const t = m.el.textContent ?? "";
  const states = [...m.el.querySelectorAll("[data-stepper] li")].map((li) => `${li.getAttribute("data-stage")}:${li.getAttribute("data-state")}`);
  expect(states).toEqual(["PLAN:done", "SPEC:done", "BUILD:current", "REVIEW:future", "CLOSE:future"]);
  expect(t).toContain("Your move");
  // The words the rules allow now are chips to copy, and the ? card names the three modes.
  expect([...m.el.querySelectorAll(".copy-chip")].map((b) => b.textContent)).toEqual(["move"]);
  expect(m.el.querySelector("[data-your-move]")).not.toBeNull();
  expect(m.el.querySelector("[data-modes-help]")!.textContent).toMatch(/pair.*batch.*loop/s);
  expect(t).toContain("Say your next move.");
  m.unmount();

  const folded = await mount(<AgentRule w={{ ...base, rules: ok }} />);
  const rule = folded.el.querySelector("details[data-agent-rule]") as HTMLDetailsElement;
  expect(rule.open).toBe(false);
  expect(rule.textContent).toContain("Agent rule");
  expect(rule.textContent).toContain("[ ] move (1 pair item open)");
  expect(rule.textContent).toContain("Then: move_done | enter");
  folded.unmount();

  const bad = { ok: false, stage: "BUILD", required_now: [], message: "Pair items still open.", valid_next_events: ["move_done"], error: "pair_items_open" };
  const m2 = await mount(<Strip w={{ ...base, rules: bad }} />);
  expect(m2.el.querySelector("[role=alert]")?.textContent).toContain("pair_items_open: Pair items still open.");
  m2.unmount();
});

it("while the move is to wait, no words are offered but the agent's own", async () => {
  const w = { ...base, state: { ...base.state, open_pair_items: 0 }, rules: { ok: true, stage: "BUILD", required_now: [], message: "", valid_next_events: ["move_done", "done"] } };
  const m = await mount(<Strip w={w} />);
  expect(m.el.textContent).toContain("Wait for the agent");
  expect(m.el.querySelector(".copy-chip")).toBeNull();
  m.unmount();
  const n = await mount(<Strip w={w} turn={{ step: "P3/S4", stage: "BUILD", rules: null, wrap: { next: ["Push main"] } }} />);
  expect([...n.el.querySelectorAll(".copy-chip")].map((b) => b.textContent)).toEqual(["Push main"]);
  n.unmount();
});

it("marks SPEC and REVIEW skipped on a quick step, and REVIEW points to the chat summary, with no Review link", async () => {
  const quick = { ...base, state: { type: "quick", stage: "BUILD", mode: "pair", open_pair_items: 0 }, rules: null };
  const m = await mount(<Strip w={quick} />);
  const states = [...m.el.querySelectorAll("[data-stepper] li")].map((li) => li.getAttribute("data-state"));
  expect(states).toEqual(["done", "skipped", "current", "skipped", "future"]);
  m.unmount();

  const review = { ...base, state: { type: "build", stage: "REVIEW", mode: "pair", open_pair_items: 0 }, rules: null };
  const m2 = await mount(<MemoryRouter><Strip w={review} /></MemoryRouter>);
  expect(m2.el.textContent).toContain("Read the batch summary in chat, then say commit.");
  expect(m2.el.querySelector("a[href*=review]")).toBeNull();
  m2.unmount();
});

it("yourMove: one sentence per stage, mode and step type", () => {
  const o = { stage: "BUILD", type: "build", mode: "pair", openPairItems: 0 };
  expect(yourMove({ ...o, stage: "SPEC" })).toBe("Answer the questions that touch more than one task, then say go.");
  expect(yourMove({ ...o, stage: "SPEC", specWritten: true })).toBe("Read the design in Implementation.md, then say go.");
  expect(yourMove({ ...o, openPairItems: 2 })).toBe("Say your next move.");
  expect(yourMove({ ...o, openPairItems: 2, required: ["task_design (1.2, the user's)"] })).toBe("Design 1.2: read the guide, then answer the four questions in chat.");
  expect(yourMove(o)).toBe("Wait for the agent to finish the build.");
  expect(yourMove({ ...o, mode: "full", openPairItems: 2 })).toBe("Wait for the agent to finish the build.");
  expect(yourMove({ ...o, stage: "DEBUG" })).toBe("Read the evidence and name the cause.");
  expect(yourMove({ ...o, stage: "REVIEW" })).toBe("Read the batch summary in chat, then say commit.");
  expect(yourMove({ ...o, stage: "CLOSE" })).toBe("Nothing: the agent closes the step.");
  expect(yourMove({ ...o, type: "quick" })).toBe("Wait for the agent; it says done when finished.");
  expect(yourMove({ ...o, mode: "loop" })).toBe("Nothing: loop mode runs this step.");
  expect(yourMove({ ...o, mode: "batch", stage: "SPEC" })).toBe("Nothing: batch mode runs this step.");
  expect(yourMove({ ...o, mode: "batch", stage: "REVIEW" })).toContain("then say approved");
  expect(yourMove({ ...o, mode: "batch", stage: "SPEC", required: ["go"] })).toContain("decision page");
});

it("in loop mode the move row shows the mode and what the agent does, not a Nothing line", async () => {
  const m = await mount(<Strip w={{ ...base, mode: "loop", rules: null }} />);
  expect(m.el.querySelector("[data-mode-chip]")!.textContent).toBe("loop");
  expect(m.el.textContent).not.toContain("Nothing:");
  expect(m.el.querySelector("[data-modes-help]")).not.toBeNull();
  m.unmount();
});

it("follows the agent's last turn for the step in focus when the Status: line lags (SPEC answered, turn at BUILD)", async () => {
  const w = { ...base, state: { type: "build", stage: "SPEC", mode: "pair", open_pair_items: 2, spec_written: true }, rules: null };
  const turn = { step: "P3/S4", stage: "BUILD", rules: { required_now: ["move (2 pair items open)"], valid_next_events: ["move_done"] } };
  const m = await mount(<Strip w={w} turn={turn} />);
  const current = m.el.querySelector("[data-stepper] li[data-state=current]")!.getAttribute("data-stage");
  expect(current).toBe("BUILD");
  expect(m.el.querySelector("[data-your-move]")!.textContent).toContain("Say your next move.");
  m.unmount();
  // A turn about another step does not move the strip.
  const other = await mount(<Strip w={w} turn={{ ...turn, step: "P3/S5" }} />);
  expect(other.el.querySelector("[data-stepper] li[data-state=current]")!.getAttribute("data-stage")).toBe("SPEC");
  other.unmount();
});

it("the agent's task shows when the turn writes the step's letter in another case", async () => {
  const w = { ...base, focus: { ...base.focus, step: "2a" } } as WorkflowRes;
  const m = await mount(<Strip w={w} turn={{ step: "P3/S2A", stage: "BUILD", rules: null, plan: [{ text: "Add the guard", state: "now" }] }} />);
  expect(m.el.querySelector("[data-agent-now]")?.textContent).toContain("Add the guard");
  m.unmount();
});
