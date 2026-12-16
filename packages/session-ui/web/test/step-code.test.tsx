// @vitest-environment jsdom
import { expect, it } from "vitest";
import { filesWithNotes, splitByCommit } from "@/components/StepCode";
import type { GuideNote } from "@shared/guide";

const note = (file: string, line: number, id: string): GuideNote => ({ id, file, line, side: "new", anchor: "", title: "", weight: "core", flags: [], text: "t", links: [] });

it("joins changed files and noted files, sorts notes by line, and lists unnoted files first", () => {
  const out = filesWithNotes({
    step: "P1/S1", commits: [], brief: "", order: [], route: [], repo: "",
    changed: [{ path: "src/a.ts", add: 3, del: 1 }, { path: "src/b.ts", add: 1, del: 0 }],
    notes: [note("src/a.ts", 9, "n2"), note("src/a.ts", 2, "n1"), note("src/c.ts", 1, "n3")],
  });
  expect(out.map((f) => [f.path, f.notes.map((n) => n.line)])).toEqual([["src/b.ts", []], ["src/a.ts", [2, 9]], ["src/c.ts", [1]]]);
  expect(out[1].add).toBe(3);
});

it("splits notes by commit: the working tree before the first commit, then only unsealed notes", () => {
  const g = { step: "P1/S1", commits: [] as string[], brief: "", order: [], route: [], repo: "", changed: [{ path: "src/a.ts", add: 1, del: 0 }], notes: [note("src/a.ts", 1, "n1")] };
  expect(splitByCommit(g).fresh.map((f) => f.path)).toEqual(["src/a.ts"]);
  expect(splitByCommit(g).sealed).toEqual([]);
  const after = { ...g, commits: ["abc1234"], committed: ["n1"], notes: [note("src/a.ts", 1, "n1"), note("src/b.ts", 2, "n2")] };
  expect(splitByCommit(after).fresh.map((f) => f.path)).toEqual(["src/b.ts"]);
  expect(splitByCommit(after).sealed.map((f) => [f.path, f.notes.length])).toEqual([["src/a.ts", 1]]);
  // An older notes file has no `committed`: with a commit, its notes count as committed.
  expect(splitByCommit({ ...g, commits: ["abc1234"] }).fresh).toEqual([]);
});

it("keeps unnoted working-tree files in the fresh group of the step in focus only", () => {
  const g = { step: "P1/S1", commits: ["abc1234"], committed: [], brief: "", order: [], route: [], repo: "", changed: [{ path: "a.ts", add: 1, del: 0 }], dirty: [{ path: "c.ts", add: 1, del: 0 }], notes: [note("a.ts", 1, "n1")] };
  expect(splitByCommit(g).fresh.map((f) => f.path)).toEqual(["a.ts", "c.ts"]);
  expect(splitByCommit(g).sealed).toEqual([]);
  expect(splitByCommit(g, false).fresh.map((f) => f.path)).toEqual(["a.ts"]);
});

it("a file row's name opens the file in VS Code, also for a file with no notes", async () => {
  const { mount, stubBrowser } = await import("./dom");
  const { FileRow } = await import("@/components/StepCode");
  const { MemoryRouter } = await import("react-router-dom");
  stubBrowser();
  const m = await mount(<MemoryRouter><ul><FileRow f={{ path: "src/a.ts", add: 2, del: 0, notes: [] }} href={(l) => `vscode://file/r/src/a.ts:${l}`} start={false} stepKey="P1-S1" /></ul></MemoryRouter>);
  const a = m.el.querySelector<HTMLAnchorElement>("[data-file-link]")!;
  expect(a.getAttribute("href")).toBe("vscode://file/r/src/a.ts:1");
  expect(a.textContent).toBe("a.ts");
  expect(m.el.querySelector("button[aria-expanded]")!.hasAttribute("disabled")).toBe(true);
  m.unmount();
});
