import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { pickStepFiles, STEP_FILE, STEP_DONE } from "../src/shared/design.js";
import { driftCheck, formatDrift, countable, warnings } from "../src/shared/drift.js";
import { alignmentCheck, needsAlign } from "../src/shared/alignment.js";
import { alignSessionPrompt } from "../src/shared/prompts.js";
import { isOwned } from "../src/shared/rules.js";
import { runCheck } from "../src/check.js";
import { makeRoot } from "./helpers.js";

const FOCUS = "## Phase 1 / Step 2 [build+hole] — parse\nStatus: BUILD, hole not yet filled\n";

describe("pickStepFiles: Implementation.md first, Design.md as the fallback", () => {
  const has = (...names: string[]) => (n: string) => names.includes(n);
  it("uses the new pair when it exists, and flags both pairs", () => {
    expect(pickStepFiles(has("Implementation.md"))).toEqual({ file: STEP_FILE, done: STEP_DONE, old: false, both: false });
    expect(pickStepFiles(has("Implementation.md", "Design.md"))).toMatchObject({ file: "Implementation.md", both: true, old: false });
  });
  it("falls back to the old pair when only it exists", () => {
    expect(pickStepFiles(has("Design.md", "DesignDone.md"))).toEqual({ file: "Design.md", done: "DesignDone.md", old: true, both: false });
    expect(pickStepFiles(has("DesignDone.md"))).toMatchObject({ file: "Design.md", old: true });
  });
  it("names the new pair when neither exists", () => {
    expect(pickStepFiles(has())).toEqual({ file: "Implementation.md", done: "ImplementationDone.md", old: false, both: false });
  });
});

describe("drift: step-file-old-name (info) and step-file-both (warn)", () => {
  it("an old-name session gets an info note that never fails, not even with --strict", () => {
    const r = driftCheck({ design: "# D\n\n_Empty_\n", stepFiles: pickStepFiles((n) => n === "Design.md") });
    const note = r.find((x) => x.kind === "step-file-old-name");
    expect(note).toMatchObject({ info: true, file: "Design.md" });
    expect(note?.message).toContain("align the session");
    expect(countable(r)).toEqual([]);
    expect(warnings(r)).toEqual([]);
  });
  it("both pairs give a shape warning on Implementation.md", () => {
    const r = driftCheck({ stepFiles: pickStepFiles((n) => n === "Design.md" || n === "Implementation.md") });
    expect(warnings(r)).toEqual([expect.objectContaining({ kind: "step-file-both", file: "Implementation.md" })]);
    expect(r[0].message).toBe("both Design.md and Implementation.md exist; align renames the old pair");
  });
  it("design issues name the file actually read", () => {
    const r = driftCheck({ design: "# D\n\n## Old notes\nx\n", stepFiles: pickStepFiles((n) => n === "Implementation.md") });
    expect(r.find((x) => x.kind === "design-status")?.file).toBe("Implementation.md");
    expect(formatDrift("s", r)).toContain("Implementation.md:3");
  });
  it("is quiet on the new names", () => {
    expect(driftCheck({ stepFiles: pickStepFiles((n) => n === "Implementation.md") })).toEqual([]);
  });
});

describe("alignment: step-file notes, missing Session.md, and the align prompt", () => {
  const plan = "# Plan\n\n## Phase 1 — A\n\n- [ ] Step 1 [build]: x\n";
  it("maps the old-name note to info with an align fix", () => {
    const out = alignmentCheck({ session: "s", plan, design: "# D\n\n_Empty_\n", stepFiles: pickStepFiles((n) => n === "Design.md"), sessionMd: true });
    const x = out.find((i) => i.kind === "step-file-old-name");
    expect(x).toMatchObject({ severity: "info", owner: "session-flow align", file: "Design.md" });
    expect(x?.fix).toContain("align the session");
    expect(x?.prompt).toContain("/session-flow align session s");
  });
  it("names Implementation.md in the shape checks when that is the file", () => {
    const out = alignmentCheck({ session: "s", plan, design: "# D\n\n## Goal\nx\n", stepFiles: pickStepFiles((n) => n === "Implementation.md"), sessionMd: true });
    expect(out.find((i) => i.kind === "design-old-shape")).toMatchObject({ file: "Implementation.md" });
  });
  it("flags a missing Session.md only when told it is missing", () => {
    expect(alignmentCheck({ session: "s", plan, sessionMd: false }).find((i) => i.kind === "session-md-missing")).toMatchObject({ severity: "info" });
    expect(alignmentCheck({ session: "s", plan }).some((i) => i.kind === "session-md-missing")).toBe(false);
  });
  it("needsAlign: old names, plan shape, markers and types, missing Session.md; not pace or journal", () => {
    for (const kind of ["step-file-old-name", "step-file-both", "step-size", "header-size", "plan-section", "design-link", "plan-marker", "untyped-step", "old-type", "phase-finished", "session-md-missing"]) {
      expect(needsAlign([{ kind }]), kind).toBe(true);
    }
    expect(needsAlign([{ kind: "pace-missing" }, { kind: "journal-time" }, { kind: "legacy" }, { kind: "uncovered" }])).toBe(false);
    expect(needsAlign([])).toBe(false);
  });
  it("the align prompt lists the hand-offs in order and stops for review", () => {
    const p = alignSessionPrompt("old-sess", [{ kind: "step-file-old-name" }, { kind: "step-size" }, { kind: "untyped-step" }, { kind: "session-md-missing" }]);
    expect(p).toContain("/session-flow align session old-sess");
    expect(p).toContain("drafts/Align.draft.md");
    const order = ["Design.md/DesignDone.md to Implementation.md/ImplementationDone.md", "markers and types", "slim the plan", "tidy", "check --drift --strict"].map((s) => p.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(p).toMatch(/stop/i);
    expect(p).toContain("Session.md");
  });
  it("the align prompt says when there is nothing to rename", () => {
    expect(alignSessionPrompt("s", [{ kind: "step-size" }])).toContain("nothing to rename");
  });
});

describe("owned files: both names", () => {
  it("refuses Implementation.md, ImplementationDone.md and the old pair", () => {
    for (const f of ["Implementation.md", "ImplementationDone.md", "Design.md", "DesignDone.md", "sub/Implementation.md"]) expect(isOwned(f), f).toBe(true);
  });
});

describe("server and CLI: read either name", () => {
  it("joins Implementation.md onto the plan and the design view, preferring it over Design.md", async () => {
    const { req } = makeRoot({ "Implementation.md": `# I\n\n${FOCUS}`, "ImplementationDone.md": "# Done\n\n## 2026-01-01 — Phase 1 / Step 1 [quick] — set up\nStatus: REVIEW, last batch committed\n" });
    const plan = await (await req("/api/plan?s=demo")).json();
    expect(plan.plan.focus).toMatchObject({ step: "2", design: { status: "BUILD, hole not yet filled" } });
    const d = await (await req("/api/design?s=demo")).json();
    expect(d).toMatchObject({ file: "Implementation.md", doneFile: "ImplementationDone.md", hasDone: true });
    expect(d.done).toHaveLength(1);
  });
  it("falls back to Design.md/DesignDone.md when only the old pair exists", async () => {
    const { req } = makeRoot({ "Design.md": `# D\n\n${FOCUS}`, "DesignDone.md": "# Done\n" });
    const d = await (await req("/api/design?s=demo")).json();
    expect(d).toMatchObject({ file: "Design.md", doneFile: "DesignDone.md", hasDone: true, current: { empty: false } });
    const plan = await (await req("/api/plan?s=demo")).json();
    expect(plan.plan.focus?.design?.status).toBe("BUILD, hole not yet filled");
    const a = await (await req("/api/alignment?session=demo")).json();
    expect(a.sessions[0].issues.map((x: { kind: string }) => x.kind)).toContain("step-file-old-name");
  });
  it("check --drift: old names are an info note (exit 0, also --strict); both pairs warn", () => {
    const { root, sess } = makeRoot({ "Design.md": "# D\n\n_Empty_\n" });
    const old = runCheck(["--session", "demo", "--root", root, "--drift", "--strict"]);
    expect(old.code).toBe(0);
    expect(old.out).toContain("step-file-old-name");
    const both = makeRoot({ "Design.md": "# D\n", "Implementation.md": "# I\n\n_Empty_\n" });
    const r = runCheck(["--session", "demo", "--root", both.root, "--drift"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("step-file-both");
    expect(runCheck(["--session", "demo", "--root", both.root, "--drift", "--strict"]).code).toBe(1);
    void sess;
  });
});

describe("rules text: scaffolds and the CLOSE item use the new names", () => {
  const repo = new URL("../../../", import.meta.url).pathname;
  const txt = (p: string) => readFileSync(`${repo}${p}`, "utf8");
  it("the files and create topics scaffold Implementation.md / ImplementationDone.md", () => {
    const rules = txt("tools/agent-turn/topics/files.md");
    expect(rules).toContain("## `Implementation.md`: the record of the step in focus");
    expect(rules).toContain("# Implementation (in progress) — <session-name>");
    expect(rules).toContain("`# Implementation — finalized");
    expect(rules).not.toMatch(/`Design\.md`: the record/);
    const plan = txt("tools/agent-turn/topics/create.md");
    expect(plan).toContain("the empty scaffolds in topic `files`");
    expect(plan).toContain("[ImplementationDone.md](sessions/<session-name>/ImplementationDone.md)");
  });
  it("the CLOSE message names the archive item workflow_next.py returns", () => {
    expect(txt("tools/agent-turn/topics/close.md")).toContain("ImplementationDone.md");
    expect(txt("tools/agent-turn/workflow_next.py")).toContain('"implementation_archive"');
  });
  it("align mode renames the old pair first", () => {
    const flow = txt("tools/agent-turn/topics/align.md");
    expect(flow.indexOf("**Rename the step-design pair**")).toBeLessThan(flow.indexOf("**Markers and types**"));
  });
});
