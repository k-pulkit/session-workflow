import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeRoot } from "./helpers.js";

describe("/api/settings", () => {
  it("gives defaults, keeps an unknown key, refuses a bad value, resets with null", async () => {
    const { root, app, req } = makeRoot();
    const home = join(root, ".session-workflow");
    const put = (body: unknown) => app.request("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    const first = await (await req("/api/settings")).json();
    expect(first.exists).toBe(false);
    expect(first.settings["notes.cap"]).toBe(20);

    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "settings.json"), JSON.stringify({ "later.key": "x", "notes.cap": "lots" }));
    const v = await (await put({ "turn.keep": 3, "ui.theme": "dark" })).json();
    expect(v.settings["turn.keep"]).toBe(3);
    expect(v.settings["notes.cap"]).toBe(20); // a bad stored value reads as its default
    expect(v.unknown).toEqual({ "later.key": "x" });

    expect((await put({ "turn.keep": 0 })).status).toBe(400);
    expect((await put({ "nope": 1 })).status).toBe(400);
    expect((await put({ "turn.keep": null })).status).toBe(200);
    const file = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
    expect(file).toEqual({ "later.key": "x", "notes.cap": "lots", "ui.theme": "dark" });
    expect((await (await req("/api/settings")).json()).set).toEqual(["ui.theme"]);
    // A broken file is never overwritten by a save.
    writeFileSync(join(home, "settings.json"), "{ not json");
    expect((await put({ "ui.theme": "light" })).status).toBe(400);
    expect(readFileSync(join(home, "settings.json"), "utf8")).toBe("{ not json");
  });
});
