// @vitest-environment jsdom
import { expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { allSteps, parsePlan } from "@shared/plan";
import { Markdown } from "@/components/Markdown";
import { TaskList, taskCount } from "@/components/Tasks";

const MD = "## Phase 1 — Queue\n- [~] Step 1 [build]: leases — why: lost work\n  - [x] 1.1 take gives a token\n  - [~] 1.2 done and fail check it\n- [ ] Step 2 [quick]: docs — why quick: text\n";

it("lists a step's tasks with their marker, and counts the done ones", async () => {
  const { mount, stubBrowser } = await import("./dom");
  stubBrowser();
  const [one, two] = allSteps(parsePlan(MD));
  expect([taskCount(one), taskCount(two)]).toEqual(["1/2", ""]);
  const m = await mount(<MemoryRouter><TaskList step={one} /><TaskList step={two} /></MemoryRouter>);
  expect([...m.el.querySelectorAll("[data-task]")].map((x) => [x.getAttribute("data-task"), x.getAttribute("data-marker")])).toEqual([["1.1", "done"], ["1.2", "focus"]]);
  expect(m.el.querySelectorAll("[data-tasks]")).toHaveLength(1);
});

it("says who writes a task, and nothing when the plan does not", async () => {
  const { mount, stubBrowser } = await import("./dom");
  stubBrowser();
  const [one] = allSteps(parsePlan("## Phase 1 — Q\n- [~] Step 1 [build]: a\n  - [ ] 1.1 (pair) rule\n  - [ ] 1.2 (agent) wiring\n  - [ ] 1.3 old\n"));
  const m = await mount(<MemoryRouter><TaskList step={one} /></MemoryRouter>);
  expect([...m.el.querySelectorAll("[data-task]")].map((x) => x.querySelector("[data-who]")?.getAttribute("data-who"))).toEqual(["pair", "agent", undefined]);
  expect(m.el.textContent).not.toContain("(pair)");
});

it("cuts a long task to two lines and opens it on a click; the one in progress is always whole", async () => {
  const { mount, stubBrowser } = await import("./dom");
  const { act } = await import("react");
  stubBrowser();
  const [one] = allSteps(parsePlan("## Phase 1 — Q\n- [~] Step 1 [build]: a\n  - [ ] 1.1 long\n  - [~] 1.2 now\n"));
  const m = await mount(<MemoryRouter><TaskList step={one} /></MemoryRouter>);
  const cut = () => [...m.el.querySelectorAll("[data-task]")].map((x) => !!x.querySelector(".line-clamp-2"));
  expect(cut()).toEqual([true, false]);
  await act(async () => m.el.querySelector<HTMLElement>("[data-task] button")!.click());
  expect(cut()).toEqual([false, false]);
});

it("draws the tasks under the step's row in Plan.md, outside its title and reason", async () => {
  const { mount, stubBrowser } = await import("./dom");
  stubBrowser();
  const m = await mount(<MemoryRouter><Markdown>{MD}</Markdown></MemoryRouter>);
  const row = m.el.querySelector("li[data-step-row]")!;
  expect(row.querySelector(".step-title")!.textContent!.trim()).toBe("leases");
  expect(row.querySelector(".step-meta")!.textContent).not.toContain("1.1");
  expect(row.querySelectorAll(".step-tasks li")).toHaveLength(2);
});
