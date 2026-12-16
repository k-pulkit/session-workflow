import { execFileSync } from "node:child_process";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

describe("read-only routes", () => {
  it("config", async () => {
    const { req, root } = makeRoot();
    const j = await (await req("/api/config")).json();
    expect(Object.keys(j).sort()).toEqual(["branch", "repo", "root", "session", "vscode"]);
    expect(j.root).toBe(root);
    expect(j.branch).toBe(""); // the temp workspace is not a git repo
  });

  it("git: the branch and commits ahead, null with no upstream", async () => {
    const { req, root } = makeRoot();
    expect(await (await req("/api/git")).json()).toEqual({ branch: "", ahead: null });
    execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "a"]);
    expect(await (await req("/api/git")).json()).toEqual({ branch: "main", ahead: null });
  });

  it("sessions lists folders with a Plan.md and their counts", async () => {
    const { req } = makeRoot();
    const j = await (await req("/api/sessions")).json();
    expect(j).toHaveLength(1);
    expect(j[0].name).toBe("demo");
    expect(j[0].plan).toMatchObject({ done: 1, total: 2 });
  });

  it("session summary has the journal tail and file list", async () => {
    const { req, sess } = makeRoot({ "drafts/a.draft.md": "x", "learnings/c.md": "y", "Spec.md": "s" });
    writeFileSync(join(sess, "drafts", ".pending-review.md"), "p");
    const j = await (await req("/api/session?s=demo")).json();
    expect(j.journal_tail).toHaveLength(2);
    expect(j.files.core).toEqual(["Plan.md", "Implementation.md", "Journal.md", "Spec.md"]);
    expect(j.files.drafts.map((d: { path: string }) => d.path)).toEqual(["drafts/a.draft.md"]);
    expect(j.files.learnings.map((d: { path: string }) => d.path)).toEqual(["learnings/c.md"]);
  });

  it("file and mtime", async () => {
    const { req, sess } = makeRoot();
    utimesSync(join(sess, "Plan.md"), 1700000000, 1700000000.5);
    const f = await (await req("/api/file?s=demo&p=Plan.md")).json();
    expect(f.text).toContain("Phase 1");
    expect(f.mtime).toBeCloseTo(1700000000.5, 3);
    const m = await (await req("/api/mtime?s=demo&p=Plan.md")).json();
    expect(m.mtime).toBe(f.mtime);
    expect((await (await req("/api/mtime?s=demo&p=nope.md")).json()).mtime).toBe(0);
  });

  it("refuses traversal and unknown sessions with 400", async () => {
    const { req } = makeRoot();
    for (const url of ["/api/file?s=demo&p=../../../secret.txt", "/api/file?s=../..&p=secret.txt", "/api/file?s=demo", "/api/session?s=nope", "/api/file?s=demo&p=missing.md"]) {
      const r = await req(url);
      expect(r.status, url).toBe(400);
      expect((await r.json()).error).toBeTruthy();
    }
  });

  it("raw serves lenses/ and learnings/ only", async () => {
    const { req } = makeRoot({ "lenses/x/index.html": "<p>hi</p>" });
    const r = await req("/raw?s=demo&p=lenses/x/index.html");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect((await req("/raw?s=demo&p=Plan.md")).status).toBe(400);
  });

  it("help and unknown api paths", async () => {
    const { req } = makeRoot();
    expect((await (await req("/api/help")).json()).text).toContain("# Help");
    expect((await req("/api/nope")).status).toBe(404);
  });
});

describe("plan route", () => {
  it("returns Plan.md parsed with Design.md joined, and PlanDone.md", async () => {
    const { req } = makeRoot({
      "Design.md": "# Design\n\n## Phase 1 / Step 2 [build+hole] — parse\nStatus: BUILD, hole not yet filled\n",
      "PlanDone.md": "# PlanDone\n\n## Phase 0 — Old\n- [x] Step 1 [quick]: old work\n",
    });
    const j = await (await req("/api/plan?s=demo")).json();
    expect(j.plan.focus).toMatchObject({ phase: 1, step: "2", design: { status: "BUILD, hole not yet filled" } });
    expect(j.done.counts.done).toBe(1);
    const s = await (await req("/api/sessions")).json();
    expect(s[0].plan).toMatchObject({ done: 2, total: 3, types: { quick: 2, "build+hole": 1 } });
  });
});

describe("coverage route", () => {
  it("returns the coverage lists when Requirements.md exists", async () => {
    const { req } = makeRoot({
      "Requirements.md": "# Requirements\n\n## R1 — Parse\n- R1.1 WHEN x THE SYSTEM SHALL y\n- R1.2 WHEN z THE SYSTEM SHALL w\n",
      "Plan.md": "# Plan\n\n## Phase 1 — A\n- [ ] Step 1 [build]: parse, covers: R1.1, R4.4\n- [-] Step 2 [build]: z, covers: R1.2\n",
    });
    const j = await (await req("/api/coverage?s=demo")).json();
    expect(j).toEqual({
      hasRequirements: true, uncovered: ["R1.2"], total: 2,
      unknown: [{ id: "R4.4", phase: 1, step: "1", line: 4, file: "Plan.md" }],
    });
  });

  it("says so when there is no Requirements.md, and refuses unknown sessions", async () => {
    const { req } = makeRoot();
    expect(await (await req("/api/coverage?s=demo")).json()).toEqual({ hasRequirements: false, uncovered: [], unknown: [], total: 0 });
    expect((await req("/api/coverage?s=nope")).status).toBe(400);
    expect((await req("/api/coverage")).status).toBe(400);
  });
});
