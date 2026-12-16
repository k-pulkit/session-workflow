import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";

describe("CLI flags", () => {
  it("--demo and --no-open are read; the defaults stay otherwise", () => {
    expect(parseArgs(["--demo", "--no-open"])).toMatchObject({ demo: true, open: false, root: "", port: 8765 });
    expect(parseArgs([])).toMatchObject({ demo: false, open: true });
  });
});
