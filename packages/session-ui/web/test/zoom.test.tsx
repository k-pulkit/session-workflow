// @vitest-environment jsdom
import { expect, it } from "vitest";
import { nextZoom } from "@/lib/zoom";

const walk = (from: number, dir: 1 | -1, n: number) => Array.from({ length: n }, () => (from = nextZoom(from, dir))).map((z) => Math.round(z * 100));

it("zooms by 1% from 90 to 110 and by 5% outside", () => {
  expect(walk(1, 1, 12)).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 115, 120]);
  expect(walk(1, -1, 12)).toEqual([99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 85, 80]);
  expect(walk(0.85, 1, 3)).toEqual([90, 91, 92]);
  expect(walk(1.15, -1, 3)).toEqual([110, 109, 108]);
});

it("stops at 50% and 200%, and takes an old saved level to the next step", () => {
  expect([nextZoom(0.5, -1), nextZoom(2, 1)]).toEqual([0.5, 2]);
  expect([nextZoom(0.67, 1), nextZoom(0.67, -1)]).toEqual([0.7, 0.65]);
});
