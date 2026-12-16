import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildId } from "../src/server/web.js";

it("buildId: the hashed asset names in index.html; a rebuild changes it; nothing built gives ''", () => {
  const web = mkdtempSync(join(tmpdir(), "sui-web-"));
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), '<script src="/assets/index-abc123.js"></script><link href="/assets/index-def.css">');
  const a = buildId(web);
  expect(a).toBe("index-abc123.js,index-def.css");
  writeFileSync(join(web, "index.html"), '<script src="/assets/index-zzz999.js"></script><link href="/assets/index-def.css">');
  expect(buildId(web)).not.toBe(a);
  expect(buildId(null)).toBe("");
  expect(buildId(join(web, "missing"))).toBe("");
});

it("/api/build answers from the app (before the API's 404)", async () => {
  const { createApp } = await import("../src/server/app.js");
  const root = mkdtempSync(join(tmpdir(), "sui-root-"));
  const app = createApp({ root, helpPath: join(root, "help.md"), web: null });
  const r = await app.request("/api/build", { headers: { host: "localhost:8765" } });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ id: "" });
});
