import { describe, expect, it } from "vitest";
import { journalDrift } from "../src/shared/drift.js";

// The Journal line format allows one line per entry: no sub-bullets, no trailing counters like [3/5].
describe("journalDrift: entry shape", () => {
  it("flags a sub-bullet under an entry and a trailing counter", () => {
    const j = [
      "# Journal — x",
      "",
      "- [2026-11-12 10:00] note: state table redesign approved.",
      "  - sub-bullet with the reasoning",
      "- [2026-11-14 11:00] code: Phase 1/Step 2 [build] done: retries [3/5]",
      "- [2026-11-14 12:00] code: Phase 1/Step 3 [build] done: 4/4 tests.",
    ].join("\n");
    const r = journalDrift(j, "2026-11-14").filter((x) => x.kind === "journal-shape");
    expect(r.map((x) => x.line)).toEqual([4, 5]);
  });

  it("leaves indented text inside a fence alone", () => {
    const j = "# Journal\n- [2026-11-12 10:00] note: ok.\n```\n  - not an entry\n```\n";
    expect(journalDrift(j, "2026-11-14")).toEqual([]);
  });
});
