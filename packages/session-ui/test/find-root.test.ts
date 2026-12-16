import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { findRoot } from "../src/server/paths.js";
import { makeRoot } from "./helpers.js";

describe("findRoot: the workspace when no --root is given", () => {
  it("is the folder itself when it holds .claude/sessions", () => {
    const { root } = makeRoot();
    expect(findRoot(root, "/nonexistent-home")).toBe(root);
  });

  it("walks up from a repo inside the workspace to the nearest .claude/sessions", () => {
    const { root } = makeRoot();
    const repo = join(root, "frameworks", "acme", "packages", "x");
    mkdirSync(repo, { recursive: true });
    expect(findRoot(repo, "/nonexistent-home")).toBe(root);
    // session-ui check run from inside the repo finds the workspace's session.
    expect(runCheck(["--drift", "--session", "demo"], repo).code).not.toBe(2);
  });

  it("stops before $HOME, and falls back to the start folder", () => {
    const { root } = makeRoot();
    const repo = join(root, "a", "b");
    mkdirSync(repo, { recursive: true });
    expect(findRoot(repo, root)).toBe(repo);
    const lone = mkdtempSync(join(tmpdir(), "sui-none-"));
    expect(findRoot(lone, "/nonexistent-home")).toBe(lone);
  });
});
