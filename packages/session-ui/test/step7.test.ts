import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { alignmentCheck } from "../src/shared/alignment.js";
import { countable, countDecisions, driftCheck, journalDrift, planSize, warnings } from "../src/shared/drift.js";
import { holeDue, lastOwnedHole, PAIR_DUE_DAYS, pairDue, pairedStepLine, lastPairedStep, parseStepText } from "../src/shared/plan.js";
import { Workspace } from "../src/server/paths.js";
import { SearchIndex } from "../src/server/search.js";
import { sessionSummary } from "../src/server/session.js";
import { makeRoot } from "./helpers.js";

describe("check --drift: phase-finished and design-missing (T1)", () => {
  const plan = "# P\n\n## Phase 1 — a\n\n- [x] Step 1 [quick]: a\n\n## Phase 2 — b\n\n- [~] Step 1 [build]: b\n  - [~] 1.1 (agent) c\n";
  it("reports both as shape warnings", () => {
    const r = driftCheck({ plan, design: "# Design\n\n_Empty_\n", today: "2026-12-01" });
    expect(warnings(r).map((x) => x.kind).sort()).toEqual(["design-missing", "phase-finished"]);
    expect(countable(r)).toEqual([]);
  });
  it("fails only with --strict", () => {
    const { root } = makeRoot({ "Plan.md": plan });
    expect(runCheck(["--drift", "--session", "demo", "--root", root]).code).toBe(0);
    const s = runCheck(["--drift", "--strict", "--session", "demo", "--root", root]);
    expect(s.code).toBe(1);
    expect(s.out).toContain("phase-finished");
    expect(s.out).toContain("design-missing");
  });
  it("Alignment shows each once, with its owner", () => {
    const out = alignmentCheck({ session: "s", plan, design: "# Design\n\n_Empty_\n" });
    expect(out.filter((x) => x.kind === "phase-finished")).toHaveLength(1);
    expect(out.find((x) => x.kind === "design-missing")).toMatchObject({ owner: "session-design", severity: "warn" });
  });
});

describe("journal: what is legacy (T2, T3)", () => {
  it("an old type written today is a journal-type issue", () => {
    const r = journalDrift("- [2026-12-01 10:00] design: new line, old type\n", "2026-12-01");
    expect(r.map((x) => x.kind)).toEqual(["journal-type"]);
    expect(r[0].message).toContain("old type");
  });
  it("a malformed line dated before today is legacy, and so is an undated line above it", () => {
    const j = [
      "- [2026-11-12 10:00] note: x [3/5]",
      "- no stamp at all",
      "  - sub-bullet",
      "- [2026-11-20 10:00] code: fine",
      "- [2026-12-01 09:00] code: today [1/2]",
      "- no stamp, last line",
    ].join("\n");
    const r = journalDrift(j, "2026-12-01");
    expect(r.filter((x) => !x.info).map((x) => [x.kind, x.line])).toEqual([["journal-shape", 5], ["journal-time", 6], ["journal-type", 6]]);
    expect(r.find((x) => x.info)!.message).toContain("lines 1, 2, 3");
  });
});

describe("Alignment severity matches the CLI (U5)", () => {
  it("a journal issue that fails check --drift is an error", () => {
    const out = alignmentCheck({ session: "s", plan: "# P\n**Pace:** full\n", journal: "- [2026-12-01 10:00] wibble: x\n", today: "2026-12-01" });
    expect(out.find((x) => x.kind === "journal-type")!.severity).toBe("error");
  });
});

describe("covers: ids with no Requirements.md (U6)", () => {
  it("warns once", () => {
    const out = alignmentCheck({ session: "s", plan: "# P\n**Pace:** full\n\n## Phase 1 — a\n\n- [ ] Step 1 [build]: x — covers: R1.1\n" });
    expect(out.filter((x) => x.kind === "covers-no-requirements")).toHaveLength(1);
  });
  it("is quiet when Requirements.md exists", () => {
    const out = alignmentCheck({ session: "s", plan: "# P\n\n## Phase 1 — a\n\n- [ ] Step 1 [build]: x — covers: R1.1\n", requirements: "# R\n\n## R1 — a\n- R1.1 WHEN a THE SYSTEM SHALL b\n" });
    expect(out.map((x) => x.kind)).not.toContain("covers-no-requirements");
  });
});

describe("task title drops a mid-line covers: (U3)", () => {
  it("as in session-plan's example", () => {
    const s = parseStepText("Step 1 (repo) [build]: job config from the template, covers: R2.1 — why: known pattern");
    expect(s.title).toBe("job config from the template");
    expect(s.covers).toEqual(["R2.1"]);
    expect(s.reason).toBe("known pattern");
  });
});

describe("plan size counts the goal, repos and pace lines as plan (U2)", () => {
  it("keeps them out of otherWords", () => {
    const s = planSize("# Plan\n\n**Goal:** land files by date.\n**Repos:** a (branch b)\n**Pace:** full\n\n## Phase 1 — a\n\n- [ ] Step 1 [build]: x\n");
    expect(s.otherWords).toBe(0);
    expect(s.headerPlanWords).toBeGreaterThan(5);
  });
});

describe("search ranks real files above drafts (U4)", () => {
  it("Session.md before drafts/", () => {
    const { root } = makeRoot({ "Session.md": "# S\n\nwombat rule here\n", "drafts/Plan.slim.draft.md": "# D\n\nwombat rule here\n" });
    const hits = new SearchIndex(new Workspace(root)).search("wombat").filter((h) => h.kind === "file");
    expect(hits.map((h) => h.title)).toEqual(["Session.md", "drafts/Plan.slim.draft.md"]);
  });
});

describe("Overview counts decision lines (U1)", () => {
  it("in the summary", () => {
    expect(countDecisions("- [2026-12-01 10:00] decision: (user) a\n- [2026-12-01 10:01] note: b\n- [2026-12-01] Decision: c\n")).toBe(2);
    const { root } = makeRoot({ "Journal.md": "# J\n\n- [2026-12-01 10:00] decision: (user) a\n" });
    expect(sessionSummary(new Workspace(root), "demo").decisions).toBe(1);
  });
});

describe("last paired step (B1)", () => {
  const a = [
    "- [2026-11-17 14:30] code: (x) Phase 2/Step 1 [build+hole] done: y; 17/17 tests; hole owned (code).",
    "- [2026-11-26 15:41] code: (x) Phase 2/Step 2 [build+hole] done: z; hole filled by the agent.",
    "- [2026-11-27 09:00] code: (x) Phase 3/Step 1 [build+hole] done: hole assisted, not owned.",
    "- [2026-11-28 09:00] note: hole owned (code) in a note line does not count.",
  ].join("\n");
  const b = "- [2026-10-15 09:30] code: Phase 7/Step 24 [learn] done: user wrote the pseudocode and caught two errors.\n";
  it("an old hole-owned line still counts as a paired step", () => {
    const h = lastPairedStep([{ session: "a", text: a }, { session: "b", text: b }], "2026-12-01");
    expect(h).toEqual({ session: "a", stamp: "2026-11-17 14:30", line: 1, days: 14 });
    expect(pairDue(h)).toBe(false);
    expect(pairedStepLine(h)).toBe("Last paired step: 14 days ago (a, 2026-11-17)");
  });
  it("reads older wordings and marks a long gap as due", () => {
    const h = lastPairedStep([{ session: "b", text: b }], "2026-12-01");
    expect(h?.days).toBe(47);
    expect(pairDue(h)).toBe(true);
    expect(pairedStepLine(h, false)).toBe(`Last paired step: 47 days ago - due (over ${PAIR_DUE_DAYS} days)`);
    expect(pairedStepLine(null)).toContain("none");
  });
  it("finds the newest code line with paired (N moves), N >= 1", () => {
    const c = [
      "- [2026-11-29 10:00] code: (x) Phase 1/Step 2 [build] done: q; paired (3 moves).",
      "- [2026-11-30 10:00] code: (x) Phase 1/Step 3 [build] done: r; paired (0 moves), mode batch.",
      "- [2026-11-30 11:00] code: (x) Phase 1/Step 4 [build] done: s; mode loop.",
      "- [2026-11-30 12:00] note: paired (2 moves) in a note line does not count.",
    ].join("\n");
    expect(lastPairedStep([{ session: "a", text: a }, { session: "c", text: c }], "2026-12-01")).toEqual({ session: "c", stamp: "2026-11-29 10:00", line: 1, days: 2 });
    expect(lastPairedStep([{ session: "c", text: "- [2026-11-30 10:00] code: done; Paired (1 move).\n" }], "2026-12-01")?.days).toBe(1);
    // Any paired (N moves) with N >= 1 on the line counts, not only the first.
    expect(lastPairedStep([{ session: "c", text: "- [2026-11-30 10:00] code: item a paired (0 moves), item b paired (2 moves).\n" }], "2026-12-01")?.line).toBe(1);
  });
  it("keeps the old names as aliases for the agent-turn mod", () => {
    expect(lastOwnedHole).toBe(lastPairedStep);
    expect(holeDue).toBe(pairDue);
  });
  it("check prints one line for it, across every session", () => {
    const { root } = makeRoot();
    const other = join(root, ".claude", "sessions", "other");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "Plan.md"), "# Plan\n");
    writeFileSync(join(other, "Journal.md"), "# J\n\n- [2026-11-30 10:00] code: Phase 1/Step 1 [build] done; paired (4 moves).\n");
    const r = runCheck(["--drift", "--session", "demo", "--root", root]);
    expect(r.out).toMatch(/Last paired step: .*\(other, 2026-11-30\)/);
    expect(JSON.parse(runCheck(["--json", "--session", "demo", "--root", root]).out).lastPairedStep).toMatchObject({ session: "other" });
  });
});

describe("hidden picks keep the answer box (B3)", () => {
  it("a [DECIDE] with no My pick line is open and takes an A: answer", async () => {
    const { markerLines, answerMarker } = await import("../src/server/writes.js");
    const draft = "Status: DRAFT\n\n## Part B\n\n[DECIDE] B1. Show the gap?\n- a) yes\n- b) no\nPick hidden: write your A: line, then open Plan.picks.md.\n\nNext para.\n";
    const m = markerLines(draft);
    expect(m).toMatchObject([{ k: 4, answered: false }]);
    const { root } = makeRoot({ "drafts/Plan.draft.md": draft });
    answerMarker(new Workspace(root), "demo", "drafts/Plan.draft.md", 5, m[0].line, "a");
    const { readFileSync } = await import("node:fs");
    const after = readFileSync(join(root, ".claude/sessions/demo/drafts/Plan.draft.md"), "utf8");
    expect(after).toContain("Plan.picks.md.\nA: a\n");
    expect(markerLines(after)[0].answered).toBe(true);
  });
});
