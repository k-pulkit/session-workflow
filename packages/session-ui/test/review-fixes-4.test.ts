// Phase 6 bug review: design: link parsing, the Journal decision type, owned-file parity and symlinks.
import { readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JOURNAL_TYPES, shapeDrift } from "../src/shared/drift.js";
import { allSteps, parsePlan } from "../src/shared/plan.js";
import { OWNED } from "../src/shared/rules.js";
import { makeRoot } from "./helpers.js";

const plan = (step: string) => `# P\n\n## Phase 1 — x\n\n${step}\n`;
const linkOf = (step: string) => allSteps(parsePlan(plan(step)))[0].designLink;
const files: Record<string, string> = {
  "design/state.md": "# State\n\n## Outcomes\n\ntext\n",
  "design/my topic.md": "# T\n\n## A b\n",
  "design/my__topic.md": "# T\n\n## Outcomes\n",
};
const warn = (step: string) => shapeDrift(plan(step), (r) => files[r]).filter((x) => x.kind === "design-link").map((x) => x.message);

describe("design: link edge cases", () => {
  it("a bare link followed by punctuation keeps a clean anchor", () => {
    expect(linkOf("- [ ] Step 1 [build]: x. design: design/state.md#outcomes, covers: R1.1")).toMatchObject({ path: "design/state.md", anchor: "outcomes" });
    expect(linkOf("- [ ] Step 1 [build]: x. design: design/state.md#outcomes.")).toMatchObject({ path: "design/state.md", anchor: "outcomes" });
    expect(warn("- [ ] Step 1 [build]: x. design: design/state.md#outcomes; covers: R1.1")).toEqual([]);
  });

  it("an underscore pair in the path is not taken for emphasis", () => {
    expect(linkOf("- [ ] Step 1 [build]: x. design: [t](design/my__topic.md#outcomes)")).toMatchObject({ path: "design/my__topic.md" });
    expect(warn("- [ ] Step 1 [build]: x. design: [t](design/my__topic.md#outcomes)")).toEqual([]);
    // Emphasis around the key still parses.
    expect(linkOf("- [ ] Step 1 [build]: x. **design:** [t](design/state.md#outcomes)")).toMatchObject({ path: "design/state.md", anchor: "outcomes" });
  });

  it("an angle-bracket link with a space parses", () => {
    expect(linkOf("- [ ] Step 1 [build]: x. design: [t](<design/my topic.md#a-b>)")).toMatchObject({ path: "design/my topic.md", anchor: "a-b" });
    expect(warn("- [ ] Step 1 [build]: x. design: [t](<design/my topic.md#a-b>)")).toEqual([]);
  });

  it("a #-only link says it has no file, not that it leaves the session", () => {
    const m = warn("- [ ] Step 1 [build]: x. design: [t](#outcomes)");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/no file path/);
    expect(m[0]).not.toMatch(/outside/);
  });
});

describe("the decision journal type", () => {
  it("the dashboard's Journal colours every current type (an unknown kind shows as legacy)", () => {
    const src = readFileSync(join(__dirname, "../web/src/components/Journal.tsx"), "utf8");
    const block = /KIND_CLS[^{]*\{([^}]*)\}/.exec(src)?.[1] ?? "";
    for (const t of JOURNAL_TYPES) expect(block, t).toMatch(new RegExp(`\\b${t}\\s*:`));
  });
});

describe("owned files", () => {
  it("the Python fallback refuses the same file names as rules.ts", () => {
    const py = readFileSync(join(__dirname, "../../../tools/session-ui/session_ui.py"), "utf8");
    const set = /^OWNED = \{([^}]*)\}/m.exec(py)?.[1] ?? "";
    for (const n of OWNED) expect(set, n).toContain(`"${n}"`);
  });

  it("a comment through a drafts symlink into design/ is journaled like design/ itself", async () => {
    const { req, sess } = makeRoot({ "design/state.md": "# State\nx\n" });
    symlinkSync("design", join(sess, "drafts"));
    const mtime = statSync(join(sess, "design/state.md")).mtimeMs / 1000;
    const r = await req("/api/comment", { s: "demo", p: "drafts/state.md", line: 1, mtime, comment: "x" });
    expect(r.status).toBe(200);
    expect(readFileSync(join(sess, "design/state.md"), "utf8")).toContain("[COMMENT: x]");
    expect(readFileSync(join(sess, "Journal.md"), "utf8")).toContain("(user) commented on drafts/state.md");
  });
});
