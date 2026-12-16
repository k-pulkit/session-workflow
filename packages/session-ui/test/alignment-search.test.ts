import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alignmentCheck, countIssues } from "../src/shared/alignment.js";
import { Workspace } from "../src/server/paths.js";
import { SearchIndex } from "../src/server/search.js";
import { makeRoot } from "./helpers.js";

const kinds = (xs: { kind: string }[]) => xs.map((x) => x.kind).sort();

describe("alignmentCheck", () => {
  it("a clean session has only the missing-mode info", () => {
    const out = alignmentCheck({
      session: "s",
      plan: "# P\n\n## Phase 1 — a\n\n- [ ] Step 1 [build]: x\n  - [ ] 1.1 (agent) y\n",
      journal: "# J\n\n- [2026-01-01 10:00] plan: ok\n",
      design: "# Design\n\n_Empty — pick a step._\n",
    });
    expect(kinds(out)).toEqual(["mode-missing"]);
    expect(out[0]).toMatchObject({ severity: "info", owner: "session-plan" });
    expect(countIssues(out)).toEqual({ error: 0, warn: 0, info: 1 });
  });

  it("finds the shape problems, each with an owner and a prompt", () => {
    const out = alignmentCheck({
      session: "docs",
      plan: "# P\n**Pace:** light\n\n## Phase 1 — a\n\n- [x] Step 1 [quick]: a\n- [-] Step 2 [build]: b\n\n## Phase 2 — b\n\n- [~] Step 1 [build]: c\n- [~] Step 2: d\n- [/] Step 3 [learn]: e — covers: R9\n",
      planDone: "# Done\n\n## Phase 2 — old\n\n- [x] Step 9 [quick]: z\n",
      design: "# Design\n\n## Goal\nx\n",
      journal: "# J\n\n- [2026-01-01] design: old\n- no stamp here\n",
      requirements: "# R\n\n## R1 — a\n- R1.1 WHEN a THE SYSTEM SHALL b\n",
      today: "2026-02-01",
    });
    const k = kinds(out);
    for (const want of ["focus-count", "untyped-step", "plan-marker", "phase-finished", "phase-duplicate", "design-old-shape", "design-missing", "uncovered", "legacy", "journal-time"]) {
      expect(k, want).toContain(want);
    }
    expect(k).not.toContain("mode-missing");
    // [/] is not a step marker the parser reads, so the [learn] tag and R9 citation on that line are not seen.
    expect(out[0].severity).toBe("error");
    const tidy = out.find((x) => x.kind === "design-old-shape")!;
    expect(tidy).toMatchObject({ owner: "session-flow tidy", file: "Implementation.md" });
    expect(tidy.prompt).toBe("/session-flow tidy session docs: archive old-shape Implementation.md and reset it to the empty scaffold.");
    expect(out.find((x) => x.kind === "design-missing")!.owner).toBe("session-design");
    expect(out.find((x) => x.kind === "legacy")!).toMatchObject({ severity: "info", owner: null, prompt: "" });
    for (const x of out) if (x.owner) expect(x.prompt.length).toBeGreaterThan(10);
  });

  it("reports unknown ids as errors and a missing Status line", () => {
    const out = alignmentCheck({
      session: "s",
      plan: "# P\n**Pace:** full\n\n## Phase 1 — a\n\n- [~] Step 1 [build]: x — covers: R1.1, R7\n  - [ ] 1.1 (agent) y\n",
      design: "# D\n\n## Phase 1 / Step 1 [build] — x\n\n### SPEC\n1. q → a\n",
      requirements: "# R\n\n## R1 — a\n- R1.1 WHEN a THE SYSTEM SHALL b\n",
    });
    expect(kinds(out)).toEqual(["design-status", "unknown-id"]);
    expect(out[0]).toMatchObject({ kind: "unknown-id", severity: "error", line: 6 });
  });

  it("flags a Status that is not in the standard form", () => {
    const out = alignmentCheck({
      session: "s",
      plan: "# P\n**Pace:** full\n\n## Phase 1 — a\n\n- [~] Step 1 [build]: x\n  - [ ] 1.1 (agent) y\n",
      design: "# D\n\n## Phase 1 / Step 1 [build] — x\nStatus: halfway\n\n### SPEC\n1. q → a\n",
    });
    expect(kinds(out)).toEqual(["design-status-unknown"]);
  });
});

describe("GET /api/alignment", () => {
  it("one session and all sessions", async () => {
    const { req } = makeRoot({ "Session.md": "# Session\n" });
    const one = await (await req("/api/alignment?session=demo")).json();
    expect(one.sessions).toHaveLength(1);
    expect(one.sessions[0].session).toBe("demo");
    expect(one.sessions[0].counts).toEqual({ error: 0, warn: 0, info: 1 });
    const all = await (await req("/api/alignment?session=all")).json();
    expect(all.sessions.map((s: { session: string }) => s.session)).toEqual(["demo"]);
    expect((await req("/api/alignment?session=../x")).status).toBe(400);
    expect((await req("/api/alignment")).status).toBe(400);
  });
});

describe("search", () => {
  const files = {
    "Requirements.md": "# R\n\n## R1 — Land files\n- R1.1 WHEN a file arrives THE SYSTEM SHALL copy it\n",
    "DesignDone.md": "# Done\n\n## 2026-01-01 — Phase 1 / Step 1 [quick] — set up the bucket\nStatus: REVIEW, last batch committed\n\n### SPEC\n1. x\n",
    "learnings/notes.md": "# Notes\n\nThe parser handles widgets.\n",
    "archive/old.md": "widgets in the archive\n",
  };

  it("finds steps, requirements, design entries, journal lines and file text", async () => {
    const { req } = makeRoot(files);
    const hits = async (q: string) => (await (await req(`/api/search?q=${encodeURIComponent(q)}&s=demo`)).json()).hits;
    const step = await hits("parse things");
    expect(step[0]).toMatchObject({ kind: "step", session: "demo", title: "1.2 parse things", target: { tab: "tasks", file: "Plan.md", line: 6 } });
    const r = await hits("r1.1");
    expect(r[0]).toMatchObject({ kind: "requirement", target: { tab: "requirements", hash: "R1.1" } });
    expect((await hits("bucket")).find((h: { kind: string }) => h.kind === "design")).toMatchObject({ target: { tab: "design", file: "DesignDone.md", line: 3 } });
    expect((await hits("step 1 done")).find((h: { kind: string }) => h.kind === "journal")).toMatchObject({ target: { tab: "journal", line: 4 } });
    const w = await hits("widgets");
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ kind: "file", title: "learnings/notes.md", target: { file: "learnings/notes.md", line: 3 } });
    expect(await hits("   ")).toEqual([]);
    expect((await hits("demo"))[0]).toMatchObject({ kind: "session", title: "demo" });
  });

  it("rebuilds a session only when a file changes", () => {
    const { root, sess } = makeRoot(files);
    const idx = new SearchIndex(new Workspace(root));
    expect(idx.search("gadgets")).toEqual([]);
    expect(idx.builds).toBe(1);
    idx.search("anything");
    expect(idx.builds).toBe(1);
    writeFileSync(join(sess, "learnings", "notes.md"), "Now about gadgets.\n");
    utimesSync(join(sess, "learnings", "notes.md"), 1800000000, 1800000000);
    expect(idx.search("gadgets").map((h) => h.title)).toEqual(["learnings/notes.md"]);
    expect(idx.builds).toBe(2);
  });
});
