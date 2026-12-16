import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planDrift, shapeDrift, stepWords, TASK_WORDS } from "../src/shared/drift.js";
import { allSteps, parsePlan, taskProgress } from "../src/shared/plan.js";

const PLAN = `# Plan — q

## Phase 1 — Queue
- [~] Step 1 [build]: leases — why: lost work. covers: R1.1
  - [x] 1.1 take gives a token
  - [~] 1.2 done, fail and extend
    check the token
  - [ ] 1.3 expired leases go back
  - [-] 1.4 a tool to list leases
- [ ] Step 2 [quick]: docs — why quick: text
  - [ ] a note with no number
`;
const kinds = (p: string) => planDrift(p).map((x) => [x.kind, x.line]);

describe("tasks inside a step", () => {
  it("reads numbered sub-checkboxes as tasks, wrapped lines included, and leaves the step's own text alone", () => {
    const [s1, s2] = allSteps(parsePlan(PLAN));
    expect(s1.tasks).toEqual([
      { marker: "done", id: "1.1", text: "take gives a token", line: 5 },
      { marker: "focus", id: "1.2", text: "done, fail and extend check the token", line: 6 },
      { marker: "todo", id: "1.3", text: "expired leases go back", line: 8 },
      { marker: "dropped", id: "1.4", text: "a tool to list leases", line: 9 },
    ]);
    expect(s1.title).toBe("leases");
    expect(s1.notes).toEqual([]);
    expect(taskProgress(s1)).toMatchObject({ done: 1, total: 3, now: { id: "1.2" } });
    // An unnumbered sub-checkbox stays what it was: a note on its step.
    expect(s2.tasks).toEqual([]);
    expect(s2.notes).toHaveLength(1);
    expect(taskProgress(s2)).toEqual({ done: 0, total: 0 });
    expect(parsePlan(PLAN).counts.total).toBe(2);
  });

  it("is quiet on a right plan, and tasks do not count toward the step's word limit", () => {
    expect(planDrift(PLAN)).toEqual([]);
    const many = PLAN + Array.from({ length: 12 }, (_, i) => `  - [ ] 2.${i + 1} eight more small words about one task here\n`).join("");
    expect(shapeDrift(many)).toEqual([]);
    expect(stepWords(allSteps(parsePlan(many))[1])).toBeLessThan(20);
  });

  it("reports a wrong or repeated number, two tasks in progress, and a done step with an open task", () => {
    expect(kinds(PLAN.replace("1.3 expired", "2.3 expired"))).toEqual([["task-number", 8]]);
    expect(kinds(PLAN.replace("1.3 expired", "1.1 expired"))).toEqual([["task-number", 8]]);
    expect(kinds(PLAN.replace("[ ] 1.3", "[~] 1.3"))).toEqual([["task-focus", 8]]);
    expect(kinds(PLAN.replace("[~] Step 1", "[ ] Step 1"))).toEqual([["task-focus", 6]]);
    const r = planDrift(PLAN.replace("[~] Step 1", "[x] Step 1"));
    expect(r.map((x) => x.kind)).toEqual(["task-open"]);
    expect(r[0].message).toContain("1.2, 1.3");
  });

  it("warns on a task longer than one line", () => {
    const long = PLAN.replace("expired leases go back", Array(TASK_WORDS + 1).fill("word").join(" "));
    expect(shapeDrift(long).map((x) => [x.kind, x.line])).toEqual([["task-size", 8]]);
  });
});

it("the example plan in topic plan passes the checks it teaches", () => {
  const text = readFileSync(new URL("../../../tools/agent-turn/topics/plan.md", import.meta.url), "utf8");
  const example = /```markdown\n([\s\S]*?)```/.exec(text)![1];
  const plan = parsePlan(example);
  expect(plan.mode).toBe("batch");
  expect(allSteps(plan).map((s) => s.tasks.length)).toEqual([3, 2, 0]);
  expect([...planDrift(example), ...shapeDrift(example)]).toEqual([]);
});
