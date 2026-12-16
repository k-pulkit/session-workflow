// @vitest-environment jsdom
import { beforeAll, expect, it } from "vitest";
import { Markdown } from "@/components/Markdown";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mount, serveFrom, stubBrowser, waitFor } from "./dom";

beforeAll(stubBrowser);

it("a Plan.md step is a table row: status, number, title, criteria and type, then the reason and links; other items stay markdown", async () => {
  const md = [
    "- [x] Step 1 [build]: Schedule the trigger — why build: wiring. Outcome: 3f2a91c",
    "- [~] Step 2 (infra) [build+hole]: Extract with a guard — why hole: risky. design: [extract § Guard](design/extract.md#guard). covers: R2.1, R2.2",
    "- [-] Step 3 [build]: Slack alert",
    "- a plain bullet, not a step",
    "- `[-]` = dropped",
  ].join("\n");
  const m = await mount(<Markdown>{md}</Markdown>);
  const rows = [...m.el.querySelectorAll("li[data-step-row]")];
  expect(rows).toHaveLength(3);
  expect(rows[0].getAttribute("data-mark")).toBe("done");
  expect(rows[0].querySelector(".step-title")!.textContent).toBe("Schedule the trigger");
  // The outcome is the result, on its own line under the why.
  expect(rows[0].querySelector(".step-meta")!.textContent).toBe("wiring");
  expect(rows.map((r) => r.querySelector("[data-status]")!.textContent)).toEqual(["Done", "In focus", "Dropped"]);
  expect(rows[0].querySelector("[data-step-outcome]")!.textContent).toBe("3f2a91c");
  expect(rows[0].querySelector("input")).toBeNull();
  expect(rows[1].getAttribute("data-mark")).toBe("focus");
  expect(rows[1].querySelector(".step-no")!.textContent).toBe("2");
  expect([...rows[1].querySelectorAll(".req-chip")].map((c) => c.textContent)).toEqual(["R2.1", "R2.2"]);
  expect(rows[1].querySelector(".step-meta")!.textContent).toBe("risky. design: extract § Guard.");
  expect(rows[1].querySelector(".step-repo")!.textContent).toBe("infra");
  expect(rows[1].querySelector(".step-meta a")!.textContent).toBe("extract § Guard");
  expect(rows[2].querySelector(".step-meta")).toBeNull();
  expect(m.el.textContent).toContain("a plain bullet, not a step");
  expect(m.el.querySelectorAll("li:not([data-step-row])")).toHaveLength(2);
  m.unmount();
});

it("many requirement ids go on their own line under the title, not beside it; up to three stay on the right", async () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `R1.${i + 1}`);
  const m = await mount(<Markdown>{`- [~] Step 1 [build]: a — why: b. covers: ${ids(16).join(", ")}\n- [ ] Step 2 [build]: c — why: d. covers: ${ids(3).join(", ")}`}</Markdown>);
  const [many, few] = [...m.el.querySelectorAll("li[data-step-row]")];
  const text = (el: Element, at: string) => [...el.querySelectorAll(`${at} .req-chip`)].map((c) => c.textContent);
  expect([text(many, ".step-head"), text(many, ".step-covers")]).toEqual([[], ids(16)]);
  expect([text(few, ".step-head"), text(few, ".step-covers")]).toEqual([ids(3), []]);
  m.unmount();
});

it("phase, step and step-section headings get their chip form; other headings stay plain", async () => {
  const md = ["## Phase 28 — Pane: live", "## 2026-12-11 — Phase 28 / Step 6 [build] — Dashboard font", "### Code", "## Notes"].join("\n\n");
  const m = await mount(<Markdown>{md}</Markdown>);
  const hs = [...m.el.querySelectorAll("h2, h3")];
  expect(hs.map((h) => h.getAttribute("data-h"))).toEqual(["phase", "step", "section", null]);
  expect(hs[0].querySelector(".h-chip")!.textContent).toBe("Phase 28");
  expect(hs[1].querySelector(".h-date")!.textContent).toBe("2026-12-11");
  expect(hs[1].querySelector(".h-chip")!.textContent).toBe("P28 · S6");
  expect(hs[1].textContent).toContain("Dashboard font");
  m.unmount();
  const r = await mount(<Markdown>{"Repo: ui\nStatus: BUILD\n\nRepository text."}</Markdown>);
  expect([...r.el.querySelectorAll("p")].map((e) => e.getAttribute("data-h"))).toEqual(["meta", null]);
  r.unmount();
});

it("a step title with inline code before the em dash stays whole; the why goes to the meta line", async () => {
  const m = await mount(<Markdown>{"- [ ] Step 2 [build]: add `foo` to the bar — why build: wiring."}</Markdown>);
  const row = m.el.querySelector("li[data-step-row]")!;
  expect(row.querySelector(".step-title")!.textContent).toBe("add foo to the bar");
  expect(row.querySelector(".step-meta")!.textContent).toBe("wiring.");
  m.unmount();
});

it("a file named in inline code opens where it is: a session file here, code in VS Code at its line; an unknown one is no link", async () => {
  const { MemoryRouter } = await import("react-router-dom");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const ws = serveFrom({ "design/load.md": "# Load\n" });
  mkdirSync(join(ws.root, "src"), { recursive: true });
  writeFileSync(join(ws.root, "src", "x.ts"), "a\n");
  const m = await mount(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/s/demo/plan"]}><Markdown>{"See `design/load.md`, `src/x.ts:12`, `src/gone.ts` and `npm test`."}</Markdown></MemoryRouter></QueryClientProvider>,
  );
  await waitFor(() => m.el.querySelectorAll("a[data-file-link]").length === 2, "the two links");
  const links = [...m.el.querySelectorAll<HTMLAnchorElement>("a[data-file-link]")].map((a) => a.getAttribute("href")!);
  expect(links[0]).toBe("/s/demo/file?p=design%2Fload.md");
  expect(links[1]).toMatch(/^vscode:.*\/src\/x\.ts:12$/);
  expect(m.el.textContent).toContain("src/gone.ts and npm test");
  m.unmount();
});

it("a task in progress or dropped gets a box like the others, not its raw marker", async () => {
  const m = await mount(<Markdown>{"- [~] Step 1 [build]: a\n  - [x] 1.1 one\n  - [~] 1.2 two\n  - [-] 1.3 three"}</Markdown>);
  const tasks = [...m.el.querySelectorAll(".step-tasks li")];
  expect(tasks.map((t) => t.textContent!.trim())).toEqual(["1.1 one", "1.2 two", "1.3 three"]);
  expect(tasks.map((t) => t.querySelector(".mark-box")?.getAttribute("aria-label"))).toEqual([undefined, "in progress", "dropped"]);
});
