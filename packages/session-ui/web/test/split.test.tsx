// @vitest-environment jsdom
import { act } from "react";
import { expect, it } from "vitest";
import { Split } from "@/components/Split";
import { mount, pointer } from "./dom";

it("Split resizes by drag (clamped, kept per id), folds to a rail and unfolds", async () => {
  localStorage.clear();
  const m = await mount(<Split id="t" left={<div data-testid="list" />} right={<div />} initial={250} min={180} max={400} collapsible />);
  const fixed = () => m.el.querySelector<HTMLElement>("[data-testid=list]")!.parentElement!;
  const handle = () => m.el.querySelector<HTMLElement>("[title^='Drag to resize']");
  const rail = () => m.el.querySelector<HTMLElement>("[title^='Hover to peek']");
  expect(fixed().style.width).toBe("250px");
  pointer("pointerdown", handle()!, 100);
  pointer("pointermove", window, 160);
  expect(fixed().style.width).toBe("310px");
  pointer("pointermove", window, 900);
  pointer("pointerup", window, 900);
  expect(fixed().style.width).toBe("400px");
  expect(localStorage.getItem("session-ui.split.t")).toBe("400");
  act(() => handle()!.querySelector("button")!.click());
  expect(rail()).not.toBeNull();
  expect(localStorage.getItem("session-ui.split.t.collapsed")).toBe("1");
  act(() => rail()!.click());
  expect(rail()).toBeNull();
  m.unmount();
});
