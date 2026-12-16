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

it("draws the tasks under the step's row in Plan.md, outside its title and reason", async () => {
  const { mount, stubBrowser } = await import("./dom");
  stubBrowser();
  const m = await mount(<MemoryRouter><Markdown>{MD}</Markdown></MemoryRouter>);
  const row = m.el.querySelector("li[data-step-row]")!;
  expect(row.querySelector(".step-title")!.textContent!.trim()).toBe("leases");
  expect(row.querySelector(".step-meta")!.textContent).not.toContain("1.1");
  expect(row.querySelectorAll(".step-tasks li")).toHaveLength(2);
});
