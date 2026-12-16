import { describe, expect, it } from "vitest";
import { doneTimeline, parseDesignDoc, parseEntryHeading, stageFromStatus, stageStops } from "../src/shared/design.js";
import { coveredBy, parseRequirements } from "../src/shared/requirements.js";
import { parsePlan } from "../src/shared/plan.js";
import { makeRoot } from "./helpers.js";

const FILLED = `# Design (in progress) — demo

## Phase 2 / Step 4 [build+hole] — Per-entity JDBC extract
Repo: \`acme/payments\`
Status: BUILD, hole not yet filled

### SPEC
1. Catch-and-continue, or fail the job? → catch-and-continue, raise at the end.
2. File plan: glue/extract.py (hole: extract_and_load()), tests/test_extract.py.
3. Hole: extract_and_load(spark, entity) -> int, ~20 lines. Owner: user, code.
4. Retry count? → 3 (agent, pace loop)
   with backoff.

### BUILD notes
- Bug review: off-by-one in the page loop, fixed with a test.
- Not fixed: slow on wide tables
  (tracked for later).

### REVIEW note
Batch reviewed, one rename asked for.
`;

const DONE = `# Design — finalized

_Approved-and-implemented designs are archived here as steps complete._

## 2026-10-13 — Phase 1 / Step 2
## Goal
Old shape text.
## Files
- a.ts

## 2026-10-15 — Phase 2 / Step 1 [build] — Second
Repo: r
Status: REVIEW, last batch committed

### SPEC
1. Q? → A.

## 2026-10-15 — Phase 2 / Step 2 [quick] — Third
Status: REVIEW, last batch committed

### SPEC
1. x
`;

describe("design parser", () => {
  it("reads the heading parts", () => {
    expect(parseEntryHeading("2026-10-15 — Phase 2 / Step 4a [build+hole] — Title here")).toEqual({
      date: "2026-10-15", phase: 2, step: "4a", type: "build+hole", title: "Title here",
    });
    expect(parseEntryHeading("Phase 1, Steps 1–3 (Repo: x)")).toMatchObject({ phase: 1, step: "1", title: "(Repo: x)" });
    expect(parseEntryHeading("Something else")).toEqual({ title: "Something else" });
    expect(parseEntryHeading("Phase 3 / Step 1 [learn] — Old").type).toBe("build+hole");
  });

  it("parses a filled Design.md", () => {
    const d = parseDesignDoc(FILLED);
    expect(d.title).toBe("Design (in progress) — demo");
    expect(d.empty).toBe(false);
    expect(d.entries).toHaveLength(1);
    const e = d.entries[0];
    expect(e).toMatchObject({ phase: 2, step: "4", type: "build+hole", title: "Per-entity JDBC extract", repo: "acme/payments", status: "BUILD, hole not yet filled", shape: "current", line: 3 });
    expect(e.spec.map((x) => x.n)).toEqual([1, 2, 3, 4]);
    expect(e.spec[0]).toMatchObject({ question: "Catch-and-continue, or fail the job?", answer: "catch-and-continue, raise at the end.", byAgent: false, line: 8 });
    expect(e.spec[1]).toMatchObject({ label: "File plan", answer: expect.stringContaining("glue/extract.py") });
    expect(e.spec[2].label).toBe("Hole");
    expect(e.spec[3]).toMatchObject({ byAgent: true, answer: "3 (agent, pace loop) with backoff." });
    expect(parseDesignDoc("## Phase 1 / Step 1 [build] — X\nStatus: SPEC answered\n\n### SPEC\n1. Retries? → 3 (agent, mode batch)\n2. Log? → yes\n").entries[0].spec.map((x) => x.byAgent)).toEqual([true, false]);
    expect(e.buildNotes).toEqual(["Bug review: off-by-one in the page loop, fixed with a test.", "Not fixed: slow on wide tables (tracked for later)."]);
    expect(e.sections).toEqual([{ name: "REVIEW note", body: "Batch reviewed, one rename asked for.", line: 19 }]);
  });

  it("splits on -> only after a question mark, never in a labelled item", () => {
    const d = parseDesignDoc("# D\n\n## Phase 1 / Step 1 [build] — A\nStatus: SPEC answered\n\n### SPEC\n1. Retry? -> yes, 3 times.\n2. Hole: f(x) -> int, 10 lines.\n3. Use g(x) -> str here.\n");
    const [a, b, c] = d.entries[0].spec;
    expect(a).toMatchObject({ question: "Retry?", answer: "yes, 3 times." });
    expect(b).toMatchObject({ label: "Hole", answer: "f(x) -> int, 10 lines." });
    expect(b.question).toBeUndefined();
    expect(c.question).toBeUndefined();
  });

  it("sees the empty scaffold as empty", () => {
    const d = parseDesignDoc("# Design (in progress) — demo\n\n_Empty — pick a step; its SPEC lands here once you answer it._\n");
    expect(d.empty).toBe(true);
    expect(d.entries).toEqual([]);
    expect(parseDesignDoc("").empty).toBe(true);
  });

  it("keeps old-shape sections and orders the timeline newest first", () => {
    const d = parseDesignDoc(DONE);
    expect(d.entries.map((e) => e.step)).toEqual(["2", "1", "2"]);
    expect(d.entries[0].shape).toBe("old");
    expect(d.entries[0].sections.map((s) => s.name)).toEqual(["Goal", "Files"]);
    expect(d.entries[1].shape).toBe("current");
    const t = doneTimeline(d);
    expect(t.map((e) => e.title)).toEqual(["Third", "Second", ""]);
  });

  it("an old Design.md with no step heading becomes one untitled old entry", () => {
    const d = parseDesignDoc("# Design\n\n## Goal\nDo x.\n\n## Files\n- y\n");
    expect(d.entries).toHaveLength(1);
    expect(d.entries[0]).toMatchObject({ title: "", shape: "old" });
    expect(d.entries[0].sections.map((s) => s.name)).toEqual(["Goal", "Files"]);
  });

  it("ignores headings inside code fences", () => {
    const d = parseDesignDoc("# D\n\n## Phase 1 / Step 1 [build] — A\nStatus: SPEC answered\n\n### SPEC\n1. q\n\n```\n## Phase 9 / Step 9\n```\n");
    expect(d.entries).toHaveLength(1);
  });
});

describe("stage helpers", () => {
  it("reads the stage from Status", () => {
    expect(stageFromStatus("BUILD, hole not yet filled", "focus")).toEqual({ stage: "BUILD", detail: "hole not yet filled" });
    expect(stageFromStatus("REVIEW, last batch committed", "focus").stage).toBe("CLOSE");
    expect(stageFromStatus(undefined, "focus").stage).toBe("SPEC");
    expect(stageFromStatus(undefined, "todo").stage).toBeNull();
    expect(stageFromStatus("BUILD", "done").stage).toBe("CLOSE");
  });

  it("shapes the stops by type and mode", () => {
    expect(stageStops("quick").map((s) => s.skipped)).toEqual([true, false, true, false]);
    expect(stageStops("build+hole", "pair").map((s) => s.note)).toEqual(["questions", "you say each move", "summary, you commit", "journal + [x]"]);
    expect(stageStops("build+hole", "loop").map((s) => s.note)).toEqual(["agent answers", "agent builds", "report, no stop", "journal + [x]"]);
    expect(stageStops("build", "batch").map((s) => s.note)).toEqual(["agent answers", "tests", "you review the step once", "journal + [x]"]);
    expect(stageStops("build")[2].note).toBe("summary, you commit");
  });
});

describe("coveredBy and the user story", () => {
  it("lists steps per id; a requirement id covers its criteria", () => {
    const req = parseRequirements("# R\n\n## R1 — A\nAs a user, I want x.\n- R1.1 WHEN a THE SYSTEM SHALL b\n- R1.2 WHEN c THE SYSTEM SHALL d\n");
    expect(req.requirements[0].story).toBe("As a user, I want x.");
    const plan = parsePlan("# P\n\n## Phase 1 — x\n\n- [x] Step 1 [build]: one — covers: R1.1\n- [ ] Step 2 [build]: two — covers: R1\n");
    const by = coveredBy(req, [{ file: "Plan.md", plan }]);
    expect(by["R1.1"].map((s) => s.step)).toEqual(["1", "2"]);
    expect(by["R1.2"].map((s) => s.step)).toEqual(["2"]);
    expect(by["R1.1"][0]).toMatchObject({ phase: 1, marker: "done", file: "Plan.md", type: "build" });
  });
});

describe("design and requirements routes", () => {
  it("/api/design parses both files", async () => {
    const { req } = makeRoot({ "Design.md": FILLED, "DesignDone.md": DONE });
    const j = await (await req("/api/design?s=demo")).json();
    expect(j.current.entries[0].status).toBe("BUILD, hole not yet filled");
    expect(j.done.map((e: { title: string }) => e.title)).toEqual(["Third", "Second", ""]);
    expect(j.hasDone).toBe(true);
  });

  it("/api/requirements with and without Requirements.md", async () => {
    const a = makeRoot();
    expect(await (await a.req("/api/requirements?s=demo")).json()).toMatchObject({ hasRequirements: false, model: { requirements: [] }, by: {} });
    const b = makeRoot({
      "Requirements.md": "# R\n\n## R1 — A\n- R1.1 WHEN a THE SYSTEM SHALL b\n- R1.2 WHEN c THE SYSTEM SHALL d\n",
      "Plan.md": "# P\n\n## Phase 1 — x\n\n- [ ] Step 1 [build]: one — covers: R1.1, R9.9\n",
    });
    const j = await (await b.req("/api/requirements?s=demo")).json();
    expect(j.uncovered).toEqual(["R1.2"]);
    expect(j.unknown.map((u: { id: string }) => u.id)).toEqual(["R9.9"]);
    expect(j.by["R1.1"][0].step).toBe("1");
    expect((await b.req("/api/requirements?s=../x")).status).toBe(400);
  });
});
