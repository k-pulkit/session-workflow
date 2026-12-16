import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

it("/api/turn: null without turn.json, the state with it, refused when newer", async () => {
  const { req, sess } = makeRoot();
  expect(await (await req("/api/turn?s=demo")).json()).toBeNull();
  const turn = { version: 1, at: "2026-12-09T22:41:07Z", conversation: "c1", session: "demo", step: "P1/S2", stage: "BUILD", rules: null, plan: [{ text: "a", state: "now" }], wrap: null, interrupted: false };
  writeFileSync(join(sess, "turn.json"), JSON.stringify(turn));
  expect(await (await req("/api/turn?s=demo")).json()).toEqual(turn);
  writeFileSync(join(sess, "turn.json"), "{bad");
  expect(await (await req("/api/turn?s=demo")).json()).toBeNull();
  writeFileSync(join(sess, "turn.json"), JSON.stringify({ ...turn, version: 2 }));
  const r = await req("/api/turn?s=demo");
  expect(r.status).toBe(400);
  expect((await r.json()).error).toContain("version 2");
});

it("/api/turn reads .state/ first, the old place as a fallback", async () => {
  const { req, sess, root } = makeRoot();
  const state = join(root, ".claude", "sessions", ".state", "demo");
  writeFileSync(join(sess, "turn.json"), JSON.stringify({ version: 1, step: "old" }));
  expect((await (await req("/api/turn?s=demo")).json()).step).toBe("old");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "turn.json"), JSON.stringify({ version: 1, step: "new" }));
  expect((await (await req("/api/turn?s=demo")).json()).step).toBe("new");
  expect((await (await req("/api/mtime?s=demo&p=turn.json")).json()).mtime).toBeGreaterThan(0);

});
