import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeDashFile } from "../src/server/dashfile";

describe("dashboard file", () => {
  it("writes the address and pid, and removes only its own file", () => {
    const dir = mkdtempSync(join(tmpdir(), "dash-"));
    const remove = writeDashFile(dir, "http://127.0.0.1:9001", 4242);
    expect(JSON.parse(readFileSync(join(dir, ".state", ".dashboard.json"), "utf8"))).toEqual({ url: "http://127.0.0.1:9001", pid: 4242 });
    const other = writeDashFile(dir, "http://127.0.0.1:9002", 5151);
    remove(); // a second dashboard replaced the file: it stays
    expect(existsSync(join(dir, ".state", ".dashboard.json"))).toBe(true);
    other();
    expect(existsSync(join(dir, ".state", ".dashboard.json"))).toBe(false);
  });
});
