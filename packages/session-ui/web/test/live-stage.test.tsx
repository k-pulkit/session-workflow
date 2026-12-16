import { expect, it } from "vitest";
import { liveStage } from "@/lib/stage";

const wf = { state: { stage: "SPEC" }, rules: { required_now: ["design_questions"] } };
const turn = (step: string | null, stage: string | null) => ({ step, stage, rules: { required_now: [], valid_next_events: ["done"] } });

it("the agent's report wins for the step in focus, else Implementation.md's Status line", () => {
  expect(liveStage(turn("p28/s1", "BUILD"), "P28/S1", wf)).toEqual({ stage: "BUILD", rules: { required_now: [], valid_next_events: ["done"] } });
  expect(liveStage(turn("P27/S3", "REVIEW"), "P28/S1", wf)).toEqual({ stage: "SPEC", rules: wf.rules });
  expect(liveStage(turn(null, "PLAN"), "P28/S1", wf).stage).toBe("SPEC");
  expect(liveStage(turn("P28/S1", "PLAN"), "P28/S1", wf).stage).toBe("SPEC");
  expect(liveStage(undefined, null, undefined)).toEqual({ stage: "", rules: undefined });
});
