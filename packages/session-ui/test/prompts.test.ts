import { describe, expect, it } from "vitest";
import { requirementsPrompt } from "../src/shared/prompts";

describe("requirementsPrompt", () => {
  it("with plan steps: derives from the plan, proposes covers lines, drafts first", () => {
    const p = requirementsPrompt("landing-pipeline", 9);
    expect(p).toContain("session landing-pipeline");
    expect(p).toContain("Plan.md and PlanDone.md (9 steps)");
    expect(p).toContain("WHEN <condition> THE SYSTEM SHALL <behaviour>");
    expect(p).toContain("drafts/Requirements.draft.md");
    expect(p).toContain("covers: line for each Plan.md step");
    expect(p).toContain("stop");
  });

  it("without steps: asks about the goal first and proposes no covers lines", () => {
    const p = requirementsPrompt("new-thing", 0);
    expect(p).toContain("no plan steps yet");
    expect(p).not.toContain("covers: line");
  });
});
