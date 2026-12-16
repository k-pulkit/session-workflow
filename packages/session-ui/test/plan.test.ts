import { describe, expect, it } from "vitest";
import { allSteps, parseDesign, parsePlan, parseStepText, phaseProgress } from "../src/shared/plan.js";

const BASIC = `# Plan — demo

**Repos:** \`acme/widgets\` (branch \`main\`).

## Phase 1 — Scaffold

- [x] Step 1 [quick]: set up the repo — why quick: config only.
- [~] Step 2 [build+hole]: parse widgets — why hole: real logic.
- [ ] Step 3 [build]: wire the API — why build: no hole.
- [-] Step 4 [spike]: try a cache — why spike: unclear.

## Phase 2 — Ship

- [ ] Step 1 [quick]: release notes
`;

describe("parseStepText", () => {
  it("splits number, repo, type, title, reason", () => {
    expect(parseStepText("Step 2a (platform-modules) [build+hole]: user refs -- why build, no hole: mechanical.")).toEqual({
      step: "2a", repo: "platform-modules", type: "build+hole", title: "user refs", reason: "mechanical", covers: [],
    });
  });

  it("accepts the tag before the repo and bold wrapping", () => {
    const r = parseStepText("**Step 3 [quick] (infra-repo):** bump the version");
    expect(r).toMatchObject({ step: "3", repo: "infra-repo", type: "quick", title: "bump the version" });
  });

  it("maps old learn/ship tags", () => {
    expect(parseStepText("Step 1 [learn]: x")).toMatchObject({ type: "build+hole", typeRaw: "learn" });
    expect(parseStepText("Step 1 [ship]: x")).toMatchObject({ type: "build", typeRaw: "ship" });
    expect(parseStepText("Step 1 [build + hole]: x")).toMatchObject({ type: "build+hole", typeRaw: "build + hole" });
  });

  it("reads the outcome after the reason", () => {
    const r = parseStepText("Step 3 [build]: wire users — why build: mechanical. Outcome 2026-11-18: wider than planned, 3 files.");
    expect(r.reason).toBe("mechanical");
    expect(r.outcome).toEqual({ date: "2026-11-18", text: "wider than planned, 3 files." });
    expect(r.title).toBe("wire users");
  });

  it("reads covers ids and keeps them in the title text", () => {
    const r = parseStepText("Step 1 [build]: login form, covers: R1.1, r2.3 — why build: UI");
    expect(r.covers).toEqual(["R1.1", "R2.3"]);
  });

  it("handles a step with no number and a tag later in the line", () => {
    expect(parseStepText("Fix the job name [quick]: one line")).toMatchObject({ step: null, type: "quick", title: "Fix the job name: one line" });
  });

  it("does not split on 'why' inside a word or plain prose", () => {
    const r = parseStepText("Step 1 [build]: explain whyzzy things and why nobody: cares");
    expect(r.reason).toBeUndefined();
  });

  it("reads a reason in parentheses", () => {
    expect(parseStepText("Step 1 [quick]: rename (why quick: no behavior change)").reason).toBe("no behavior change");
  });

  it("never throws on junk", () => {
    for (const s of ["", "Step", "Step x [", "[[[]]]", "Step 1 (unclosed [build: x", "why:", "Outcome 2026-01-01:"]) {
      expect(() => parseStepText(s)).not.toThrow();
    }
  });
});

describe("parsePlan", () => {
  it("parses phases, markers, types and counts", () => {
    const m = parsePlan(BASIC);
    expect(m.title).toBe("Plan — demo");
    expect(m.phases.map((p) => [p.number, p.title, p.steps.length])).toEqual([[1, "Scaffold", 4], [2, "Ship", 1]]);
    expect(m.phases[0].steps.map((s) => s.marker)).toEqual(["done", "focus", "todo", "dropped"]);
    expect(m.phases[0].steps.map((s) => s.type)).toEqual(["quick", "build+hole", "build", "spike"]);
    expect(m.counts).toEqual({ todo: 2, focus: 1, done: 1, dropped: 1, total: 5 });
    expect(m.focus?.step).toBe("2");
    expect(m.focus?.phase).toBe(1);
    expect(m.preamble.join("\n")).toContain("Repos:");
    expect(phaseProgress(m.phases[0])).toEqual({ done: 1, total: 3 });
  });

  it("accepts Kiro's optional star", () => {
    const m = parsePlan("## Phase 1 — K\n- [-]* Step 1 [quick]: maybe\n- [ ]* Step 2: later\n");
    expect(allSteps(m).map((s) => [s.marker, s.optional])).toEqual([["dropped", true], ["todo", true]]);
  });

  it("joins Design.md's heading and Status onto the matching step", () => {
    const design = "# Design (in progress) — demo\n\n## Phase 1 / Step 3 [build] — Wire the API\nRepo: acme/widgets\nStatus: BUILD, no hole, tests running\n\n### SPEC\n1. x\n";
    const m = parsePlan(BASIC.replace("[~]", "[ ]"), design);
    const s = m.phases[0].steps[2];
    expect(s.design).toMatchObject({ phase: 1, step: "3", status: "BUILD, no hole, tests running", type: "build" });
    expect(m.focus).toBe(s);
  });

  it("prefers the [~] step for focus over Design.md", () => {
    const design = "## Phase 2 / Step 1 [quick] — notes\nStatus: SPEC answered\n";
    const m = parsePlan(BASIC, design);
    expect(m.focus?.step).toBe("2");
    expect(m.phases[1].steps[0].design?.status).toBe("SPEC answered");
  });

  it("reads a date-stamped DesignDone-style heading and ignores an empty scaffold", () => {
    expect(parseDesign("## 2026-10-15 — Phase 2 / Step 4 [build+hole] — x\nStatus: REVIEW, last batch committed")).toMatchObject({ phase: 2, step: "4", type: "build+hole" });
    expect(parseDesign("# Design (in progress) — demo\n\n_Empty — pick a step._\n")).toBeUndefined();
  });

  it("keeps sub-bullets, notes between steps and wrapped lines in the right place", () => {
    const text = [
      "## Phase 3 — Messy",
      "",
      "Some context paragraph for the phase.",
      "",
      "- [x] **Step 1 [build]:** a long step with a [link](http://x.y) and `code`",
      "  that wraps onto a second line — why build: wiring.",
      "    - [x] Batch 7b: sub task one",
      "    - a plain sub-bullet with Outcome 2026-02-03: shipped",
      "",
      "A note between steps, at the margin.",
      "",
      "- [ ] Step 2 [quick]: next",
      "",
      "### Details (not a phase)",
      "- free bullet under a sub-heading",
    ].join("\n");
    const m = parsePlan(text);
    expect(m.phases).toHaveLength(1);
    const [s1, s2] = m.phases[0].steps;
    expect(m.phases[0].steps).toHaveLength(2);
    expect(s1.reason).toBe("wiring");
    expect(s1.title).toContain("that wraps onto a second line");
    expect(s1.notes).toEqual(["    - [x] Batch 7b: sub task one", "    - a plain sub-bullet with Outcome 2026-02-03: shipped"]);
    expect(s1.outcome).toEqual({ date: "2026-02-03", text: "shipped" });
    expect(m.phases[0].notes).toContain("A note between steps, at the margin.");
    expect(m.phases[0].notes).toContain("### Details (not a phase)");
    expect(s2.notes).toEqual([]);
  });

  it("reads the repo from a phase heading and step lines with repos", () => {
    const m = parsePlan("## Phase 1 (infra-a): Fix access\n- [x] Step 1 (infra-a) [build+hole]: grant read\n");
    expect(m.phases[0]).toMatchObject({ number: 1, title: "(infra-a): Fix access" });
    expect(m.phases[0].steps[0]).toMatchObject({ repo: "infra-a", type: "build+hole", title: "grant read" });
  });

  it("puts checkboxes under a non-phase section into an unnumbered group and drops empty sections", () => {
    const m = parsePlan("# Plan\n\n## Context\n\nprose only\n\n## Phase 1 — A\n- [ ] Step 1: a\n\n## Open items / backlog\n- [ ] look at caching\n");
    expect(m.phases.map((p) => [p.number, p.title])).toEqual([[1, "A"], [null, "Open items / backlog"]]);
    expect(m.phases[1].steps[0]).toMatchObject({ step: null, phase: null, title: "look at caching" });
  });

  it("ignores checkboxes inside code fences", () => {
    const m = parsePlan("## Phase 1 — A\n```md\n- [ ] Step 9: not real\n```\n- [ ] Step 1: real\n");
    expect(allSteps(m).map((s) => s.step)).toEqual(["1"]);
  });

  it("handles steps before any heading, CRLF and tabs", () => {
    const m = parsePlan("- [x] Step 1 [quick]: first\r\n\t- sub note\r\n- [ ] Step 2: second\r\n");
    expect(m.phases).toHaveLength(1);
    expect(m.phases[0].number).toBeNull();
    expect(m.phases[0].steps.map((s) => s.title)).toEqual(["first", "second"]);
    expect(m.phases[0].steps[0].notes).toEqual(["\t- sub note"]);
  });

  it("reads Step 2a1-style numbers, their tasks and their step design", () => {
    const m = parsePlan("## Phase 4 — State\n- [x] Step 2a1 [build]: config\n- [~] Step 2a12 (infra) [quick]: slots\n  - [ ] 2a12.1 one\n");
    expect(allSteps(m).map((s) => [s.step, s.title, s.type, s.tasks.map((t) => t.id)])).toEqual([["2a1", "config", "build", []], ["2a12", "slots", "quick", ["2a12.1"]]]);
    expect(parseDesign("## Phase 4 / Step 2a1 [build] — config\nStatus: SPEC\n")).toMatchObject({ phase: 4, step: "2a1" });
  });

  it("reads Step 2a-style numbers and a phase heading at ### level", () => {
    const m = parsePlan("### Phase 4 — Central state\n- [ ] Step 2a [build]: config from S3\n- [ ] Step 2b [build]: slots\n");
    expect(allSteps(m).map((s) => [s.phase, s.step])).toEqual([[4, "2a"], [4, "2b"]]);
  });

  it("never throws on hostile input", () => {
    const junk = ["", "\n\n\n", "#", "## Phase", "## Phase x", "- [", "- [ ]", "- [~]", "```", "- [x] Step 1 (", "\u0000\u0001", "#".repeat(10)];
    for (const j of junk) expect(() => parsePlan(j, j)).not.toThrow();
    expect(() => parsePlan(undefined as unknown as string, null as unknown as string)).not.toThrow();
    const long = `## Phase 1 — L\n- [ ] Step 1 [build]: ${"word ".repeat(5000)} — why build: ${"x".repeat(5000)}`;
    expect(parsePlan(long).phases[0].steps[0].reason?.length).toBe(5000);
  });
});

describe("open pair items", () => {
  it("counts Code bullets marked pair and not done; skips fences and other sections", () => {
    const d = "# I\n\n## Phase 1 / Step 2 [build] — x\nStatus: BUILD, move 1\n\n### SPEC\n- `a.ts` (pair): not in Code\n\n### Code\n- `src/a.ts::f` (pair): new\n- `src/b.ts::g` [pair]: new\n- `src/c.ts` `pair` item\n- `src/d.ts::h` (pair, done): closed\n- `src/e.ts` (agent): wiring\n- a repair note (no mark)\n```\n- `x.ts` (pair)\n```\n\n### BUILD notes\n- `z.ts` (pair)\n";
    expect(parseDesign(d)?.openPairItems).toBe(3);
    expect(parseDesign("## Phase 1 / Step 2 [build] — x\nStatus: SPEC\n")?.openPairItems).toBeUndefined();
    // The first open pair item decides: "to design" counts only when its turn has come.
    const code = (...items: string[]) => parseDesign(`## Phase 1 / Step 2 [build] — x\nStatus: BUILD\n\n### Code\n${items.map((i) => `- ${i}\n`).join("")}`);
    expect(code("1.1 `f` (pair, done): x", "1.2 (pair, to design): y 1.9")?.designNext).toBe("1.2");
    expect(code("2a1.3 (pair, to design): y")?.designNext).toBe("2a1.3");
    expect(code("(pair, to design): y")?.designNext).toBe("the step");
    expect(code("1.1 `f` (pair): x", "1.2 (pair, to design): y")?.designNext).toBeUndefined();
  });
});

describe("mode", () => {
  it("defaults to pair when the header has no Mode or Pace line", () => {
    const m = parsePlan(BASIC);
    expect(m.mode).toBe("pair");
    expect(m.modeRaw).toBeUndefined();
    expect(m.modeFrom).toBeUndefined();
  });

  it("reads each mode and the spellings people write", () => {
    expect(parsePlan("# Plan — x\n\n**Mode:** loop\n\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n").mode).toBe("loop");
    expect(parsePlan("# Plan — x\n**Mode**: Batch\n").mode).toBe("batch");
    expect(parsePlan("# Plan — x\nMode: pair (default)\n")).toMatchObject({ mode: "pair", modeFrom: "mode", modeLine: 2 });
    expect(parsePlan("# Plan — x\n**Mode:** `batch` — a phase at a time\n").mode).toBe("batch");
  });

  it("maps an old Pace line: full and light pair, loop stays loop", () => {
    expect(parsePlan("# Plan — x\n**Pace:** full\n")).toMatchObject({ mode: "pair", modeFrom: "pace", modeLine: 2 });
    expect(parsePlan("# Plan — x\n**Pace**: Light\n").mode).toBe("pair");
    expect(parsePlan("# Plan — x\n**Pace:** `loop` — for /loop runs\n").mode).toBe("loop");
    expect(parsePlan("# Plan — x\n**Pace:** loop\n").modeRaw).toBeUndefined();
  });

  it("a Mode line wins over an old Pace line, in either order", () => {
    expect(parsePlan("# Plan — x\n**Pace:** loop\n**Mode:** pair\n")).toMatchObject({ mode: "pair", modeFrom: "mode", modeLine: 3 });
    expect(parsePlan("# Plan — x\n**Mode:** batch\n**Pace:** loop\n")).toMatchObject({ mode: "batch", modeFrom: "mode", modeLine: 2 });
    // A bad or bare Mode line is kept for drift, and the mode falls back to a valid Pace line.
    expect(parsePlan("# Plan — x\n**Pace:** loop\n**Mode:** turbo\n")).toMatchObject({ mode: "loop", modeRaw: "turbo", modeFrom: "mode", modeLine: 3 });
    expect(parsePlan("# Plan — x\n**Mode** batch\n**Pace:** loop\n")).toMatchObject({ mode: "loop", modeFrom: "mode", modeLine: 2 });
    expect(parsePlan("# Plan — x\n**Mode:** turbo\n**Pace:** turbo\n")).toMatchObject({ mode: "pair", modeRaw: "turbo" });
  });

  it("keeps an unknown value as modeRaw and falls back to pair", () => {
    expect(parsePlan("# Plan — x\n**Mode:** turbo\n")).toMatchObject({ mode: "pair", modeRaw: "turbo" });
    // "batch" was never a pace: an old Pace line with it is not understood.
    expect(parsePlan("# Plan — x\n**Pace:** batch\n")).toMatchObject({ mode: "pair", modeRaw: "batch", modeFrom: "pace" });
  });

  it("ignores a Mode line inside a phase or a code fence", () => {
    expect(parsePlan("# Plan — x\n## Phase 1 — A\n**Mode:** loop\n- [ ] Step 1 [build]: a\n").mode).toBe("pair");
    expect(parsePlan("# Plan — x\n```\n**Mode:** loop\n```\n").mode).toBe("pair");
    expect(parsePlan("# Plan — x\n```\n**Pace:** loop\n```\n").mode).toBe("pair");
  });
});
