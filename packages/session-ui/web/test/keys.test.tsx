import { expect, it } from "vitest";
import { TABS } from "@/components/SessionLayout";
import { keyReader, PAGE_KEYS, PANE_KEY } from "@/lib/keys";

const down = (letter: string, altKey = false, more = {}) => ({ type: "keydown", code: `Key${letter.toUpperCase()}`, key: letter, altKey, ctrlKey: false, metaKey: false, shiftKey: false, ...more });
const up = { ...down("x"), type: "keyup", code: "AltLeft", key: "Alt" };

it("every tab has its own letter, one in its name, and none is a pane letter", () => {
  expect(Object.fromEntries(TABS.map((t) => [t.key, t.sub]))).toEqual(PAGE_KEYS);
  for (const t of TABS) { expect(t.label.toLowerCase(), t.label).toContain(t.key); expect(t.key).not.toBe(PANE_KEY); }
});

it("Alt and a letter opens a page; the second letter opens a part, Alt held or not", () => {
  const held = keyReader();
  expect(held(down("n", true), 0)).toEqual({ sub: "now" });
  expect(held(down("c", true), 300)).toEqual({ sub: "now", search: "tab=cards" });
  const loose = keyReader();
  loose(down("t", true), 0);
  loose(up, 100);
  expect(loose(down("c"), 300)).toEqual({ sub: "cards" });
});

it("Alt pressed afresh, or a late letter, starts over", () => {
  const r = keyReader();
  r(down("n", true), 0);
  r(up, 100);
  expect(r(down("p", true), 300)).toEqual({ sub: "plan" });
  r(up, 400);
  expect(r(down("d"), 2500)).toBeNull();
  expect(r(down("s", true), 3000)).toEqual({ sub: "", pane: true });
});

it("a Mac's Option characters work, AltGr and Ctrl do not, and g is still a way in", () => {
  const r = keyReader();
  expect(r(down("i", true, { key: "Dead" }), 0)).toEqual({ sub: "implementation" });
  expect(r(down("p", true, { ctrlKey: true }), 100)).toBeNull();
  expect(keyReader()(down("p"), 0)).toBeNull();
  const g = keyReader();
  expect(g(down("g"), 0)).toBe("wait");
  expect(g(down("j"), 200)).toEqual({ sub: "journal" });
});
