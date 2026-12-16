import { expect, it } from "vitest";
import { sliceOf, stepDesignLinks } from "@/lib/designSlice";
import type { DesignTopic } from "@/lib/api";

const text = "# Dashboard\n\nIntro line.\n\n## Gaps per page\n\nNow is flat.\n\n### Now\n\nNo hero.\n\n## Tests\n\nvitest.\n";
const topic: DesignTopic = {
  path: "design/dashboard.md", title: "Dashboard", mtime: 0, text,
  headings: [
    { line: 1, depth: 1, text: "Dashboard", slug: "dashboard" },
    { line: 5, depth: 2, text: "Gaps per page", slug: "gaps-per-page" },
    { line: 9, depth: 3, text: "Now", slug: "now" },
    { line: 13, depth: 2, text: "Tests", slug: "tests" },
  ],
} as DesignTopic;

it("finds every design link on a step line, once each, in order", () => {
  const s = { text: "x — design: [d § Gaps](design/dashboard.md#gaps-per-page), [notes](design/notes.md) and again [d](design/dashboard.md#gaps-per-page)", designLink: { label: "d § Gaps", path: "design/dashboard.md", anchor: "gaps-per-page" } };
  expect(stepDesignLinks(s).map((l) => `${l.path}#${l.anchor ?? ""}`)).toEqual(["design/dashboard.md#gaps-per-page", "design/notes.md#"]);
  expect(stepDesignLinks({ text: "design: design/state.md", designLink: { label: "design/state.md", path: "design/state.md" } })).toHaveLength(1);
});

it("an anchored link gives that section down to the next same-level heading, sub-headings included", () => {
  const s = sliceOf({ label: "x", path: "design/dashboard.md", anchor: "gaps-per-page" }, [topic]);
  expect(s.heading).toBe("Gaps per page");
  expect(sliceOf({ label: "x", path: "design/dashboard.md", anchor: "Gaps-per-page" }, [topic]).heading).toBe("Gaps per page");
  expect(s.body).toBe("Now is flat.\n\n### Now\n\nNo hero.");
});

it("a bare link gives the opening text; a missing anchor or file gives no body", () => {
  expect(sliceOf({ label: "x", path: "design/dashboard.md" }, [topic]).body).toBe("Intro line.");
  expect(sliceOf({ label: "x", path: "design/dashboard.md", anchor: "nope" }, [topic]).body).toBeUndefined();
  expect(sliceOf({ label: "x", path: "design/other.md" }, [topic]).topic).toBeUndefined();
  // No text between the title and the first heading: the first section stands in.
  const bare = { ...topic, text: text.replace("Intro line.\n\n", ""), headings: topic.headings.map((h) => (h.line > 1 ? { ...h, line: h.line - 2 } : h)) };
  expect(sliceOf({ label: "x", path: "design/dashboard.md" }, [bare])).toMatchObject({ heading: "Gaps per page", body: "Now is flat.\n\n### Now\n\nNo hero." });
});
