import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { designDrift, driftCheck, formatDrift, journalDrift, planDrift } from "../src/shared/drift.js";
import { allSteps, parseDesign, parsePlan, parseStepText } from "../src/shared/plan.js";
import { coverage, parseRequirements } from "../src/shared/requirements.js";
import { makeRoot } from "./helpers.js";

describe("journal drift: legacy lines are info, not issues", () => {
  const J = [
    "# Journal",
    "- [2026-10-01 09:00] design: old design line",
    "- [2026-10-02 09:00] debt: old debt line",
    "- [2026-10-03 09:00] paid: old paid line",
    "- [2026-10-04] code: date only, before today",
    "- [2026-10-05 09:00] code: fine",
  ].join("\n");

  it("reports legacy types and old date-only lines once, as info", () => {
    const r = journalDrift(J, "2026-11-26");
    expect(r.filter((x) => !x.info)).toEqual([]);
    const info = r.filter((x) => x.info);
    expect(info).toHaveLength(1);
    expect(info[0]).toMatchObject({ kind: "legacy", file: "Journal.md", line: 2 });
    expect(info[0].message).toContain("4 legacy lines");
    expect(info[0].message).toContain("2, 3, 4, 5");
  });

  it("still flags truly unknown types and date-only lines dated today or later", () => {
    const r = journalDrift("- [2026-11-26 09:00] wibble: x\n- [2026-11-26] code: today\n- [2026-12-01] code: future\n", "2026-11-26");
    expect(r.filter((x) => !x.info).map((x) => [x.kind, x.line])).toEqual([["journal-type", 1], ["journal-time", 2], ["journal-time", 3]]);
  });

  it("legacy info does not change the --drift exit code", () => {
    const { root } = makeRoot({ "Journal.md": `${J}\n` });
    const r = runCheck(["--drift", "--session", "demo", "--root", root]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("legacy");
    expect(formatDrift("demo", driftCheck({ journal: J, today: "2026-11-26" }))).toContain("no mechanical drift");
  });
});

describe("mode parsing", () => {
  it("accepts a list dash, a blockquote, optional bold and spaces around the colon", () => {
    expect(parsePlan("# Plan — x\n- **Mode:** loop\n").mode).toBe("loop");
    expect(parsePlan("# Plan — x\n> **Mode:** batch\n").mode).toBe("batch");
    expect(parsePlan("# Plan — x\nMode : pair\n").mode).toBe("pair");
    expect(parsePlan("# Plan — x\n* Pace: loop\n").mode).toBe("loop");
    expect(parsePlan("# Plan — x\nPace : light\n").mode).toBe("pair");
  });

  it("finds a Mode line under another section before the first Phase heading", () => {
    const m = parsePlan("# Plan — x\n\n## Context\n\n**Mode:** batch\n\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n");
    expect(m.mode).toBe("batch");
  });

  it("still ignores a Mode line after the first Phase heading", () => {
    expect(parsePlan("# Plan — x\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n\n**Mode:** loop\n").mode).toBe("pair");
  });

  it("keeps an unparseable Mode-like line as modeRaw and --drift reports it", () => {
    const m = parsePlan("# Plan — x\n**Mode** loop\n");
    expect(m.mode).toBe("pair");
    expect(m.modeRaw).toBeTruthy();
    expect(parsePlan("# Plan — x\n**Mode:**\n").modeRaw).toBeTruthy();
    const r = planDrift("# Plan — x\n**Mode:** turbo\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n");
    expect(r).toEqual([expect.objectContaining({ kind: "mode", line: 2, message: expect.stringContaining("want pair, batch or loop") })]);
  });

  it("--drift does not flag an old Pace line that maps, only a bad value", () => {
    expect(planDrift("# Plan — x\n**Pace:** light\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n")).toEqual([]);
    expect(planDrift("# Plan — x\n**Pace:** turbo\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n")).toEqual([expect.objectContaining({ kind: "mode", line: 2 })]);
  });
});

describe("requirements: dropped requirement heading", () => {
  it("a dropped requirement and its criteria need no step", () => {
    const req = parseRequirements("## R1 — A\n- R1.1 x\n\n## R2 — B (dropped: later)\n- R2.1 y\n\n## R3 — C (dropped: not needed)\n");
    expect(req.requirements[1].dropped).toBe(true);
    expect(req.requirements[1].criteria[0].dropped).toBe(true);
    const c = coverage(req, [{ file: "Plan.md", plan: parsePlan("- [ ] Step 1: a, covers: R1.1\n") }]);
    expect(c.uncovered).toEqual([]);
    expect(c.total).toBe(1);
  });
});

describe("covers separators", () => {
  it("accepts ; , and 'and', and covers with no colon", () => {
    expect(parseStepText("Step 1 [build]: a, covers: R1.1; R1.2").covers).toEqual(["R1.1", "R1.2"]);
    expect(parseStepText("Step 1 [build]: a, covers R1.1, R2 and R3.4").covers).toEqual(["R1.1", "R2", "R3.4"]);
    expect(parseStepText("Step 1 [build]: a (covers: R1.1, and R1.2)").covers).toEqual(["R1.1", "R1.2"]);
  });

  it("reads covers from the step's indented note lines", () => {
    const m = parsePlan("## Phase 1 — A\n- [ ] Step 1 [build]: a, covers: R1.1\n  - covers: R2.1; R2.2\n  Note line, covers R3\n- [ ] Step 2 [build]: b\n");
    const [s1, s2] = allSteps(m);
    expect([...s1.covers].sort()).toEqual(["R1.1", "R2.1", "R2.2", "R3"]);
    expect(s2.covers).toEqual([]);
  });
});

describe("Design.md Status as a bold list item", () => {
  it("designDrift and parseDesign accept - **Status:**", () => {
    const d = "# Design\n\n## Phase 1 / Step 2 [build] — b\n- **Status:** SPEC answered\n";
    expect(designDrift(d)).toEqual([]);
    expect(parseDesign(d)?.status).toBe("SPEC answered");
  });
});

describe("planDrift on free checklists", () => {
  it("skips the untyped-step check for steps outside a numbered phase", () => {
    const p = "# Plan\n\n## Backlog\n- [ ] look at caching\n\n## Phase 1 — A\n- [ ] Step 1: no tag\n";
    expect(planDrift(p).map((x) => [x.kind, x.line])).toEqual([["untyped-step", 7]]);
  });
});
