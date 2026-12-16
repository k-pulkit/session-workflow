import { expect, it } from "vitest";
import { parsePlan } from "@shared/plan";
import { plain, pickStep, splitTitle, stepId } from "@/lib/selectedStep";

const res = (text: string) => ({ plan: parsePlan(text), done: parsePlan("# Done\n\n## Phase 1 — Old\n\n- [x] Step 1 [quick]: old one\n") });

it("picks the named step (either list), else the focus step, else the next to do", () => {
  const r = res("# P\n\n## Phase 2 — New\n\n- [ ] Step 1 [build]: a\n- [~] Step 2a [build]: b\n");
  expect(stepId(pickStep(r, "p1/s1")!)).toBe("P1/S1");
  expect(stepId(pickStep(r, null)!)).toBe("P2/S2a");
  expect(stepId(pickStep(r, "P9/S9")!)).toBe("P2/S2a");
  expect(stepId(pickStep(res("# P\n\n## Phase 2 — New\n\n- [x] Step 1 [build]: a\n- [ ] Step 2 [build]: b\n"), null)!)).toBe("P2/S2");
});

it("splits a plan line at its first colon, not one inside code", () => {
  expect(splitTitle("config from S3: the planner reads it")).toEqual({ head: "config from S3", rest: "the planner reads it" });
  expect(splitTitle("rename `a: b` everywhere")).toEqual({ head: "rename `a: b` everywhere", rest: "" });
});

it("takes the design link and covers out of plan text, and follows the plan's own focus", () => {
  expect(plain("known pattern. covers: R2.1. design: [load § Job](design/load.md#job)")).toBe("known pattern");
  expect(splitTitle("parse things. design: [state](design/state.md#a)")).toEqual({ head: "parse things", rest: "" });
  const r = res("# P\n\n## Phase 2 — New\n\n- [ ] Step 1 [build]: a\n- [ ] Step 2 [build]: b\n");
  r.plan.focus = r.plan.phases[0].steps[1];
  expect(stepId(pickStep(r, null)!)).toBe("P2/S2");
});
