import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { designDrift, driftCheck, formatDrift, journalDrift, planDrift } from "../src/shared/drift.js";
import { makeRoot } from "./helpers.js";

describe("journalDrift", () => {
  it("passes well-formed lines and ignores the title, blanks and fenced text", () => {
    const j = "# Journal — x\n\n- [2026-10-15 09:40] plan: approved.\n- [2026-10-15 11:40] code: (repo) Phase 1/Step 1 [build] done.\n```\n- no time here\n```\n";
    expect(journalDrift(j)).toEqual([]);
  });

  it("flags a missing time, a date with no time, and unknown or missing types", () => {
    const j = "# Journal\n- [2026-10-15] code: date only\n- code: no bracket\n- [2026-10-15 09:40] oddtype: odd type\n- [2026-10-15 09:40] just text\n";
    const r = journalDrift(j, "2026-10-15");
    expect(r.filter((x) => x.kind === "journal-time").map((x) => x.line)).toEqual([2, 3]);
    expect(r.filter((x) => x.kind === "journal-type").map((x) => [x.line, x.message.slice(0, 12)])).toEqual([[4, 'unknown type'], [5, "no type (pla"]]);
  });

  it("accepts every type session-plan lists, in any case", () => {
    const j = ["plan", "code", "bugfix", "spike", "Note"].map((t) => `- [2026-01-01 10:00] ${t}: x`).join("\n");
    expect(journalDrift(j)).toEqual([]);
  });
});

describe("planDrift", () => {
  it("flags untyped steps, old tags and more than one [~]", () => {
    const p = "# Plan\n\n## Phase 1 — A\n- [~] Step 1 [build]: a\n- [~] Step 2: no tag\n- [ ] Step 3 [learn]: old tag\n";
    const r = planDrift(p);
    expect(r.map((x) => [x.kind, x.line])).toEqual([["untyped-step", 5], ["old-type", 6], ["focus-count", 5]]);
    expect(r[1].message).toContain("[learn]");
    expect(r[2].message).toContain("lines 4, 5");
  });

  it("is quiet on a clean plan and an empty one", () => {
    expect(planDrift("# Plan\n## Phase 1 — A\n- [x] Step 1 [quick]: a\n- [~] Step 2 [build+hole]: b\n")).toEqual([]);
    expect(planDrift("")).toEqual([]);
  });
});

describe("designDrift", () => {
  it("is quiet on the empty scaffold and on a Design.md with a Status line", () => {
    expect(designDrift("# Design (in progress) — x\n\n_Empty — pick a step; its SPEC lands here once you answer it._\n")).toEqual([]);
    expect(designDrift("# Design\n\n## Phase 1 / Step 2 [build] — b\nStatus: SPEC answered\n")).toEqual([]);
    expect(designDrift(undefined)).toEqual([]);
  });

  it("flags a filled Implementation.md with no Status line", () => {
    const r = designDrift("# Design\n\n## Old design notes\nSome text\n");
    expect(r).toEqual([{ kind: "design-status", file: "Implementation.md", line: 3, message: expect.stringContaining("no Status:") }]);
  });
});

describe("driftCheck and session-ui check --drift", () => {
  it("joins the checks in file order and formats them", () => {
    const r = driftCheck({ journal: "- code: x\n", plan: "## Phase 1 — A\n- [ ] Step 1: x\n", design: "# D\nnotes\n" });
    expect(r.map((x) => x.file)).toEqual(["Journal.md", "Plan.md", "Implementation.md"]);
    expect(formatDrift("demo", r)).toContain("3 issues");
    expect(formatDrift("demo", [])).toContain("no mechanical drift");
  });

  it("exits 0 on a clean session and 1 with issues, as text or JSON", () => {
    const clean = makeRoot();
    expect(runCheck(["--session", "demo", "--root", clean.root, "--drift"])).toMatchObject({ code: 0 });
    const { root } = makeRoot({ "Journal.md": "# Journal\n- [2999-01-01] code: no time\n" });
    const r = runCheck(["--drift", "--session", "demo", "--root", root]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Journal.md:2  journal-time");
    const j = JSON.parse(runCheck(["--drift", "--json", "--session", "demo", "--root", root]).out);
    expect(j).toMatchObject({ session: "demo", issues: [{ kind: "journal-time", line: 2 }] });
  });
});
