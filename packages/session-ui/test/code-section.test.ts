import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { alignmentCheck } from "../src/shared/alignment.js";
import { codeSectionDrift } from "../src/shared/drift.js";
import { codeItems, hasCodeSection, missingCodeSection, parseDesign, pastSpec } from "../src/shared/plan.js";
import { makeRoot } from "./helpers.js";

const entry = (status: string, body = "", tag = "build") =>
  `# Implementation (in progress) — demo\n\n## Phase 1 / Step 2 [${tag}] — parse\nRepo: x\nStatus: ${status}\n\n### SPEC\n1. Q? → A\n${body}`;
const CODE = "\n### Code\n- `src/a.ts::parse`: new\n```ts\n# not a heading\nexport function parse(s: string): number\n```\n";

describe("Code section helpers (plan.ts)", () => {
  it("pastSpec: SPEC answered, BUILD, DEBUG and REVIEW count; open SPEC does not", () => {
    for (const s of ["SPEC answered", "BUILD, no hole, tests running", "REVIEW, batch 1 of 2", "DEBUG"]) expect(pastSpec(s)).toBe(true);
    for (const s of [undefined, "", "SPEC", "SPEC, questions asked"]) expect(pastSpec(s)).toBe(false);
  });

  it("hasCodeSection stops at the next entry and skips fences", () => {
    expect(hasCodeSection(["### SPEC", "### Code", "x"])).toBe(true);
    expect(hasCodeSection(["### SPEC", "## Phase 2 / Step 1", "### Code"])).toBe(false);
    expect(hasCodeSection(["```", "### Code", "```"])).toBe(false);
  });

  it("missingCodeSection only for build steps", () => {
    expect(missingCodeSection("build", "BUILD", false)).toBe(true);
    expect(missingCodeSection("build+hole", "SPEC answered", undefined)).toBe(true);
    expect(missingCodeSection("build", "BUILD", true)).toBe(false);
    expect(missingCodeSection("quick", "BUILD", false)).toBe(false);
    expect(missingCodeSection("build", "SPEC", false)).toBe(false);
  });

  it("parseDesign sets hasCode", () => {
    expect(parseDesign(entry("BUILD"))?.hasCode).toBe(false);
    expect(parseDesign(entry("BUILD", CODE))?.hasCode).toBe(true);
  });
});

describe("codeSectionDrift", () => {
  it("warns for a build entry past SPEC with no ### Code", () => {
    const r = codeSectionDrift(entry("BUILD, no hole, tests running"));
    expect(r).toEqual([{ kind: "implementation-code", file: "Implementation.md", line: 3, warn: true, step: "Phase 1 / Step 2", message: expect.stringContaining("no ### Code section") }]);
    expect(codeSectionDrift(entry("SPEC answered"), "Design.md")[0]).toMatchObject({ file: "Design.md" });
  });

  it("is quiet with a Code section, at open SPEC, for quick steps and on the scaffold", () => {
    expect(codeSectionDrift(entry("BUILD", CODE))).toEqual([]);
    expect(codeSectionDrift(entry("SPEC"))).toEqual([]);
    expect(codeSectionDrift(entry("BUILD", "", "quick"))).toEqual([]);
    expect(codeSectionDrift("# Implementation (in progress) — demo\n\n_Empty_\n")).toEqual([]);
  });

  it("surfaces on Alignment with owner session-design", () => {
    const plan = "# Plan\n\n## Phase 1 — x\n\n- [~] Step 2 [build]: parse\n";
    const a = alignmentCheck({ session: "demo", plan, design: entry("BUILD"), sessionMd: true }).find((x) => x.kind === "implementation-code");
    expect(a).toMatchObject({ severity: "warn", owner: "session-design", fix: expect.stringContaining("add the ### Code section to Implementation.md for Phase 1 / Step 2") });
  });

  it("check --drift: a warning that fails only with --strict; ImplementationDone.md is not read", () => {
    const old = "# Implementation — finalized\n\n## 2026-01-01 — Phase 1 / Step 1 [build] — old\nStatus: REVIEW, last batch committed\n\n### SPEC\n1. a\n";
    const { root } = makeRoot({
      "Plan.md": "# Plan — demo\n\n## Phase 1 — Start\n\n- [x] Step 1 [build]: old\n- [~] Step 2 [build]: parse\n",
      "Implementation.md": entry("BUILD"),
      "ImplementationDone.md": old,
    });
    const r = runCheck(["--drift", "--session", "demo", "--root", root]);
    expect(r.out).toContain("implementation-code");
    expect(r.out).not.toContain("Step 1 is past SPEC");
    expect(r.code).toBe(0);
    expect(runCheck(["--drift", "--strict", "--session", "demo", "--root", root]).code).toBe(1);
  });
});

describe("Code section checklist items (plan.ts codeItems)", () => {
  const body = [
    "### Code",
    "- `src/a.ts:12` parse: new branch",
    "- **Code references**:",
    "  - `src/b.ts::Widget.load` loads",
    "  - `lib/c.py:3-9`: range",
    "- `prompt.context` is the hook (not a path)",
    "- `src/a.ts::other` again (merged)",
    "```ts",
    "- `src/fenced.ts` not an item",
    "```",
    "Tests:",
    "- a → b, see `src/a.ts`",
    "- c → d",
    "",
    "### BUILD notes",
    "- `src/after.ts` not in Code",
  ];
  it("file items from path references, one tests item with its cases", () => {
    expect(codeItems(body)).toEqual([
      { kind: "file", path: "src/a.ts", label: "src/a.ts  parse: new branch" },
      { kind: "file", path: "src/b.ts", label: "src/b.ts  loads" },
      { kind: "file", path: "lib/c.py", label: "lib/c.py  range" },
      { kind: "tests", label: "tests  2 cases", cases: 2 },
    ]);
  });
  it("a bold bullet Test cases line counts too; nothing without a Code section", () => {
    expect(codeItems(["### Code", "- **Test cases**:", "  - x", "- `README.md`: doc"])).toEqual([
      { kind: "tests", label: "tests  1 case", cases: 1 },
      { kind: "file", path: "README.md", label: "README.md  doc" },
    ]);
    expect(codeItems(["### SPEC", "- `src/a.ts`"])).toEqual([]);
  });
  it("parseDesign carries the Repo line and the items", () => {
    const d = parseDesign(entry("BUILD", "\n### Code\n- `src/a.ts`: calls `foo()`\n"))!;
    expect(d.repo).toBe("x");
    expect(d.codeItems).toEqual([{ kind: "file", path: "src/a.ts", label: "src/a.ts  calls foo()" }]);
  });
});
