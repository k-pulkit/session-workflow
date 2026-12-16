import { expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

it("/api/workflow sends the focus step's state to workflow_next.py and returns its answer", async () => {
  const { req } = makeRoot({
    "Plan.md": "# Plan — demo\n\n**Mode:** batch\n\n## Phase 3 — Dash\n\n- [~] Step 2 [build]: strip\n- [ ] Step 3 [quick]: docs\n",
    "Implementation.md": "# Implementation (in progress) — demo\n\n## Phase 3 / Step 2 [build] — Strip\nStatus: REVIEW, batch 1 of 2\n",
  });
  const j = await (await req("/api/workflow?s=demo")).json();
  expect(j.focus).toMatchObject({ phase: 3, step: "2", type: "build" });
  expect(j.state).toEqual({ type: "build", stage: "REVIEW", mode: "batch", open_pair_items: 0 });
  expect(j.rules).toMatchObject({ ok: true, stage: "REVIEW" });
  expect(Array.isArray(j.rules.valid_next_events)).toBe(true);
});

it("/api/workflow knows the decision page, the phase's go and the open tasks", async () => {
  const plan = "# Plan — demo\n\n**Mode:** batch\n\n## Phase 3 — Dash\n\n- [~] Step 2 [build]: strip\n  - [ ] 2.1 a\n  - [~] 2.2 b\n";
  const impl = "# I\n\n## Phase 3 / Step 2 [build] — Strip\nStatus: SPEC\n\n### Code\n- `a.ts` (agent)\n";
  const get = async (files: Record<string, string>) => (await makeRoot({ "Plan.md": plan, "Implementation.md": impl, ...files }).req("/api/workflow?s=demo")).json();
  const none = await get({});
  expect(none.state).toMatchObject({ decisions_missing: true, open_tasks: ["2.2", "2.1"] });
  expect(none.rules.required_now).toEqual(["decision_page"]);
  const paged = await get({ "design/decisions.md": "# Decisions\n\n## Phase 3 — Dash\nNo choices.\n" });
  expect(paged.rules.required_now).toEqual(["go"]);
  const later = await get({ "design/decisions.md": "## Phase 3\nNone.\n", "Plan.md": plan.replace("- [~] Step 2", "- [x] Step 1 [build]: first\n- [~] Step 2") });
  expect(later.rules.required_now).toEqual([]);
});
