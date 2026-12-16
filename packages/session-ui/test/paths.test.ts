import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BadRequest, Workspace } from "../src/server/paths.js";
import { makeRoot } from "./helpers.js";

describe("Workspace path checks", () => {
  it("resolves a session and a file inside it", () => {
    const { root, sess } = makeRoot();
    const ws = new Workspace(root);
    expect(ws.sessionDir("demo")).toBe(sess);
    expect(ws.sessionFile("demo", "Plan.md")).toBe(join(sess, "Plan.md"));
    // A file that does not exist yet still resolves (writes create files).
    expect(ws.sessionFile("demo", "drafts/new.draft.md")).toBe(join(sess, "drafts", "new.draft.md"));
  });

  it("refuses ../ and absolute paths", () => {
    const { root } = makeRoot();
    const ws = new Workspace(root);
    for (const bad of ["../../../secret.txt", "..", "drafts/../../x.md", "/etc/passwd", join(root, "secret.txt"), ""]) {
      expect(() => ws.sessionFile("demo", bad), bad).toThrow(BadRequest);
    }
    expect(() => ws.sessionFile("demo", ".")).toThrow(BadRequest);
  });

  it("refuses sessions outside .claude/sessions or without Plan.md", () => {
    const { root, sess } = makeRoot();
    mkdirSync(join(sess, "..", "noplan"));
    const ws = new Workspace(root);
    for (const bad of ["..", "../..", "/tmp", "noplan", "missing", "demo\0x"]) {
      expect(() => ws.sessionDir(bad), bad).toThrow(BadRequest);
    }
  });

  it("refuses a symlink that points out of the session", () => {
    const { root, sess } = makeRoot();
    symlinkSync(join(root, "secret.txt"), join(sess, "link.md"));
    mkdirSync(join(root, "outdir"));
    symlinkSync(join(root, "outdir"), join(sess, "drafts"));
    const ws = new Workspace(root);
    expect(() => ws.sessionFile("demo", "link.md")).toThrow(BadRequest);
    // A new file under a symlinked folder that leaves the session is refused too.
    expect(() => ws.sessionFile("demo", "drafts/x.draft.md")).toThrow(BadRequest);
  });

  it("allows a symlink that stays inside the session", () => {
    const { root, sess } = makeRoot();
    writeFileSync(join(sess, "notes.md"), "n");
    symlinkSync(join(sess, "notes.md"), join(sess, "alias.md"));
    expect(new Workspace(root).sessionFile("demo", "alias.md")).toBe(join(sess, "notes.md"));
  });

  it("refuses a session folder that is a symlink out of .claude/sessions", () => {
    const { root, sess } = makeRoot();
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(join(root, "elsewhere", "Plan.md"), "# Plan");
    symlinkSync(join(root, "elsewhere"), join(sess, "..", "escape"));
    expect(() => new Workspace(root).sessionDir("escape")).toThrow(BadRequest);
  });
});
