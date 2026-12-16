import { sliceText } from "@/components/StepDoc";
import { expect, it } from "vitest";
import { shortTitle, topicText } from "@/pages/Design";

it("drops the session suffix from a topic title, whatever its case", () => {
  expect(shortTitle("State — caster-next", "caster-next")).toBe("State");
  expect(shortTitle("State - Caster-Next", "caster-next")).toBe("State");
  expect(shortTitle("State of caster-next", "caster-next")).toBe("State of caster-next");
});

it("blanks the Contents section line for line and keeps the rest, code fences included", () => {
  const text = "# State — demo\n\n## Contents\n\n- Overview\n\n## Overview\n\n```\n## Contents\n```\ntail\n";
  const out = topicText(text, "demo");
  // Same line count, so cards (which name file lines) stay on their lines.
  expect(out.split("\n").length).toBe(text.split("\n").length);
  expect(out).toBe("# State\n\n\n\n\n\n## Overview\n\n```\n## Contents\n```\ntail\n");
  expect(topicText("# T\n\n## Overview\n\n## Contents\n\n- x\n", "demo").trimEnd()).toBe("# T\n\n## Overview");
});

it("sliceText skips headings inside code fences", () => {
  const t = "## Entry\nx\n```bash\n# a comment\n```\ny\n## Next\n";
  expect(sliceText(t, { line: 2 }).text).toBe("## Entry\nx\n```bash\n# a comment\n```\ny");
});

it("sliceText finds a section by GitHub's anchor: accents, dashes, repeats; a broken % is no crash", () => {
  const t = "# T\nintro\n## Café\na\n## Retry — twice\nb\n## Same\nc\n## Same\nd";
  expect(sliceText(t, { anchor: "caf%C3%A9" }).text).toBe("## Café\na");
  expect(sliceText(t, { anchor: "retry--twice" }).text).toBe("## Retry — twice\nb");
  expect(sliceText(t, { anchor: "same-1" }).text).toBe("## Same\nd");
  expect(sliceText(t, { anchor: "50%-done" }).from).toBe(1);
});
