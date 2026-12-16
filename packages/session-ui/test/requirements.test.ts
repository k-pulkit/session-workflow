import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { parsePlan } from "../src/shared/plan.js";
import { coverage, formatCoverage, knownIds, parseRequirements } from "../src/shared/requirements.js";
import { makeRoot } from "./helpers.js";

const REQ = `# Requirements — demo

## R1 — Land files
As a data engineer, I want files landed by date.
- R1.1 WHEN a file arrives THE SYSTEM SHALL copy it to raw/.
- **R1.2** WHEN a file has zero bytes THE SYSTEM SHALL quarantine it.
- R1.3 WHEN a file is a duplicate THE SYSTEM SHALL skip it (dropped: not needed for the POC)

### R2: Load
1. R2.1 WHEN the schedule fires THE SYSTEM SHALL load new files once.

## R3 — Alerts

\`\`\`md
- R9.9 WHEN inside a fence THE SYSTEM SHALL be ignored
\`\`\`
`;

const PLAN = `# Plan — demo

## Phase 1 — Land
- [x] Step 1 [build]: copy, covers: R1.1 — why build: wiring
- [~] Step 2 [build+hole]: zero bytes, covers: R1.2, R7.1 — why hole: logic
- [-] Step 3 [build]: load, covers: R2.1 — why: dropped, moved to later
`;

const plans = (plan: string, done = "") => [
  { file: "Plan.md", plan: parsePlan(plan) },
  { file: "PlanDone.md", plan: parsePlan(done) },
];

describe("parseRequirements", () => {
  it("reads requirements, criteria ids, bold ids, numbered items and dropped criteria", () => {
    const r = parseRequirements(REQ);
    expect(r.requirements.map((x) => [x.id, x.title, x.criteria.map((c) => c.id)])).toEqual([
      ["R1", "Land files", ["R1.1", "R1.2", "R1.3"]],
      ["R2", "Load", ["R2.1"]],
      ["R3", "Alerts", []],
    ]);
    expect(r.requirements[0].criteria.map((c) => c.dropped)).toEqual([false, false, true]);
    expect(r.requirements[0].criteria[0].text).toBe("WHEN a file arrives THE SYSTEM SHALL copy it to raw/.");
    expect(knownIds(r).has("R9.9")).toBe(false);
  });

  it("files a criterion under the requirement its id names and skips duplicates", () => {
    const r = parseRequirements("## R1 — A\n- R2.1 WHEN x THE SYSTEM SHALL y\n- R2.1 again\n");
    expect(r.requirements.map((x) => [x.id, x.criteria.map((c) => c.id)])).toEqual([["R1", []], ["R2", ["R2.1"]]]);
  });

  it("never throws on junk", () => {
    for (const j of ["", "##", "## R", "- R1.", "R1.1", "```", undefined as unknown as string]) {
      expect(() => parseRequirements(j)).not.toThrow();
    }
  });
});

describe("coverage", () => {
  it("lists uncovered ids, ignores [-] steps and dropped criteria, and reports unknown ids", () => {
    const c = coverage(parseRequirements(REQ), plans(PLAN));
    expect(c.uncovered).toEqual(["R2.1", "R3"]);
    expect(c.unknown).toEqual([{ id: "R7.1", phase: 1, step: "2", line: 5, file: "Plan.md" }]);
    expect(c.total).toBe(4);
  });

  it("counts PlanDone.md steps, and a requirement id covers all its criteria", () => {
    const done = "## Phase 0 — Old\n- [x] Step 1 [build]: all of loading, covers: R2, R3\n";
    const c = coverage(parseRequirements(REQ), plans(PLAN, done));
    expect(c.uncovered).toEqual([]);
    expect(c.unknown.map((u) => u.id)).toEqual(["R7.1"]);
  });

  it("reports an unknown id even on a dropped step", () => {
    const c = coverage(parseRequirements("## R1 — A\n- R1.1 x\n"), plans("- [-] Step 1: x, covers: R5.5\n- [ ] Step 2: y, covers: R1.1\n"));
    expect(c).toEqual({ uncovered: [], unknown: [{ id: "R5.5", phase: null, step: "1", line: 1, file: "Plan.md" }], total: 1 });
  });

  it("formats a plain report", () => {
    const text = formatCoverage("demo", coverage(parseRequirements(REQ), plans(PLAN)));
    expect(text).toContain("2/4 requirement ids covered");
    expect(text).toContain("uncovered: R2.1, R3");
    expect(text).toContain("unknown id: R7.1, cited by Phase 1 / Step 2 (Plan.md:5)");
  });
});

describe("session-ui check", () => {
  it("exits 1 with the lists when something is uncovered or unknown", () => {
    const { root } = makeRoot({ "Plan.md": PLAN, "Requirements.md": REQ });
    const r = runCheck(["--session", "demo", "--root", root]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("uncovered: R2.1, R3");
    const j = JSON.parse(runCheck(["--root", root, "--session", "demo", "--json"]).out);
    expect(j).toMatchObject({ session: "demo", hasRequirements: true, uncovered: ["R2.1", "R3"] });
  });

  it("exits 0 when all ids are covered, and when there is no Requirements.md", () => {
    const { root } = makeRoot({ "Plan.md": "- [ ] Step 1: x, covers: R1\n", "Requirements.md": "## R1 — A\n- R1.1 x\n" });
    expect(runCheck(["--session", "demo", "--root", root])).toMatchObject({ code: 0 });
    const bare = makeRoot();
    const r = runCheck(["--session", "demo", "--root", bare.root]);
    expect(r).toMatchObject({ code: 0 });
    expect(r.out).toContain("no Requirements.md");
  });

  it("exits 2 on a missing or unknown session and on bad options", () => {
    const { root } = makeRoot();
    expect(runCheck(["--root", root]).code).toBe(2);
    expect(runCheck(["--root", root, "--session", "nope"])).toMatchObject({ code: 2, err: true });
    expect(runCheck(["--root", root, "--session", "../.."]).code).toBe(2);
    expect(runCheck(["--bogus"]).code).toBe(2);
    expect(runCheck(["--session"]).code).toBe(2);
  });
});
