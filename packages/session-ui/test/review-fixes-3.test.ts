import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alignmentCheck } from "../src/shared/alignment.js";
import { doneTimeline, parseDesignDoc, parseEntryHeading, stageFromStatus, stageStops } from "../src/shared/design.js";
import { Workspace } from "../src/server/paths.js";
import { SearchIndex } from "../src/server/search.js";
import { alignmentFor, designFor, journalTail, planModels, requirementsFor } from "../src/server/session.js";
import { makeRoot } from "./helpers.js";

/** Moves a core file outside the session and leaves a symlink to it in its place. */
function linkOut(root: string, sess: string, name: string, text: string) {
  const out = join(root, `outside-${name}`);
  writeFileSync(out, text);
  symlinkSync(out, join(sess, name));
}

describe("core files are never read through a symlink", () => {
  it("a Journal.md symlinked outside does not leak via search, design, journal tail or alignment", async () => {
    const { root, sess, req } = makeRoot();
    renameSync(join(sess, "Journal.md"), join(root, "moved.md"));
    linkOut(root, sess, "Journal.md", "# J\n\n- [2026-01-01 10:00] code: zzleakword\n");
    linkOut(root, sess, "DesignDone.md", "# Done\n\n## 2026-01-01 — Phase 1 / Step 1 [quick] — zzleakdesign\nStatus: x\n");
    linkOut(root, sess, "Requirements.md", "# R\n\n## R1 — zzleakreq\n- R1.1 WHEN a THE SYSTEM SHALL b\n");
    const idx = new SearchIndex(new Workspace(root));
    expect(idx.search("zzleakword")).toEqual([]);
    expect(idx.search("zzleakdesign")).toEqual([]);
    expect(idx.search("zzleakreq")).toEqual([]);
    const s = await (await req("/api/search?q=zzleakword")).json();
    expect(s.hits).toEqual([]);
    const d = designFor(sess);
    expect(d.done).toEqual([]);
    expect(d.hasDone).toBe(false);
    expect(journalTail(sess)).toEqual([]);
    expect(requirementsFor(sess).hasRequirements).toBe(false);
    expect(JSON.stringify(alignmentFor("demo", sess))).not.toContain("zzleak");
  });

  it("a Plan.md symlinked to a file outside is treated as absent by /api/plan's reader", () => {
    const { root, sess } = makeRoot();
    linkOut(root, sess, "PlanDone.md", "# D\n\n## Phase 7 — x\n\n- [x] Step 1 [quick]: zzleakplan\n");
    expect(JSON.stringify(planModels(sess).done)).not.toContain("zzleakplan");
  });

  it("a symlink to a file inside the session is refused too", () => {
    const { sess } = makeRoot();
    writeFileSync(join(sess, "real-done.md"), "# Done\n\n## 2026-01-01 — Phase 1 / Step 1 — inner\nStatus: x\n");
    symlinkSync(join(sess, "real-done.md"), join(sess, "DesignDone.md"));
    expect(designFor(sess).done).toEqual([]);
  });
});

describe("search index limits", () => {
  it("skips markdown files over 1 MB and says so", async () => {
    const { root, sess, req } = makeRoot({ "learnings/big.md": `zzbigword ${"x".repeat(1024 * 1024 + 10)}` });
    writeFileSync(join(sess, "learnings", "small.md"), "zzbigword small\n");
    const idx = new SearchIndex(new Workspace(root));
    const hits = idx.search("zzbigword");
    expect(hits.map((h) => h.target.file)).toEqual(["learnings/small.md"]);
    expect(idx.skipped()).toEqual([{ session: "demo", path: "learnings/big.md" }]);
    const j = await (await req("/api/search?q=zzbigword")).json();
    expect(j.skipped).toEqual([{ session: "demo", path: "learnings/big.md" }]);
  });

  it("does not index a symlinked markdown file", () => {
    const { root, sess } = makeRoot();
    writeFileSync(join(root, "out.md"), "zzsymword\n");
    symlinkSync(join(root, "out.md"), join(sess, "link.md"));
    expect(new SearchIndex(new Workspace(root)).search("zzsymword")).toEqual([]);
  });

  it("indexes a nested session only under its own name", () => {
    const { root, sess } = makeRoot();
    const kid = join(sess, "child");
    mkdirSync(kid);
    writeFileSync(join(kid, "Plan.md"), "# Plan\n\n## Phase 1 — a\n\n- [ ] Step 1 [quick]: zznested\n");
    const hits = new SearchIndex(new Workspace(root)).search("zznested");
    expect(hits.length).toBeGreaterThan(0);
    expect(new Set(hits.map((h) => h.session))).toEqual(new Set(["demo/child"]));
  });
});

describe("DesignDone timeline", () => {
  const DONE = [
    "# Design — finalized",
    "",
    "## 2026-10-01 — Phase 2 / Step 0",
    "## Phase 2 / Step 0 — Config shape correction",
    "Status: REVIEW, last batch committed",
    "",
    "### SPEC",
    "1. Keep the old key? → no",
    "",
    "## 2026-10-03 — Phase 2 / Step 1 [build] — Next",
    "Status: REVIEW, last batch committed",
    "",
    "## Phase 2 / Step 2 [build] — Undated after a dated one",
    "Status: REVIEW, last batch committed",
    "",
  ].join("\n");

  it("merges an empty dated heading with the next heading for the same step", () => {
    const doc = parseDesignDoc(DONE);
    expect(doc.entries.map((e) => [e.date, e.step, e.title])).toEqual([
      ["2026-10-01", "0", "Config shape correction"],
      ["2026-10-03", "1", "Next"],
      [undefined, "2", "Undated after a dated one"],
    ]);
    expect(doc.entries[0].spec).toHaveLength(1);
  });

  it("an undated entry takes the previous entry's date and sorts with it", () => {
    const t = doneTimeline(parseDesignDoc(DONE));
    expect(t.map((e) => [e.date, e.step])).toEqual([
      ["2026-10-03", "2"],
      ["2026-10-03", "1"],
      ["2026-10-01", "0"],
    ]);
  });
});

describe("alignment fixes", () => {
  it("no phase-duplicate for a PlanDone phase with no [x] step", () => {
    const out = alignmentCheck({
      session: "s",
      plan: "# P\n**Pace:** full\n\n## Phase 2 — b\n\n- [ ] Step 1 [quick]: c\n",
      planDone: "# Done\n\n## Phase 2 — dropped stuff\n\n- [-] Step 9 [quick]: z\n",
      design: "# D\n\n_Empty_\n",
    });
    expect(out.map((x) => x.kind)).not.toContain("phase-duplicate");
  });

  it("warns old shape for a non-empty Design.md with no ## heading", () => {
    const out = alignmentCheck({
      session: "s",
      plan: "# P\n**Pace:** full\n\n## Phase 1 — a\n\n- [ ] Step 1 [quick]: c\n",
      design: "# Design\n\nSome notes with no heading at all.\n",
    });
    expect(out.map((x) => x.kind)).toContain("design-old-shape");
  });
});

describe("stage helpers", () => {
  it("a quick or spike step in focus with no Status is at BUILD", () => {
    expect(stageFromStatus(undefined, "focus", "quick").stage).toBe("BUILD");
    expect(stageFromStatus(undefined, "focus", "spike").stage).toBe("BUILD");
    expect(stageFromStatus(undefined, "focus", "build").stage).toBe("SPEC");
    expect(stageFromStatus(undefined, "focus").stage).toBe("SPEC");
  });

  it("a plain build in mode loop is just tests", () => {
    expect(stageStops("build", "loop")[1].note).toBe("tests");
    expect(stageStops("build+hole", "loop")[1].note).toBe("agent builds");
  });

  it("parses a step part with + Step N or a range", () => {
    expect(parseEntryHeading("Phase 4 / Step 1 + Step 2 — X")).toMatchObject({ phase: 4, step: "1", title: "X" });
    expect(parseEntryHeading("Phase 4 / Steps 1–3 — Y")).toMatchObject({ phase: 4, step: "1", title: "Y" });
    expect(parseEntryHeading("Phase 4 / Step 1 + 2 [build] — Z")).toMatchObject({ phase: 4, step: "1", type: "build", title: "Z" });
  });
});
