import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

// The git-backed tests spawn several git processes; under a full parallel run they once passed 5 s.
const GIT_TIMEOUT = 20_000;

describe("/api/notes", () => {
  it("places notes at the step's last commit, follows a moved line, marks a changed one stale", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    g("init", "-q");
    writeFileSync(join(root, "a.py"), "import os\n\ndef main():\n    return os.getcwd()\n");
    g("add", "a.py");
    g("commit", "-q", "-m", "a");
    const hash = g("rev-parse", "--short", "HEAD");
    writeFileSync(join(sess, "Plan.md"), `# Plan — demo\n\n## Phase 5 — Notes\n\n- [x] Step 1 [build]: a. Outcome 2026-01-02: commit ${hash}.\n`);
    mkdirSync(join(sess, "notes"));
    const note = (id: string, line: number, anchor: string) => ({ id, file: "a.py", line, side: "new", anchor, title: id, weight: "attention", flags: ["data", "x"], text: "why", links: [] });
    writeFileSync(join(sess, "notes", "P5-S1.json"), JSON.stringify({
      version: 1, step: "P5/S1", commits: [hash], brief: "Adds main.", order: [{ file: "a.py", why: "only" }],
      notes: [note("n1", 2, "return os.getcwd()"), note("n2", 1, "import sys"), { bad: true }], route: ["n1", "n2"], repo: "",
    }));
    // The working tree moves on; the Review page shows the commit, not this.
    writeFileSync(join(root, "a.py"), "changed\n");

    const j = await (await req("/api/notes?s=demo&step=P5/S1")).json();
    expect(j.placedAt).toBe(hash);
    // repo "": the session's git top level, so the dashboard can link the notes to the code.
    expect(realpathSync(j.repoRoot)).toBe(realpathSync(root));
    expect(j.notes.map((n: { id: string; line: number; stale: boolean }) => [n.id, n.line, n.stale])).toEqual([["n1", 4, false], ["n2", 1, true]]);
    expect(j.notes[0].flags).toEqual(["data"]);
    // The step's changed files come from its commits, not the moved-on working tree.
    expect(j.changed).toEqual([{ path: "a.py", add: 4, del: 0 }]);
    // A step with no notes file: no notes, but the working tree's changes, so Now lists them from the first edit.
    const none = await (await req("/api/notes?s=demo&step=P5/S2")).json();
    expect(none.notes).toEqual([]);
    expect(none.dirty).toContainEqual({ path: "a.py", add: 1, del: 4 });
    expect(realpathSync(none.repoRoot)).toBe(realpathSync(root));
    expect((await req("/api/notes?s=demo&step=../x")).status).toBe(400);

    // Where an editor opens it: no line when it is gone, today's line when it moved, no link when the file is gone.
    const n1 = async () => (await (await req("/api/notes?s=demo&step=P5/S1")).json()).notes[0];
    expect([(await n1()).now, (await n1()).gone]).toEqual([null, undefined]);
    writeFileSync(join(root, "a.py"), "import os\n\n# new\n# new\n\ndef main():\n    return os.getcwd()\n");
    expect([(await n1()).line, (await n1()).now]).toEqual([4, 7]);
    renameSync(join(root, "a.py"), join(root, "b.py"));
    expect((await n1()).gone).toBe(true);
    writeFileSync(join(root, "a.py"), "changed\n");

    // A note not committed yet sits on the working tree, not on the commit.
    writeFileSync(join(sess, "notes", "P5-S1.json"), JSON.stringify({ commits: [hash], committed: [], notes: [note("n3", 1, "changed")] }));
    const w = await (await req("/api/notes?s=demo&step=P5/S1")).json();
    expect(w.notes[0].stale).toBe(false);
    expect(w.dirty.map((f: { path: string }) => f.path)).toContain("a.py");
    writeFileSync(join(sess, "notes", "P5-S1.json"), JSON.stringify({ commits: [hash], brief: "Adds main.", order: [{ file: "a.py", why: "only" }], notes: [note("n1", 2, "return os.getcwd()"), note("n2", 1, "import sys")] }));

    const pc = await (await req("/api/phase-commits?s=demo&phase=5")).json();
    expect(pc.steps[0].guide).toEqual({ brief: "Adds main.", counts: { minor: 0, core: 0, attention: 2 }, order: ["a.py"] });
  }, GIT_TIMEOUT);
});

describe("/api/phase-commits with stamped commits", () => {
  it("lists a step under review from its notes' commits, before any outcome line", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    g("init", "-q");
    writeFileSync(join(root, "a.py"), "x = 1\n");
    g("add", "a.py");
    g("commit", "-q", "-m", "a");
    const hash = g("rev-parse", "--short", "HEAD");
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 2 — Notes\n\n- [~] Step 1 [build]: a.\n");
    mkdirSync(join(sess, "notes"));
    writeFileSync(join(sess, "notes", "P2-S1.json"), JSON.stringify({ version: 1, step: "P2/S1", commits: [hash], notes: [], order: [], brief: "", route: [], repo: "" }));
    const j = await (await req("/api/phase-commits?s=demo&phase=2")).json();
    expect(j.steps[0].commits.map((c: { hash: string }) => c.hash.slice(0, hash.length))).toEqual([hash]);
    expect(j.batches).toHaveLength(1);
  }, GIT_TIMEOUT);
});

describe("/api/notes fields", () => {
  it("passes the agent's checks and the committed ids through, dropping bad ones", async () => {
    const { sess, req } = makeRoot();
    mkdirSync(join(sess, "notes"), { recursive: true });
    writeFileSync(join(sess, "notes", "P1-S2.json"), JSON.stringify({ notes: [], checks: { staged: "Trace it?", "../x": "no", "abc1234:1": 5 }, committed: ["n1", 7] }));
    const j = await (await req("/api/notes?s=demo&step=P1/S2")).json();
    expect(j.checks).toEqual({ staged: "Trace it?" });
    expect(j.committed).toEqual(["n1"]);
  });
});

describe("session cards in a step's notes", () => {
  it("places a session card on the session file, reads kind from weight, keeps who", async () => {
    const { sess, req } = makeRoot();
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 5 — Notes\n\n- [~] Step 1 [build]: a\n");
    mkdirSync(join(sess, "design"));
    writeFileSync(join(sess, "design", "load.md"), "# Load\n\nintro\n\n## Failures\nEach entity alone.\n");
    mkdirSync(join(sess, "notes"));
    writeFileSync(join(sess, "notes", "P5-S1.json"), JSON.stringify({ commits: [], notes: [
      { id: "n1", in: "session", file: "design/load.md", line: 2, anchor: "## Failures", title: "t", kind: "risk", who: "session-design", text: "why", links: [{ to: "P5-S2#n1", label: "" }] },
      { id: "n2", file: "a.py", line: 1, anchor: "x", title: "t", weight: "minor", text: "why", links: [] },
    ] }));
    const j = await (await req("/api/notes?s=demo&step=P5/S1")).json();
    const [card, code] = j.notes;
    expect([card.in, card.line, card.stale, card.kind, card.who]).toEqual(["session", 5, false, "risk", "session-design"]);
    expect(code.kind).toBe("note");
    // A finished phase moved to PlanDone.md: its Plan.md card follows it there.
    writeFileSync(join(sess, "notes", "P5-S2.json"), JSON.stringify({ commits: [], notes: [
      { id: "n1", in: "session", file: "Plan.md", line: 5, anchor: "- [x] Step 2 [build]: b", title: "t", kind: "why", text: "why", links: [] },
    ] }));
    writeFileSync(join(sess, "PlanDone.md"), "# PlanDone\n\n## Phase 5 — Notes\n- [x] Step 2 [build]: b\n");
    const moved = (await (await req("/api/cards?s=demo")).json()).find((c: { step: string }) => c.step === "P5/S2");
    expect([moved.file, moved.line, moved.stale]).toEqual(["PlanDone.md", 4, false]);
  });
  it("keeps an earlier step's Implementation.md card on its ImplementationDone.md entry, off the new step", async () => {
    const { sess, req } = makeRoot();
    writeFileSync(join(sess, "Implementation.md"), "# Implementation\n\n## Phase 2 / Step 2 [build] — new\n### SPEC\nnew answers\n");
    writeFileSync(join(sess, "ImplementationDone.md"), "# Done\n\n## 2026-12-11 — Phase 2 / Step 1 [build] — old\n### SPEC\nold\n\n## 2026-12-12 — Phase 9 / Step 9 [build] — other\n### SPEC\nx\n");
    mkdirSync(join(sess, "notes"));
    const card = (id: string) => ({ id, in: "session", file: "Implementation.md", line: 4, anchor: "### SPEC", title: "t", kind: "decision", text: "why", links: [] });
    writeFileSync(join(sess, "notes", "P2-S1.json"), JSON.stringify({ commits: [], notes: [card("n1")] }));
    writeFileSync(join(sess, "notes", "P2-S2.json"), JSON.stringify({ commits: [], notes: [card("n1")] }));
    const cards = await (await req("/api/cards?s=demo")).json();
    const at = (step: string) => cards.find((c: { step: string }) => c.step === step);
    expect([at("P2/S1").file, at("P2/S1").line, at("P2/S1").stale]).toEqual(["ImplementationDone.md", 4, false]);
    expect([at("P2/S2").file, at("P2/S2").line]).toEqual(["Implementation.md", 4]);
  });

  it("keeps a step's Plan.md card on its line after check-off, and after the phase moves to PlanDone.md", async () => {
    const { sess, req } = makeRoot();
    const step = "- [ ] Step 2 [build]: the thing — why build: logic";
    writeFileSync(join(sess, "Plan.md"), `# Plan — demo\n\n## Phase 7 — X\n${step.replace("[ ]", "[x]")}. Outcome 2026-12-11: commit abc1234.\n`);
    mkdirSync(join(sess, "notes"));
    writeFileSync(join(sess, "notes", "P7-S2.json"), JSON.stringify({ commits: [], notes: [
      { id: "n1", in: "session", file: "Plan.md", line: 9, anchor: step, title: "t", kind: "why", text: "why", links: [] },
    ] }));
    let c = (await (await req("/api/cards?s=demo")).json())[0];
    expect([c.file, c.line, c.stale]).toEqual(["Plan.md", 4, false]);
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n");
    writeFileSync(join(sess, "PlanDone.md"), `# PlanDone\n\n## Phase 7 — X\n${step.replace("[ ]", "[x]")}. Outcome 2026-12-11: commit abc1234.\n`);
    c = (await (await req("/api/cards?s=demo")).json())[0];
    expect([c.file, c.line, c.stale]).toEqual(["PlanDone.md", 4, false]);
  });

  it("lists the plan cards left while no step was in focus (notes/PLAN.json)", async () => {
    const { sess, req } = makeRoot();
    writeFileSync(join(sess, "Plan.md"), "# Plan — demo\n\n## Phase 6 — Next\n- [ ] Step 1 [build]: a\n");
    mkdirSync(join(sess, "notes"));
    writeFileSync(join(sess, "notes", "PLAN.json"), JSON.stringify({ commits: [], notes: [
      { id: "n1", in: "session", file: "Plan.md", line: 3, anchor: "## Phase 6 — Next", title: "t", kind: "why", text: "why", links: [] },
    ] }));
    const cards = await (await req("/api/cards?s=demo")).json();
    expect(cards.map((c: { step: string; file: string; line: number }) => [c.step, c.file, c.line])).toEqual([["PLAN", "Plan.md", 3]]);
  });
});

describe("/api/source", () => {
  it("reads a step's file from the working tree or the step's last commit, and nothing outside the repo", async () => {
    const { root, sess, req } = makeRoot();
    const g = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    g("init", "-q");
    writeFileSync(join(root, "a.py"), "one\n");
    g("add", "a.py");
    g("commit", "-q", "-m", "a");
    const hash = g("rev-parse", "--short", "HEAD");
    writeFileSync(join(root, "a.py"), "two\n");
    mkdirSync(join(sess, "notes"));
    writeFileSync(join(sess, "notes", "P5-S1.json"), JSON.stringify({ step: "P5/S1", commits: [hash], notes: [], repo: "" }));
    expect((await (await req("/api/source?s=demo&step=P5/S1&p=a.py")).json()).text).toBe("two\n");
    expect((await (await req("/api/source?s=demo&step=P5/S1&p=a.py&at=commit")).json()).text).toBe("one\n");
    expect((await req("/api/source?s=demo&step=P5/S1&p=../outside.txt")).status).toBe(400);
    expect((await req("/api/source?s=demo&step=P5/S1&p=gone.py")).status).toBe(400);
    expect((await req("/api/source?s=demo&step=../x&p=a.py")).status).toBe(400);
  }, GIT_TIMEOUT);
});
