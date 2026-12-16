import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// The agent-turn mod ships a bundled copy of src/shared/plan.ts; fail when it lags.
// mod-build.mjs records plan.ts's sha256 in the bundle's header, so this check
// needs no rebuild (`node mod-build.mjs --check` still does the full compare).
it("agent-turn's vendored plan parser matches src/shared/plan.ts", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const sha = createHash("sha256").update(readFileSync(join(root, "src/shared/plan.ts"))).digest("hex");
  for (const name of ["plan.js", "plan.d.ts"]) {
    const head = readFileSync(join(root, "../../skills/agent-turn/hooks/vendor", name), "utf8").split("\n", 3).join("\n");
    expect(head, `${name} is stale; run npm run build:mod`).toContain(`// plan.ts sha256: ${sha}`);
  }
});
