import { expect, it } from "vitest";
import { tabOf } from "@/components/SessionLayout";
import { focusSession } from "@/lib/focus";

it("old page names land on the tab that holds them; the session in focus opens first", () => {
  const t = (p: string) => tabOf(`/s/feature%2Fx${p}`, "feature/x");
  expect([t(""), t("/tasks"), t("/overview"), t("/alignment"), t("/requirements"), t("/journal"), t("/review"), t("/file"), t("/plan"), t("/implementation")]).toEqual(["now", "now", "overview", "alignment", "requirements", "journal", "now", "file", "plan", "implementation"]);
  const row = (name: string, focus = "") => ({ name, plan: { done: 0, total: 1, types: {}, next: "", focus, mode: "full" } });
  expect(focusSession([row("a"), row("b", "2.1 x")], "")).toBe("b");
  expect(focusSession([row("a", "1.1 y"), row("b", "2.1 x")], "")).toBeUndefined();
  expect(focusSession([row("a")], "")).toBe("a");
  expect(focusSession([row("a"), row("b", "x")], "a")).toBe("a");
});
