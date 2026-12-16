import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { alignmentCheck, needsSlim } from "../src/shared/alignment.js";
import { countable, driftCheck, formatDrift, journalDrift, planSize, shapeDrift, splitDrift, whoDrift, wordCount, warnings } from "../src/shared/drift.js";
import { allSteps, parsePlan } from "../src/shared/plan.js";
import { githubSlug, headingSlugs } from "../src/shared/slug.js";
import { makeRoot } from "./helpers.js";

const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");
const kinds = (xs: { kind: string }[]) => xs.map((x) => x.kind);

describe("githubSlug and headingSlugs", () => {
  it("slugs like GitHub: lower case, punctuation dropped, spaces to dashes, repeats numbered", () => {
    expect(githubSlug("Slots & outcome transactions")).toBe("slots--outcome-transactions");
    expect(githubSlug("`state` § Outcomes (v2)")).toBe("state--outcomes-v2");
    expect(githubSlug("snake_case stays")).toBe("snake_case-stays");
    expect(headingSlugs("# A\n## Notes\n```\n## Not a heading\n```\n### Notes\n")).toEqual(["a", "notes", "notes-1"]);
  });
});

describe("design: link parsing", () => {
  it("reads a markdown link, a bare path and a link on a sub-bullet", () => {
    const p = parsePlan(
      "## Phase 1 — A\n" +
        "- [ ] Step 1 [build]: slots. why build: atomic. design: [state § Outcomes](design/state.md#outcomes). covers: R1.1\n" +
        "- [ ] Step 2 [quick]: docs. design: design/docs.md\n" +
        "- [ ] Step 3 [build]: x\n  - design: [s](design/s.md#a-b)\n",
    );
    const [a, b, c] = p.phases[0].steps;
    expect(a.designLink).toEqual({ label: "state § Outcomes", path: "design/state.md", anchor: "outcomes" });
    expect(a.covers).toEqual(["R1.1"]);
    expect(b.designLink).toEqual({ label: "design/docs.md", path: "design/docs.md" });
    expect(c.designLink).toMatchObject({ path: "design/s.md", anchor: "a-b" });
  });
});

describe("shape checks", () => {
  it("flags a step over 80 words, not counting covers ids or link targets", () => {
    const covers = Array.from({ length: 40 }, (_, i) => `R${i + 1}.1`).join(", ");
    const plan = `# Plan\n\n## Phase 1 — A\n- [ ] Step 1 [build]: ${words(70)}. covers: ${covers}\n- [ ] Step 2 [build]: ${words(81)}\n- [ ] Step 3 [build]: ${words(70)} [x](design/${"a/".repeat(30)}b.md)\n`;
    const r = shapeDrift(plan);
    expect(r.map((x) => [x.kind, x.line])).toEqual([["step-size", 5]]);
    // "Step 2 [build]:" counts too: 81 + 3.
    expect(r[0]).toMatchObject({ warn: true, step: "Phase 1 / Step 2", message: expect.stringContaining("84 words") });
  });

  it("counts a step's wrapped lines and nested bullets", () => {
    const plan = `## Phase 1 — A\n- [ ] Step 1 [build]: ${words(30)}\n  ${words(30)}\n  - ${words(15)}\n    - ${words(10)}\n- [ ] Step 2 [quick]: short\n`;
    const r = shapeDrift(plan);
    expect(r.map((x) => [x.kind, x.line])).toEqual([["step-size", 2]]);
    expect(r[0].message).toContain(" 88 words");
  });

  it("flags a header over 150 words; the title does not count", () => {
    expect(shapeDrift(`# ${words(50)}\n\n${words(150)}\n\n## Phase 1 — A\n`)).toEqual([]);
    const r = shapeDrift(`# Plan\n\n${words(100)}\n${words(51)}\n\n## Phase 1 — A\n`);
    expect(r).toEqual([expect.objectContaining({ kind: "header-size", line: 1, message: expect.stringContaining("151 words") })]);
  });

  it("allows Contents and Phase sections, flags any other ## section, ignores fences and ###", () => {
    const plan = "# Plan\n## Contents\n- a\n## Phase 1 — A\n### Notes\n```\n## Fake\n```\n## **2026-10-01 — Phase 2** — B\n## Later phases\n## Open questions\n";
    const r = shapeDrift(plan);
    expect(r.map((x) => [x.kind, x.line])).toEqual([["plan-section", 10], ["plan-section", 11]]);
    expect(r[0].message).toContain('"Later phases"');
  });

  it("checks design: links against the files and their headings", () => {
    const files: Record<string, string> = { "design/state.md": "# State\n## Slots & outcomes\n" };
    const read = (rel: string) => files[rel];
    const plan =
      "## Phase 1 — A\n" +
      "- [ ] Step 1 [build]: a. design: [ok](design/state.md#slots--outcomes)\n" +
      "- [ ] Step 2 [build]: b. design: [no file](design/missing.md)\n" +
      "- [ ] Step 3 [build]: c. design: [no heading](design/state.md#nope)\n" +
      "- [ ] Step 4 [build]: d. design: [out](../other/design.md)\n" +
      "- [ ] Step 5 [build]: e. design: [dots](./design/../design/state.md#Slots--Outcomes)\n";
    const r = shapeDrift(plan, read);
    expect(r.map((x) => [x.kind, x.line])).toEqual([["design-link", 3], ["design-link", 4], ["design-link", 5]]);
    expect(r.map((x) => x.message)).toEqual([
      expect.stringContaining("file not found"),
      expect.stringContaining("no heading #nope"),
      expect.stringContaining("outside the session"),
    ]);
    // Without a reader the link check is skipped.
    expect(shapeDrift(plan)).toEqual([]);
  });

  it("planSize splits words in steps from words outside phases", () => {
    const s = planSize(`# Plan\n${words(10)}\n## Contents\n- x\n## Phase 1 — A\n- [ ] Step 1 [build]: ${words(90)}\n## Notes\n${words(20)}\n`);
    expect(s).toMatchObject({ steps: 1, bigSteps: 1, headerWords: 10, otherWords: 30 });
    expect(s.stepWords).toBe(wordCount(`Step 1 [build]: ${words(90)}`));
  });
});

describe("open build steps without tasks", () => {
  const at = (plan: string) => splitDrift(plan).map((x) => x.line);
  it("flags an open build step nobody split, and says which", () => {
    const plan = "# Plan\n\n## Phase 1 — A\n- [ ] Step 1 [build]: a\n- [~] Step 2 [build]: b\n- [ ] Step 3 [build]: c\n  - [ ] 3.1 one behavior\n";
    expect(at(plan)).toEqual([4, 5]);
    expect(splitDrift(plan)[0]).toMatchObject({ kind: "task-missing", warn: true, step: "Phase 1 / Step 1" });
  });
  it("leaves closed, quick and spike steps, and a step that says why it has none", () => {
    expect(at("## Phase 1 — A\n- [x] Step 1 [build]: a\n- [-] Step 2 [build]: b\n- [ ] Step 3 [quick]: c\n- [ ] Step 4 [spike]: d\n- [ ] Step 5 [build]: e. No tasks: one line in one file\n")).toEqual([]);
  });
  it("does not count a checkbox without a number, or dropped tasks only", () => {
    expect(at("## Phase 1 — A\n- [ ] Step 1 [build]: a\n  - [ ] write it\n- [ ] Step 2 [build]: b\n  - [-] 2.1 gone\n")).toEqual([2, 4]);
  });
  it("comes with a prompt that has session-plan propose the tasks", () => {
    const x = alignmentCheck({ session: "demo", plan: "## Phase 1 — A\n- [ ] Step 1 [build]: a\n", readFile: () => undefined }).find((i) => i.kind === "task-missing")!;
    expect(x).toMatchObject({ severity: "warn", owner: "session-plan" });
    expect(x.prompt).toContain("Phase 1 / Step 1 (Plan.md:2) is open and has no tasks");
  });
});

describe("who writes each open task (mode pair)", () => {
  const plan = (mode: string) => `# Plan\n\n${mode}## Phase 1 — A\n- [x] Step 1 [build]: a\n  - [x] 1.1 old\n- [~] Step 2 [build]: b\n  - [x] 2.1 done\n  - [-] 2.2 gone\n  - [ ] 2.3 (pair) rule\n  - [~] 2.4 bare\n  - [ ] 2.5 bare (pair) later in the text\n- [ ] Step 3 [build]: c\n  - [ ] 3.1 (agent) wiring\n`;
  it("names the open tasks without a mark, once per step, and leaves closed tasks and steps", () => {
    const r = whoDrift(plan("**Mode:** pair\n\n"));
    expect(r.map((x) => [x.kind, x.line, x.warn, x.message])).toEqual([["task-who", 12, true, "Phase 1 / Step 2: open tasks 2.4, 2.5 do not say (pair) or (agent)"]]);
  });
  it("runs with no Mode line (pair), and not in batch or loop", () => {
    expect([whoDrift(plan("")).length, whoDrift(plan("**Mode:** batch\n\n")).length, whoDrift(plan("**Mode:** loop\n\n")).length]).toEqual([1, 0, 0]);
  });
  it("reads the mark and keeps it out of the text", () => {
    const t = allSteps(parsePlan("## Phase 1 — A\n- [ ] Step 1 [build]: a\n  - [ ] 1.1 (Pair): rule\n  - [ ] 1.2 (agent, was pair) x\n  - [ ] 1.3 [pair done] y\n  - [ ] 1.4 pair socks\n"))[0].tasks;
    expect(t.map((x) => [x.who, x.text])).toEqual([["pair", "rule"], ["agent", "x"], ["pair", "y"], [undefined, "pair socks"]]);
  });
  it("comes with a prompt that has session-plan propose the marks", () => {
    const x = alignmentCheck({ session: "demo", plan: plan(""), readFile: () => undefined }).find((i) => i.kind === "task-who")!;
    expect(x).toMatchObject({ severity: "warn", owner: "session-plan" });
    expect(x.prompt).toContain("open tasks 2.4, 2.5");
  });
});

describe("decision journal type and warnings vs. exit code", () => {
  it("accepts decision lines", () => {
    expect(journalDrift("- [2026-12-01 10:00] decision: (user) division prefix on every key\n")).toEqual([]);
  });

  it("keeps shape warnings out of countable and the exit code unless --strict", () => {
    const plan = `# Plan — demo\n\n## Phase 1 — Start\n\n- [ ] Step 1 [build]: ${words(90)}\n\n## Notes\nx\n`;
    const r = driftCheck({ plan });
    expect(countable(r)).toEqual([]);
    expect(kinds(warnings(r))).toEqual(["step-size", "plan-section", "task-missing"]);
    expect(formatDrift("demo", r)).toContain("no mechanical drift found\nwarnings (3");
    const { root } = makeRoot({ "Plan.md": plan });
    expect(runCheck(["--drift", "--session", "demo", "--root", root]).code).toBe(0);
    const strict = runCheck(["--drift", "--strict", "--session", "demo", "--root", root]);
    expect(strict.code).toBe(1);
    expect(strict.out).toContain("Plan.md:5  step-size");
  });

  it("check --drift reads design/ files for the link check", () => {
    const { root, sess } = makeRoot({ "Plan.md": "# Plan\n\n## Phase 1 — A\n- [ ] Step 1 [build]: a. design: [s](design/s.md#b)\n" });
    expect(runCheck(["--drift", "--json", "--session", "demo", "--root", root]).out).toContain("file not found");
    mkdirSync(join(sess, "design"));
    writeFileSync(join(sess, "design", "s.md"), "# S\n## B\n");
    expect(runCheck(["--drift", "--json", "--session", "demo", "--root", root]).out).not.toContain("design-link");
  });
});

describe("alignment: shape issues", () => {
  it("maps each shape kind to session-plan with a fix and a slim prompt", () => {
    const plan = `# Plan\n\n${words(160)}\n\n## Phase 8 — A\n- [ ] Step 7 [build]: ${words(90)}. design: [x](design/x.md)\n## Open questions\n- q\n`;
    const out = alignmentCheck({ session: "demo", plan, readFile: () => undefined });
    const shape = out.filter((x) => ["step-size", "header-size", "plan-section", "design-link"].includes(x.kind));
    expect(kinds(shape).sort()).toEqual(["design-link", "header-size", "plan-section", "step-size"]);
    for (const x of shape) expect(x).toMatchObject({ owner: "session-plan", severity: "warn" });
    const step = shape.find((x) => x.kind === "step-size")!;
    expect(step.fix).toContain("Ask session-plan to slim the plan: move Phase 8 / Step 7's detail to design/<topic>.md");
    expect(step.prompt).toContain("drafts/Plan.slim.draft.md");
    expect(shape.find((x) => x.kind === "plan-section")!.fix).toContain('"Open questions"');
    expect(needsSlim(out)).toBe(true);
    expect(needsSlim(shape.filter((x) => x.kind === "design-link"))).toBe(false);
  });

  it("alignment route returns the plan size", async () => {
    const { req } = makeRoot();
    const j = await (await req("/api/alignment?session=demo")).json();
    expect(j.sessions[0].planSize).toMatchObject({ steps: 2, bigSteps: 0 });
  });
});
